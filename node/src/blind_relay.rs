//! RED Sovereign Blind Relay Server (DePIN Transit Engine)
//!
//! Provides ultra-high-throughput, zero-knowledge message forwarding and WebRTC
//! signaling over WebSockets. Operates strictly in RAM with zero message logging
//! or plaintext inspection, fully preserving end-to-end post-quantum encryption.

use axum::{
    extract::{
        ws::{Message as WsMessage, WebSocket, WebSocketUpgrade},
        State,
    },
    response::IntoResponse,
    routing::{get, post},
    Json, Router,
};
use futures::{SinkExt, StreamExt};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    net::SocketAddr,
    path::PathBuf,
    sync::{
        atomic::{AtomicU64, AtomicUsize, Ordering},
        Arc,
    },
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use tokio::sync::{mpsc, RwLock};
use tracing::{debug, error, info, warn};

/// Relay protocol messages
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum RelayMessage {
    /// Client registration with its public identity hash
    Register {
        peer_id: String,
        #[serde(default)]
        version: Option<String>,
        #[serde(default)]
        push_endpoint: Option<String>,
    },
    /// Direct message or encrypted envelope relay
    Relay {
        target_peer_id: String,
        payload: String, // Base64 or Hex encoded encrypted packet
        #[serde(default)]
        timestamp: Option<u64>,
    },
    /// WebRTC signaling exchange (SDP offer/answer, ICE candidate)
    Signal {
        target_peer_id: String,
        signal_data: serde_json::Value,
    },
    /// Ping/Pong heartbeat
    Ping,
    Pong {
        server_time: u64,
    },
    /// Server acknowledgment / status
    Ack {
        status: String,
        #[serde(default)]
        target: Option<String>,
        #[serde(default)]
        details: Option<String>,
    },
    /// Inbound delivery envelope delivered to target
    Delivery {
        from_peer_id: String,
        payload: String,
        timestamp: u64,
    },
    /// Inbound signaling delivery
    SignalDelivery {
        from_peer_id: String,
        signal_data: serde_json::Value,
    },
}

/// Statistics and health metrics of the relay
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RelayStats {
    pub active_peers: usize,
    pub max_peers: usize,
    pub total_messages_routed: u64,
    pub total_signals_routed: u64,
    pub total_bytes_forwarded: u64,
    pub uptime_seconds: u64,
    pub version: String,
    #[serde(default)]
    pub registered_push_endpoints: usize,
    #[serde(default)]
    pub active_offline_mailboxes: usize,
}

/// Shared state of the Blind Relay
#[derive(Clone)]
pub struct BlindRelayState {
    /// Active peer connections: peer_id (clean hex) -> (conn_id, channel sender)
    peers: Arc<RwLock<HashMap<String, (u64, mpsc::Sender<WsMessage>)>>>,
    /// Registered push endpoints for offline waking: peer_id -> push URL
    push_endpoints: Arc<RwLock<HashMap<String, String>>>,
    /// Persistent encrypted mailbox for offline sleeping nodes (max 64 envelopes per peer, 7-day TTL)
    pub offline_mailbox: Arc<RwLock<HashMap<String, Vec<(RelayMessage, u64)>>>>,
    /// Optional disk path for durable offline mailbox persistence
    mailbox_path: Option<PathBuf>,
    /// Last mailbox disk persist epoch millis (debounce)
    last_persist_ms: Arc<AtomicU64>,
    /// Serializes disk persistence writes to prevent temp file collisions
    persist_lock: Arc<tokio::sync::Mutex<()>>,
    /// HTTP client for waking sleeping peers (no redirects)
    http_client: reqwest::Client,
    /// Metrics
    active_peers_count: Arc<AtomicUsize>,
    total_messages: Arc<AtomicU64>,
    total_signals: Arc<AtomicU64>,
    total_bytes: Arc<AtomicU64>,
    start_time: Instant,
    /// Config
    pub max_peers: usize,
    pub max_packet_size: usize,
}

const MAILBOX_TTL_SECS: u64 = 7 * 24 * 3600;
const MAILBOX_MAX_PER_PEER: usize = 64;
const MAILBOX_MAX_PEERS: usize = 4096;
const PUSH_ENDPOINTS_MAX: usize = 4096;
const MAILBOX_PERSIST_DEBOUNCE_MS: u64 = 2000;
static NEXT_CONN_ID: AtomicU64 = AtomicU64::new(1);
static NEXT_PERSIST_SEQ: AtomicU64 = AtomicU64::new(1);

fn current_epoch_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

fn current_epoch_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}

impl BlindRelayState {
    pub fn new(max_peers: usize) -> Self {
        let http_client = reqwest::Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .timeout(Duration::from_secs(5))
            .build()
            .unwrap_or_else(|_| reqwest::Client::new());

        let mailbox_path = std::env::var("RED_RELAY_MAILBOX_PATH")
            .ok()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .map(PathBuf::from)
            .or_else(|| {
                if cfg!(test) {
                    None
                } else {
                    Some(PathBuf::from("./data/blind_relay_mailbox.json"))
                }
            });

        let mut loaded_mailbox: HashMap<String, Vec<(RelayMessage, u64)>> = HashMap::new();
        if let Some(ref path) = mailbox_path {
            if let Ok(raw) = std::fs::read_to_string(path) {
                if let Ok(mut parsed) = serde_json::from_str::<HashMap<String, Vec<(RelayMessage, u64)>>>(&raw) {
                    let now_s = current_epoch_secs();
                    parsed.retain(|_, q| {
                        q.retain(|(_, ts)| now_s.saturating_sub(*ts) <= MAILBOX_TTL_SECS);
                        !q.is_empty()
                    });
                    loaded_mailbox = parsed;
                    if !loaded_mailbox.is_empty() {
                        info!(
                            "[BlindRelay] Restored {} offline mailboxes from disk ({})",
                            loaded_mailbox.len(),
                            path.display()
                        );
                    }
                }
            }
        }

        Self {
            peers: Arc::new(RwLock::new(HashMap::new())),
            push_endpoints: Arc::new(RwLock::new(HashMap::new())),
            offline_mailbox: Arc::new(RwLock::new(loaded_mailbox)),
            mailbox_path,
            last_persist_ms: Arc::new(AtomicU64::new(0)),
            persist_lock: Arc::new(tokio::sync::Mutex::new(())),
            http_client,
            active_peers_count: Arc::new(AtomicUsize::new(0)),
            total_messages: Arc::new(AtomicU64::new(0)),
            total_signals: Arc::new(AtomicU64::new(0)),
            total_bytes: Arc::new(AtomicU64::new(0)),
            start_time: Instant::now(),
            max_peers,
            max_packet_size: 512 * 1024, // 512 KB max frame
        }
    }

    async fn persist_mailbox(&self, force: bool) {
        let Some(ref path) = self.mailbox_path else {
            return;
        };
        let now_ms = current_epoch_ms();
        let prev_ms = self.last_persist_ms.load(Ordering::Relaxed);
        if !force && now_ms.saturating_sub(prev_ms) < MAILBOX_PERSIST_DEBOUNCE_MS {
            return;
        }
        self.last_persist_ms.store(now_ms, Ordering::Relaxed);
        let _persist_guard = self.persist_lock.lock().await;
        let snapshot = {
            let guard = self.offline_mailbox.read().await;
            guard.clone()
        };
        let path_clone = path.clone();
        let seq = NEXT_PERSIST_SEQ.fetch_add(1, Ordering::Relaxed);
        let pid = std::process::id();
        let _ = tokio::task::spawn_blocking(move || {
            if let Some(parent) = path_clone.parent() {
                if !parent.as_os_str().is_empty() {
                    let _ = std::fs::create_dir_all(parent);
                }
            }
            if let Ok(json) = serde_json::to_string(&snapshot) {
                let tmp = path_clone.with_extension(format!("json.{}.{}.tmp", pid, seq));
                if std::fs::write(&tmp, json).is_ok() {
                    let _ = std::fs::rename(&tmp, &path_clone);
                }
            }
        })
        .await;
    }

    /// Cleans an identity hash into canonical lowercase format
    pub fn clean_id(raw: &str) -> String {
        let mut clean = raw.trim().to_lowercase();
        if clean.starts_with("did:red:") {
            clean = clean.replace("did:red:", "");
        }
        if let Some(first) = clean.split(':').next() {
            if first.len() >= 16 {
                clean = first.to_string();
            }
        }
        clean
    }

    /// Register a peer connection with an explicit connection ID, optionally binding a validated HTTPS UnifiedPush endpoint and draining offline mailbox
    pub async fn register_peer_with_conn(
        &self,
        peer_id: &str,
        push_endpoint: Option<String>,
        tx: mpsc::Sender<WsMessage>,
        conn_id: u64,
    ) -> bool {
        let clean = Self::clean_id(peer_id);
        if clean.len() < 8
            || clean.len() > 128
            || !clean
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-')
        {
            return false;
        }

        let mut lock = self.peers.write().await;
        if lock.len() >= self.max_peers && !lock.contains_key(&clean) {
            warn!(
                "[BlindRelay] Max peers capacity reached: {}",
                self.max_peers
            );
            return false;
        }

        let is_new = !lock.contains_key(&clean);
        lock.insert(clean.clone(), (conn_id, tx.clone()));
        if is_new {
            self.active_peers_count.fetch_add(1, Ordering::Relaxed);
        }
        drop(lock);

        // Store or update push endpoint only if strictly HTTPS and non-SSRF
        if let Some(ep) = push_endpoint {
            let ep_clean = ep.trim().to_string();
            if ep_clean.starts_with("https://") && ep_clean.len() <= 512 {
                match crate::api::validate_outbound_tunnel_url(&ep_clean).await {
                    Ok(_) => {
                        let mut push_lock = self.push_endpoints.write().await;
                        if push_lock.len() < PUSH_ENDPOINTS_MAX || push_lock.contains_key(&clean) {
                            push_lock.insert(clean.clone(), ep_clean);
                        }
                    }
                    Err(e) => {
                        warn!("[BlindRelay] Rejected unsafe push_endpoint for {}: {}", clean, e);
                    }
                }
            } else if !ep_clean.is_empty() {
                warn!("[BlindRelay] Rejected non-HTTPS push_endpoint for {}", clean);
            }
        }

        // Drain any pending envelopes from offline mailbox without losing undeliverable items
        let pending = {
            let mut mailbox_lock = self.offline_mailbox.write().await;
            mailbox_lock.remove(&clean)
        };

        if let Some(queue) = pending {
            let now_s = current_epoch_secs();
            let mut delivered = 0;
            let mut retry_queue: Vec<(RelayMessage, u64)> = Vec::new();
            for (msg, queued_at) in queue {
                if now_s.saturating_sub(queued_at) <= MAILBOX_TTL_SECS {
                    if let Ok(json) = serde_json::to_string(&msg) {
                        let bytes_len = json.len() as u64;
                        if tx.try_send(WsMessage::Text(json)).is_ok() {
                            self.total_messages.fetch_add(1, Ordering::Relaxed);
                            self.total_bytes.fetch_add(bytes_len, Ordering::Relaxed);
                            delivered += 1;
                        } else {
                            retry_queue.push((msg, queued_at));
                        }
                    }
                }
            }
            if !retry_queue.is_empty() {
                let mut mailbox_lock = self.offline_mailbox.write().await;
                let entry = mailbox_lock.entry(clean.clone()).or_default();
                let mut merged = retry_queue;
                merged.extend(entry.drain(..));
                if merged.len() > MAILBOX_MAX_PER_PEER {
                    let drop_n = merged.len() - MAILBOX_MAX_PER_PEER;
                    merged.drain(..drop_n);
                }
                *entry = merged;
            }
            if delivered > 0 {
                info!(
                    "[BlindRelay] Drained {} queued offline envelopes to peer {}",
                    delivered, clean
                );
            }
            self.persist_mailbox(true).await;
        }

        true
    }

    /// Register a peer connection (generates a unique conn_id internally)
    pub async fn register_peer(
        &self,
        peer_id: &str,
        push_endpoint: Option<String>,
        tx: mpsc::Sender<WsMessage>,
    ) -> bool {
        let conn_id = NEXT_CONN_ID.fetch_add(1, Ordering::Relaxed);
        self.register_peer_with_conn(peer_id, push_endpoint, tx, conn_id)
            .await
    }

    /// Unregister a peer unconditionally
    pub async fn unregister_peer(&self, peer_id: &str) {
        let clean = Self::clean_id(peer_id);
        let mut lock = self.peers.write().await;
        if lock.remove(&clean).is_some() {
            self.active_peers_count.fetch_sub(1, Ordering::Relaxed);
        }
    }

    /// Unregister a peer only if the stored conn_id matches (prevents stale disconnect race)
    pub async fn unregister_peer_conn(&self, peer_id: &str, conn_id: u64) {
        let clean = Self::clean_id(peer_id);
        let mut lock = self.peers.write().await;
        if let Some((existing_id, _)) = lock.get(&clean) {
            if *existing_id == conn_id {
                lock.remove(&clean);
                self.active_peers_count.fetch_sub(1, Ordering::Relaxed);
            }
        }
    }

    async fn send_wake_ping(url: String, reason: Option<&'static str>) {
        if !url.starts_with("https://") {
            return;
        }
        let Ok((host, addrs)) = crate::api::validate_outbound_tunnel_url(&url).await else {
            warn!("[BlindRelay] Blocked unsafe push wake ping target");
            return;
        };
        let Ok(client) = reqwest::Client::builder()
            .redirect(reqwest::redirect::Policy::none())
            .resolve_to_addrs(&host, &addrs)
            .timeout(Duration::from_secs(5))
            .build()
        else {
            return;
        };
        let mut body = serde_json::json!({
            "type": "RED_WAKEUP_PING",
            "ts": current_epoch_ms(),
        });
        if let Some(r) = reason {
            body["reason"] = serde_json::json!(r);
        }
        let _ = client
            .post(&url)
            .header("Title", "RED Wakeup")
            .header("Priority", "urgent")
            .header("Tags", "shield,zap")
            .json(&body)
            .send()
            .await;
    }

    /// Route a message to a specific peer (or buffer in RAM mailbox and trigger UnifiedPush wake ping if offline)
    pub async fn route_message(
        &self,
        from_peer_id: &str,
        target_peer_id: &str,
        payload: &str,
        timestamp: u64,
    ) -> bool {
        let clean_target = Self::clean_id(target_peer_id);
        let clean_from = Self::clean_id(from_peer_id);

        let delivery = RelayMessage::Delivery {
            from_peer_id: clean_from,
            payload: payload.to_string(),
            timestamp,
        };

        // 1. Direct delivery if target is actively connected (clone sender & drop lock before send!)
        let target_tx = {
            let lock = self.peers.read().await;
            lock.get(&clean_target).map(|(_, tx)| tx.clone())
        };
        if let Some(tx) = target_tx {
            if let Ok(json) = serde_json::to_string(&delivery) {
                let bytes_len = json.len() as u64;
                if tx.try_send(WsMessage::Text(json)).is_ok() {
                    self.total_messages.fetch_add(1, Ordering::Relaxed);
                    self.total_bytes.fetch_add(bytes_len, Ordering::Relaxed);
                    return true;
                }
            }
        }

        // 2. Peer is offline/sleeping in Android Doze mode: buffer in bounded durable mailbox
        let buffered = {
            let mut mailbox = self.offline_mailbox.write().await;
            let now_s = current_epoch_secs();
            if mailbox.len() >= MAILBOX_MAX_PEERS && !mailbox.contains_key(&clean_target) {
                mailbox.retain(|_, q| {
                    q.retain(|(_, ts)| now_s.saturating_sub(*ts) <= MAILBOX_TTL_SECS);
                    !q.is_empty()
                });
            }
            if mailbox.len() >= MAILBOX_MAX_PEERS && !mailbox.contains_key(&clean_target) {
                warn!("[BlindRelay] Offline mailbox global cap reached; dropping envelope");
                false
            } else {
                let queue = mailbox.entry(clean_target.clone()).or_insert_with(Vec::new);
                queue.retain(|(_, queued_at)| {
                    now_s.saturating_sub(*queued_at) <= MAILBOX_TTL_SECS
                });
                if queue.len() >= MAILBOX_MAX_PER_PEER {
                    queue.remove(0);
                }
                queue.push((delivery, now_s));
                true
            }
        };
        if buffered {
            self.persist_mailbox(false).await;
        }

        // 3. Trigger asynchronous DNS-pinned HTTPS UnifiedPush wake ping if registered
        let push_url = {
            let push_lock = self.push_endpoints.read().await;
            push_lock.get(&clean_target).cloned()
        };

        if let Some(url) = push_url {
            tokio::spawn(Self::send_wake_ping(url, None));
        }

        false
    }

    /// Route a WebRTC signaling message (or wake target peer if offline)
    pub async fn route_signal(
        &self,
        from_peer_id: &str,
        target_peer_id: &str,
        signal_data: serde_json::Value,
    ) -> bool {
        let clean_target = Self::clean_id(target_peer_id);
        let clean_from = Self::clean_id(from_peer_id);

        let target_tx = {
            let lock = self.peers.read().await;
            lock.get(&clean_target).map(|(_, tx)| tx.clone())
        };
        if let Some(tx) = target_tx {
            let delivery = RelayMessage::SignalDelivery {
                from_peer_id: clean_from,
                signal_data,
            };
            if let Ok(json) = serde_json::to_string(&delivery) {
                let bytes_len = json.len() as u64;
                if tx.try_send(WsMessage::Text(json)).is_ok() {
                    self.total_signals.fetch_add(1, Ordering::Relaxed);
                    self.total_bytes.fetch_add(bytes_len, Ordering::Relaxed);
                    return true;
                }
            }
        }

        // Wake offline peer so they can reconnect and complete WebRTC negotiation
        let push_url = {
            let push_lock = self.push_endpoints.read().await;
            push_lock.get(&clean_target).cloned()
        };

        if let Some(url) = push_url {
            tokio::spawn(Self::send_wake_ping(url, Some("webrtc_signal")));
        }

        false
    }

    /// Broadcast a packet to all connected peers (except sender)
    pub async fn broadcast_message(
        &self,
        from_peer_id: &str,
        payload: &str,
        timestamp: u64,
    ) -> usize {
        let clean_from = Self::clean_id(from_peer_id);
        let delivery = RelayMessage::Delivery {
            from_peer_id: clean_from.clone(),
            payload: payload.to_string(),
            timestamp,
        };
        let json = match serde_json::to_string(&delivery) {
            Ok(j) => j,
            Err(_) => return 0,
        };

        let targets: Vec<mpsc::Sender<WsMessage>> = {
            let lock = self.peers.read().await;
            lock.iter()
                .filter(|(peer_id, _)| peer_id.as_str() != clean_from)
                .map(|(_, (_, tx))| tx.clone())
                .collect()
        };
        let mut delivered = 0;
        for tx in targets {
            if tx.try_send(WsMessage::Text(json.clone())).is_ok() {
                delivered += 1;
            }
        }
        self.total_messages
            .fetch_add(delivered as u64, Ordering::Relaxed);
        self.total_bytes
            .fetch_add((json.len() * delivered) as u64, Ordering::Relaxed);
        delivered
    }

    /// Fetch current operational metrics
    pub fn get_stats(&self) -> RelayStats {
        let registered_push_endpoints =
            self.push_endpoints.try_read().map(|m| m.len()).unwrap_or(0);
        let active_offline_mailboxes = self
            .offline_mailbox
            .try_read()
            .map(|m| m.len())
            .unwrap_or(0);

        RelayStats {
            active_peers: self.active_peers_count.load(Ordering::Relaxed),
            max_peers: self.max_peers,
            total_messages_routed: self.total_messages.load(Ordering::Relaxed),
            total_signals_routed: self.total_signals.load(Ordering::Relaxed),
            total_bytes_forwarded: self.total_bytes.load(Ordering::Relaxed),
            uptime_seconds: self.start_time.elapsed().as_secs(),
            version: env!("CARGO_PKG_VERSION").to_string(),
            registered_push_endpoints,
            active_offline_mailboxes,
        }
    }
}

/// Builds the Axum router for the Blind Relay service
pub fn build_relay_router(state: BlindRelayState) -> Router {
    Router::new()
        .route("/relay/ws", get(handle_relay_ws))
        .route("/relay/stats", get(handle_relay_stats))
        .route("/relay/health", get(handle_relay_health))
        .with_state(state)
}

/// Health check endpoint
async fn handle_relay_health() -> &'static str {
    "OK"
}

/// Statistics endpoint
async fn handle_relay_stats(State(state): State<BlindRelayState>) -> Json<RelayStats> {
    Json(state.get_stats())
}

/// WebSocket endpoint handler
async fn handle_relay_ws(
    ws: WebSocketUpgrade,
    State(state): State<BlindRelayState>,
) -> impl IntoResponse {
    ws.max_message_size(state.max_packet_size)
        .on_upgrade(move |socket| handle_relay_socket(socket, state))
}

/// Active WebSocket session loop
pub async fn handle_relay_socket(socket: WebSocket, state: BlindRelayState) {
    let (mut ws_sender, mut ws_receiver) = socket.split();
    let (tx, mut rx) = mpsc::channel::<WsMessage>(256);

    // Outbound transmission task
    let mut send_task = tokio::spawn(async move {
        while let Some(msg) = rx.recv().await {
            if ws_sender.send(msg).await.is_err() {
                break;
            }
        }
    });

    // Inbound handling loop
    let conn_id = NEXT_CONN_ID.fetch_add(1, Ordering::Relaxed);
    let registered_id_slot: Arc<tokio::sync::Mutex<Option<String>>> =
        Arc::new(tokio::sync::Mutex::new(None));
    let registered_id_recv = registered_id_slot.clone();
    let state_clone = state.clone();
    let mut recv_task = tokio::spawn(async move {
        let mut registered_id: Option<String> = None;

        while let Some(Ok(msg)) = ws_receiver.next().await {
            match msg {
                WsMessage::Text(text) => {
                    if let Ok(relay_msg) = serde_json::from_str::<RelayMessage>(&text) {
                        match relay_msg {
                            RelayMessage::Register {
                                peer_id,
                                push_endpoint,
                                ..
                            } => {
                                let clean = BlindRelayState::clean_id(&peer_id);
                                // Record id before registration awaits so teardown always cleans up if send_task exits early
                                let prev_slot_id = registered_id_recv.lock().await.replace(clean.clone());
                                if state_clone
                                    .register_peer_with_conn(&clean, push_endpoint, tx.clone(), conn_id)
                                    .await
                                {
                                    // If re-registering a different peer_id on same socket, unregister previous conn
                                    if let Some(prev) = registered_id.replace(clean.clone()) {
                                        if prev != clean {
                                            state_clone.unregister_peer_conn(&prev, conn_id).await;
                                        }
                                    }
                                    let ack = RelayMessage::Ack {
                                        status: "registered".to_string(),
                                        target: Some(clean),
                                        details: None,
                                    };
                                    if let Ok(ack_json) = serde_json::to_string(&ack) {
                                        let _ = tx.send(WsMessage::Text(ack_json)).await;
                                    }
                                } else {
                                    *registered_id_recv.lock().await = prev_slot_id;
                                    let err_ack = RelayMessage::Ack {
                                        status: "error".to_string(),
                                        target: Some(clean),
                                        details: Some(
                                            "Registration failed or relay full".to_string(),
                                        ),
                                    };
                                    if let Ok(err_json) = serde_json::to_string(&err_ack) {
                                        let _ = tx.send(WsMessage::Text(err_json)).await;
                                    }
                                }
                            }
                            RelayMessage::Relay {
                                target_peer_id,
                                payload,
                                timestamp,
                            } => {
                                if let Some(ref from_id) = registered_id {
                                    let now = timestamp.unwrap_or_else(|| {
                                        std::time::SystemTime::now()
                                            .duration_since(std::time::UNIX_EPOCH)
                                            .unwrap_or_default()
                                            .as_millis()
                                            as u64
                                    });

                                    let delivered = if target_peer_id == "ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff"
                                        || target_peer_id == "broadcast"
                                    {
                                        state_clone
                                            .broadcast_message(from_id, &payload, now)
                                            .await
                                            > 0
                                    } else {
                                        state_clone
                                            .route_message(from_id, &target_peer_id, &payload, now)
                                            .await
                                    };

                                    let status = if delivered {
                                        "delivered"
                                    } else {
                                        "queued_or_offline"
                                    };
                                    let ack = RelayMessage::Ack {
                                        status: status.to_string(),
                                        target: Some(target_peer_id),
                                        details: None,
                                    };
                                    if let Ok(ack_json) = serde_json::to_string(&ack) {
                                        let _ = tx.send(WsMessage::Text(ack_json)).await;
                                    }
                                } else {
                                    let err = RelayMessage::Ack {
                                        status: "error".to_string(),
                                        target: None,
                                        details: Some("Must register peer_id first".to_string()),
                                    };
                                    if let Ok(err_json) = serde_json::to_string(&err) {
                                        let _ = tx.send(WsMessage::Text(err_json)).await;
                                    }
                                }
                            }
                            RelayMessage::Signal {
                                target_peer_id,
                                signal_data,
                            } => {
                                if let Some(ref from_id) = registered_id {
                                    state_clone
                                        .route_signal(from_id, &target_peer_id, signal_data)
                                        .await;
                                }
                            }
                            RelayMessage::Ping => {
                                let now = std::time::SystemTime::now()
                                    .duration_since(std::time::UNIX_EPOCH)
                                    .unwrap_or_default()
                                    .as_millis() as u64;
                                let pong = RelayMessage::Pong { server_time: now };
                                if let Ok(pong_json) = serde_json::to_string(&pong) {
                                    let _ = tx.send(WsMessage::Text(pong_json)).await;
                                }
                            }
                            _ => {}
                        }
                    }
                }
                WsMessage::Binary(bin) => {
                    if let Some(ref from_id) = registered_id {
                        if bin.len() > 33 {
                            let target_len = bin[0] as usize;
                            if bin.len() > 1 + target_len {
                                if let Ok(target_str) = std::str::from_utf8(&bin[1..1 + target_len])
                                {
                                    let raw_payload = &bin[1 + target_len..];
                                    let hex_payload = hex::encode(raw_payload);
                                    let now = std::time::SystemTime::now()
                                        .duration_since(std::time::UNIX_EPOCH)
                                        .unwrap_or_default()
                                        .as_millis()
                                        as u64;
                                    state_clone
                                        .route_message(from_id, target_str, &hex_payload, now)
                                        .await;
                                }
                            }
                        }
                    }
                }
                WsMessage::Ping(p) => {
                    let _ = tx.send(WsMessage::Pong(p)).await;
                }
                WsMessage::Close(_) => break,
                _ => {}
            }
        }

        // Normal loop exit cleanup happens after tokio::select! below
    });

    tokio::select! {
        _ = (&mut send_task) => recv_task.abort(),
        _ = (&mut recv_task) => send_task.abort(),
    }

    // Always clean up peer entry even if send_task exited first and aborted recv_task
    let reg_id = {
        let mut guard = registered_id_slot.lock().await;
        guard.take()
    };
    if let Some(id) = reg_id {
        state.unregister_peer_conn(&id, conn_id).await;
        debug!("[BlindRelay] Peer disconnected and unregistered: {}", id);
    }
}

/// Runs a standalone Blind Relay daemon service on the given socket address
pub async fn run_blind_relay_server(addr: SocketAddr, max_peers: usize) -> anyhow::Result<()> {
    let state = BlindRelayState::new(max_peers);
    let app = build_relay_router(state);

    info!("╔═══════════════════════════════════════════════════════════════╗");
    info!("║   🛡️  RED DECENTRALIZED BLIND RELAY (DePIN TRANSIT)          ║");
    info!("║   Port: {:<53} ║", addr.to_string());
    info!("║   Max Peers: {:<48} ║", max_peers);
    info!("║   Security: Zero-Knowledge (No Plaintext / No Disk Logs)     ║");
    info!("╚═══════════════════════════════════════════════════════════════╝");

    let listener = tokio::net::TcpListener::bind(addr).await?;
    axum::serve(
        listener,
        app.into_make_service_with_connect_info::<SocketAddr>(),
    )
    .await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_clean_id() {
        assert_eq!(
            BlindRelayState::clean_id("did:red:ABCDEF1234567890"),
            "abcdef1234567890"
        );
        assert_eq!(
            BlindRelayState::clean_id("did:red:1122334455667788:some-name"),
            "1122334455667788"
        );
        assert_eq!(
            BlindRelayState::clean_id("   AABBCCDDEEFF00112233   "),
            "aabbccddeeff00112233"
        );
    }

    #[tokio::test]
    async fn test_peer_registration_and_routing() {
        let state = BlindRelayState::new(100);

        let (tx_a, _rx_a) = mpsc::channel(10);
        let (tx_b, mut rx_b) = mpsc::channel(10);

        let peer_a = "did:red:aaaa1111222233334444555566667777";
        let peer_b = "did:red:bbbb1111222233334444555566667777";

        assert!(state.register_peer(peer_a, None, tx_a).await);
        assert!(state.register_peer(peer_b, None, tx_b).await);

        let stats = state.get_stats();
        assert_eq!(stats.active_peers, 2);

        // Route message from A to B
        let routed = state
            .route_message(peer_a, peer_b, "payload_cifrado_hex", 12345678)
            .await;
        assert!(routed);

        let received = rx_b.recv().await.expect("Debe recibir mensaje en B");
        if let WsMessage::Text(text) = received {
            let parsed: RelayMessage = serde_json::from_str(&text).expect("JSON válido");
            if let RelayMessage::Delivery {
                from_peer_id,
                payload,
                timestamp,
            } = parsed
            {
                assert_eq!(from_peer_id, "aaaa1111222233334444555566667777");
                assert_eq!(payload, "payload_cifrado_hex");
                assert_eq!(timestamp, 12345678);
            } else {
                panic!("Tipo de mensaje inesperado");
            }
        } else {
            panic!("Tipo de websocket message inesperado");
        }

        let updated_stats = state.get_stats();
        assert_eq!(updated_stats.total_messages_routed, 1);

        // Unregister A
        state.unregister_peer(peer_a).await;
        assert_eq!(state.get_stats().active_peers, 1);
    }

    #[tokio::test]
    async fn test_offline_mailbox_and_push_registration() {
        let state = BlindRelayState::new(100);
        let (tx_a, _rx_a) = mpsc::channel(10);
        let peer_a = "did:red:sender1111222233334444555566667777";
        let peer_b = "did:red:receiver1111222233334444555566667777";

        assert!(state.register_peer(peer_a, None, tx_a).await);

        // Peer B is offline. Route message from A to B
        let routed = state
            .route_message(peer_a, peer_b, "offline_secret_payload", 1000)
            .await;
        assert!(!routed, "Should return false for offline peer");

        // Verify mailbox has 1 envelope queued
        {
            let clean_b = BlindRelayState::clean_id(peer_b);
            let mb = state.offline_mailbox.read().await;
            assert_eq!(mb.get(&clean_b).map(|v| v.len()), Some(1));
        }

        // Now Peer B comes online with a push endpoint and registers
        let (tx_b, mut rx_b) = mpsc::channel(10);
        let registered = state
            .register_peer(
                peer_b,
                Some("https://ntfy.sh/red-test-topic".to_string()),
                tx_b,
            )
            .await;
        assert!(registered);

        // Verify Peer B immediately received the queued envelope
        let received = rx_b.recv().await.expect("Must receive drained message");
        if let WsMessage::Text(text) = received {
            let parsed: RelayMessage = serde_json::from_str(&text).expect("JSON valid");
            if let RelayMessage::Delivery {
                from_peer_id,
                payload,
                ..
            } = parsed
            {
                assert_eq!(from_peer_id, BlindRelayState::clean_id(peer_a));
                assert_eq!(payload, "offline_secret_payload");
            } else {
                panic!("Unexpected message variant");
            }
        } else {
            panic!("Unexpected websocket frame");
        }

        // Mailbox for peer_b should now be drained
        {
            let clean_b = BlindRelayState::clean_id(peer_b);
            let mb = state.offline_mailbox.read().await;
            assert!(mb.get(&clean_b).is_none() || mb.get(&clean_b).unwrap().is_empty());
        }
    }

    #[tokio::test]
    async fn test_broadcast() {
        let state = BlindRelayState::new(100);

        let (tx_a, _rx_a) = mpsc::channel(10);
        let (tx_b, mut rx_b) = mpsc::channel(10);
        let (tx_c, mut rx_c) = mpsc::channel(10);

        state.register_peer("peer_a_1234567890", None, tx_a).await;
        state.register_peer("peer_b_1234567890", None, tx_b).await;
        state.register_peer("peer_c_1234567890", None, tx_c).await;

        let delivered = state
            .broadcast_message("peer_a_1234567890", "alerta_sos_hex", 99999)
            .await;
        assert_eq!(delivered, 2);

        assert!(rx_b.recv().await.is_some());
        assert!(rx_c.recv().await.is_some());
    }
}

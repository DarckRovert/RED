#![allow(dead_code, unused_imports)]
//! HTTP REST API for the RED node.
//!
//! Exposes all node functionality over HTTP on port 7333.
//! Includes an SSE endpoint for real-time message delivery.

use axum::{
    extract::{
        ws::{Message as WsMessage, WebSocket, WebSocketUpgrade},
        Path, Query, State,
    },
    http::{header, HeaderValue, StatusCode},
    response::{
        sse::{Event, KeepAlive},
        IntoResponse, Response, Sse,
    },
    routing::{delete, get, post, put},
    Json, Router,
};
use futures::{stream::Stream, SinkExt, StreamExt};
use serde::{Deserialize, Serialize};
use std::{convert::Infallible, sync::Arc, sync::OnceLock, time::Duration};
use subtle::ConstantTimeEq;
use tokio::sync::{broadcast, Mutex};
use tower_http::{
    cors::{AllowOrigin, CorsLayer},
    set_header::SetResponseHeaderLayer,
    trace::TraceLayer,
};

use red_core::identity::IdentityHash;
use red_core::network::Node;
use red_core::protocol::{Message, MessageType};

pub type AsyncState = Arc<Mutex<Option<ApiState>>>;

/// Helper para limpiar el Identity Hash escaneado (QR)
/// Helper para limpiar el Identity Hash escaneado (QR)
/// y quitar los prefijos "did:red:" o espacios invisibles.
/// Ahora soporta resolución de Short IDs (8-16 chars) buscando en la tabla de peers.
fn parse_identity_hash(raw: &str) -> std::result::Result<IdentityHash, String> {
    let mut clean = raw.trim();
    if clean.starts_with("did:red:") {
        clean = &clean[8..];
    } else if clean.starts_with("red:") {
        clean = &clean[4..];
    }

    let parts: Vec<&str> = clean.split(':').collect();
    let hash_part = parts[0].trim();

    if hash_part.len() == 64 {
        if let Ok(h) = IdentityHash::from_hex(hash_part) {
            return Ok(h);
        }
    }

    if hash_part.len() < 64 && hash_part.len() >= 8 {
        return Err(format!("SHORT_ID:{}", hash_part));
    }

    IdentityHash::from_hex(hash_part)
        .map_err(|_| "Formato HEX inválido o longitud incorrecta".to_string())
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RustLogEntry {
    pub timestamp: i64,
    pub level: String,
    pub target: String,
    pub message: String,
}

static GLOBAL_BOOT_LOGS: std::sync::OnceLock<
    Arc<std::sync::RwLock<std::collections::VecDeque<RustLogEntry>>>,
> = std::sync::OnceLock::new();

pub fn get_or_init_global_logs() -> Arc<std::sync::RwLock<std::collections::VecDeque<RustLogEntry>>>
{
    GLOBAL_BOOT_LOGS
        .get_or_init(|| {
            let mut initial = std::collections::VecDeque::new();
            let now = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap_or_default()
                .as_millis() as i64;
            initial.push_back(RustLogEntry {
                timestamp: now,
                level: "INFO".to_string(),
                target: "red_mobile::core".to_string(),
                message: format!(
                    "Motor Nativo RED Rust v{} inicializado en puerto 7333",
                    env!("CARGO_PKG_VERSION")
                ),
            });
            Arc::new(std::sync::RwLock::new(initial))
        })
        .clone()
}

pub fn record_log_sync(level: &str, target: &str, message: &str) {
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as i64;
    let entry = RustLogEntry {
        timestamp: now,
        level: level.to_string(),
        target: target.to_string(),
        message: message.to_string(),
    };
    let global_logs = get_or_init_global_logs();
    if let Ok(mut lock) = global_logs.write() {
        if lock.len() >= 400 {
            lock.pop_front();
        }
        lock.push_back(entry);
    };
}

/// Shared state passed to every handler
#[derive(Clone)]
pub struct ApiState {
    pub node: Arc<Mutex<Node>>,
    pub msg_tx: broadcast::Sender<Message>,
    pub chain: Arc<red_blockchain::chain::Chain>,
    pub consensus: Arc<red_blockchain::consensus::Consensus>,
    pub api_key: [u8; 32],
    pub sos_store: crate::sos::SosStore,
    pub channel_store: crate::channels::ChannelStore,
    pub voice_store: crate::voice::VoiceStore,
    pub weather_store: crate::weather::WeatherStore,
    pub discovery_engine: crate::discovery::DiscoveryEngine,
    pub battery_optimizer: crate::battery::BatteryOptimizer,
    pub ephemeral_purge: crate::ephemeral::EphemeralPurgeEngine,
    pub ai_copilot: Arc<crate::ai_copilot::AICopilotEngine>,
    pub ai_summarizer: Arc<crate::ai_summarizer::AISummarizerEngine>,
    pub ai_translator: Arc<crate::ai_translator::AITranslatorEngine>,
    pub amber_store: crate::amber::AmberStore,
    pub guardian_engine: Arc<crate::guardian::GuardianEngine>,
    pub logs: Arc<std::sync::RwLock<std::collections::VecDeque<RustLogEntry>>>,
}


macro_rules! async_wrap_get {
    ($fn_name:ident, $inner:ident) => {
        pub(super) async fn $fn_name(State(state): State<AsyncState>) -> impl IntoResponse {
            let ready_opt = { state.lock().await.clone() };
            match ready_opt {
                Some(ready) => $inner(State(ready.clone())).await.into_response(),
                None => (StatusCode::SERVICE_UNAVAILABLE,
                    Json(serde_json::json!({"error": "Node still initializing (PoW in progress)"}))).into_response(),
            }
        }
    };
}

macro_rules! async_wrap_post {
    ($fn_name:ident, $inner:ident, $req_type:ty) => {
        pub(super) async fn $fn_name(State(state): State<AsyncState>, Json(req): Json<$req_type>) -> impl IntoResponse {
            let ready_opt = { state.lock().await.clone() };
            match ready_opt {
                Some(ready) => $inner(State(ready.clone()), Json(req)).await.into_response(),
                None => (StatusCode::SERVICE_UNAVAILABLE,
                    Json(serde_json::json!({"error": "Node still initializing (PoW in progress)"}))).into_response(),
            }
        }
    };
}

mod types;
mod core_handlers;
mod async_wrappers;
mod business_ai;
mod tactical;

pub use types::*;
use core_handlers::*;
use async_wrappers::*;
use business_ai::*;
use tactical::*;

// ── Async Handlers (Phase 2 & Phase 18 Mesh Transports) ──────────────────────────

// ─── Signaling WS Channel ────────────────────────────────────────────────────────
fn signaling_channel() -> broadcast::Sender<String> {
    static CHANNEL: OnceLock<broadcast::Sender<String>> = OnceLock::new();
    CHANNEL
        .get_or_init(|| {
            let (tx, _) = broadcast::channel(100);
            tx
        })
        .clone()
}

// ─── Router ───────────────────────────────────────────────────────────────────

pub fn build_router(state: ApiState) -> Router {
    let origins = [
        HeaderValue::from_static("http://localhost"),
        HeaderValue::from_static("http://127.0.0.1"),
    ];

    let cors = CorsLayer::new()
        .allow_origin(AllowOrigin::list(origins))
        .allow_methods(tower_http::cors::Any)
        .allow_headers(tower_http::cors::Any);

    let auth_layer = axum::middleware::from_fn_with_state(state.clone(), validate_auth);

    Router::new()
        .route("/api/status", get(handle_status))
        .route("/api/identity", get(handle_identity))
        .route("/api/identity/export", get(handle_identity_export))
        .route("/api/messages/send", post(handle_send_message))
        // ... (resto de rutas seguras)
        .route("/api/mesh/receive", post(handle_mesh_receive))
        .route("/api/network/outbound", get(handle_outbound_sse))
        .route("/api/conversations", get(handle_list_conversations))
        .route("/api/conversations/:id/messages", get(handle_get_messages))
        .route(
            "/api/contacts",
            get(handle_list_contacts).post(handle_add_contact),
        )
        .route("/api/contacts/:hash", delete(handle_delete_contact))
        .route(
            "/api/groups",
            get(handle_list_groups).post(handle_create_group),
        )
        .route("/api/groups/:id/send", post(handle_send_group_message))
        .route("/api/groups/:id/members", post(handle_add_group_member))
        .route(
            "/api/groups/:id/members/:hash",
            delete(handle_remove_group_member),
        )
        .route(
            "/api/groups/:id/members/:hash/role",
            put(handle_set_group_member_role),
        )
        .route(
            "/api/groups/:id/members/:hash/mute",
            put(handle_mute_group_member),
        )
        .route("/api/groups/:id/broadcast", put(handle_set_group_broadcast))
        .route(
            "/api/groups/history/request",
            post(handle_group_history_request),
        )
        .route("/api/peers", get(handle_get_peers))
        .route("/api/network/connect", post(handle_connect_peer))
        .route(
            "/api/network/blackout",
            get(handle_get_blackout).post(handle_set_blackout),
        )
        .route("/api/network/rf_metrics", get(handle_get_rf_metrics))
        .route("/api/network/rf/channel_hop", post(handle_channel_hop))
        .route("/api/network/rf/fec", post(handle_set_fec))
        .route("/api/system/health", get(handle_system_health))
        .route(
            "/api/triage/reports",
            get(handle_get_triage_reports).post(handle_create_triage_report),
        )
        .route(
            "/api/triage/reports/:id",
            delete(handle_delete_triage_report),
        )
        .route(
            "/api/beacon/sos",
            get(handle_get_emergency_beacons).post(handle_broadcast_emergency_beacon),
        )
        .route(
            "/api/beacon/sos/cancel",
            post(handle_cancel_emergency_beacon),
        )
        .route(
            "/api/beacon/soundmesh/inject",
            post(handle_inject_soundmesh),
        )
        .route(
            "/api/stego/vault",
            get(handle_get_stego_vault).post(handle_save_stego_vault),
        )
        .route("/api/stego/vault/:id", delete(handle_delete_stego_vault))
        .route(
            "/api/stego/capsules",
            get(handle_get_stego_vault).post(handle_save_stego_vault),
        )
        .route("/api/stego/capsules/:id", delete(handle_delete_stego_vault))
        .route(
            "/api/settings/dms",
            get(handle_get_dms_config).post(handle_save_dms_config),
        )
        .route("/api/settings/dms/ping", post(handle_ping_dms))
        .route("/api/settings/dms/panic_wipe", post(handle_panic_wipe))
        .route("/api/proximity", get(handle_get_proximity_nodes))
        .route("/api/proximity/ping", post(handle_ping_proximity))
        .route("/api/proximity/shake_pair", post(handle_shake_pair))
        .route(
            "/api/voice/bursts",
            get(handle_get_voice_bursts).post(handle_send_voice_burst),
        )
        .route("/api/voice/bursts/:id", delete(handle_delete_voice_burst))
        .route("/api/network/ip", get(handle_get_network_ip))
        .route("/api/dns/query", post(handle_dns_query))
        .route("/api/network/vault", get(handle_get_vault))
        .route("/api/crypto/renegotiate", post(handle_renegotiate_crypto))
        .route("/api/blockchain/blocks", get(handle_get_blocks))
        .route("/api/blockchain/validators", get(handle_get_validators))
        .route("/api/blockchain/consensus", get(handle_get_consensus))
        .route("/api/blockchain/stake", post(handle_stake))
        // --- Sovereign P2P Payments & Vouchers (v32.0) ---
        .route("/api/p2p/wallet", get(handle_get_p2p_wallet))
        .route("/api/p2p/voucher", post(handle_create_p2p_voucher))
        .route("/api/p2p/redeem", post(handle_redeem_p2p_voucher))
        .route("/api/chunker/split", post(handle_chunker_split))
        // --- Social Network ---
        .route("/api/social/feed", get(handle_social_feed))
        .route("/api/social/post", post(handle_social_post))
        .route(
            "/api/social/posts",
            get(handle_social_feed).post(handle_social_post),
        )
        .route("/api/social/posts/:id", delete(handle_social_post_delete))
        .route("/api/social/react", post(handle_social_react))
        .route("/api/social/follow", post(handle_social_follow))
        .route("/api/social/unfollow", post(handle_social_unfollow))
        .route("/api/social/following", get(handle_social_following))
        .route("/api/profile", axum::routing::put(handle_update_profile))
        .route("/api/settings/burner", post(handle_set_burner_mode))
        .route("/api/settings/lora", post(handle_set_lora_config))
        .route(
            "/api/conversations/:id/read",
            post(handle_mark_conversation_read),
        )
        // A2: Delete individual message
        .route(
            "/api/conversations/:id/messages/:msg_id",
            axum::routing::delete(handle_delete_message),
        )
        // A3: Edit individual message
        .route(
            "/api/conversations/:id/messages/:msg_id",
            axum::routing::patch(handle_edit_message),
        )
        .route(
            "/api/conversations/:id/clear",
            axum::routing::delete(handle_clear_conversation),
        )
        // SOS
        .route("/api/sos/broadcast", post(handle_emit_sos))
        .route("/api/sos/resolve/:id", post(handle_resolve_sos))
        .route("/api/sos/active", get(handle_get_active_sos))
        // Channels
        .route("/api/channels/messages", get(handle_get_channel_messages))
        .route("/api/channels/post", post(handle_post_channel_message))
        // Voice & Weather
        .route("/api/voice/send", post(handle_send_voice_burst))
        .route("/api/weather/report", post(handle_post_weather_report))
        .route("/api/weather/reports", get(handle_get_weather_reports))
        // Discovery & Battery & Ephemeral
        .route("/api/discovery/proximity", get(handle_get_proximity_nodes))
        .route("/api/discovery/wave", post(handle_trigger_wave))
        .route(
            "/api/discovery/config",
            get(handle_get_discovery_config).post(handle_set_discovery_config),
        )
        .route("/api/discovery/digest", get(handle_get_discovery_digest))
        .route("/api/battery/status", get(handle_get_battery_status))
        .route(
            "/api/battery/optimize",
            post(handle_update_battery_optimize),
        )
        .route("/api/ephemeral/set_timer", post(handle_set_ephemeral_timer))
        .route("/api/sanitizer/clean", post(handle_clean_image_exif))
        // AI Copilot / Summarizer / Translator
        .route("/api/ai/copilot", post(handle_ai_copilot_query))
        .route("/api/ai/summarize", post(handle_ai_summarize_channel))
        .route("/api/ai/translate", post(handle_ai_translate_text))
        // AMBER & Guardian
        .route("/api/amber/alert", post(handle_create_amber_alert))
        .route("/api/amber/alerts", get(handle_list_amber_alerts))
        .route("/api/amber/alerts/:id", get(handle_get_amber_alert))
        .route(
            "/api/amber/alerts/:id/resolve",
            post(handle_resolve_amber_alert),
        )
        .route(
            "/api/amber/alerts/:id/sighting",
            post(handle_report_sighting),
        )
        .route("/api/guardian/status", get(handle_guardian_status))
        .route("/api/guardian/report", post(handle_report_content))
        .route("/api/logs", get(handle_get_logs))
        .route("/api/events", get(handle_sse))
        .route("/local-signal", get(handle_local_signal))
        // P5 FIX: El orden de capas en Axum es outer-last (la última capa aplicada
        // se ejecuta PRIMERO en cada request). Por tanto CORS debe estar DESPUÉS de
        // auth en el código para que se aplique ANTES en la pipeline — así los preflight
        // OPTIONS nunca son rechazados por el middleware de autenticación.
        .layer(auth_layer)
        .layer(cors) // ← CORS ejecuta antes que auth (outer layer)
        .layer(TraceLayer::new_for_http())
        .layer(SetResponseHeaderLayer::if_not_present(
            header::X_CONTENT_TYPE_OPTIONS,
            HeaderValue::from_static("nosniff"),
        ))
        .layer(SetResponseHeaderLayer::if_not_present(
            header::X_FRAME_OPTIONS,
            HeaderValue::from_static("DENY"),
        ))
        .with_state(state)
}


// ─── Async Router (Allows booting API before Node is ready) ───────────────────
//
// Uses a dynamic fallback that proxies ALL routes to the full build_router() once
// the ApiState transitions from None → Some(ready) after PoW completes.
// Previously the fallback was a static 503, which meant /api/contacts and ALL
// other endpoints were permanently unreachable on mobile (BUG ROOT CAUSE).

pub fn build_router_async(state: AsyncState, _msg_tx: broadcast::Sender<Message>) -> Router {
    let origins = [
        HeaderValue::from_static("http://localhost"),
        HeaderValue::from_static("http://127.0.0.1"),
        HeaderValue::from_static("http://localhost:7333"),
        HeaderValue::from_static("http://127.0.0.1:7333"),
        HeaderValue::from_static("http://localhost:3000"),
        HeaderValue::from_static("http://127.0.0.1:3000"),
        HeaderValue::from_static("capacitor://localhost"),
        HeaderValue::from_static("ionic://localhost"),
        HeaderValue::from_static("https://localhost"),
    ];

    let cors = CorsLayer::new()
        .allow_origin(AllowOrigin::list(origins))
        .allow_methods(tower_http::cors::Any)
        .allow_headers(tower_http::cors::Any);

    // 3. Global Security Middleware (X-API-Key Zero-Trust)
    let auth_layer = axum::middleware::from_fn_with_state(state.clone(), validate_auth_async);

    Router::new()
        // Early-boot routes — respond even with None state
        .route("/api/status", get(handle_status_async))
        .route("/api/identity", get(handle_identity_async))
        .route("/api/events", get(handle_sse_async))
        .route("/api/logs", get(handle_logs_async))
        .route("/api/network/outbound", get(handle_outbound_sse_async))
        .route("/api/dns/query", post(handle_dns_query))
        .route("/local-signal", get(handle_local_signal))
        .route(
            "/api/ai/status",
            get(handle_ai_status_public).post(handle_ai_status_public),
        )
        .route("/api/tags", get(handle_ollama_tags_public))
        .route("/v1/models", get(handle_openai_models_public))
        .route("/api/ai/copilot", post(handle_ai_copilot_query_async))
        .route("/api/generate", post(handle_ollama_generate_async))
        .route(
            "/v1/chat/completions",
            post(handle_openai_chat_completions_async),
        )
        // All other routes: 503 if not ready, delegate to full router if ready
        .route(
            "/api/contacts",
            get(handle_contacts_get_async).post(handle_contacts_post_async),
        )
        .route("/api/contacts/:hash", delete(handle_contacts_delete_async))
        .route("/api/conversations", get(handle_conversations_get_async))
        .route(
            "/api/conversations/:id/messages",
            get(handle_get_messages_async),
        )
        .route("/api/messages/send", post(handle_send_message_async))
        .route("/api/mesh/receive", post(handle_mesh_receive_async))
        .route(
            "/api/groups",
            get(handle_groups_get_async).post(handle_groups_post_async),
        )
        .route("/api/groups/:id/send", post(handle_groups_send_async))
        .route("/api/peers", get(handle_peers_get_async))
        .route(
            "/api/network/blackout",
            get(handle_get_blackout_async).post(handle_set_blackout_async),
        )
        .route("/api/blackout/status", get(handle_get_blackout_async))
        .route("/api/blackout/mode", post(handle_set_blackout_async))
        .route("/api/network/rf_metrics", get(handle_get_rf_metrics_async))
        .route(
            "/api/network/rf/channel_hop",
            post(handle_channel_hop_async),
        )
        .route("/api/network/rf/fec", post(handle_set_fec_async))
        .route("/api/system/health", get(handle_system_health_async))
        .route(
            "/api/triage/reports",
            get(handle_get_triage_reports_async).post(handle_create_triage_report_async),
        )
        .route(
            "/api/triage/reports/:id",
            delete(handle_delete_triage_report_async),
        )
        .route(
            "/api/beacon/sos",
            get(handle_get_emergency_beacons_async).post(handle_broadcast_emergency_beacon_async),
        )
        .route(
            "/api/beacon/sos/cancel",
            post(handle_cancel_emergency_beacon_async),
        )
        .route(
            "/api/emergency/beacons",
            get(handle_get_emergency_beacons_async).post(handle_broadcast_emergency_beacon_async),
        )
        .route(
            "/api/emergency/beacons/:id/cancel",
            post(handle_cancel_emergency_beacon_async),
        )
        .route(
            "/api/beacon/soundmesh/inject",
            post(handle_inject_soundmesh_async),
        )
        .route(
            "/api/stego/vault",
            get(handle_get_stego_vault_async).post(handle_save_stego_vault_async),
        )
        .route(
            "/api/stego/vault/:id",
            delete(handle_delete_stego_vault_async),
        )
        .route(
            "/api/stego/capsules",
            get(handle_get_stego_vault_async).post(handle_save_stego_vault_async),
        )
        .route(
            "/api/stego/capsules/:id",
            delete(handle_delete_stego_vault_async),
        )
        .route(
            "/api/settings/dms",
            get(handle_get_dms_config_async).post(handle_save_dms_config_async),
        )
        .route("/api/settings/dms/ping", post(handle_ping_dms_async))
        .route(
            "/api/settings/dms/panic_wipe",
            post(handle_panic_wipe_async),
        )
        .route("/api/dms/ping", post(handle_ping_dms_async))
        .route("/api/dms/panic", post(handle_panic_wipe_async))
        .route("/api/proximity", get(handle_get_proximity_nodes_async))
        .route("/api/proximity/ping", post(handle_ping_proximity_async))
        .route("/api/proximity/shake_pair", post(handle_shake_pair_async))
        .route(
            "/api/voice/bursts",
            get(handle_get_voice_bursts_async).post(handle_send_voice_burst_async),
        )
        .route(
            "/api/voice/bursts/:id",
            delete(handle_delete_voice_burst_async),
        )
        .route("/api/network/vault", get(handle_vault_get_async))
        .route("/api/crypto/renegotiate", post(handle_renegotiate_async))
        .route("/api/blockchain/blocks", get(handle_blocks_get_async))
        .route(
            "/api/blockchain/validators",
            get(handle_validators_get_async),
        )
        .route("/api/blockchain/consensus", get(handle_consensus_get_async))
        .route("/api/blockchain/stake", post(handle_stake_post_async))
        // --- Sovereign P2P Payments & Vouchers (v32.0) ---
        .route("/api/p2p/wallet", get(handle_get_p2p_wallet_async))
        .route("/api/p2p/voucher", post(handle_create_p2p_voucher_async))
        .route("/api/p2p/redeem", post(handle_redeem_p2p_voucher_async))
        .route("/api/chunker/split", post(handle_chunker_split))
        .route("/api/profile", axum::routing::put(handle_profile_put_async))
        .route("/api/settings/burner", post(handle_set_burner_mode_async))
        .route("/api/settings/lora", post(handle_set_lora_async))
        .route("/api/conversations/:id/read", post(handle_mark_read_async))
        // A2: Delete individual message
        .route(
            "/api/conversations/:id/messages/:msg_id",
            axum::routing::delete(handle_delete_message_async),
        )
        // A3: Edit individual message
        .route(
            "/api/conversations/:id/messages/:msg_id",
            axum::routing::patch(handle_edit_message_async),
        )
        .route(
            "/api/conversations/:id/clear",
            axum::routing::delete(handle_clear_async),
        )
        // --- Social Network ---
        .route("/api/social/feed", get(handle_social_feed_async))
        .route("/api/social/post", post(handle_social_post_async))
        .route(
            "/api/social/posts",
            get(handle_social_feed_async).post(handle_social_post_async),
        )
        .route(
            "/api/social/posts/:id",
            delete(handle_social_post_delete_async),
        )
        .route("/api/social/react", post(handle_social_react_async))
        .route("/api/social/follow", post(handle_social_follow_async))
        .route("/api/social/unfollow", post(handle_social_unfollow_async))
        .route("/api/social/following", get(handle_social_following_async))
        .route(
            "/api/channels/messages",
            get(handle_get_channel_messages_async),
        )
        .route(
            "/api/channels/post",
            post(handle_post_channel_message_async),
        )
        // Voice & Weather
        .route("/api/voice/send", post(handle_send_voice_burst_async))
        .route(
            "/api/weather/report",
            post(handle_post_weather_report_async),
        )
        .route(
            "/api/weather/reports",
            get(handle_get_weather_reports_async),
        )
        // Discovery & Battery & Ephemeral
        .route(
            "/api/discovery/proximity",
            get(handle_get_proximity_nodes_async),
        )
        .route("/api/discovery/wave", post(handle_trigger_wave_async))
        .route(
            "/api/discovery/config",
            get(handle_get_discovery_config_async).post(handle_set_discovery_config_async),
        )
        .route(
            "/api/discovery/digest",
            get(handle_get_discovery_digest_async),
        )
        .route("/api/battery/status", get(handle_get_battery_status_async))
        .route(
            "/api/battery/optimize",
            post(handle_update_battery_optimize_async),
        )
        .route(
            "/api/ephemeral/set_timer",
            post(handle_set_ephemeral_timer_async),
        )
        .route("/api/sanitizer/clean", post(handle_clean_image_exif))
        // AI Summarizer / Translator / Embeddings (Copilot & LLM endpoints are registered above as public early-boot routes)
        .route("/api/ai/summarize", post(handle_ai_summarize_channel_async))
        .route("/api/ai/translate", post(handle_ai_translate_text_async))
        .route("/api/ai/embeddings", post(handle_extract_embeddings_async))
        // AMBER & Guardian
        .route("/api/amber/sign", post(handle_sign_amber_payload_async))
        .route("/api/amber/alert", post(handle_create_amber_alert_async))
        .route("/api/amber/alerts", get(handle_list_amber_alerts_async))
        .route("/api/amber/alerts/:id", get(handle_get_amber_alert_async))
        .route(
            "/api/amber/alerts/:id/resolve",
            post(handle_resolve_amber_alert_async),
        )
        .route(
            "/api/amber/alerts/:id/sighting",
            post(handle_report_sighting_async),
        )
        .route("/api/guardian/status", get(handle_guardian_status_async))
        .route("/api/guardian/report", post(handle_report_content_async))
        .fallback(handle_node_not_ready)
        .layer(auth_layer)
        .layer(cors)
        .layer(TraceLayer::new_for_http())
        .layer(SetResponseHeaderLayer::if_not_present(
            header::X_CONTENT_TYPE_OPTIONS,
            HeaderValue::from_static("nosniff"),
        ))
        .layer(SetResponseHeaderLayer::if_not_present(
            header::X_FRAME_OPTIONS,
            HeaderValue::from_static("DENY"),
        ))
        .with_state(state)
}

// --- Zero-Trust Authentication Middleware ---

async fn validate_auth(
    State(state): State<ApiState>,
    request: axum::http::Request<axum::body::Body>,
    next: axum::middleware::Next,
) -> Response {
    let path = request.uri().path();
    if path == "/local-signal"
        || path == "/api/status"
        || path == "/api/events"
        || path == "/api/network/outbound"
        || path == "/api/dns/query"
        || path == "/api/ai/status"
        || path == "/api/tags"
        || path == "/v1/models"
        || path == "/v1/chat/completions"
        || path == "/api/generate"
        || path == "/api/ai/copilot"
    {
        return next.run(request).await;
    }

    let headers = request.headers();
    let actual_key = headers
        .get("X-API-Key")
        .or_else(|| headers.get("X-Red-Session-Token"))
        .and_then(|h| h.to_str().ok())
        .or_else(|| {
            headers
                .get("Authorization")
                .and_then(|h| h.to_str().ok())
                .and_then(|v| v.strip_prefix("Bearer "))
        });

    let expected_key = hex::encode(state.api_key);

    if let Some(key) = actual_key {
        let key_clean = key.trim();
        if subtle::ConstantTimeEq::ct_eq(key_clean.as_bytes(), expected_key.as_bytes()).unwrap_u8()
            == 1
        {
            return next.run(request).await;
        }
    }
    (
        StatusCode::UNAUTHORIZED,
        Json(serde_json::json!({"error": "X-API-Key missing or invalid (Zero-Trust Violation)"})),
    )
        .into_response()
}

async fn validate_auth_async(
    State(state): State<AsyncState>,
    request: axum::http::Request<axum::body::Body>,
    next: axum::middleware::Next,
) -> Response {
    // Bypass auth ONLY for public boot/discovery endpoints.
    let path = request.uri().path();
    if path == "/api/status"
        || path == "/local-signal"
        || path == "/api/ai/status"
        || path == "/api/tags"
        || path == "/v1/models"
    {
        return next.run(request).await;
    }

    // Verify node is ready before letting the request proceed.
    let expected_key = {
        let s = state.lock().await;
        s.as_ref().map(|ready| hex::encode(ready.api_key))
    };

    if let Some(expected_key) = expected_key {
        let headers = request.headers();
        let header_key = headers
            .get("X-API-Key")
            .or_else(|| headers.get("X-Red-Session-Token"))
            .and_then(|h| h.to_str().ok())
            .or_else(|| {
                headers
                    .get("Authorization")
                    .and_then(|h| h.to_str().ok())
                    .and_then(|v| v.strip_prefix("Bearer "))
            });

        // Allow ?token=<hex> query param ONLY for browser EventSource SSE endpoints
        let query_token = if header_key.is_none()
            && (path == "/api/events" || path == "/api/network/outbound")
        {
            request.uri().query().and_then(|q| {
                q.split('&').find_map(|pair| {
                    let (k, v) = pair.split_once('=')?;
                    if k == "token" && !v.is_empty() {
                        Some(v)
                    } else {
                        None
                    }
                })
            })
        } else {
            None
        };

        if let Some(key) = header_key.or(query_token) {
            let key_clean = key.trim();
            if subtle::ConstantTimeEq::ct_eq(key_clean.as_bytes(), expected_key.as_bytes())
                .unwrap_u8()
                == 1
            {
                return next.run(request).await;
            }
        }
        (
            StatusCode::UNAUTHORIZED,
            Json(serde_json::json!({"error": "Unauthorized (Zero-Trust Violation)"})),
        )
            .into_response()
    } else {
        (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(serde_json::json!({"error": "Node initializing"})),
        )
            .into_response()
    }
}

// ─── Async Wrappers for all remaining endpoints ────────────────────────────────
// Each wrapper checks if State is ready and delegates to the real handler, or
// returns 503 while PoW / storage initialization is still in progress.


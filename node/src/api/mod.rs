//! HTTP REST API for the RED node.
//!
//! Exposes all node functionality over HTTP on port 7333.
//! Includes an SSE endpoint for real-time message delivery.
//! v19.0: Guardian IA + Sistema Alerta AMBER-RED integrados.

use axum::http::{header::HeaderName, HeaderValue};
use axum::{
    body::Body,
    extract::{
        ws::{Message as WsMessage, WebSocket, WebSocketUpgrade},
        Path, State,
    },
    http::{HeaderMap, StatusCode},
    response::sse::{Event, KeepAlive},
    response::{IntoResponse, Response, Sse},
    routing::{delete, get, patch, post, put},
    Json, Router,
};
use base64::Engine;
use futures::stream::Stream;
use serde::{Deserialize, Serialize};
use std::convert::Infallible;
use std::sync::{Arc, OnceLock};
use tokio::sync::{broadcast, Mutex};
use tower_http::cors::{AllowOrigin, CorsLayer};
use tower_http::trace::TraceLayer;

use red_core::identity::IdentityHash;
use red_core::network::Node;
use red_core::protocol::{ConversationId, Message, MessageType};

// v19.0 & v20.0: Guardian IA + AMBER + SOS + Channels + Chunker
use crate::amber::{
    AmberStore, CreateAmberAlertRequest, ReportSightingRequest, ResolveAmberAlertRequest,
};
use crate::channels::{ChannelStore, PostChannelMessageRequest};
use crate::chunker::{ChunkerEngine, SplitFileRequest};
use crate::guardian::{GuardianEngine, GuardianVerdict};
use crate::sos::{SosReportRequest, SosStore};

/// Shared state passed to every handler
#[derive(Clone)]
pub struct ApiState {
    pub node: Arc<Mutex<Node>>,
    pub chain: Arc<red_blockchain::chain::Chain>,
    pub consensus: Arc<red_blockchain::consensus::Consensus>,
    pub msg_tx: broadcast::Sender<Message>,
    /// Outbound mesh payloads from Rust → JS radio layer (BLE/LoRa re-radiation).
    pub outbound_tx: broadcast::Sender<Vec<u8>>,
    pub limiter: crate::rate_limit::RateLimiter,
    /// v19.0: Motor de moderación IA (Guardian)
    pub guardian: Arc<GuardianEngine>,
    /// v19.0: Almacén persistente de alertas AMBER
    pub amber_store: Arc<AmberStore>,
    /// v20.0: Balizas de socorro SOS
    pub sos_store: Arc<SosStore>,
    /// v20.0: Canales públicos de difusión local
    pub channel_store: Arc<ChannelStore>,
    /// v20.0: Fragmentación de archivos Torrent-mesh
    pub chunker: Arc<ChunkerEngine>,
    /// v21.0: Walkie-Talkie Push-To-Talk
    pub voice_store: Arc<crate::voice::VoiceStore>,
    /// v21.0: Alertas climáticas & barómetro
    pub weather_store: Arc<crate::weather::WeatherStore>,
    /// v22.0: Descubrimiento de proximidad zero-touch
    pub discovery: Arc<crate::discovery::DiscoveryEngine>,
    /// v22.0: Temporizadores de autodestrucción efímeros
    pub ephemeral: Arc<crate::ephemeral::EphemeralPurgeEngine>,
    /// v22.0: Optimizador de batería Eco-Mesh
    pub battery: Arc<crate::battery::BatteryOptimizer>,
    /// v24.0: Copiloto IA de Emergencia
    pub ai_copilot: Arc<crate::ai_copilot::AICopilotEngine>,
    /// v24.0: Resumidor Inteligente de Canales Mesh
    pub ai_summarizer: Arc<crate::ai_summarizer::AISummarizerEngine>,
    /// v24.0: Traductor P2P Multilingüe
    pub ai_translator: Arc<crate::ai_translator::AITranslatorEngine>,
    /// v25.0: Social Feed P2P
    pub social_store: Arc<crate::social::SocialStore>,
    /// v70.1: Token de sesión local para autenticación entre Capacitor WebView → Nodo
    pub session_token: Arc<String>,
    /// v98.0: Motor de retransmisión ciega soberana (Zero-Knowledge Blind Relay)
    pub blind_relay: Arc<crate::blind_relay::BlindRelayState>,
}

/// Middleware que verifica el token de sesión local en endpoints /api/*.
/// Los endpoints de diagnóstico (/api/status) quedan públicos para auto-descubrimiento.
async fn verify_session_token(
    axum::extract::State(state): axum::extract::State<ApiState>,
    req: axum::extract::Request,
    next: axum::middleware::Next,
) -> Result<Response, StatusCode> {
    let path = req.uri().path().to_string();
    // Endpoints públicos de diagnóstico, identidad, assets web y relé ciego
    let public = [
        "/api/status",
        "/api/identity",
        "/api/network/lan-endpoints",
        "/api/events",
        "/local-signal",
        "/relay/stats",
        "/relay/health",
        "/relay/ws",
        "/",
        "/app.css",
        "/app.js",
        "/qrcode.min.js",
        "/privacy.html",
        "/privacy",
        "/terms.html",
        "/terms",
        "/credits.html",
        "/credits",
        "/api/ai/status",
        "/api/tags",
        "/v1/models",
        "/api/mesh/apk",
    ];
    if public
        .iter()
        .any(|p| path == *p || path.starts_with("/relay/"))
    {
        return Ok(next.run(req).await);
    }

    // Acceso desde consola local de escritorio (loopback real vía ConnectInfo<SocketAddr>, nunca Host header)
    let is_loopback = req
        .extensions()
        .get::<axum::extract::ConnectInfo<std::net::SocketAddr>>()
        .map(|ci| ci.0.ip().is_loopback())
        .unwrap_or(false);
    let is_panic_wipe = path == "/api/settings/dms/panic_wipe";

    // Verificar token en header X-Red-Session-Token o Authorization Bearer (comparación constante)
    let provided = req
        .headers()
        .get("x-red-session-token")
        .and_then(|v| v.to_str().ok())
        .or_else(|| {
            req.headers()
                .get("authorization")
                .and_then(|v| v.to_str().ok())
                .and_then(|v| v.strip_prefix("Bearer "))
        })
        .unwrap_or("");

    let token_ok = {
        use subtle::ConstantTimeEq;
        !state.session_token.is_empty()
            && !provided.is_empty()
            && provided
                .as_bytes()
                .ct_eq(state.session_token.as_bytes())
                .unwrap_u8()
                == 1
    };

    if is_loopback && !is_panic_wipe {
        let is_mutation = !matches!(req.method().as_str(), "GET" | "HEAD" | "OPTIONS");
        if is_mutation {
            let sfs = req.headers().get("sec-fetch-site").and_then(|v| v.to_str().ok()).unwrap_or("").trim().to_lowercase();
            let origin = req.headers().get("origin").and_then(|v| v.to_str().ok()).unwrap_or("").trim().to_lowercase();
            let origin_ok = origin.is_empty()
                || origin == "capacitor://localhost"
                || origin.starts_with("http://127.0.0.1")
                || origin.starts_with("https://127.0.0.1")
                || origin.starts_with("http://localhost")
                || origin.starts_with("https://localhost");
            if sfs == "cross-site" || !origin_ok {
                return Err(StatusCode::FORBIDDEN);
            }
        }
        return Ok(next.run(req).await);
    }

    if token_ok {
        if is_panic_wipe {
            let ctype = req.headers().get("content-type").and_then(|v| v.to_str().ok()).unwrap_or("").to_lowercase();
            if !ctype.starts_with("application/json") {
                return Err(StatusCode::UNSUPPORTED_MEDIA_TYPE);
            }
        }
        Ok(next.run(req).await)
    } else {
        Err(StatusCode::UNAUTHORIZED)
    }
}


mod types;
mod messaging;
mod mesh_infra;
mod sovereign_ai;

pub use types::*;
pub(crate) use mesh_infra::validate_outbound_tunnel_url;
use messaging::*;
use mesh_infra::*;
use sovereign_ai::*;


async fn handle_get_blackout(State(state): State<ApiState>) -> impl IntoResponse {
    let node = state.node.lock().await;
    let peers = node.get_peers().await;

    let is_blackout = node.is_blackout_mode();
    let peer_count = peers.as_ref().map(|p| p.len()).unwrap_or(0);

    let active_transports = if is_blackout {
        vec![
            "mDNS / LAN (Multicast)".to_string(),
            "Bluetooth LE Mesh (GATT)".to_string(),
            "LoRa Serial Radio (915MHz)".to_string(),
        ]
    } else {
        vec![
            "Global WAN Relay (libp2p)".to_string(),
            "mDNS / LAN (Multicast)".to_string(),
            "Bluetooth LE Mesh (GATT)".to_string(),
            "LoRa Serial Radio (915MHz)".to_string(),
        ]
    };

    Json(BlackoutStatusResponse {
        is_blackout,
        isolated_wan: is_blackout,
        active_transports,
        local_peers: peer_count,
        epidemic_ttl: if is_blackout { 7 } else { 3 },
        blocked_wan_peers: node.get_blocked_wan_peers(),
        timestamp: std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_secs(),
    })
    .into_response()
}

async fn handle_set_blackout(
    State(state): State<ApiState>,
    Json(req): Json<SetBlackoutRequest>,
) -> impl IntoResponse {
    let node = state.node.lock().await;
    node.set_blackout_mode(req.enabled);
    node.enforce_blackout().await;

    if req.enabled {
        tracing::warn!("⚠️ PROTOCOLO DE APAGÓN ACTIVADO: Sockets WAN desconectados.");
    } else {
        tracing::info!("✅ PROTOCOLO DE APAGÓN DESACTIVADO: Reconectando relé WAN.");
    }

    let is_blackout = req.enabled;
    let peers = node.get_peers().await;
    let peer_count = peers.as_ref().map(|p| p.len()).unwrap_or(0);
    let active_transports = if is_blackout {
        vec![
            "mDNS / LAN (Multicast)".to_string(),
            "Bluetooth LE Mesh (GATT)".to_string(),
            "LoRa Serial Radio (915MHz)".to_string(),
        ]
    } else {
        vec![
            "Global WAN Relay (libp2p)".to_string(),
            "mDNS / LAN (Multicast)".to_string(),
            "Bluetooth LE Mesh (GATT)".to_string(),
            "LoRa Serial Radio (915MHz)".to_string(),
        ]
    };

    Json(BlackoutStatusResponse {
        is_blackout,
        isolated_wan: is_blackout,
        active_transports,
        local_peers: peer_count,
        epidemic_ttl: if is_blackout { 7 } else { 3 },
        blocked_wan_peers: node.get_blocked_wan_peers(),
        timestamp: std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_secs(),
    })
    .into_response()
}

pub fn build_router(state: ApiState) -> Router {
    // CORS: allow dev server, Android WebView, and localhost variants (GAP-11: deduped)
    let cors = CorsLayer::new()
        .allow_origin(AllowOrigin::list([
            HeaderValue::from_static("http://localhost:3000"),
            HeaderValue::from_static("http://127.0.0.1:3000"),
            HeaderValue::from_static("http://localhost:7333"),
            HeaderValue::from_static("http://127.0.0.1:7333"),
            // Capacitor Android WebView
            HeaderValue::from_static("capacitor://localhost"),
            HeaderValue::from_static("http://localhost"),
        ]))
        .allow_methods(tower_http::cors::Any)
        .allow_headers(tower_http::cors::Any);

    Router::new()
        .route("/api/status", get(handle_status))
        .route("/api/identity", get(handle_identity))
        .route("/api/messages/send", post(handle_send_message))
        .route("/api/conversations", get(handle_list_conversations))
        .route("/api/conversations/:id/messages", get(handle_get_messages))
        // GAP-03: Mark conversation as read → resets unread_count and fires read receipt
        .route("/api/conversations/:id/read", post(handle_mark_read))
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
        // Clear entire conversation history
        .route(
            "/api/conversations/:id/clear",
            axum::routing::delete(handle_clear_conversation),
        )
        .route("/api/contacts", get(handle_list_contacts))
        .route("/api/contacts", post(handle_add_contact))
        .route(
            "/api/contacts/:hash",
            axum::routing::delete(handle_delete_contact),
        )
        .route("/api/contacts/:hash/block", post(handle_block_contact))
        .route("/api/contacts/:hash/unblock", post(handle_unblock_contact))
        .route("/api/contacts/:hash/verify", post(handle_verify_contact))
        // FIX A2: unverify contact route was missing — client.ts:1465 calls this
        .route("/api/contacts/:hash/unverify", post(handle_unverify_contact))
        .route("/api/groups", get(handle_list_groups))
        .route("/api/groups", post(handle_create_group))
        // FIX A8: group message send
        .route("/api/groups/:id/send", post(handle_send_group_message))
        // E1: group member management
        .route("/api/groups/:id/members", post(handle_add_group_member))
        .route(
            "/api/groups/:id/members/:hash",
            axum::routing::delete(handle_remove_group_member),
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
        // v25.0: Social P2P
        .route("/api/social/feed", get(get_social_feed))
        .route("/api/social/post", post(create_social_post))
        .route(
            "/api/social/posts",
            get(get_social_feed).post(create_social_post),
        )
        .route("/api/social/posts/:id", delete(handle_delete_social_post))
        .route("/api/social/react", post(create_social_reaction))
        .route("/api/social/follow", post(follow_user))
        .route("/api/social/unfollow", post(unfollow_user))
        .route("/api/social/following", get(get_following))
        // Stego Vault & Capsules (LSB Off-Grid Sled DB)
        .route(
            "/api/stego/capsules",
            get(handle_get_stego_vault).post(handle_save_stego_vault),
        )
        .route("/api/stego/capsules/:id", delete(handle_delete_stego_vault))
        .route(
            "/api/stego/vault",
            get(handle_get_stego_vault).post(handle_save_stego_vault),
        )
        .route("/api/stego/vault/:id", delete(handle_delete_stego_vault))
        // Sovereign P2P Payments & Vouchers (v32.0)
        .route("/api/p2p/wallet", get(handle_get_p2p_wallet))
        .route("/api/p2p/voucher", post(handle_create_p2p_voucher))
        .route("/api/p2p/redeem", post(handle_redeem_p2p_voucher))
        // Blackout mode
        .route("/api/blackout/status", get(handle_get_blackout))
        .route("/api/blackout/mode", post(handle_set_blackout))
        .route(
            "/api/network/blackout",
            get(handle_get_blackout).post(handle_set_blackout),
        )
        // FIX M4: peers list
        .route("/api/peers", get(handle_list_peers))
        .route(
            "/api/profile",
            get(handle_get_profile).put(handle_set_profile),
        )
        .route("/api/settings/burner", post(handle_set_burner_mode))
        .route(
            "/api/settings/dms",
            get(handle_get_dms).post(handle_set_dms),
        )
        .route("/api/settings/dms/ping", post(handle_ping_dms))
        .route("/api/settings/dms/panic_wipe", post(handle_panic_wipe))
        // C1: LoRa config — lectura y persistencia limpia en almacenamiento Sled
        .route(
            "/api/settings/lora",
            get(handle_get_lora_config).post(handle_set_lora_config),
        )
        .route(
            "/api/network/lora/config",
            get(handle_get_lora_config).post(handle_set_lora_config),
        )
        // v35.0: Triage START & Emergency Beacons Desktop parity
        .route(
            "/api/triage/reports",
            get(handle_get_triage_reports).post(handle_create_triage_report),
        )
        .route(
            "/api/triage/reports/:id",
            axum::routing::delete(handle_delete_triage_report),
        )
        .route(
            "/api/emergency/beacons",
            get(handle_get_emergency_beacons).post(handle_broadcast_emergency_beacon),
        )
        .route(
            "/api/emergency/beacons/:id/cancel",
            post(handle_cancel_emergency_beacon),
        )
        .route(
            "/api/beacon/sos",
            get(handle_get_emergency_beacons).post(handle_broadcast_emergency_beacon),
        )
        .route(
            "/api/beacon/sos/cancel",
            post(handle_cancel_emergency_beacon),
        )
        .route("/api/network/rf_metrics", get(handle_get_rf_metrics))
        .route("/api/network/rf/channel_hop", post(handle_channel_hop))
        .route("/api/network/rf/fec", post(handle_set_fec))
        .route("/api/proximity", get(handle_get_proximity_nodes))
        .route("/api/proximity/shake_pair", post(handle_shake_pair))
        // LoRa Plug & Play: auto-detección en caliente de transceptores USB
        .route("/api/hardware/lora/ports", get(handle_scan_lora_ports))
        .route("/api/network/ip", get(handle_network_ip))
        .route("/api/network/connect", post(handle_network_connect))
        .route("/api/dns/query", post(handle_dns_query))
        // Zero-Rating SNI Fronting & CyberTunnel ClearNet Gateway
        .route(
            "/red-tunnel",
            post(handle_red_tunnel).get(handle_red_tunnel),
        )
        .route("/api/cybertunnel/status", get(handle_cybertunnel_status))
        .route("/api/cybertunnel/proxy", post(handle_cybertunnel_proxy))
        // GAP-02: Outbound mesh payloads SSE (Rust → JS radio bridge)
        .route("/api/network/outbound", get(handle_outbound_sse))
        // GAP-01: Inbound mesh payload injection (BLE/LoRa → Rust node)
        .route("/api/mesh/receive", post(handle_mesh_receive))
        // Blockchain explorer — GAP-05: align route names with api.ts
        .route("/api/blocks", get(handle_get_blocks))
        .route("/api/blockchain/blocks", get(handle_get_blocks)) // alias for api.ts
        .route(
            "/api/blockchain/identities",
            get(handle_get_chain_identities),
        )
        .route("/api/blockchain/validators", get(handle_get_validators))
        .route("/api/blockchain/consensus", get(handle_get_consensus))
        .route("/api/blockchain/stake", post(handle_add_stake))
        .route("/api/events", get(handle_sse))
        // FIX M8: crypto reneg
        .route("/api/crypto/renegotiate", post(handle_crypto_renegotiate))
        // Phase 17: P2P APK Self-Updater Mesh
        .route("/api/mesh/apk", get(handle_download_apk))
        // Local WebRTC signaling
        .route("/local-signal", get(handle_local_signal))
        // v98.0: Sovereign Blind Relay & DePIN Transit endpoints
        .route("/relay/ws", get(handle_api_relay_ws))
        .route("/relay/stats", get(handle_api_relay_stats))
        .route("/relay/health", get(handle_api_relay_health))
        .route("/api/network/lan-endpoints", get(handle_lan_endpoints))
        // ── v19.0: Sistema Alerta AMBER-RED ─────────────────────────────────
        .route("/api/amber/sign", post(handle_sign_amber_payload))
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
        // ── v19.0: Guardian IA ───────────────────────────────────────────────
        .route("/api/guardian/status", get(handle_guardian_status))
        .route("/api/guardian/report", post(handle_report_content))
        // ── v20.0 & v21.0: SOS + Channels + Chunker + Voice + Sanitizer + Weather ─────
        .route("/api/sos/broadcast", post(handle_emit_sos))
        .route("/api/sos/resolve/:id", post(handle_resolve_sos))
        .route("/api/sos/active", get(handle_get_active_sos))
        .route("/api/channels/messages", get(handle_get_channel_messages))
        .route("/api/channels/post", post(handle_post_channel_message))
        .route("/api/chunker/split", post(handle_chunker_split))
        .route("/api/chunker/manifest/:id", get(handle_chunker_manifest))
        .route("/api/voice/send", post(handle_send_voice_burst))
        .route("/api/voice/bursts", get(handle_get_voice_bursts))
        .route("/api/voice/bursts/:id", delete(handle_delete_voice_burst))
        .route("/api/sanitizer/clean", post(handle_clean_image_exif))
        .route("/api/weather/report", post(handle_post_weather_report))
        .route("/api/weather/reports", get(handle_get_weather_reports))
        // ── v22.0 & v23.0: Discovery + Ephemeral + Battery + Stealth Guard ───
        .route("/api/discovery/proximity", get(handle_get_proximity_nodes))
        .route("/api/discovery/wave", post(handle_trigger_wave))
        .route("/api/discovery/config", get(handle_get_discovery_config))
        .route("/api/discovery/config", post(handle_set_discovery_config))
        .route("/api/discovery/digest", get(handle_get_discovery_digest))
        .route("/api/ephemeral/set_timer", post(handle_set_ephemeral_timer))
        .route("/api/battery/status", get(handle_get_battery_status))
        .route(
            "/api/battery/optimize",
            post(handle_update_battery_optimize),
        )
        // ── v24.0: AI Copilot + Summarizer + Translator + Sovereign Endpoints ───
        .route(
            "/api/ai/status",
            get(handle_ai_status).post(handle_ai_status),
        )
        .route("/api/tags", get(handle_ollama_tags))
        .route("/v1/models", get(handle_openai_models))
        .route("/v1/chat/completions", post(handle_openai_chat_completions))
        .route("/api/generate", post(handle_ollama_generate))
        .route("/api/ai/copilot", post(handle_ai_copilot_query))
        .route("/api/ai/summarize", post(handle_ai_summarize_channel))
        .route("/api/ai/translate", post(handle_ai_translate_text))
        // FIX A2b: system health endpoint — returns real node metrics
        .route("/api/system/health", get(handle_system_health))
        // FIX A2c: node logs endpoint — returns recent in-memory log entries
        .route("/api/logs", get(handle_get_node_logs))
        // Static web UI
        .route("/", get(serve_index))
        .route("/app.css", get(serve_css))
        .route("/app.js", get(serve_js))
        .route("/qrcode.min.js", get(serve_qrcode_js))
        .route("/privacy.html", get(serve_privacy))
        .route("/privacy", get(serve_privacy))
        .route("/terms.html", get(serve_terms))
        .route("/terms", get(serve_terms))
        .route("/credits.html", get(serve_credits))
        .route("/credits", get(serve_credits))
        .with_state(state.clone())
        .layer(axum::extract::DefaultBodyLimit::max(10 * 1024 * 1024))
        .layer(axum::middleware::from_fn_with_state(
            state.clone(),
            crate::auth::auth_middleware,
        ))
        .layer(axum::middleware::from_fn_with_state(
            state.limiter.clone(),
            crate::rate_limit::rate_limit_middleware,
        ))
        .layer(cors)
        .layer(TraceLayer::new_for_http())
}

// ─── Static file handlers ─────────────────────────────────────────────────────

async fn serve_index() -> impl IntoResponse {
    let html = include_str!("../web/index.html");
    Response::builder()
        .header("Content-Type", "text/html; charset=utf-8")
        .body(html.to_string())
        .unwrap_or_else(|_| Response::new(String::new()))
}

async fn serve_css() -> impl IntoResponse {
    let css = include_str!("../web/app.css");
    Response::builder()
        .header("Content-Type", "text/css; charset=utf-8")
        .body(css.to_string())
        .unwrap_or_else(|_| Response::new(String::new()))
}

async fn serve_js() -> impl IntoResponse {
    let js = include_str!("../web/app.js");
    Response::builder()
        .header("Content-Type", "application/javascript; charset=utf-8")
        .body(js.to_string())
        .unwrap_or_else(|_| Response::new(String::new()))
}

async fn serve_qrcode_js() -> impl IntoResponse {
    let js = include_str!("../web/qrcode.min.js");
    Response::builder()
        .header("Content-Type", "application/javascript; charset=utf-8")
        .body(js.to_string())
        .unwrap_or_else(|_| Response::new(String::new()))
}

async fn serve_privacy() -> impl IntoResponse {
    let html = include_str!("../web/privacy.html");
    Response::builder()
        .header("Content-Type", "text/html; charset=utf-8")
        .body(html.to_string())
        .unwrap_or_else(|_| Response::new(String::new()))
}

async fn serve_terms() -> impl IntoResponse {
    let html = include_str!("../web/terms.html");
    Response::builder()
        .header("Content-Type", "text/html; charset=utf-8")
        .body(html.to_string())
        .unwrap_or_else(|_| Response::new(String::new()))
}

async fn serve_credits() -> impl IntoResponse {
    let html = include_str!("../web/credits.html");
    Response::builder()
        .header("Content-Type", "text/html; charset=utf-8")
        .body(html.to_string())
        .unwrap_or_else(|_| Response::new(String::new()))
}


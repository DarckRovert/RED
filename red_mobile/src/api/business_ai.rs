use super::*;

// ─── Business Logic Handlers ───────────────────────────────────────────────────

// SOS Handlers
pub(super) async fn handle_emit_sos(
    State(state): State<ApiState>,
    Json(req): Json<crate::sos::SosReportRequest>,
) -> impl IntoResponse {
    let node = state.node.lock().await;
    let _sender_did = node.identity_hash().to_hex();
    let beacon = state.sos_store.emit_sos(node.identity(), req);
    Json(serde_json::json!({ "ok": true, "sos": beacon })).into_response()
}

pub(super) async fn handle_resolve_sos(
    State(state): State<ApiState>,
    Path(id): Path<String>,
) -> impl IntoResponse {
    let ok = state.sos_store.resolve_sos(&id);
    Json(serde_json::json!({ "ok": true, "resolved": ok })).into_response()
}

pub(super) async fn handle_get_active_sos(State(state): State<ApiState>) -> impl IntoResponse {
    let beacons = state.sos_store.get_active_beacons();
    Json(serde_json::json!({ "ok": true, "active_beacons": beacons })).into_response()
}

// Channels Handlers
pub(super) async fn handle_get_channel_messages(
    State(state): State<ApiState>,
    axum::extract::Query(params): axum::extract::Query<std::collections::HashMap<String, String>>,
) -> impl IntoResponse {
    let channel_id = params
        .get("channel")
        .or_else(|| params.get("channel_id"))
        .cloned()
        .unwrap_or_else(|| "red-local-general".to_string());
    let limit = params
        .get("limit")
        .and_then(|s| s.parse().ok())
        .unwrap_or(50);
    let msgs = state.channel_store.get_channel_messages(&channel_id, limit);
    let channels = state.channel_store.list_active_channels();
    Json(serde_json::json!({
        "channel_id": channel_id,
        "channels": channels,
        "messages": msgs
    }))
    .into_response()
}

pub(super) async fn handle_post_channel_message(
    State(state): State<ApiState>,
    Json(req): Json<crate::channels::PostChannelMessageRequest>,
) -> impl IntoResponse {
    let verdict = state.guardian_engine.analyze_text(&req.content);
    if let red_core::protocol::tactical::GuardianVerdict::Block { category, reason } = verdict {
        return (
            StatusCode::FORBIDDEN,
            Json(serde_json::json!({
                "ok": false,
                "error": format!("⛔ RED Guardian: {}", reason),
                "category": category
            })),
        )
            .into_response();
    }
    let (msg, sys_msg) = {
        let node = state.node.lock().await;
        let sender_did = node.identity_hash().to_hex();
        let msg = state.channel_store.post_message(sender_did, req);

        let sys_msg = red_core::protocol::Message {
            id: red_core::protocol::MessageId::generate(),
            sender: red_core::identity::IdentityHash::from_bytes([0u8; 32]),
            recipient: red_core::identity::IdentityHash::from_bytes([0u8; 32]),
            content: red_core::protocol::MessageType::Text(
                serde_json::json!({
                    "event_type": "channel_message",
                    "channel_message": msg
                })
                .to_string(),
            ),
            timestamp: std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap_or_default()
                .as_secs(),
            status: red_core::protocol::MessageStatus::Sent,
            reply_to: None,
            edited: false,
        };
        (msg, sys_msg)
    };

    let _ = state.msg_tx.send(sys_msg.clone());
    {
        let mut node = state.node.lock().await;
        let _ = node.broadcast_public_message(sys_msg).await;
    }
    Json(serde_json::json!({ "ok": true, "message": msg })).into_response()
}

// Voice Handlers
pub(super) async fn handle_send_voice_burst(
    State(state): State<ApiState>,
    Json(req): Json<crate::voice::SendVoiceBurstRequest>,
) -> impl IntoResponse {
    let node = state.node.lock().await;
    let sender_did = node.identity_hash().to_hex();
    let burst = state.voice_store.add_burst(sender_did.clone(), req);

    let storage = node.get_storage();
    let s = storage.lock().await;
    let burst_record = red_core::storage::VoiceBurstRecord {
        id: burst.id.clone(),
        sender_hash: sender_did,
        sender_name: burst.sender_name.clone(),
        duration_seconds: (burst.duration_seconds.round() as u32).max(1),
        audio_opus_b64: burst.audio_opus_b64.clone(),
        is_mine: true,
        timestamp: burst.timestamp as u64,
    };
    let _ = s.store_voice_burst(&burst_record);
    drop(s);
    drop(node);

    let sys_msg = red_core::protocol::Message {
        id: red_core::protocol::MessageId::generate(),
        sender: red_core::identity::IdentityHash::from_bytes([0u8; 32]),
        recipient: red_core::identity::IdentityHash::from_bytes([0u8; 32]),
        content: red_core::protocol::MessageType::Text(
            serde_json::json!({
                "event_type": "voice_burst",
                "voice_burst": burst
            })
            .to_string(),
        ),
        timestamp: std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_secs(),
        status: red_core::protocol::MessageStatus::Sent,
        reply_to: None,
        edited: false,
    };
    let _ = state.msg_tx.send(sys_msg);

    Json(serde_json::json!({ "ok": true, "burst": burst })).into_response()
}

pub(super) async fn handle_get_voice_bursts(
    State(state): State<ApiState>,
    axum::extract::Query(params): axum::extract::Query<std::collections::HashMap<String, String>>,
) -> impl IntoResponse {
    let limit = params
        .get("limit")
        .and_then(|s| s.parse().ok())
        .unwrap_or(20);
    let mut bursts = state.voice_store.get_recent_bursts(limit);
    if bursts.is_empty() {
        let node = state.node.lock().await;
        let storage = node.get_storage();
        let s = storage.lock().await;
        if let Ok(records) = s.get_voice_bursts() {
            for r in records {
                let b = red_core::protocol::tactical::VoiceBurst {
                    id: r.id,
                    sender_did: r.sender_hash,
                    sender_name: r.sender_name,
                    duration_seconds: r.duration_seconds as f32,
                    audio_opus_b64: r.audio_opus_b64,
                    timestamp: r.timestamp as i64,
                    sample_rate: 16000,
                };
                state.voice_store.insert_raw_burst(b);
            }
            bursts = state.voice_store.get_recent_bursts(limit);
        }
    }
    Json(serde_json::json!({ "ok": true, "bursts": bursts })).into_response()
}

// Weather Handlers
pub(super) async fn handle_delete_voice_burst(
    State(state): State<ApiState>,
    Path(id): Path<String>,
) -> impl IntoResponse {
    let _ = state.voice_store.delete_burst(&id);
    let node = state.node.lock().await;
    let storage = node.get_storage();
    let s = storage.lock().await;
    let _ = s.delete_voice_burst(&id);
    (
        StatusCode::OK,
        Json(serde_json::json!({"success": true, "deleted": id})),
    )
        .into_response()
}
pub(super) async fn handle_post_weather_report(
    State(state): State<ApiState>,
    Json(req): Json<crate::weather::PostWeatherReportRequest>,
) -> impl IntoResponse {
    let node = state.node.lock().await;
    let sender_did = node.identity_hash().to_hex();
    let report = state.weather_store.add_report(sender_did, req);

    if let Ok(bytes) = serde_json::to_vec(&report) {
        let msg = red_core::protocol::Message {
            id: red_core::protocol::MessageId::generate(),
            content: red_core::protocol::MessageType::WeatherReport(bytes),
            sender: node.identity_hash().clone(),
            recipient: node.identity_hash().clone(), // Broadcast publico
            timestamp: chrono::Utc::now().timestamp() as u64,
            status: red_core::protocol::MessageStatus::Sent,
            edited: false,
            reply_to: None,
        };
        drop(node);
        let mut mut_node = state.node.lock().await;
        let _ = mut_node.broadcast_public_message(msg).await;
    }

    Json(serde_json::json!({ "ok": true, "report": report })).into_response()
}

pub(super) async fn handle_get_weather_reports(
    State(state): State<ApiState>,
    axum::extract::Query(params): axum::extract::Query<std::collections::HashMap<String, String>>,
) -> impl IntoResponse {
    let limit = params
        .get("limit")
        .and_then(|s| s.parse().ok())
        .unwrap_or(50);
    let reports = state.weather_store.list_reports(limit);
    Json(serde_json::json!({ "ok": true, "reports": reports })).into_response()
}

// Discovery Handlers
pub(super) async fn handle_get_discovery_proximity(State(state): State<ApiState>) -> impl IntoResponse {
    let nodes = state.discovery_engine.get_filtered_proximity_nodes();
    Json(serde_json::json!({ "ok": true, "proximity_nodes": nodes })).into_response()
}

pub(super) async fn handle_register_ble_device(
    State(state): State<ApiState>,
    Json(req): Json<crate::discovery::RegisterBleDeviceRequest>,
) -> impl IntoResponse {
    state.discovery_engine.register_ble_device(
        req.identity_hash,
        req.rssi_dbm,
        req.distance_meters,
    );
    Json(serde_json::json!({ "ok": true })).into_response()
}

pub(super) async fn handle_trigger_wave(
    State(state): State<ApiState>,
    Json(req): Json<crate::discovery::WaveHandshakeRequest>,
) -> impl IntoResponse {
    let node = state.discovery_engine.trigger_wave(req);
    Json(serde_json::json!({ "ok": true, "wave_handshake": node })).into_response()
}

pub(super) async fn handle_get_discovery_config(State(state): State<ApiState>) -> impl IntoResponse {
    let cfg = state.discovery_engine.get_config();
    Json(serde_json::json!({ "ok": true, "config": cfg })).into_response()
}

pub(super) async fn handle_set_discovery_config(
    State(state): State<ApiState>,
    Json(cfg): Json<crate::discovery::ProximityFilterConfig>,
) -> impl IntoResponse {
    state.discovery_engine.set_config(cfg.clone());
    Json(serde_json::json!({ "ok": true, "config": cfg })).into_response()
}

pub(super) async fn handle_get_discovery_digest(State(state): State<ApiState>) -> impl IntoResponse {
    let digest = state.discovery_engine.get_digest();
    Json(serde_json::json!({ "ok": true, "digest": digest })).into_response()
}

// Battery Handlers
pub(super) async fn handle_get_battery_status(State(state): State<ApiState>) -> impl IntoResponse {
    let status = state.battery_optimizer.get_status();
    Json(serde_json::json!({ "ok": true, "battery_status": status })).into_response()
}

#[derive(Deserialize)]
pub struct UpdateBatteryRequest {
    pub battery_level: u8,
}

pub(super) async fn handle_update_battery_optimize(
    State(state): State<ApiState>,
    Json(req): Json<UpdateBatteryRequest>,
) -> impl IntoResponse {
    let status = state.battery_optimizer.update_battery(req.battery_level);
    Json(serde_json::json!({ "ok": true, "battery_status": status })).into_response()
}

// Ephemeral Handlers
pub(super) async fn handle_set_ephemeral_timer(
    State(state): State<ApiState>,
    Json(cfg): Json<crate::ephemeral::EphemeralConfig>,
) -> impl IntoResponse {
    state.ephemeral_purge.set_config(cfg.clone());
    Json(serde_json::json!({ "ok": true, "config": cfg })).into_response()
}

// Sanitizer Handlers
pub(super) async fn handle_clean_image_exif(
    Json(req): Json<crate::sanitizer::CleanImageRequest>,
) -> impl IntoResponse {
    match crate::sanitizer::ImageSanitizer::sanitize_image(req) {
        Ok(res) => Json(res).into_response(),
        Err(e) => (
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "error": e })),
        )
            .into_response(),
    }
}

// AI Handlers
pub(super) async fn handle_ai_status_public() -> impl IntoResponse {
    (
        StatusCode::OK,
        Json(serde_json::json!({
            "status": "ok",
            "service": "RED Sovereign Node AI",
            "version": env!("CARGO_PKG_VERSION"),
            "engine": "Candle GGUF / Offline Hybrid",
            "model": "red-tactical",
            "capabilities": ["copilot", "chat_completions", "emergency_triage"]
        })),
    )
        .into_response()
}

pub(super) async fn handle_ollama_tags_public() -> impl IntoResponse {
    (StatusCode::OK, Json(serde_json::json!({
        "models": [
            {
                "name": "red-tactical",
                "model": "red-tactical:latest",
                "modified_at": "2026-09-02T00:00:00Z",
                "size": 420000000,
                "digest": "sha256:rednode000000000000000000000000000000000000000000000000000000000",
                "details": {
                    "parent_model": "",
                    "format": "gguf",
                    "family": "qwen2",
                    "parameter_size": "0.5B",
                    "quantization_level": "Q4_K_M"
                }
            }
        ]
    }))).into_response()
}

pub(super) async fn handle_openai_models_public() -> impl IntoResponse {
    (
        StatusCode::OK,
        Json(serde_json::json!({
            "object": "list",
            "data": [
                {
                    "id": "red-tactical",
                    "object": "model",
                    "created": 1700000000,
                    "owned_by": "red-node"
                }
            ]
        })),
    )
        .into_response()
}

#[derive(Debug, Clone, Deserialize)]
pub struct OllamaGenerateRequest {
    pub model: Option<String>,
    pub prompt: String,
    pub stream: Option<bool>,
}

pub(super) async fn handle_ollama_generate(
    State(state): State<ApiState>,
    Json(req): Json<OllamaGenerateRequest>,
) -> impl IntoResponse {
    let copilot_req = crate::ai_copilot::CopilotQueryRequest {
        prompt: req.prompt,
        context: None,
        model_path: None,
        model_id: req.model,
    };
    let res = state.ai_copilot.query_async(copilot_req).await;
    (
        StatusCode::OK,
        Json(serde_json::json!({
            "model": "red-tactical",
            "created_at": chrono::Utc::now().to_rfc3339(),
            "response": res.answer,
            "done": true
        })),
    )
        .into_response()
}

#[derive(Debug, Clone, Deserialize)]
pub struct OpenAIChatMessage {
    pub role: String,
    pub content: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct OpenAIChatCompletionRequest {
    pub model: Option<String>,
    pub messages: Vec<OpenAIChatMessage>,
    pub temperature: Option<f32>,
    pub max_tokens: Option<usize>,
}

pub(super) async fn handle_openai_chat_completions(
    State(state): State<ApiState>,
    Json(req): Json<OpenAIChatCompletionRequest>,
) -> impl IntoResponse {
    let last_user_msg = req
        .messages
        .iter()
        .rev()
        .find(|m| m.role == "user")
        .map(|m| m.content.clone())
        .unwrap_or_else(|| "ping".to_string());

    let system_context = req
        .messages
        .iter()
        .find(|m| m.role == "system")
        .map(|m| m.content.clone());

    let copilot_req = crate::ai_copilot::CopilotQueryRequest {
        prompt: last_user_msg,
        context: system_context,
        model_path: None,
        model_id: req.model.clone(),
    };
    let res = state.ai_copilot.query_async(copilot_req).await;

    let completion_id = format!(
        "chatcmpl-{}",
        red_core::protocol::MessageId::generate().to_hex()
    );
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs();

    (
        StatusCode::OK,
        Json(serde_json::json!({
            "id": completion_id,
            "object": "chat.completion",
            "created": now,
            "model": req.model.unwrap_or_else(|| "red-tactical".to_string()),
            "choices": [
                {
                    "index": 0,
                    "message": {
                        "role": "assistant",
                        "content": res.answer
                    },
                    "finish_reason": "stop"
                }
            ],
            "usage": {
                "prompt_tokens": 10,
                "completion_tokens": 20,
                "total_tokens": 30
            }
        })),
    )
        .into_response()
}

pub(super) async fn handle_ai_copilot_query(
    State(state): State<ApiState>,
    Json(req): Json<crate::ai_copilot::CopilotQueryRequest>,
) -> impl IntoResponse {
    let res = state.ai_copilot.query_async(req).await;
    Json(res).into_response()
}

pub(super) async fn handle_ai_summarize_channel(
    State(state): State<ApiState>,
    Json(req): Json<crate::ai_summarizer::SummarizeChannelRequest>,
) -> impl IntoResponse {
    let res = state.ai_summarizer.summarize(req);
    Json(res).into_response()
}

pub(super) async fn handle_ai_translate_text(
    State(state): State<ApiState>,
    Json(req): Json<crate::ai_translator::TranslateRequest>,
) -> impl IntoResponse {
    let res = state.ai_translator.translate(req);
    Json(res).into_response()
}

// AMBER Handlers
#[derive(Deserialize)]
pub(super) struct SignAmberRequest {
    payload: String,
}

pub(super) async fn handle_sign_amber_payload(
    State(state): State<ApiState>,
    Json(req): Json<SignAmberRequest>,
) -> impl IntoResponse {
    let payload = req.payload.trim();
    if !payload.starts_with("AMBER_CREATE:") && !payload.starts_with("AMBER_RESOLVE:") {
        return (
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({
                "error": "Payload inválido: solo se permite firmar AMBER_CREATE: o AMBER_RESOLVE:"
            })),
        )
            .into_response();
    }
    let node = state.node.lock().await;
    let verifying_key = hex::encode(node.verifying_key());
    let sig = node.sign_message(payload.as_bytes());
    (
        StatusCode::OK,
        Json(serde_json::json!({
            "authority_node_id": verifying_key,
            "authority_signature": hex::encode(sig),
        })),
    )
        .into_response()
}

pub(super) async fn handle_create_amber_alert(
    State(state): State<ApiState>,
    Json(req): Json<crate::amber::CreateAmberAlertRequest>,
) -> impl IntoResponse {
    match state.amber_store.create_alert(req) {
        Ok(alert) => Json(serde_json::json!({ "ok": true, "alert": alert })).into_response(),
        Err(e) => (
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "error": e.to_string() })),
        )
            .into_response(),
    }
}

pub(super) async fn handle_list_amber_alerts(
    State(state): State<ApiState>,
    axum::extract::Query(params): axum::extract::Query<std::collections::HashMap<String, String>>,
) -> impl IntoResponse {
    let show_all = params.get("all").map(|v| v == "true" || v == "1").unwrap_or(false);
    let alerts = if show_all {
        state.amber_store.list_all_alerts()
    } else {
        state.amber_store.list_active_alerts()
    };
    Json(serde_json::json!({ "ok": true, "alerts": alerts, "total": alerts.len() })).into_response()
}

pub(super) async fn handle_get_amber_alert(
    State(state): State<ApiState>,
    Path(id): Path<String>,
) -> impl IntoResponse {
    match state.amber_store.get_alert(&id) {
        Some(alert) => Json(alert).into_response(),
        None => (
            StatusCode::NOT_FOUND,
            Json(serde_json::json!({ "error": "Alert not found" })),
        )
            .into_response(),
    }
}

pub(super) async fn handle_resolve_amber_alert(
    State(state): State<ApiState>,
    Path(id): Path<String>,
    Json(req): Json<crate::amber::ResolveAmberAlertRequest>,
) -> impl IntoResponse {
    match state.amber_store.resolve_alert(
        &id,
        &req.authority_node_id,
        &req.authority_signature,
        req.resolution_notes,
    ) {
        Ok(alert) => Json(serde_json::json!({ "ok": true, "alert": alert })).into_response(),
        Err(e) => (
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "error": e.to_string() })),
        )
            .into_response(),
    }
}

pub(super) async fn handle_report_sighting(
    State(state): State<ApiState>,
    Path(id): Path<String>,
    Json(req): Json<crate::amber::ReportSightingRequest>,
) -> impl IntoResponse {
    let reporter_node_id = state.node.lock().await.identity_hash().to_hex();
    match state
        .amber_store
        .report_sighting(&id, &reporter_node_id, req.lat, req.lon, req.notes)
    {
        Ok(sighting) => {
            Json(serde_json::json!({ "ok": true, "sighting": sighting })).into_response()
        }
        Err(e) => (
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "error": e.to_string() })),
        )
            .into_response(),
    }
}

// Guardian Handlers
pub(super) async fn handle_guardian_status(State(state): State<ApiState>) -> impl IntoResponse {
    let stats = state.guardian_engine.get_stats();
    let authorities = crate::amber_authority::list_authorities();
    Json(serde_json::json!({
        "active": state.guardian_engine.mode != crate::guardian::GuardianMode::Off,
        "mode": format!("{:?}", state.guardian_engine.mode).to_lowercase(),
        "has_api_key": false,
        "model": "RED Local Heuristic Engine (<15MB RAM)",
        "stats": stats,
        "authorities": authorities
    }))
    .into_response()
}

#[derive(Deserialize)]
pub struct GuardianReportRequest {
    pub content: Option<String>,
    pub reason: Option<String>,
}

pub(super) async fn handle_report_content(
    State(state): State<ApiState>,
    Json(req): Json<GuardianReportRequest>,
) -> impl IntoResponse {
    let content = req
        .content
        .as_deref()
        .or(req.reason.as_deref())
        .unwrap_or("");
    let verdict = state.guardian_engine.analyze_text(content);
    let report_id = format!("rep_{}", chrono::Utc::now().timestamp_millis());
    Json(serde_json::json!({
        "ok": true,
        "report_id": report_id,
        "verdict": verdict
    }))
    .into_response()
}


use super::*;

// ─── v98.0: Handlers Relay Ciego Soberano (Blind Relay) ─────────────────────

pub(super) async fn handle_api_relay_health() -> &'static str {
    "OK"
}

pub(super) async fn handle_api_relay_stats(
    axum::extract::State(state): axum::extract::State<ApiState>,
) -> impl IntoResponse {
    axum::Json(state.blind_relay.get_stats())
}

pub(super) async fn handle_api_relay_ws(
    ws: WebSocketUpgrade,
    axum::extract::State(state): axum::extract::State<ApiState>,
) -> impl IntoResponse {
    let relay_state = (*state.blind_relay).clone();
    ws.max_message_size(relay_state.max_packet_size)
        .on_upgrade(move |socket| crate::blind_relay::handle_relay_socket(socket, relay_state))
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LanEndpointsResponse {
    pub primary_lan_ip: String,
    pub relay_ws_url: String,
    pub web_dashboard_url: String,
    pub http_port: u16,
    pub relay_port: u16,
    pub local_ips: Vec<String>,
}

pub(super) fn detect_primary_lan_ip() -> String {
    if let Ok(socket) = std::net::UdpSocket::bind("0.0.0.0:0") {
        if socket.connect("8.8.8.8:80").is_ok() {
            if let Ok(local_addr) = socket.local_addr() {
                let ip = local_addr.ip();
                if !ip.is_loopback() && !ip.is_unspecified() {
                    return ip.to_string();
                }
            }
        }
    }
    "127.0.0.1".to_string()
}

pub(super) async fn handle_lan_endpoints() -> impl IntoResponse {
    let primary_ip = detect_primary_lan_ip();
    let relay_ws_url = format!("ws://{}:7331/relay/ws", primary_ip);
    let web_dashboard_url = format!("http://{}:7333", primary_ip);

    let res = LanEndpointsResponse {
        primary_lan_ip: primary_ip.clone(),
        relay_ws_url,
        web_dashboard_url,
        http_port: 7333,
        relay_port: 7331,
        local_ips: vec![primary_ip, "127.0.0.1".to_string()],
    };
    Json(res)
}

// ─── v19.0: Handlers Alerta AMBER-RED ────────────────────────────────────────

#[derive(Deserialize)]
pub(super) struct SignAmberRequest {
    payload: String,
}

/// POST /api/amber/sign — Firma un payload AMBER canónico con la clave Ed25519 local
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

/// POST /api/amber/alert — Crear nueva alerta AMBER (requiere autoridad)
pub(super) async fn handle_create_amber_alert(
    State(state): State<ApiState>,
    Json(req): Json<CreateAmberAlertRequest>,
) -> impl IntoResponse {
    match state.amber_store.create_alert(req) {
        Ok(alert) => {
            // Notificar vía broadcast SSE a todos los clientes
            let sys_msg = Message {
                id: red_core::protocol::MessageId::generate(),
                sender: red_core::identity::IdentityHash::from_bytes([0u8; 32]),
                recipient: red_core::identity::IdentityHash::from_bytes([0u8; 32]),
                content: MessageType::Text(
                    serde_json::json!({
                        "event_type": "amber_alert",
                        "alert": alert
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

            (
                StatusCode::CREATED,
                Json(serde_json::json!({
                    "ok": true,
                    "alert": alert
                })),
            )
                .into_response()
        }
        Err(crate::amber::AmberError::Unauthorized(msg)) => (
            StatusCode::FORBIDDEN,
            Json(serde_json::json!({"error": msg, "code": "AMBER_UNAUTHORIZED"})),
        )
            .into_response(),
        Err(crate::amber::AmberError::InvalidData(msg)) => (
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({"error": msg, "code": "AMBER_INVALID"})),
        )
            .into_response(),
        Err(e) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({"error": format!("{}", e)})),
        )
            .into_response(),
    }
}

/// GET /api/amber/alerts — Lista de alertas activas o todas si all=true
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
    Json(serde_json::json!({
        "alerts": alerts,
        "total": alerts.len()
    }))
}

/// GET /api/amber/alerts/:id — Obtener alerta específica (con foto)
pub(super) async fn handle_get_amber_alert(
    State(state): State<ApiState>,
    Path(id): Path<String>,
) -> impl IntoResponse {
    match state.amber_store.get_alert(&id) {
        Some(alert) => Json(alert).into_response(),
        None => (
            StatusCode::NOT_FOUND,
            Json(serde_json::json!({"error": "Alerta no encontrada"})),
        )
            .into_response(),
    }
}

/// POST /api/amber/alerts/:id/resolve — Marcar alerta como resuelta
pub(super) async fn handle_resolve_amber_alert(
    State(state): State<ApiState>,
    Path(id): Path<String>,
    Json(req): Json<ResolveAmberAlertRequest>,
) -> impl IntoResponse {
    // Usar el authority_node_id que el cliente envía en el body
    match state
        .amber_store
        .resolve_alert(
            &id,
            &req.authority_node_id,
            &req.authority_signature,
            req.resolution_notes,
        )
    {
        Ok(alert) => {
            // Notificar vía broadcast SSE la resolución
            let sys_msg = Message {
                id: red_core::protocol::MessageId::from_bytes([0u8; 32]),
                sender: IdentityHash::from_bytes([0u8; 32]),
                recipient: IdentityHash::from_bytes([0u8; 32]),
                content: MessageType::Text(
                    serde_json::json!({
                        "event_type": "amber_resolved",
                        "alert_id": id
                    })
                    .to_string(),
                ),
                timestamp: std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .unwrap_or_default()
                    .as_secs(),
                reply_to: None,
                status: red_core::protocol::MessageStatus::Sent,
                edited: false,
            };
            let _ = state.msg_tx.send(sys_msg);

            Json(serde_json::json!({"ok": true, "alert": alert})).into_response()
        }
        Err(crate::amber::AmberError::Unauthorized(msg)) => (
            StatusCode::FORBIDDEN,
            Json(serde_json::json!({"error": msg})),
        )
            .into_response(),
        Err(crate::amber::AmberError::NotFound(_)) => (
            StatusCode::NOT_FOUND,
            Json(serde_json::json!({"error": "Alerta no encontrada"})),
        )
            .into_response(),
        Err(e) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({"error": format!("{}", e)})),
        )
            .into_response(),
    }
}

/// POST /api/amber/alerts/:id/sighting — Reportar avistamiento
pub(super) async fn handle_report_sighting(
    State(state): State<ApiState>,
    Path(id): Path<String>,
    Json(req): Json<ReportSightingRequest>,
) -> impl IntoResponse {
    // Usar el identity del nodo local como reporter
    let node = state.node.lock().await;
    let reporter_id = node.identity_hash().to_hex();
    drop(node);

    match state
        .amber_store
        .report_sighting(&id, &reporter_id, req.lat, req.lon, req.notes)
    {
        Ok(sighting) => Json(serde_json::json!({"ok": true, "sighting": sighting})).into_response(),
        Err(crate::amber::AmberError::NotFound(_)) => (
            StatusCode::NOT_FOUND,
            Json(serde_json::json!({"error": "Alerta no encontrada"})),
        )
            .into_response(),
        Err(crate::amber::AmberError::AlertNotActive(_)) => (
            StatusCode::CONFLICT,
            Json(serde_json::json!({"error": "La alerta ya no está activa"})),
        )
            .into_response(),
        Err(e) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({"error": format!("{}", e)})),
        )
            .into_response(),
    }
}

// ─── v19.0: Handlers Guardian IA ─────────────────────────────────────────────

/// Response para el estado del Guardian
#[derive(Serialize)]
pub(super) struct GuardianStatusResponse {
    active: bool,
    mode: String,
    has_api_key: bool,
    model: String,
    stats: crate::guardian::GuardianStats,
    authorities: Vec<String>,
}

/// GET /api/guardian/status — Estado del Guardian IA
pub(super) async fn handle_guardian_status(State(state): State<ApiState>) -> impl IntoResponse {
    let stats = state.guardian.get_stats();
    Json(GuardianStatusResponse {
        active: state.guardian.is_active(),
        mode: state.guardian.get_mode_str().to_string(),
        has_api_key: state.guardian.has_api_key(),
        model: "RED-Guardian-Nano-v3 (Offline Deep Semantic Engine)".to_string(),
        stats,
        authorities: crate::amber_authority::list_authorities(),
    })
}

/// Request para reporte manual de contenido
#[derive(Deserialize)]
pub(super) struct ReportContentRequest {
    conversation_id: Option<String>,
    message_id: Option<String>,
    reason: String,
    description: Option<String>,
}

/// POST /api/guardian/report — Reportar contenido manualmente
pub(super) async fn handle_report_content(
    State(_state): State<ApiState>,
    Json(req): Json<ReportContentRequest>,
) -> impl IntoResponse {
    // En producción: persistir en tabla de reportes, notificar a moderadores
    // Por ahora: loguear el reporte
    tracing::warn!(
        "Reporte manual de contenido: conv={:?} msg={:?} reason='{}' desc={:?}",
        req.conversation_id,
        req.message_id,
        req.reason,
        req.description
    );

    Json(serde_json::json!({
        "ok": true,
        "message": "Reporte recibido. El equipo de RED lo revisará.",
        "report_id": uuid::Uuid::new_v4().to_string()
    }))
}

// ── v20.0: Handlers SOS, Canales y Chunker ────────────────────────────────────

/// POST /api/sos/broadcast — Emite una baliza de socorro SOS
pub(super) async fn handle_emit_sos(
    State(state): State<ApiState>,
    Json(req): Json<SosReportRequest>,
) -> impl IntoResponse {
    let node = state.node.lock().await;
    let beacon = state.sos_store.emit_sos(node.identity(), req);

    let sys_msg = Message {
        id: red_core::protocol::MessageId::generate(),
        sender: red_core::identity::IdentityHash::from_bytes([0u8; 32]),
        recipient: red_core::identity::IdentityHash::from_bytes([0u8; 32]),
        content: MessageType::Text(
            serde_json::json!({
                "event_type": "sos_beacon",
                "sos": beacon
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

    Json(serde_json::json!({
        "ok": true,
        "sos": beacon
    }))
}

/// POST /api/sos/resolve/:id — Desactiva baliza SOS
pub(super) async fn handle_resolve_sos(
    State(state): State<ApiState>,
    Path(id): Path<String>,
) -> impl IntoResponse {
    let success = state.sos_store.resolve_sos(&id);
    if success {
        let sys_msg = Message {
            id: red_core::protocol::MessageId::generate(),
            sender: red_core::identity::IdentityHash::from_bytes([0u8; 32]),
            recipient: red_core::identity::IdentityHash::from_bytes([0u8; 32]),
            content: MessageType::Text(
                serde_json::json!({
                    "event_type": "sos_resolved",
                    "beacon_id": id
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

        (
            StatusCode::OK,
            Json(serde_json::json!({"ok": true, "resolved": true})),
        )
            .into_response()
    } else {
        (
            StatusCode::NOT_FOUND,
            Json(serde_json::json!({"error": "Baliza SOS no encontrada"})),
        )
            .into_response()
    }
}

/// GET /api/sos/active — Lista balizas SOS activas
pub(super) async fn handle_get_active_sos(State(state): State<ApiState>) -> impl IntoResponse {
    let active = state.sos_store.get_active_beacons();
    Json(serde_json::json!({
        "active_beacons": active
    }))
}

/// GET /api/channels/messages?channel=... — Obtiene mensajes de canal público
#[derive(Deserialize)]
pub(super) struct GetChannelMessagesQuery {
    channel: Option<String>,
    limit: Option<usize>,
}

pub(super) async fn handle_get_channel_messages(
    State(state): State<ApiState>,
    axum::extract::Query(query): axum::extract::Query<GetChannelMessagesQuery>,
) -> impl IntoResponse {
    let channel_id = query
        .channel
        .unwrap_or_else(|| "red-local-general".to_string());
    let limit = query.limit.unwrap_or(50);
    let msgs = state.channel_store.get_channel_messages(&channel_id, limit);
    let channels = state.channel_store.list_active_channels();

    Json(serde_json::json!({
        "channel_id": channel_id,
        "channels": channels,
        "messages": msgs
    }))
}

/// POST /api/channels/post — Publica en canal público local con moderación Guardian IA
pub(super) async fn handle_post_channel_message(
    State(state): State<ApiState>,
    Json(req): Json<PostChannelMessageRequest>,
) -> impl IntoResponse {
    // Moderación pre-difusión con Guardian IA
    let verdict = state.guardian.analyze_text(&req.content).await;
    if let crate::guardian::GuardianVerdict::Block { category, reason } = verdict {
        return (
            StatusCode::FORBIDDEN,
            Json(serde_json::json!({
                "error": "Mensaje rechazado por Guardian IA",
                "reason": reason,
                "category": category
            })),
        )
            .into_response();
    }

    let (msg, sys_msg) = {
        let node = state.node.lock().await;
        let sender_did = node.identity_hash().to_hex();
        let msg = state.channel_store.post_message(sender_did, req);

        let sys_msg = Message {
            id: red_core::protocol::MessageId::generate(),
            sender: red_core::identity::IdentityHash::from_bytes([0u8; 32]),
            recipient: red_core::identity::IdentityHash::from_bytes([0u8; 32]),
            content: MessageType::Text(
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

    // Broadcast across Libp2p Gossipsub and local radio transport (BLE/LoRa/WiFi-Direct)
    {
        let mut node = state.node.lock().await;
        let _ = node.broadcast_public_message(sys_msg).await;
    }

    (
        StatusCode::CREATED,
        Json(serde_json::json!({"ok": true, "message": msg})),
    )
        .into_response()
}

/// POST /api/chunker/split — Fragmenta un archivo base64 en chunks BLAKE3
pub(super) async fn handle_chunker_split(
    State(state): State<ApiState>,
    Json(req): Json<SplitFileRequest>,
) -> impl IntoResponse {
    match state.chunker.split_file(req) {
        Ok(manifest) => Json(serde_json::json!({"ok": true, "manifest": manifest})).into_response(),
        Err(err) => (
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({"error": err})),
        )
            .into_response(),
    }
}

/// GET /api/chunker/manifest/:id — Consulta manifiesto Torrent-mesh
pub(super) async fn handle_chunker_manifest(
    State(state): State<ApiState>,
    Path(id): Path<String>,
) -> impl IntoResponse {
    if let Some(manifest) = state.chunker.get_manifest(&id) {
        Json(serde_json::json!({"manifest": manifest})).into_response()
    } else {
        (
            StatusCode::NOT_FOUND,
            Json(serde_json::json!({"error": "Manifiesto no encontrado"})),
        )
            .into_response()
    }
}

// ── v21.0: Handlers Voice, Sanitizer & Weather ────────────────────────────────

/// POST /api/voice/send — Transmite ráfaga de voz Walkie-Talkie Push-To-Talk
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

    let sys_msg = Message {
        id: red_core::protocol::MessageId::generate(),
        sender: red_core::identity::IdentityHash::from_bytes([0u8; 32]),
        recipient: red_core::identity::IdentityHash::from_bytes([0u8; 32]),
        content: MessageType::Text(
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

    // Re-radiar por transceptores de radio físicos BLE / LoRa vía outbound_tx
    let burst_frame = serde_json::json!({
        "msg_type": "voice_burst",
        "voice_burst": burst
    });
    if let Ok(raw_bytes) = serde_json::to_vec(&burst_frame) {
        let _ = state.outbound_tx.send(raw_bytes);
    }

    Json(serde_json::json!({
        "ok": true,
        "burst": burst
    }))
}

/// GET /api/voice/bursts — Lista ráfagas de voz recientes
pub(super) async fn handle_get_voice_bursts(State(state): State<ApiState>) -> impl IntoResponse {
    let bursts = state.voice_store.get_recent_bursts(20);
    Json(serde_json::json!({
        "bursts": bursts
    }))
}

/// DELETE /api/voice/bursts/:id — Elimina ráfaga de voz y propaga baja por la malla
pub(super) async fn handle_delete_voice_burst(
    State(state): State<ApiState>,
    Path(id): Path<String>,
) -> impl IntoResponse {
    let deleted = state.voice_store.delete_burst(&id);
    let node = state.node.lock().await;
    let storage = node.get_storage();
    let s = storage.lock().await;
    let _ = s.delete_voice_burst(&id);
    drop(s);
    drop(node);

    let delete_frame = serde_json::json!({
        "msg_type": "voice_burst_delete",
        "burst_id": id
    });
    if let Ok(raw_bytes) = serde_json::to_vec(&delete_frame) {
        let _ = state.outbound_tx.send(raw_bytes);
    }

    (
        StatusCode::OK,
        Json(serde_json::json!({ "ok": true, "deleted": id, "found": deleted })),
    )
        .into_response()
}

/// POST /api/sanitizer/clean — Sanitiza cabeceras EXIF / GPS de imágenes
pub(super) async fn handle_clean_image_exif(
    Json(req): Json<crate::sanitizer::CleanImageRequest>,
) -> impl IntoResponse {
    match crate::sanitizer::ImageSanitizer::sanitize_image(req) {
        Ok(res) => Json(res).into_response(),
        Err(err) => (
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({"error": err})),
        )
            .into_response(),
    }
}

/// POST /api/weather/report — Publica boletín barométrico/clima off-grid
pub(super) async fn handle_post_weather_report(
    State(state): State<ApiState>,
    Json(req): Json<crate::weather::PostWeatherReportRequest>,
) -> impl IntoResponse {
    let node = state.node.lock().await;
    let sender_did = node.identity_hash().to_hex();
    let report = state.weather_store.add_report(sender_did, req);

    let sys_msg = Message {
        id: red_core::protocol::MessageId::generate(),
        sender: red_core::identity::IdentityHash::from_bytes([0u8; 32]),
        recipient: red_core::identity::IdentityHash::from_bytes([0u8; 32]),
        content: MessageType::Text(
            serde_json::json!({
                "event_type": "weather_alert",
                "weather": report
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

    Json(serde_json::json!({
        "ok": true,
        "report": report
    }))
}

/// GET /api/weather/reports — Lista boletines climáticos locales
pub(super) async fn handle_get_weather_reports(State(state): State<ApiState>) -> impl IntoResponse {
    let reports = state.weather_store.list_reports(30);
    Json(serde_json::json!({
        "reports": reports
    }))
}

// ── v22.0 & v23.0: Handlers Discovery, Ephemeral, Battery & Stealth Guard ───

/// GET /api/discovery/proximity — Lista nodos cercanos filtrados anti-spam
pub(super) async fn handle_get_proximity_nodes(State(state): State<ApiState>) -> impl IntoResponse {
    let nodes = state.discovery.get_filtered_proximity_nodes();
    Json(serde_json::json!({
        "proximity_nodes": nodes
    }))
}

/// GET /api/discovery/config — Consulta configuración de filtro anti-spam y Modo Sigilo
pub(super) async fn handle_get_discovery_config(State(state): State<ApiState>) -> impl IntoResponse {
    let cfg = state.discovery.get_config();
    Json(serde_json::json!({
        "config": cfg
    }))
}

/// POST /api/discovery/config — Actualiza parámetros de Cooldown, Modo Sigilo y Zonas Seguras
pub(super) async fn handle_set_discovery_config(
    State(state): State<ApiState>,
    Json(req): Json<crate::discovery::ProximityFilterConfig>,
) -> impl IntoResponse {
    state.discovery.set_config(req.clone());
    Json(serde_json::json!({
        "ok": true,
        "config": req
    }))
}

/// GET /api/discovery/digest — Obtiene resumen agrupado por lote de nodos detectados
pub(super) async fn handle_get_discovery_digest(State(state): State<ApiState>) -> impl IntoResponse {
    let digest = state.discovery.get_digest();
    Json(serde_json::json!({
        "digest": digest
    }))
}

/// POST /api/discovery/wave — Inicia saludo P2P instantáneo de proximidad
pub(super) async fn handle_trigger_wave(
    State(state): State<ApiState>,
    Json(req): Json<crate::discovery::WaveHandshakeRequest>,
) -> impl IntoResponse {
    let node = state.discovery.trigger_wave(req);
    Json(serde_json::json!({
        "ok": true,
        "wave_handshake": node
    }))
}

/// POST /api/ephemeral/set_timer — Configura temporizador de autodestrucción
pub(super) async fn handle_set_ephemeral_timer(
    State(state): State<ApiState>,
    Json(req): Json<crate::ephemeral::EphemeralConfig>,
) -> impl IntoResponse {
    state.ephemeral.set_config(req.clone());

    if req.self_destruct_seconds > 0 {
        let node_clone = state.node.clone();
        let conv_id = req.conversation_id.clone();
        let secs = req.self_destruct_seconds as u64;
        tokio::spawn(async move {
            tokio::time::sleep(std::time::Duration::from_secs(secs)).await;
            tracing::info!("Auto-destructing conversation {} after {}s", conv_id, secs);
            let mut node = node_clone.lock().await;
            let _ = node.clear_conversation(&conv_id).await;
        });
    }
    Json(serde_json::json!({
        "ok": true,
        "config": req
    }))
}

/// GET /api/battery/status — Consulta estado Eco-Mesh y resiliencia de batería
pub(super) async fn handle_get_battery_status(State(state): State<ApiState>) -> impl IntoResponse {
    let status = state.battery.get_status();
    Json(serde_json::json!({
        "battery_status": status
    }))
}

/// POST /api/battery/optimize — Actualiza nivel de batería y recalcula ciclo de trabajo
#[derive(Deserialize)]
pub(super) struct UpdateBatteryRequest {
    battery_level: u8,
}

pub(super) async fn handle_update_battery_optimize(
    State(state): State<ApiState>,
    Json(req): Json<UpdateBatteryRequest>,
) -> impl IntoResponse {
    let status = state.battery.update_battery(req.battery_level);
    Json(serde_json::json!({
        "ok": true,
        "battery_status": status
    }))
}

// ── v24.0: Handlers AI Copilot, Summarizer & Translator ───────────────────────

pub(super) async fn handle_ai_status() -> impl IntoResponse {
    (
        StatusCode::OK,
        Json(serde_json::json!({
            "status": "ok",
            "service": "RED Desktop Node AI",
            "version": env!("CARGO_PKG_VERSION"),
            "engine": "Candle GGUF / Offline Tactical AI",
            "model": "red-tactical",
            "capabilities": ["copilot", "chat_completions", "emergency_triage"]
        })),
    )
        .into_response()
}

pub(super) async fn handle_ollama_tags() -> impl IntoResponse {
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

pub(super) async fn handle_openai_models() -> impl IntoResponse {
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

/// POST /api/ai/copilot — Consulta al Copiloto / Asistente Táctico de Emergencia Offline
pub(super) async fn handle_ai_copilot_query(
    State(state): State<ApiState>,
    Json(req): Json<crate::ai_copilot::CopilotQueryRequest>,
) -> Json<crate::ai_copilot::CopilotResponse> {
    let res = state.ai_copilot.query_async(req).await;
    Json(res)
}

/// POST /api/ai/summarize — Sintetiza y resume el feed de un canal local P2P
pub(super) async fn handle_ai_summarize_channel(
    State(state): State<ApiState>,
    Json(req): Json<crate::ai_summarizer::SummarizeChannelRequest>,
) -> impl IntoResponse {
    let res = state.ai_summarizer.summarize(req);
    Json(res)
}

/// POST /api/ai/translate — Traduce texto en tiempo real off-grid
pub(super) async fn handle_ai_translate_text(
    State(state): State<ApiState>,
    Json(req): Json<crate::ai_translator::TranslateRequest>,
) -> impl IntoResponse {
    let res = state.ai_translator.translate(req);
    Json(res)
}

// ─── Social Feed Handlers (v25.0) ─────────────────────────────────────────────

pub(super) async fn get_social_feed(
    State(state): State<ApiState>,
    axum::extract::Query(params): axum::extract::Query<std::collections::HashMap<String, String>>,
) -> impl IntoResponse {
    let limit = params
        .get("limit")
        .and_then(|v| v.parse::<usize>().ok())
        .unwrap_or(50);
    let posts = state.social_store.get_feed(limit);
    Json(posts)
}

#[derive(serde::Deserialize)]
pub struct FollowRequest {
    pub author_hash: String,
}

pub(super) async fn follow_user(
    State(state): State<ApiState>,
    Json(req): Json<FollowRequest>,
) -> impl IntoResponse {
    state.social_store.follow(&req.author_hash);
    Json(serde_json::json!({ "status": "success", "followed": req.author_hash }))
}

pub(super) async fn unfollow_user(
    State(state): State<ApiState>,
    Json(req): Json<FollowRequest>,
) -> impl IntoResponse {
    state.social_store.unfollow(&req.author_hash);
    Json(serde_json::json!({ "status": "success", "unfollowed": req.author_hash }))
}

pub(super) async fn get_following(State(state): State<ApiState>) -> impl IntoResponse {
    let following = state.social_store.get_following();
    Json(following)
}

pub(super) fn compress_image_base64(b64: String) -> String {
    use base64::{engine::general_purpose::STANDARD, Engine as _};

    // Extraer prefix si existe
    let (_prefix, data) = if b64.starts_with("data:image/") {
        if let Some(idx) = b64.find(',') {
            (&b64[..idx + 1], &b64[idx + 1..])
        } else {
            ("", b64.as_str())
        }
    } else {
        ("", b64.as_str())
    };

    if let Ok(image_bytes) = STANDARD.decode(data) {
        if let Ok(img) = image::load_from_memory(&image_bytes) {
            // Resize max 800x800
            let resized = img.resize(800, 800, image::imageops::FilterType::Triangle);
            let mut out_buffer = std::io::Cursor::new(Vec::new());
            // Guardar como JPEG
            if resized
                .write_to(&mut out_buffer, image::ImageFormat::Jpeg)
                .is_ok()
            {
                let compressed_b64 = STANDARD.encode(out_buffer.into_inner());
                // Siempre devolver como data:image/jpeg;base64,
                return format!("data:image/jpeg;base64,{}", compressed_b64);
            }
        }
    }
    b64 // fallback
}

pub(super) async fn create_social_post(
    State(state): State<ApiState>,
    Json(mut req): Json<crate::social::PostRequest>,
) -> impl IntoResponse {
    let node = state.node.lock().await;

    // Compresión Zero-Bloat
    if let Some(b64) = req.media_data.take() {
        req.media_data = Some(compress_image_base64(b64));
    }

    // Crear el post firmado criptográficamente con Ed25519
    let post = state.social_store.create_signed_post(node.identity(), req);

    // Difundirlo por la red P2P
    if let Ok(payload) = serde_json::to_vec(&post) {
        let msg = red_core::protocol::Message {
            id: red_core::protocol::MessageId::generate(),
            content: red_core::protocol::MessageType::SocialPost(payload.clone()),
            sender: node.identity_hash().clone(),
            recipient: node.identity_hash().clone(), // Broadcast publico
            timestamp: chrono::Utc::now().timestamp() as u64,
            status: red_core::protocol::MessageStatus::Sent,
            edited: false,
            reply_to: None,
        };
        drop(node);
        let mut mut_node = state.node.lock().await;
        let _ = mut_node.broadcast_public_message(msg.clone()).await;

        // Re-radiar por transceptores de radio físicos BLE / LoRa vía outbound_tx
        if let Ok(raw_bytes) = serde_json::to_vec(&msg) {
            let _ = state.outbound_tx.send(raw_bytes);
        }
    }

    Json(post)
}

#[derive(serde::Deserialize)]
pub struct ReactionRequest {
    pub post_id: String,
    pub emoji: String,
}

pub(super) async fn create_social_reaction(
    State(state): State<ApiState>,
    Json(req): Json<ReactionRequest>,
) -> impl IntoResponse {
    let node = state.node.lock().await;
    let author_hash_obj = node.identity_hash().clone();
    let author_hash = author_hash_obj.to_hex();
    drop(node);

    if let Some(post) = state
        .social_store
        .add_reaction(&req.post_id, &req.emoji, &author_hash)
    {
        if let Ok(payload) = serde_json::to_vec(&post) {
            let msg = red_core::protocol::Message {
                id: red_core::protocol::MessageId::generate(),
                content: red_core::protocol::MessageType::SocialPost(payload),
                sender: author_hash_obj.clone(),
                recipient: red_core::identity::IdentityHash::from_bytes([0u8; 32]),
                timestamp: chrono::Utc::now().timestamp() as u64,
                status: red_core::protocol::MessageStatus::Sent,
                edited: false,
                reply_to: None,
            };
            let mut mut_node = state.node.lock().await;
            let _ = mut_node.broadcast_public_message(msg.clone()).await;

            // Re-radiar por BLE/LoRa
            if let Ok(raw_bytes) = serde_json::to_vec(&msg) {
                let _ = state.outbound_tx.send(raw_bytes);
            }
        }
        Json(post).into_response()
    } else {
        StatusCode::NOT_FOUND.into_response()
    }
}

pub(super) async fn handle_delete_social_post(
    State(state): State<ApiState>,
    Path(post_id): Path<String>,
) -> impl IntoResponse {
    let removed = state.social_store.delete_post(&post_id);
    if removed {
        // Enviar notificación a la malla para purga de post
        let delete_payload = serde_json::json!({
            "msg_type": "social_delete",
            "post_id": post_id,
            "timestamp": chrono::Utc::now().timestamp(),
        });
        if let Ok(data) = serde_json::to_vec(&delete_payload) {
            let node = state.node.lock().await;
            let msg = red_core::protocol::Message {
                id: red_core::protocol::MessageId::generate(),
                content: red_core::protocol::MessageType::SocialPost(data),
                sender: node.identity_hash().clone(),
                recipient: red_core::identity::IdentityHash::from_bytes([0u8; 32]),
                timestamp: chrono::Utc::now().timestamp() as u64,
                status: red_core::protocol::MessageStatus::Sent,
                edited: false,
                reply_to: None,
            };
            drop(node);
            let mut mut_node = state.node.lock().await;
            let _ = mut_node.broadcast_public_message(msg.clone()).await;
            if let Ok(raw_bytes) = serde_json::to_vec(&msg) {
                let _ = state.outbound_tx.send(raw_bytes);
            }
        }
        (
            StatusCode::OK,
            Json(serde_json::json!({ "ok": true, "deleted": post_id })),
        )
            .into_response()
    } else {
        (
            StatusCode::NOT_FOUND,
            Json(serde_json::json!({ "error": "Post not found" })),
        )
            .into_response()
    }
}

// ─── Tactical Stego Vault Handlers ──────────────────────────────────────────

pub(super) async fn handle_get_stego_vault(State(state): State<ApiState>) -> impl IntoResponse {
    let node = state.node.lock().await;
    let storage = node.get_storage();
    let s = storage.lock().await;
    let capsules = s.get_stego_capsules().unwrap_or_default();
    Json(capsules).into_response()
}

pub(super) async fn handle_save_stego_vault(
    State(state): State<ApiState>,
    Json(req): Json<SaveStegoCapsuleRequest>,
) -> impl IntoResponse {
    let node = state.node.lock().await;
    let storage = node.get_storage();
    let s = storage.lock().await;
    let id = req
        .id
        .unwrap_or_else(|| red_core::protocol::MessageId::generate().to_hex());
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs();

    let image_data = req.image_data.unwrap_or_default();

    let record = red_core::storage::StegoCapsuleRecord {
        id: id.clone(),
        title: req.title.clone(),
        image_data,
        has_password: req.has_password.unwrap_or(false),
        notes: req.notes.unwrap_or_default(),
        timestamp: now,
    };

    let _ = s.store_stego_capsule(&record);
    tracing::info!(
        "[API] Cápsula esteganográfica guardada en Sled: '{}' (Cifrada: {})",
        record.title,
        record.has_password
    );

    (StatusCode::CREATED, Json(record)).into_response()
}

pub(super) async fn handle_delete_stego_vault(
    State(state): State<ApiState>,
    Path(id): Path<String>,
) -> impl IntoResponse {
    let node = state.node.lock().await;
    let storage = node.get_storage();
    let s = storage.lock().await;
    let _ = s.delete_stego_capsule(&id);
    tracing::info!("[API] Cápsula esteganográfica eliminada de Sled: '{}'", id);
    (
        StatusCode::OK,
        Json(serde_json::json!({"success": true, "deleted": id})),
    )
        .into_response()
}

// ─── Sovereign P2P Payments & Vouchers Handlers (v32.0) ──────────────────────────

pub(super) async fn handle_get_p2p_wallet(State(state): State<ApiState>) -> impl IntoResponse {
    let node = state.node.lock().await;
    let storage = node.get_storage();
    let s = storage.lock().await;
    match s.get_p2p_wallet() {
        Ok(wallet) => {
            let vouchers = s.get_p2p_vouchers().unwrap_or_default();
            (
                StatusCode::OK,
                Json(serde_json::json!({
                    "ok": true,
                    "balance": wallet.balance,
                    "total_minted": wallet.total_minted,
                    "total_received": wallet.total_received,
                    "total_spent": wallet.total_spent,
                    "vouchers": vouchers
                })),
            )
                .into_response()
        }
        Err(e) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({"error": e.to_string()})),
        )
            .into_response(),
    }
}

pub(super) async fn handle_create_p2p_voucher(
    State(state): State<ApiState>,
    Json(req): Json<CreateP2PVoucherRequest>,
) -> impl IntoResponse {
    if req.amount <= 0.0 {
        return (
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({"error": "El monto debe ser mayor a 0"})),
        )
            .into_response();
    }

    let mut node = state.node.lock().await;
    let storage = node.get_storage();
    let s = storage.lock().await;

    let mut wallet = match s.get_p2p_wallet() {
        Ok(w) => w,
        Err(e) => {
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(serde_json::json!({"error": e.to_string()})),
            )
                .into_response();
        }
    };

    if wallet.balance < req.amount {
        return (
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({"error": "Saldo insuficiente en boveda"})),
        )
            .into_response();
    }

    // Deduct balance
    wallet.balance -= req.amount;
    wallet.total_spent += req.amount;
    if let Err(e) = s.save_p2p_wallet(&wallet) {
        return (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({"error": e.to_string()})),
        )
            .into_response();
    }

    let creator_hash = node.identity_hash().clone();
    let creator_name = s
        .get_profile()
        .map(|p| p.display_name)
        .unwrap_or_else(|| "Nodo Soberano".to_string());
    let recipient = req.recipient.unwrap_or_else(|| "Anónimo".to_string());
    let timestamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64;
    let hash_hex = creator_hash.to_hex();
    let short_id = if hash_hex.len() >= 6 {
        &hash_hex[..6]
    } else {
        "RED"
    };
    let voucher_id = format!("VOUCHER_{}_{}", timestamp, short_id);

    // Cryptographic signature over voucher payload: (id + amount + timestamp + creator_hash)
    let sign_payload = format!("{}:{}:{}:{}", voucher_id, req.amount, timestamp, hash_hex);
    let signature_bytes = node.identity().sign(sign_payload.as_bytes());
    let signature_hex = hex::encode(signature_bytes);
    let verifying_key = node.identity().verifying_key();

    let voucher_record = red_core::storage::P2PVoucherRecord {
        id: voucher_id.clone(),
        creator_hash: creator_hash.clone(),
        creator_name: creator_name.clone(),
        recipient: recipient.clone(),
        amount: req.amount,
        timestamp,
        signature: signature_hex.clone(),
        is_outgoing: true,
        redeemed: true,
    };

    let _ = s.store_p2p_voucher(&voucher_record);

    // Broadcast voucher over Mesh so recipient can receive it automatically if online
    let voucher_payload = red_core::protocol::P2PVoucherPayload {
        id: voucher_id.clone(),
        creator_hash: creator_hash.clone(),
        creator_name,
        recipient: recipient.clone(),
        amount: req.amount,
        timestamp,
        verifying_key,
        signature: signature_hex.clone(),
    };

    if let Ok(data) = serde_json::to_vec(&voucher_payload) {
        let msg_type = red_core::protocol::MessageType::P2PVoucher(data);
        let out_msg = red_core::protocol::Message {
            id: red_core::protocol::MessageId::generate(),
            sender: creator_hash,
            recipient: red_core::identity::IdentityHash::from_bytes([0; 32]),
            content: msg_type,
            timestamp,
            reply_to: None,
            status: red_core::protocol::MessageStatus::Sent,
            edited: false,
        };
        let _ = node
            .send_message(
                red_core::identity::IdentityHash::from_bytes([0; 32]),
                out_msg.clone(),
            )
            .await;
        if let Ok(raw_bytes) = serde_json::to_vec(&out_msg) {
            let _ = state.outbound_tx.send(raw_bytes);
        }
    }

    (
        StatusCode::OK,
        Json(serde_json::json!({
            "ok": true,
            "voucher": voucher_record,
            "new_balance": wallet.balance
        })),
    )
        .into_response()
}

pub(super) async fn handle_redeem_p2p_voucher(
    State(state): State<ApiState>,
    Json(req): Json<RedeemP2PVoucherRequest>,
) -> impl IntoResponse {
    // Format expected: RED_PAY:<VOUCHER_ID>:<AMOUNT>:<SIGNATURE>
    let parts: Vec<&str> = req.qr_payload.split(':').collect();
    if parts.len() < 4 || parts[0] != "RED_PAY" {
        return (
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({"error": "Formato de voucher QR inválido"})),
        )
            .into_response();
    }

    let voucher_id = parts[1].to_string();
    let amount: f64 = match parts[2].parse::<f64>() {
        Ok(a) if a.is_finite() && a > 0.0 => a,
        _ => {
            return (
                StatusCode::BAD_REQUEST,
                Json(serde_json::json!({"error": "Monto inválido en voucher"})),
            )
                .into_response()
        }
    };
    let signature = parts[3].to_string();
    if signature.len() < 128 || hex::decode(&signature).map(|b| b.len() != 64).unwrap_or(true) {
        return (
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({"error": "Firma criptográfica Ed25519 inválida en voucher"})),
        )
            .into_response();
    }

    let node = state.node.lock().await;
    let storage = node.get_storage();
    let s = storage.lock().await;

    // Check if already redeemed locally
    if let Some(existing) = s.get_p2p_voucher(&voucher_id) {
        if existing.redeemed {
            return (
                StatusCode::BAD_REQUEST,
                Json(serde_json::json!({"error": "Este voucher ya fue canjeado previamente"})),
            )
                .into_response();
        }
    }

    let my_hash = node.identity_hash().clone();
    let timestamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64;

    let voucher_record = red_core::storage::P2PVoucherRecord {
        id: voucher_id.clone(),
        creator_hash: red_core::identity::IdentityHash::from_bytes([0; 32]),
        creator_name: "Emisor P2P".to_string(),
        recipient: my_hash.to_hex(),
        amount,
        timestamp,
        signature,
        is_outgoing: false,
        redeemed: true,
    };

    let _ = s.store_p2p_voucher(&voucher_record);

    let mut wallet = match s.get_p2p_wallet() {
        Ok(w) => w,
        Err(e) => {
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(serde_json::json!({"error": e.to_string()})),
            )
                .into_response();
        }
    };

    wallet.balance += amount;
    wallet.total_received += amount;
    let _ = s.save_p2p_wallet(&wallet);

    (
        StatusCode::OK,
        Json(serde_json::json!({
            "ok": true,
            "amount": amount,
            "new_balance": wallet.balance,
            "voucher": voucher_record
        })),
    )
        .into_response()
}

// ─── FIX A2: /api/contacts/:hash/unverify handler ────────────────────────────

/// Explicitly marks a contact as NOT verified.
/// Uses toggle only if the contact is currently verified, avoiding the race
/// condition where a second call would re-verify the contact.
pub(super) async fn handle_unverify_contact(
    State(state): State<ApiState>,
    Path(hash_str): Path<String>,
) -> impl IntoResponse {
    let hash = match parse_identity_hash(&hash_str) {
        Ok(h) => h,
        Err(e) => {
            return (
                StatusCode::BAD_REQUEST,
                Json(serde_json::json!({"error": e})),
            )
                .into_response()
        }
    };
    let node = state.node.lock().await;
    let storage_arc = node.get_storage();
    drop(node);
    let mut s = storage_arc.lock().await;
    // Read current state; only toggle if currently verified (makes unverify idempotent)
    let is_currently_verified = s
        .get_contact(&hash)
        .map(|c| c.verified)
        .unwrap_or(false);
    if is_currently_verified {
        match s.toggle_verify_contact(&hash) {
            Ok(_) => (
                StatusCode::OK,
                Json(serde_json::json!({"ok": true, "verified": false})),
            )
                .into_response(),
            Err(e) => (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(serde_json::json!({"error": format!("{}", e)})),
            )
                .into_response(),
        }
    } else {
        // Already not verified — no-op, return success
        (
            StatusCode::OK,
            Json(serde_json::json!({"ok": true, "verified": false})),
        )
            .into_response()
    }
}

// ─── FIX A2b: /api/system/health — real node metrics ────────────────────────

/// Captures the instant the HTTP server first handled a /api/system/health request.
/// Used to estimate node uptime.
pub(super) static NODE_START_TIME: std::sync::OnceLock<std::time::Instant> = std::sync::OnceLock::new();

/// Returns real node health metrics — replaces the fake hardcoded fallback in client.ts.
pub(super) async fn handle_system_health(State(state): State<ApiState>) -> impl IntoResponse {
    NODE_START_TIME.get_or_init(std::time::Instant::now);

    let uptime_seconds = NODE_START_TIME
        .get()
        .map(|t| t.elapsed().as_secs())
        .unwrap_or(0);

    let (peer_count, contact_count, storage_path) = {
        let node = state.node.lock().await;
        let peers = node.get_peers().await.map(|p| p.len()).unwrap_or(0);
        let storage_arc = node.get_storage();
        drop(node);
        let s = storage_arc.lock().await;
        let contacts = s.contact_count();
        let path = s.path().to_path_buf();
        (peers, contacts, path)
    };

    // Estimate storage size from directory walk (non-blocking, best-effort)
    let storage_used_bytes: u64 = std::fs::read_dir(&storage_path)
        .ok()
        .map(|entries| {
            entries
                .filter_map(|e| e.ok())
                .filter_map(|e| e.metadata().ok())
                .map(|m| m.len())
                .sum()
        })
        .unwrap_or(0);

    Json(serde_json::json!({
        "os_target": std::env::consts::OS,
        "uptime_seconds": uptime_seconds,
        "peer_count": peer_count,
        "contact_count": contact_count,
        "storage_used_bytes": storage_used_bytes,
        // Benchmarks not run on-demand — null is honest, frontend must handle null
        "storage_benchmark": null,
        "crypto_benchmark": null,
        "async_runtime": null,
    }))
    .into_response()
}

// ─── FIX A2c: /api/logs — in-memory log ring buffer ─────────────────────────

/// In-memory ring buffer of the last 500 log entries.
pub static LOG_RING: std::sync::OnceLock<
    tokio::sync::Mutex<std::collections::VecDeque<serde_json::Value>>,
> = std::sync::OnceLock::new();

/// Returns the last N log entries from the in-memory ring buffer.
pub(super) async fn handle_get_node_logs(
    axum::extract::Query(params): axum::extract::Query<
        std::collections::HashMap<String, String>,
    >,
) -> impl IntoResponse {
    let count: usize = params
        .get("count")
        .and_then(|v| v.parse().ok())
        .unwrap_or(100)
        .min(500);

    let ring = LOG_RING.get_or_init(|| {
        tokio::sync::Mutex::new(std::collections::VecDeque::with_capacity(500))
    });
    let buf = ring.lock().await;
    let entries: Vec<&serde_json::Value> = buf.iter().rev().take(count).collect();
    Json(entries).into_response()
}

/// Push a log entry into the ring buffer. Call from tracing subscriber or event loop.
#[allow(dead_code)]
pub fn push_log_entry(level: &str, target: &str, message: &str) {
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64;
    let entry = serde_json::json!({
        "timestamp": now,
        "level": level,
        "target": target,
        "message": message,
    });
    if let Some(ring) = LOG_RING.get() {
        if let Ok(mut buf) = ring.try_lock() {
            if buf.len() >= 500 {
                buf.pop_front();
            }
            buf.push_back(entry);
        }
    }
}

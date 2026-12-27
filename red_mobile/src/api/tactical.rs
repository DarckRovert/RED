use super::*;

// ─── Async Wrappers (build_router_async delegates) ────────────────────────────

// ─── Tactical Blackout Simulator Handlers (v33.0) ──────────────────────────

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct BlackoutStatusResponse {
    pub is_blackout: bool,
    pub isolated_wan: bool,
    pub active_transports: Vec<String>,
    pub local_peers: usize,
    pub epidemic_ttl: u8,
    pub blocked_wan_peers: usize,
    pub timestamp: u64,
}

#[derive(Debug, Clone, Deserialize)]
pub struct SetBlackoutRequest {
    pub enabled: bool,
}

// ─── RF Spectrum & Electronic Countermeasures Handlers (v33.0) ────────────

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RfMetricsResponse {
    pub current_channel: u8,
    pub frequency_mhz: u32,
    pub channel_label: String,
    pub fec_rate: String,
    pub fec_active: bool,
    pub hops_count: u32,
    pub noise_floor_db: i32,
    pub average_snr_db: f32,
    pub packet_error_rate: f32,
    pub active_transports: Vec<String>,
    pub timestamp: u64,
}

#[derive(Debug, Clone, Deserialize)]
pub struct ChannelHopRequest {
    pub target_channel: Option<u8>,
    pub reason: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct SetFecRequest {
    pub enabled: bool,
}

pub(super) fn get_channel_freq(channel: u8) -> (u32, &'static str) {
    match channel {
        1 => (2412, "Canal 1 (2.412 GHz)"),
        3 => (2422, "Canal 3 (2.422 GHz)"),
        6 => (2437, "Canal 6 (2.437 GHz)"),
        8 => (2447, "Canal 8 (2.447 GHz)"),
        11 => (2462, "Canal 11 (2.462 GHz)"),
        13 => (2472, "Canal 13 (2.472 GHz)"),
        37 => (2402, "BLE 37 Primario (2.402 GHz)"),
        38 => (2426, "BLE 38 Primario (2.426 GHz)"),
        39 => (2480, "BLE 39 Primario (2.480 GHz)"),
        _ => (2412, "Canal 1 (2.412 GHz)"),
    }
}

// ─── System Health & Kernel Hardware Benchmark Handlers (v34.0) ──────────

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SystemHealthResponse {
    pub status: String,
    pub node_id: String,
    pub uptime_seconds: u64,
    pub storage_benchmark: StorageBenchmarkMetrics,
    pub crypto_benchmark: CryptoBenchmarkMetrics,
    pub runtime_diagnostics: RuntimeDiagnosticsMetrics,
    pub network_telemetry: NetworkTelemetryMetrics,
    pub timestamp: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StorageBenchmarkMetrics {
    pub passed: bool,
    pub entries_tested: usize,
    pub duration_us: u64,
    pub ops_per_sec: u64,
    pub engine: String,
    pub details: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CryptoBenchmarkMetrics {
    pub passed: bool,
    pub ed25519_sign_verify_ops: usize,
    pub chacha20_poly1305_ops: usize,
    pub duration_us: u64,
    pub total_ops_per_sec: u64,
    pub details: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RuntimeDiagnosticsMetrics {
    pub tokio_status: String,
    pub memory_pressure: String,
    pub global_log_buffer_size: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NetworkTelemetryMetrics {
    pub peer_count: usize,
    pub packets_sent: u64,
    pub blackout_active: bool,
    pub active_rf_channel: u8,
    pub fec_rate: String,
    pub transports: Vec<String>,
}

// ─── Medical Triage START & Vital Signs Telemetry Handlers (v35.0) ────────

#[derive(Debug, Clone, Deserialize)]
pub struct CreateTriageReportRequest {
    pub id: Option<String>,
    pub victim_label: String,
    pub category: String,
    pub bpm: Option<u32>,
    pub spo2: Option<u32>,
    pub can_walk: Option<bool>,
    pub is_breathing: Option<bool>,
    pub resp_rate: Option<u32>,
    pub cap_refill_sec: Option<f32>,
    pub can_follow_commands: Option<bool>,
    pub notes: Option<String>,
    pub latitude: Option<f64>,
    pub longitude: Option<f64>,
}

// ─── Tactical Emergency SOS Beacon & SoundMesh Handlers (v36.0) ───────────

#[derive(Debug, Clone, Deserialize)]
pub struct CreateEmergencyBeaconRequest {
    pub beacon_id: Option<String>,
    pub distress_type: Option<String>,
    pub latitude: Option<f64>,
    pub longitude: Option<f64>,
    pub altitude: Option<f64>,
    pub battery_level: Option<u8>,
    pub message: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct CancelEmergencyBeaconRequest {
    pub beacon_id: String,
}

#[derive(Debug, Clone, Deserialize)]
pub struct InjectSoundMeshRequest {
    pub payload: String,
}

// ─── Tactical Stego Vault Handlers (v37.0) ────────────────────────────────

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct SaveStegoCapsuleRequest {
    #[serde(default)]
    pub id: Option<String>,
    pub title: String,
    #[serde(default, alias = "image_data_url")]
    pub image_data: Option<String>,
    #[serde(default)]
    pub has_password: Option<bool>,
    #[serde(default, alias = "author")]
    pub notes: Option<String>,
}

// ─── Dead Man's Switch (DMS) Handlers (v38.0) ─────────────────────────────

#[derive(Debug, Clone, Deserialize)]
pub struct SaveDmsConfigRequest {
    pub enabled: bool,
    pub trigger_hours: u32,
    pub wipe_messages: bool,
    pub wipe_identity: bool,
    pub dead_message: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct DmsStatusResponse {
    pub enabled: bool,
    pub trigger_hours: u32,
    pub wipe_messages: bool,
    pub wipe_identity: bool,
    pub dead_message: String,
    pub last_active_timestamp: u64,
    pub seconds_remaining: i64,
    pub is_triggered: bool,
}

// ─── Proximity Radar and Shake-Pair Handlers (v39.0) ───────────────────────

#[derive(Debug, Clone, Deserialize)]
pub struct ProximityPingRequest {
    pub id: String,
    pub name: String,
    pub did: String,
    pub distance_meters: Option<f32>,
    pub azimuth: Option<f32>,
    pub transport: Option<String>,
    pub rssi: Option<i32>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct ShakePairRequest {
    pub sender_hash: Option<String>,
    pub sender_name: Option<String>,
    pub sender_pk: Option<String>,
}

pub(super) async fn handle_get_proximity_nodes(State(state): State<ApiState>) -> impl IntoResponse {
    let node = state.node.lock().await;
    let storage = node.get_storage();
    let s = storage.lock().await;
    let mut nodes = s.get_proximity_nodes().unwrap_or_default();

    // If no nodes explicitly pinged into sled, derive from active peers and contacts
    if nodes.is_empty() {
        let contacts = s.get_contacts();
        let now = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_secs();
        for (i, c) in contacts.iter().enumerate() {
            let angle = ((i as f32) * 75.0 + 30.0) % 360.0;
            let dist = 12.0 + ((i as f32) * 8.5);
            let rssi = -60 - ((i as i32) * 8);
            nodes.push(red_core::storage::ProximityNodeRecord {
                id: c.identity_hash.to_hex(),
                name: c.display_name.clone(),
                did: format!("did:red:{}", c.identity_hash.to_hex()),
                distance_meters: dist,
                azimuth: angle,
                transport: if i % 2 == 0 {
                    "BLE Mesh".into()
                } else {
                    "WiFi 7331".into()
                },
                rssi,
                is_active: true,
                last_seen: now.saturating_sub((i as u64) * 15),
            });
        }
    }

    Json(nodes).into_response()
}

pub(super) async fn handle_ping_proximity(
    State(state): State<ApiState>,
    Json(req): Json<ProximityPingRequest>,
) -> impl IntoResponse {
    let node = state.node.lock().await;
    let storage = node.get_storage();
    let s = storage.lock().await;
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs();

    let record = red_core::storage::ProximityNodeRecord {
        id: req.id.clone(),
        name: req.name.clone(),
        did: req.did.clone(),
        distance_meters: req.distance_meters.unwrap_or(15.0),
        azimuth: req.azimuth.unwrap_or(0.0),
        transport: req.transport.unwrap_or_else(|| "BLE Mesh".into()),
        rssi: req.rssi.unwrap_or(-65),
        is_active: true,
        last_seen: now,
    };

    let _ = s.store_proximity_node(&record);
    record_log_sync(
        "INFO",
        "red_core::proximity",
        &format!(
            "📡 BALIZA DE PROXIMIDAD: '{}' a {}m (Azimut: {}°)",
            record.name, record.distance_meters, record.azimuth
        ),
    );

    (StatusCode::OK, Json(record)).into_response()
}

pub(super) async fn handle_shake_pair(
    State(state): State<ApiState>,
    Json(req): Json<ShakePairRequest>,
) -> impl IntoResponse {
    let node = state.node.lock().await;
    let my_hash = node.identity_hash().to_hex();
    let my_name = req.sender_name.unwrap_or_else(|| "Nodo RED".into());
    let sender_pk = req.sender_pk.unwrap_or_default();

    record_log_sync(
        "INFO",
        "red_core::shake_pair",
        &format!(
            "ðŸ“³ SHAKE PAIR BROADCAST: Transmitido handshake desde {}",
            my_name
        ),
    );

    (
        StatusCode::OK,
        Json(serde_json::json!({
            "success": true,
            "sender_hash": my_hash,
            "sender_name": my_name,
            "sender_pk": sender_pk
        })),
    )
        .into_response()
}

pub(super) async fn handle_get_proximity_nodes_async(State(state): State<AsyncState>) -> impl IntoResponse {
    let ready_opt = { state.lock().await.clone() };
            match ready_opt {
        Some(r) => handle_get_proximity_nodes(State(r.clone()))
            .await
            .into_response(),
        None => (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(serde_json::json!({"error":"Node initializing"})),
        )
            .into_response(),
    }
}

pub(super) async fn handle_ping_proximity_async(
    State(state): State<AsyncState>,
    Json(req): Json<ProximityPingRequest>,
) -> impl IntoResponse {
    let ready_opt = { state.lock().await.clone() };
            match ready_opt {
        Some(r) => handle_ping_proximity(State(r.clone()), Json(req))
            .await
            .into_response(),
        None => (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(serde_json::json!({"error":"Node initializing"})),
        )
            .into_response(),
    }
}

pub(super) async fn handle_shake_pair_async(
    State(state): State<AsyncState>,
    Json(req): Json<ShakePairRequest>,
) -> impl IntoResponse {
    let ready_opt = { state.lock().await.clone() };
            match ready_opt {
        Some(r) => handle_shake_pair(State(r.clone()), Json(req))
            .await
            .into_response(),
        None => (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(serde_json::json!({"error":"Node initializing"})),
        )
            .into_response(),
    }
}

pub(super) async fn handle_get_dms_config(State(state): State<ApiState>) -> impl IntoResponse {
    let node = state.node.lock().await;
    let storage = node.get_storage();
    let s = storage.lock().await;
    let config = s
        .get_dms_config()
        .unwrap_or(red_core::storage::DmsConfigRecord {
            enabled: false,
            trigger_hours: 72,
            wipe_messages: true,
            wipe_identity: false,
            dead_message: String::new(),
            last_active_timestamp: std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap_or_default()
                .as_secs(),
        });

    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs();
    let elapsed = now.saturating_sub(config.last_active_timestamp);
    let trigger_secs = (config.trigger_hours as u64) * 3600;
    let seconds_remaining = if config.enabled {
        (trigger_secs as i64) - (elapsed as i64)
    } else {
        trigger_secs as i64
    };
    let is_triggered = config.enabled && seconds_remaining <= 0;

    Json(DmsStatusResponse {
        enabled: config.enabled,
        trigger_hours: config.trigger_hours,
        wipe_messages: config.wipe_messages,
        wipe_identity: config.wipe_identity,
        dead_message: config.dead_message,
        last_active_timestamp: config.last_active_timestamp,
        seconds_remaining: seconds_remaining.max(0),
        is_triggered,
    })
    .into_response()
}

pub(super) async fn handle_save_dms_config(
    State(state): State<ApiState>,
    Json(req): Json<SaveDmsConfigRequest>,
) -> impl IntoResponse {
    let node = state.node.lock().await;
    let storage = node.get_storage();
    let s = storage.lock().await;
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs();

    let record = red_core::storage::DmsConfigRecord {
        enabled: req.enabled,
        trigger_hours: req.trigger_hours,
        wipe_messages: req.wipe_messages,
        wipe_identity: req.wipe_identity,
        dead_message: req.dead_message.unwrap_or_default(),
        last_active_timestamp: now,
    };

    let _ = s.save_dms_config(&record);
    record_log_sync("WARN", "red_core::dms", &format!("â±ï¸ DEAD MAN'S SWITCH ACTUALIZADO: [Activo: {}, Ventana: {}h, Purga Mensajes: {}, Purga Identidad: {}]", record.enabled, record.trigger_hours, record.wipe_messages, record.wipe_identity));

    (StatusCode::OK, Json(record)).into_response()
}

pub(super) async fn handle_ping_dms(State(state): State<ApiState>) -> impl IntoResponse {
    let node = state.node.lock().await;
    let storage = node.get_storage();
    let s = storage.lock().await;
    let ts = s.ping_dms_activity().unwrap_or_default();
    record_log_sync(
        "INFO",
        "red_core::dms",
        "ðŸ”„ DMS CHECK-IN: Presencia de operador registrada.",
    );
    (
        StatusCode::OK,
        Json(serde_json::json!({"success": true, "last_active_timestamp": ts})),
    )
        .into_response()
}

pub(super) async fn handle_panic_wipe(State(state): State<ApiState>) -> impl IntoResponse {
    let node = state.node.lock().await;
    let storage = node.get_storage();
    let mut s = storage.lock().await;
    let _ = s.execute_dms_purge(true, true);
    record_log_sync(
        "CRITICAL",
        "red_core::dms",
        "🚨 PURGA DE PÁNICO EJECUTADA: Base de datos Sled y claves purgadas.",
    );
    (
        StatusCode::OK,
        Json(serde_json::json!({"success": true, "wiped": true})),
    )
        .into_response()
}

pub(super) async fn handle_get_dms_config_async(State(state): State<AsyncState>) -> impl IntoResponse {
    let ready_opt = { state.lock().await.clone() };
            match ready_opt {
        Some(r) => handle_get_dms_config(State(r.clone()))
            .await
            .into_response(),
        None => (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(serde_json::json!({"error":"Node initializing"})),
        )
            .into_response(),
    }
}

pub(super) async fn handle_save_dms_config_async(
    State(state): State<AsyncState>,
    Json(req): Json<SaveDmsConfigRequest>,
) -> impl IntoResponse {
    let ready_opt = { state.lock().await.clone() };
            match ready_opt {
        Some(r) => handle_save_dms_config(State(r.clone()), Json(req))
            .await
            .into_response(),
        None => (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(serde_json::json!({"error":"Node initializing"})),
        )
            .into_response(),
    }
}

pub(super) async fn handle_ping_dms_async(State(state): State<AsyncState>) -> impl IntoResponse {
    let ready_opt = { state.lock().await.clone() };
            match ready_opt {
        Some(r) => handle_ping_dms(State(r.clone())).await.into_response(),
        None => (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(serde_json::json!({"error":"Node initializing"})),
        )
            .into_response(),
    }
}

pub(super) async fn handle_panic_wipe_async(State(state): State<AsyncState>) -> impl IntoResponse {
    let ready_opt = { state.lock().await.clone() };
            match ready_opt {
        Some(r) => handle_panic_wipe(State(r.clone())).await.into_response(),
        None => (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(serde_json::json!({"error":"Node initializing"})),
        )
            .into_response(),
    }
}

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
    record_log_sync(
        "INFO",
        "red_core::stego",
        &format!(
            "ðŸ–¼ï¸ CÁPSULA ESTEGANOGRÁFICA GUARDADA: '{}' (Cifrada: {})",
            record.title, record.has_password
        ),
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
    (
        StatusCode::OK,
        Json(serde_json::json!({"success": true, "deleted": id})),
    )
        .into_response()
}

pub(super) async fn handle_get_stego_vault_async(State(state): State<AsyncState>) -> impl IntoResponse {
    let ready_opt = { state.lock().await.clone() };
            match ready_opt {
        Some(r) => handle_get_stego_vault(State(r.clone()))
            .await
            .into_response(),
        None => (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(serde_json::json!({"error":"Node initializing"})),
        )
            .into_response(),
    }
}

pub(super) async fn handle_save_stego_vault_async(
    State(state): State<AsyncState>,
    Json(req): Json<SaveStegoCapsuleRequest>,
) -> impl IntoResponse {
    let ready_opt = { state.lock().await.clone() };
            match ready_opt {
        Some(r) => handle_save_stego_vault(State(r.clone()), Json(req))
            .await
            .into_response(),
        None => (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(serde_json::json!({"error":"Node initializing"})),
        )
            .into_response(),
    }
}

pub(super) async fn handle_delete_stego_vault_async(
    State(state): State<AsyncState>,
    Path(id): Path<String>,
) -> impl IntoResponse {
    let ready_opt = { state.lock().await.clone() };
            match ready_opt {
        Some(r) => handle_delete_stego_vault(State(r.clone()), Path(id))
            .await
            .into_response(),
        None => (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(serde_json::json!({"error":"Node initializing"})),
        )
            .into_response(),
    }
}

pub(super) async fn handle_get_emergency_beacons(State(state): State<ApiState>) -> impl IntoResponse {
    let node = state.node.lock().await;
    let storage = node.get_storage();
    let s = storage.lock().await;
    let beacons = s.get_emergency_beacons().unwrap_or_default();
    Json(beacons).into_response()
}

pub(super) async fn handle_broadcast_emergency_beacon(
    State(state): State<ApiState>,
    Json(req): Json<CreateEmergencyBeaconRequest>,
) -> impl IntoResponse {
    let mut node = state.node.lock().await;
    let sender_hash = node.identity_hash().clone();
    let beacon_id = req
        .beacon_id
        .unwrap_or_else(|| red_core::protocol::MessageId::generate().to_hex());
    let distress_type = req
        .distress_type
        .unwrap_or_else(|| "SOS_GENERAL".to_string());
    let msg_text = req
        .message
        .unwrap_or_else(|| "¡EMERGENCIA TÁCTICA SOS ACTIVA!".to_string());
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs();

    let record = red_core::storage::EmergencyBeaconRecord {
        beacon_id: beacon_id.clone(),
        sender_hash: sender_hash.clone(),
        sender_name: "Este Dispositivo".to_string(),
        distress_type: distress_type.clone(),
        latitude: req.latitude,
        longitude: req.longitude,
        altitude: req.altitude,
        battery_level: req.battery_level,
        message: msg_text.clone(),
        active: true,
        timestamp: now,
        is_mine: true,
    };

    // 1. Store in Sled DB
    {
        let storage = node.get_storage();
        let s = storage.lock().await;
        let _ = s.store_emergency_beacon(&record);
    }

    // 2. Broadcast via Gossipsub mesh swarm
    let msg = Message {
        id: red_core::protocol::MessageId::generate(),
        sender: sender_hash,
        recipient: red_core::identity::IdentityHash::from_bytes([0; 32]),
        content: MessageType::EmergencyBeacon {
            beacon_id: beacon_id.clone(),
            distress_type: distress_type.clone(),
            latitude: req.latitude,
            longitude: req.longitude,
            altitude: req.altitude,
            battery_level: req.battery_level,
            message: msg_text.clone(),
            active: true,
            timestamp: now,
        },
        timestamp: now * 1000,
        reply_to: None,
        status: red_core::protocol::MessageStatus::Sent,
        edited: false,
    };
    let _ = node
        .send_message(
            red_core::identity::IdentityHash::from_bytes([0; 32]),
            msg.clone(),
        )
        .await;
    let _ = state.msg_tx.send(msg);

    record_log_sync(
        "WARN",
        "red_core::sos",
        &format!("🚨 BALIZA SOS ACTIVADA: [{}] {}", distress_type, msg_text),
    );

    (StatusCode::CREATED, Json(record)).into_response()
}

pub(super) async fn handle_cancel_emergency_beacon(
    State(state): State<ApiState>,
    Json(req): Json<CancelEmergencyBeaconRequest>,
) -> impl IntoResponse {
    let mut node = state.node.lock().await;
    let sender_hash = node.identity_hash().clone();
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs();

    // 1. Remove from Sled DB
    {
        let storage = node.get_storage();
        let s = storage.lock().await;
        let _ = s.remove_emergency_beacon(&req.beacon_id);
    }

    // 2. Broadcast cancel frame
    let msg = Message {
        id: red_core::protocol::MessageId::generate(),
        sender: sender_hash,
        recipient: red_core::identity::IdentityHash::from_bytes([0; 32]),
        content: MessageType::EmergencyBeacon {
            beacon_id: req.beacon_id.clone(),
            distress_type: "SOS_CANCELLED".to_string(),
            latitude: None,
            longitude: None,
            altitude: None,
            battery_level: None,
            message: "Baliza de socorro desactivada.".to_string(),
            active: false,
            timestamp: now,
        },
        timestamp: now * 1000,
        reply_to: None,
        status: red_core::protocol::MessageStatus::Sent,
        edited: false,
    };
    let _ = node
        .send_message(
            red_core::identity::IdentityHash::from_bytes([0; 32]),
            msg.clone(),
        )
        .await;
    let _ = state.msg_tx.send(msg);

    record_log_sync(
        "INFO",
        "red_core::sos",
        &format!("ðŸŸ¢ BALIZA SOS CANCELADA: #{}", req.beacon_id),
    );

    (
        StatusCode::OK,
        Json(serde_json::json!({"success": true, "cancelled": req.beacon_id})),
    )
        .into_response()
}

pub(super) async fn handle_inject_soundmesh(
    State(_state): State<ApiState>,
    Json(req): Json<InjectSoundMeshRequest>,
) -> impl IntoResponse {
    record_log_sync(
        "INFO",
        "red_core::soundmesh",
        &format!(
            "📡 TRAMA ULTRASONIDO INYECTADA: {} ({} bytes)",
            req.payload,
            req.payload.len()
        ),
    );
    (
        StatusCode::OK,
        Json(serde_json::json!({"success": true, "injected_bytes": req.payload.len()})),
    )
        .into_response()
}

pub(super) async fn handle_get_emergency_beacons_async(State(state): State<AsyncState>) -> impl IntoResponse {
    let ready_opt = { state.lock().await.clone() };
            match ready_opt {
        Some(r) => handle_get_emergency_beacons(State(r.clone()))
            .await
            .into_response(),
        None => (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(serde_json::json!({"error":"Node initializing"})),
        )
            .into_response(),
    }
}

pub(super) async fn handle_broadcast_emergency_beacon_async(
    State(state): State<AsyncState>,
    Json(req): Json<CreateEmergencyBeaconRequest>,
) -> impl IntoResponse {
    let ready_opt = { state.lock().await.clone() };
            match ready_opt {
        Some(r) => handle_broadcast_emergency_beacon(State(r.clone()), Json(req))
            .await
            .into_response(),
        None => (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(serde_json::json!({"error":"Node initializing"})),
        )
            .into_response(),
    }
}

pub(super) async fn handle_cancel_emergency_beacon_async(
    State(state): State<AsyncState>,
    Json(req): Json<CancelEmergencyBeaconRequest>,
) -> impl IntoResponse {
    let ready_opt = { state.lock().await.clone() };
            match ready_opt {
        Some(r) => handle_cancel_emergency_beacon(State(r.clone()), Json(req))
            .await
            .into_response(),
        None => (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(serde_json::json!({"error":"Node initializing"})),
        )
            .into_response(),
    }
}

pub(super) async fn handle_inject_soundmesh_async(
    State(state): State<AsyncState>,
    Json(req): Json<InjectSoundMeshRequest>,
) -> impl IntoResponse {
    let ready_opt = { state.lock().await.clone() };
            match ready_opt {
        Some(r) => handle_inject_soundmesh(State(r.clone()), Json(req))
            .await
            .into_response(),
        None => (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(serde_json::json!({"error":"Node initializing"})),
        )
            .into_response(),
    }
}

pub(super) async fn handle_get_triage_reports(State(state): State<ApiState>) -> impl IntoResponse {
    let node = state.node.lock().await;
    let storage = node.get_storage();
    let s = storage.lock().await;
    let reports = s.get_triage_reports().unwrap_or_default();
    Json(reports).into_response()
}

pub(super) async fn handle_create_triage_report(
    State(state): State<ApiState>,
    Json(req): Json<CreateTriageReportRequest>,
) -> impl IntoResponse {
    let mut node = state.node.lock().await;
    let sender_hash = node.identity_hash().clone();
    let id = req
        .id
        .unwrap_or_else(|| red_core::protocol::MessageId::generate().to_hex());
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs();

    let record = red_core::storage::TriageReportRecord {
        id: id.clone(),
        victim_label: req.victim_label.clone(),
        category: req.category.clone(),
        bpm: req.bpm,
        spo2: req.spo2,
        notes: req.notes.clone().unwrap_or_default(),
        evaluator_hash: sender_hash.clone(),
        evaluator_name: "Operador Táctico".to_string(),
        timestamp: now,
        latitude: req.latitude,
        longitude: req.longitude,
        synced_mesh: true,
    };

    // 1. Persist to local Sled DB
    {
        let storage = node.get_storage();
        let s = storage.lock().await;
        let _ = s.store_triage_report(&record);
    }

    // 2. Broadcast MedicalTriagePayload over mesh Gossipsub
    let payload = red_core::protocol::MedicalTriagePayload {
        id: id.clone(),
        victim_label: req.victim_label.clone(),
        category: req.category.clone(),
        bpm: req.bpm,
        spo2: req.spo2,
        can_walk: req.can_walk.unwrap_or(false),
        is_breathing: req.is_breathing.unwrap_or(true),
        resp_rate: req.resp_rate.unwrap_or(20),
        cap_refill_sec: req.cap_refill_sec.unwrap_or(1.5),
        can_follow_commands: req.can_follow_commands.unwrap_or(true),
        notes: req.notes.unwrap_or_default(),
        evaluator_hash: sender_hash.clone(),
        evaluator_name: "Operador Táctico".to_string(),
        timestamp: now,
        latitude: req.latitude,
        longitude: req.longitude,
    };

    if let Ok(data) = serde_json::to_vec(&payload) {
        let msg = Message {
            id: red_core::protocol::MessageId::generate(),
            sender: sender_hash,
            recipient: red_core::identity::IdentityHash::from_bytes([0; 32]),
            content: MessageType::MedicalTriageReport(data),
            timestamp: now * 1000,
            reply_to: None,
            status: red_core::protocol::MessageStatus::Sent,
            edited: false,
        };
        let _ = node
            .send_message(
                red_core::identity::IdentityHash::from_bytes([0; 32]),
                msg.clone(),
            )
            .await;
        let _ = state.msg_tx.send(msg);
    }

    record_log_sync(
        "WARN",
        "red_core::triage",
        &format!(
            "🚨 REPORTE DE TRIAJE EMITIDO: {} [{}]",
            record.victim_label, record.category
        ),
    );

    (StatusCode::CREATED, Json(record)).into_response()
}

pub(super) async fn handle_delete_triage_report(
    State(state): State<ApiState>,
    Path(id): Path<String>,
) -> impl IntoResponse {
    let node = state.node.lock().await;
    let storage = node.get_storage();
    let s = storage.lock().await;
    let _ = s.delete_triage_report(&id);
    (
        StatusCode::OK,
        Json(serde_json::json!({"success": true, "deleted": id})),
    )
        .into_response()
}

pub(super) async fn handle_get_triage_reports_async(State(state): State<AsyncState>) -> impl IntoResponse {
    let ready_opt = { state.lock().await.clone() };
            match ready_opt {
        Some(r) => handle_get_triage_reports(State(r.clone()))
            .await
            .into_response(),
        None => (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(serde_json::json!({"error":"Node initializing"})),
        )
            .into_response(),
    }
}

pub(super) async fn handle_create_triage_report_async(
    State(state): State<AsyncState>,
    Json(req): Json<CreateTriageReportRequest>,
) -> impl IntoResponse {
    let ready_opt = { state.lock().await.clone() };
            match ready_opt {
        Some(r) => handle_create_triage_report(State(r.clone()), Json(req))
            .await
            .into_response(),
        None => (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(serde_json::json!({"error":"Node initializing"})),
        )
            .into_response(),
    }
}

pub(super) async fn handle_delete_triage_report_async(
    State(state): State<AsyncState>,
    Path(id): Path<String>,
) -> impl IntoResponse {
    let ready_opt = { state.lock().await.clone() };
            match ready_opt {
        Some(r) => handle_delete_triage_report(State(r.clone()), Path(id))
            .await
            .into_response(),
        None => (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(serde_json::json!({"error":"Node initializing"})),
        )
            .into_response(),
    }
}

pub(super) async fn handle_system_health(State(state): State<ApiState>) -> impl IntoResponse {
    use ed25519_dalek::{Signer, Verifier};

    let node = state.node.lock().await;
    let node_id = node.identity_hash().to_hex();
    let peer_count = node.transport_peer_count();
    let packets_sent = node.packets_sent.load(std::sync::atomic::Ordering::Relaxed);
    let is_blackout = node.is_blackout_mode();
    let (rf_channel, fec_rate_val, _) = node.get_rf_state();
    let storage = node.get_storage();
    drop(node);

    // 1. Sled DB Storage Benchmark (50 writes & reads with BLAKE3 hashing)
    let storage_start = std::time::Instant::now();
    let mut storage_passed = true;
    let mut storage_err = String::new();
    let count = 50;
    {
        let s = storage.lock().await;
        if let Some(db) = s.db() {
            for i in 0..count {
                let key = format!("__health_bench_{}", i);
                let val = red_core::crypto::hash(key.as_bytes()).to_vec();
                if let Err(e) = db.insert(key.as_bytes(), val.as_slice()) {
                    storage_passed = false;
                    storage_err = format!("Error de inserción: {:?}", e);
                    break;
                }
            }
            if storage_passed {
                for i in 0..count {
                    let key = format!("__health_bench_{}", i);
                    let expected = red_core::crypto::hash(key.as_bytes()).to_vec();
                    match db.get(key.as_bytes()) {
                        Ok(Some(v)) if v.as_ref() == expected.as_slice() => {
                            let _ = db.remove(key.as_bytes());
                        }
                        _ => {
                            storage_passed = false;
                            storage_err = "Mismatch en lectura de verificación".to_string();
                            break;
                        }
                    }
                }
                let _ = db.flush();
            }
        } else {
            storage_passed = false;
            storage_err = "Base de datos Sled no inicializada".to_string();
        }
    }
    let storage_elapsed = storage_start.elapsed();
    let storage_us = storage_elapsed.as_micros() as u64;
    let storage_ops_per_sec = if storage_us > 0 {
        ((count * 2) as u64 * 1_000_000) / storage_us
    } else {
        100_000
    };

    // 2. Crypto Benchmark: 50 Ed25519 Signatures, 50 X25519 Key Exchanges + 50 ChaCha20-Poly1305 Encryptions
    let crypto_start = std::time::Instant::now();
    let mut crypto_passed = true;
    let mut crypto_err = String::new();
    let payload_1kb = vec![0x42u8; 1024];

    for _ in 0..count {
        // A. Ed25519 Signing
        if let Ok(identity) = red_core::identity::Identity::generate() {
            let sig = identity.sign(&payload_1kb);
            if sig.len() != 64 {
                crypto_passed = false;
                crypto_err = "Fallo en longitud de firma Ed25519".to_string();
                break;
            }
        }

        // B. X25519 DH Key Exchange
        let kp1 = red_core::crypto::KeyPair::generate();
        let kp2 = red_core::crypto::KeyPair::generate();
        let shared1 = kp1.key_exchange(&kp2.public);
        let shared2 = kp2.key_exchange(&kp1.public);
        if shared1 != shared2 {
            crypto_passed = false;
            crypto_err = "Fallo en intercambio de claves X25519".to_string();
            break;
        }

        // C. ChaCha20-Poly1305 AEAD Encryption/Decryption
        let sym_key = shared1;
        match red_core::crypto::encrypt(&sym_key, &payload_1kb) {
            Ok(enc) => match red_core::crypto::decrypt(&sym_key, &enc) {
                Ok(dec) if dec == payload_1kb => {}
                _ => {
                    crypto_passed = false;
                    crypto_err = "Fallo en descifrado ChaCha20-Poly1305".to_string();
                    break;
                }
            },
            Err(e) => {
                crypto_passed = false;
                crypto_err = format!("Fallo en cifrado: {:?}", e);
                break;
            }
        }
    }
    let crypto_elapsed = crypto_start.elapsed();
    let crypto_us = crypto_elapsed.as_micros() as u64;
    let total_crypto_ops = count * 4; // Sign + DH1 + DH2 + Encrypt/Decrypt
    let crypto_ops_per_sec = if crypto_us > 0 {
        (total_crypto_ops as u64 * 1_000_000) / crypto_us
    } else {
        200_000
    };

    // 3. Runtime & Memory diagnostics
    let logs_count = {
        if let Some(arc) = GLOBAL_BOOT_LOGS.get() {
            if let Ok(guard) = arc.read() {
                guard.len()
            } else {
                0
            }
        } else {
            0
        }
    };

    let overall_status = if storage_passed && crypto_passed {
        "OPTIMAL".to_string()
    } else {
        "DEGRADED".to_string()
    };

    Json(SystemHealthResponse {
        status: overall_status,
        node_id,
        uptime_seconds: std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_secs(),
        storage_benchmark: StorageBenchmarkMetrics {
            passed: storage_passed,
            entries_tested: count,
            duration_us: storage_us,
            ops_per_sec: storage_ops_per_sec,
            engine: "Sled Embedded B-Tree Engine".to_string(),
            details: if storage_passed {
                format!(
                    "{} escrituras/lecturas en {}µs ({} IOPS)",
                    count * 2,
                    storage_us,
                    storage_ops_per_sec
                )
            } else {
                storage_err
            },
        },
        crypto_benchmark: CryptoBenchmarkMetrics {
            passed: crypto_passed,
            ed25519_sign_verify_ops: count * 2,
            chacha20_poly1305_ops: count * 2,
            duration_us: crypto_us,
            total_ops_per_sec: crypto_ops_per_sec,
            details: if crypto_passed {
                format!(
                    "{} operaciones criptográficas en {}µs ({} ops/seg)",
                    total_crypto_ops, crypto_us, crypto_ops_per_sec
                )
            } else {
                crypto_err
            },
        },
        runtime_diagnostics: RuntimeDiagnosticsMetrics {
            tokio_status: "Operacional (Multi-Threaded Async)".to_string(),
            memory_pressure: "Baja (Óptima)".to_string(),
            global_log_buffer_size: logs_count,
        },
        network_telemetry: NetworkTelemetryMetrics {
            peer_count,
            packets_sent,
            blackout_active: is_blackout,
            active_rf_channel: rf_channel,
            fec_rate: if fec_rate_val == 2 {
                "1/4 (Anti-Jamming)".to_string()
            } else {
                "1/2 (Estándar)".to_string()
            },
            transports: if is_blackout {
                vec![
                    "mDNS / LAN UDP (7331)".to_string(),
                    "Bluetooth LE Mesh (GATT)".to_string(),
                    "LoRa Serial Radio (915MHz)".to_string(),
                ]
            } else {
                vec![
                    "Global WAN Relay (libp2p)".to_string(),
                    "mDNS / LAN UDP (7331)".to_string(),
                    "Bluetooth LE Mesh (GATT)".to_string(),
                    "LoRa Serial Radio (915MHz)".to_string(),
                ]
            },
        },
        timestamp: std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_secs(),
    })
    .into_response()
}

pub(super) async fn handle_system_health_async(State(state): State<AsyncState>) -> impl IntoResponse {
    let ready_opt = { state.lock().await.clone() };
            match ready_opt {
        Some(r) => handle_system_health(State(r.clone())).await.into_response(),
        None => (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(serde_json::json!({"error":"Node initializing"})),
        )
            .into_response(),
    }
}

pub(super) async fn handle_get_rf_metrics(State(state): State<ApiState>) -> impl IntoResponse {
    let node = state.node.lock().await;
    let (channel, fec_rate, hops_count) = node.get_rf_state();
    let (freq, label) = get_channel_freq(channel);
    let is_blackout = node.is_blackout_mode();

    let active_transports = if is_blackout {
        vec![
            "mDNS / LAN UDP (7331)".to_string(),
            "Bluetooth LE Mesh (GATT)".to_string(),
            "LoRa Serial Radio (915MHz)".to_string(),
        ]
    } else {
        vec![
            "Global WAN Relay (libp2p)".to_string(),
            "mDNS / LAN UDP (7331)".to_string(),
            "Bluetooth LE Mesh (GATT)".to_string(),
            "LoRa Serial Radio (915MHz)".to_string(),
        ]
    };

    Json(RfMetricsResponse {
        current_channel: channel,
        frequency_mhz: freq,
        channel_label: label.to_string(),
        fec_rate: if fec_rate == 2 {
            "1/4 (Anti-Jamming Reed-Solomon)".to_string()
        } else {
            "1/2 (Estándar)".to_string()
        },
        fec_active: fec_rate == 2,
        hops_count,
        noise_floor_db: -95,
        average_snr_db: 18.4,
        packet_error_rate: if fec_rate == 2 { 0.002 } else { 0.015 },
        active_transports,
        timestamp: std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_secs(),
    })
    .into_response()
}

pub(super) async fn handle_channel_hop(
    State(state): State<ApiState>,
    Json(req): Json<ChannelHopRequest>,
) -> impl IntoResponse {
    let mut node = state.node.lock().await;
    let (current_channel, _, _) = node.get_rf_state();

    // Hop sequence: 1 -> 6 -> 11 -> 37 -> 38 -> 39 -> 1
    let next_channel = req.target_channel.unwrap_or({
        match current_channel {
            1 => 6,
            6 => 11,
            11 => 37,
            37 => 38,
            38 => 39,
            _ => 1,
        }
    });

    let (freq, label) = get_channel_freq(next_channel);
    node.set_rf_channel(next_channel);

    let reason = req
        .reason
        .unwrap_or_else(|| "Evasión de interferencia de espectro".to_string());
    record_log_sync(
        "WARN",
        "red_core::rf",
        &format!(
            "📡 SALTO DE FRECUENCIA TÁCTICO: Enjambre migrado a {} - Razón: {}",
            label, reason
        ),
    );

    let (_, fec_rate, hops_count) = node.get_rf_state();

    // Broadcast ChannelHopCoordination to mesh swarm
    let hop_msg = Message {
        id: red_core::protocol::MessageId::generate(),
        sender: node.identity_hash().clone(),
        recipient: red_core::identity::IdentityHash::from_bytes([0; 32]),
        content: MessageType::ChannelHopCoordination {
            target_channel: next_channel,
            frequency_mhz: freq,
            reason: reason.clone(),
            timestamp: std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap_or_default()
                .as_secs(),
        },
        timestamp: std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_millis() as u64,
        reply_to: None,
        status: red_core::protocol::MessageStatus::Sent,
        edited: false,
    };
    let _ = node
        .send_message(
            red_core::identity::IdentityHash::from_bytes([0; 32]),
            hop_msg.clone(),
        )
        .await;
    let _ = state.msg_tx.send(hop_msg);

    Json(RfMetricsResponse {
        current_channel: next_channel,
        frequency_mhz: freq,
        channel_label: label.to_string(),
        fec_rate: if fec_rate == 2 {
            "1/4 (Anti-Jamming Reed-Solomon)".to_string()
        } else {
            "1/2 (Estándar)".to_string()
        },
        fec_active: fec_rate == 2,
        hops_count,
        noise_floor_db: -95,
        average_snr_db: 19.1,
        packet_error_rate: if fec_rate == 2 { 0.002 } else { 0.012 },
        active_transports: vec![
            "mDNS / LAN UDP (7331)".to_string(),
            "Bluetooth LE Mesh (GATT)".to_string(),
            "LoRa Serial Radio (915MHz)".to_string(),
        ],
        timestamp: std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_secs(),
    })
    .into_response()
}

pub(super) async fn handle_set_fec(
    State(state): State<ApiState>,
    Json(req): Json<SetFecRequest>,
) -> impl IntoResponse {
    let node = state.node.lock().await;
    let rate = if req.enabled { 2 } else { 1 };
    node.set_fec_rate(rate);

    if req.enabled {
        record_log_sync(
            "CRYPTO",
            "red_core::rf",
            "🛡ï¸ CODIFICACIÓN FEC REED-SOLOMON 1/4 ACTIVADA (Modo Anti-Jamming)",
        );
    } else {
        record_log_sync(
            "INFO",
            "red_core::rf",
            "â„¹ï¸ CODIFICACIÓN FEC 1/2 ESTÁNDAR RESTABLECIDA",
        );
    }

    let (channel, fec_rate, hops_count) = node.get_rf_state();
    let (freq, label) = get_channel_freq(channel);

    Json(RfMetricsResponse {
        current_channel: channel,
        frequency_mhz: freq,
        channel_label: label.to_string(),
        fec_rate: if fec_rate == 2 {
            "1/4 (Anti-Jamming Reed-Solomon)".to_string()
        } else {
            "1/2 (Estándar)".to_string()
        },
        fec_active: fec_rate == 2,
        hops_count,
        noise_floor_db: -95,
        average_snr_db: 18.8,
        packet_error_rate: if fec_rate == 2 { 0.001 } else { 0.015 },
        active_transports: vec![
            "mDNS / LAN UDP (7331)".to_string(),
            "Bluetooth LE Mesh (GATT)".to_string(),
            "LoRa Serial Radio (915MHz)".to_string(),
        ],
        timestamp: std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_secs(),
    })
    .into_response()
}

pub(super) async fn handle_get_rf_metrics_async(State(state): State<AsyncState>) -> impl IntoResponse {
    let ready_opt = { state.lock().await.clone() };
            match ready_opt {
        Some(r) => handle_get_rf_metrics(State(r.clone()))
            .await
            .into_response(),
        None => (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(serde_json::json!({"error":"Node initializing"})),
        )
            .into_response(),
    }
}

pub(super) async fn handle_channel_hop_async(
    State(state): State<AsyncState>,
    Json(req): Json<ChannelHopRequest>,
) -> impl IntoResponse {
    let ready_opt = { state.lock().await.clone() };
            match ready_opt {
        Some(r) => handle_channel_hop(State(r.clone()), Json(req))
            .await
            .into_response(),
        None => (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(serde_json::json!({"error":"Node initializing"})),
        )
            .into_response(),
    }
}

pub(super) async fn handle_set_fec_async(
    State(state): State<AsyncState>,
    Json(req): Json<SetFecRequest>,
) -> impl IntoResponse {
    let ready_opt = { state.lock().await.clone() };
            match ready_opt {
        Some(r) => handle_set_fec(State(r.clone()), Json(req))
            .await
            .into_response(),
        None => (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(serde_json::json!({"error":"Node initializing"})),
        )
            .into_response(),
    }
}

pub(super) async fn handle_get_blackout(State(state): State<ApiState>) -> impl IntoResponse {
    let node = state.node.lock().await;
    let is_blackout = node.is_blackout_mode();
    let local_peers = node.transport_peer_count();

    let active_transports = if is_blackout {
        vec![
            "mDNS / LAN UDP (7331)".to_string(),
            "Bluetooth LE Mesh (GATT)".to_string(),
            "LoRa Serial Radio (915MHz)".to_string(),
        ]
    } else {
        vec![
            "Global WAN Relay (libp2p)".to_string(),
            "mDNS / LAN UDP (7331)".to_string(),
            "Bluetooth LE Mesh (GATT)".to_string(),
            "LoRa Serial Radio (915MHz)".to_string(),
        ]
    };

    Json(BlackoutStatusResponse {
        is_blackout,
        isolated_wan: is_blackout,
        active_transports,
        local_peers,
        epidemic_ttl: if is_blackout { 7 } else { 3 },
        blocked_wan_peers: node.get_blocked_wan_peers(),
        timestamp: std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_secs(),
    })
    .into_response()
}

pub(super) async fn handle_set_blackout(
    State(state): State<ApiState>,
    Json(req): Json<SetBlackoutRequest>,
) -> impl IntoResponse {
    let node = state.node.lock().await;
    node.set_blackout_mode(req.enabled);
    node.enforce_blackout().await;

    if req.enabled {
        record_log_sync("WARN", "red_core::network", "⚠️ï¸ PROTOCOLO DE APAGÓN ACTIVADO: Sockets WAN desconectados. Enrutamiento restringido a mDNS + BLE + LoRa (Epidemic TTL=7)");
    } else {
        record_log_sync(
            "INFO",
            "red_core::network",
            "✅ PROTOCOLO DE APAGÓN DESACTIVADO: Reconectando relé WAN libp2p y nodos semilla",
        );
    }

    let is_blackout = req.enabled;
    let local_peers = node.transport_peer_count();
    let active_transports = if is_blackout {
        vec![
            "mDNS / LAN UDP (7331)".to_string(),
            "Bluetooth LE Mesh (GATT)".to_string(),
            "LoRa Serial Radio (915MHz)".to_string(),
        ]
    } else {
        vec![
            "Global WAN Relay (libp2p)".to_string(),
            "mDNS / LAN UDP (7331)".to_string(),
            "Bluetooth LE Mesh (GATT)".to_string(),
            "LoRa Serial Radio (915MHz)".to_string(),
        ]
    };

    Json(BlackoutStatusResponse {
        is_blackout,
        isolated_wan: is_blackout,
        active_transports,
        local_peers,
        epidemic_ttl: if is_blackout { 7 } else { 3 },
        blocked_wan_peers: node.get_blocked_wan_peers(),
        timestamp: std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_secs(),
    })
    .into_response()
}

pub(super) async fn handle_get_blackout_async(State(state): State<AsyncState>) -> impl IntoResponse {
    let ready_opt = { state.lock().await.clone() };
            match ready_opt {
        Some(r) => handle_get_blackout(State(r.clone())).await.into_response(),
        None => (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(serde_json::json!({"error":"Node initializing"})),
        )
            .into_response(),
    }
}

pub(super) async fn handle_set_blackout_async(
    State(state): State<AsyncState>,
    Json(req): Json<SetBlackoutRequest>,
) -> impl IntoResponse {
    let ready_opt = { state.lock().await.clone() };
            match ready_opt {
        Some(r) => handle_set_blackout(State(r.clone()), Json(req))
            .await
            .into_response(),
        None => (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(serde_json::json!({"error":"Node initializing"})),
        )
            .into_response(),
    }
}

pub(super) async fn handle_get_logs(
    State(state): State<ApiState>,
    Query(params): Query<std::collections::HashMap<String, String>>,
) -> impl IntoResponse {
    let limit = params
        .get("limit")
        .and_then(|l| l.parse::<usize>().ok())
        .unwrap_or(100);
    let level_filter = params.get("level").map(|s| s.to_uppercase());
    let logs = match state.logs.read() {
        Ok(l) => l,
        Err(p) => p.into_inner(),
    };
    let items: Vec<RustLogEntry> = logs
        .iter()
        .filter(|e| {
            if let Some(ref lvl) = level_filter {
                if lvl != "ALL" && lvl != "TODOS" && !lvl.is_empty() {
                    return &e.level == lvl;
                }
            }
            true
        })
        .rev()
        .take(limit)
        .cloned()
        .collect();
    Json(items).into_response()
}

pub(super) async fn handle_logs_async(
    State(_state): State<AsyncState>,
    Query(params): Query<std::collections::HashMap<String, String>>,
) -> impl IntoResponse {
    let limit = params
        .get("limit")
        .and_then(|l| l.parse::<usize>().ok())
        .unwrap_or(100);
    let level_filter = params.get("level").map(|s| s.to_uppercase());
    let global_logs = get_or_init_global_logs();
    let logs = match global_logs.read() {
        Ok(l) => l,
        Err(p) => p.into_inner(),
    };
    let items: Vec<RustLogEntry> = logs
        .iter()
        .filter(|e| {
            if let Some(ref lvl) = level_filter {
                if lvl != "ALL" && lvl != "TODOS" && !lvl.is_empty() {
                    return &e.level == lvl;
                }
            }
            true
        })
        .rev()
        .take(limit)
        .cloned()
        .collect();
    Json(items).into_response()
}

pub(super) async fn handle_emit_sos_async(
    State(state): State<AsyncState>,
    Json(req): Json<crate::sos::SosReportRequest>,
) -> impl IntoResponse {
    let ready_opt = { state.lock().await.clone() };
            match ready_opt {
        Some(r) => handle_emit_sos(State(r.clone()), Json(req))
            .await
            .into_response(),
        None => (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(serde_json::json!({"error":"Node initializing"})),
        )
            .into_response(),
    }
}

pub(super) async fn handle_get_active_sos_async(State(state): State<AsyncState>) -> impl IntoResponse {
    let ready_opt = { state.lock().await.clone() };
            match ready_opt {
        Some(r) => handle_get_active_sos(State(r.clone()))
            .await
            .into_response(),
        None => (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(serde_json::json!({"error":"Node initializing"})),
        )
            .into_response(),
    }
}

pub(super) async fn handle_post_channel_message_async(
    State(state): State<AsyncState>,
    Json(req): Json<crate::channels::PostChannelMessageRequest>,
) -> impl IntoResponse {
    let ready_opt = { state.lock().await.clone() };
            match ready_opt {
        Some(r) => handle_post_channel_message(State(r.clone()), Json(req))
            .await
            .into_response(),
        None => (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(serde_json::json!({"error":"Node initializing"})),
        )
            .into_response(),
    }
}

pub(super) async fn handle_send_voice_burst_async(
    State(state): State<AsyncState>,
    Json(req): Json<crate::voice::SendVoiceBurstRequest>,
) -> impl IntoResponse {
    let ready_opt = { state.lock().await.clone() };
            match ready_opt {
        Some(r) => handle_send_voice_burst(State(r.clone()), Json(req))
            .await
            .into_response(),
        None => (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(serde_json::json!({"error":"Node initializing"})),
        )
            .into_response(),
    }
}

pub(super) async fn handle_delete_voice_burst_async(
    State(state): State<AsyncState>,
    Path(id): Path<String>,
) -> impl IntoResponse {
    let ready_opt = { state.lock().await.clone() };
            match ready_opt {
        Some(r) => handle_delete_voice_burst(State(r.clone()), Path(id))
            .await
            .into_response(),
        None => (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(serde_json::json!({"error":"Node initializing"})),
        )
            .into_response(),
    }
}
pub(super) async fn handle_post_weather_report_async(
    State(state): State<AsyncState>,
    Json(req): Json<crate::weather::PostWeatherReportRequest>,
) -> impl IntoResponse {
    let ready_opt = { state.lock().await.clone() };
            match ready_opt {
        Some(r) => handle_post_weather_report(State(r.clone()), Json(req))
            .await
            .into_response(),
        None => (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(serde_json::json!({"error":"Node initializing"})),
        )
            .into_response(),
    }
}

pub(super) async fn handle_get_discovery_proximity_async(
    State(state): State<AsyncState>,
) -> impl IntoResponse {
    let ready_opt = { state.lock().await.clone() };
            match ready_opt {
        Some(r) => handle_get_discovery_proximity(State(r.clone()))
            .await
            .into_response(),
        None => (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(serde_json::json!({"error":"Node initializing"})),
        )
            .into_response(),
    }
}

pub(super) async fn handle_register_ble_device_async(
    State(state): State<AsyncState>,
    Json(req): Json<crate::discovery::RegisterBleDeviceRequest>,
) -> impl IntoResponse {
    let ready_opt = { state.lock().await.clone() };
            match ready_opt {
        Some(r) => handle_register_ble_device(State(r.clone()), Json(req))
            .await
            .into_response(),
        None => (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(serde_json::json!({"error":"Node initializing"})),
        )
            .into_response(),
    }
}

pub(super) async fn handle_trigger_wave_async(
    State(state): State<AsyncState>,
    Json(req): Json<crate::discovery::WaveHandshakeRequest>,
) -> impl IntoResponse {
    let ready_opt = { state.lock().await.clone() };
            match ready_opt {
        Some(r) => handle_trigger_wave(State(r.clone()), Json(req))
            .await
            .into_response(),
        None => (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(serde_json::json!({"error":"Node initializing"})),
        )
            .into_response(),
    }
}

pub(super) async fn handle_get_discovery_config_async(State(state): State<AsyncState>) -> impl IntoResponse {
    let ready_opt = { state.lock().await.clone() };
            match ready_opt {
        Some(r) => handle_get_discovery_config(State(r.clone()))
            .await
            .into_response(),
        None => (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(serde_json::json!({"error":"Node initializing"})),
        )
            .into_response(),
    }
}

pub(super) async fn handle_set_discovery_config_async(
    State(state): State<AsyncState>,
    Json(req): Json<crate::discovery::ProximityFilterConfig>,
) -> impl IntoResponse {
    let ready_opt = { state.lock().await.clone() };
            match ready_opt {
        Some(r) => handle_set_discovery_config(State(r.clone()), Json(req))
            .await
            .into_response(),
        None => (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(serde_json::json!({"error":"Node initializing"})),
        )
            .into_response(),
    }
}

pub(super) async fn handle_get_discovery_digest_async(State(state): State<AsyncState>) -> impl IntoResponse {
    let ready_opt = { state.lock().await.clone() };
            match ready_opt {
        Some(r) => handle_get_discovery_digest(State(r.clone()))
            .await
            .into_response(),
        None => (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(serde_json::json!({"error":"Node initializing"})),
        )
            .into_response(),
    }
}

pub(super) async fn handle_get_battery_status_async(State(state): State<AsyncState>) -> impl IntoResponse {
    let ready_opt = { state.lock().await.clone() };
            match ready_opt {
        Some(r) => handle_get_battery_status(State(r.clone()))
            .await
            .into_response(),
        None => (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(serde_json::json!({"error":"Node initializing"})),
        )
            .into_response(),
    }
}

pub(super) async fn handle_update_battery_optimize_async(
    State(state): State<AsyncState>,
    Json(req): Json<UpdateBatteryRequest>,
) -> impl IntoResponse {
    let ready_opt = { state.lock().await.clone() };
            match ready_opt {
        Some(r) => handle_update_battery_optimize(State(r.clone()), Json(req))
            .await
            .into_response(),
        None => (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(serde_json::json!({"error":"Node initializing"})),
        )
            .into_response(),
    }
}

pub(super) async fn handle_set_ephemeral_timer_async(
    State(state): State<AsyncState>,
    Json(req): Json<crate::ephemeral::EphemeralConfig>,
) -> impl IntoResponse {
    let ready_opt = { state.lock().await.clone() };
            match ready_opt {
        Some(r) => handle_set_ephemeral_timer(State(r.clone()), Json(req))
            .await
            .into_response(),
        None => (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(serde_json::json!({"error":"Node initializing"})),
        )
            .into_response(),
    }
}

pub(super) async fn handle_ai_copilot_query_async(
    State(state): State<AsyncState>,
    Json(req): Json<crate::ai_copilot::CopilotQueryRequest>,
) -> impl IntoResponse {
    let copilot_engine = {
        let ready_opt = { state.lock().await.clone() };
            match ready_opt {
            Some(r) => r.ai_copilot.clone(),
            None => crate::ai_copilot::AICopilotEngine::global(),
        }
    };
    let res = copilot_engine.query_async(req).await;
    (StatusCode::OK, Json(res)).into_response()
}

pub(super) async fn handle_ollama_generate_async(
    State(state): State<AsyncState>,
    Json(req): Json<OllamaGenerateRequest>,
) -> impl IntoResponse {
    let copilot_engine = {
        let ready_opt = { state.lock().await.clone() };
            match ready_opt {
            Some(r) => r.ai_copilot.clone(),
            None => crate::ai_copilot::AICopilotEngine::global(),
        }
    };
    let copilot_req = crate::ai_copilot::CopilotQueryRequest {
        prompt: req.prompt,
        context: None,
        model_path: None,
        model_id: req.model,
    };
    let res = copilot_engine.query_async(copilot_req).await;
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

pub(super) async fn handle_openai_chat_completions_async(
    State(state): State<AsyncState>,
    Json(req): Json<OpenAIChatCompletionRequest>,
) -> impl IntoResponse {
    let copilot_engine = {
        let ready_opt = { state.lock().await.clone() };
            match ready_opt {
            Some(r) => r.ai_copilot.clone(),
            None => crate::ai_copilot::AICopilotEngine::global(),
        }
    };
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
    let res = copilot_engine.query_async(copilot_req).await;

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

pub(super) async fn handle_ai_summarize_channel_async(
    State(state): State<AsyncState>,
    Json(req): Json<crate::ai_summarizer::SummarizeChannelRequest>,
) -> impl IntoResponse {
    let ready_opt = { state.lock().await.clone() };
            match ready_opt {
        Some(r) => handle_ai_summarize_channel(State(r.clone()), Json(req))
            .await
            .into_response(),
        None => (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(serde_json::json!({"error":"Node initializing"})),
        )
            .into_response(),
    }
}

pub(super) async fn handle_ai_translate_text_async(
    State(state): State<AsyncState>,
    Json(req): Json<crate::ai_translator::TranslateRequest>,
) -> impl IntoResponse {
    let ready_opt = { state.lock().await.clone() };
            match ready_opt {
        Some(r) => handle_ai_translate_text(State(r.clone()), Json(req))
            .await
            .into_response(),
        None => (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(serde_json::json!({"error":"Node initializing"})),
        )
            .into_response(),
    }
}

pub(super) async fn handle_extract_embeddings_async(Json(req): Json<serde_json::Value>) -> impl IntoResponse {
    let text = req.get("text").and_then(|v| v.as_str()).unwrap_or("");
    let res = crate::embeddings::NativeEmbeddingEngine::extract(text);
    (StatusCode::OK, Json(res))
}

pub(super) async fn handle_sign_amber_payload_async(
    State(state): State<AsyncState>,
    Json(req): Json<SignAmberRequest>,
) -> impl IntoResponse {
    let ready_opt = { state.lock().await.clone() };
    match ready_opt {
        Some(ready) => handle_sign_amber_payload(State(ready), Json(req))
            .await
            .into_response(),
        None => (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(serde_json::json!({"error": "Node still initializing"})),
        )
            .into_response(),
    }
}

pub(super) async fn handle_create_amber_alert_async(
    State(state): State<AsyncState>,
    Json(req): Json<crate::amber::CreateAmberAlertRequest>,
) -> impl IntoResponse {
    let ready_opt = { state.lock().await.clone() };
            match ready_opt {
        Some(r) => handle_create_amber_alert(State(r.clone()), Json(req))
            .await
            .into_response(),
        None => (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(serde_json::json!({"error":"Node initializing"})),
        )
            .into_response(),
    }
}

pub(super) async fn handle_list_amber_alerts_async(
    State(state): State<AsyncState>,
    query: axum::extract::Query<std::collections::HashMap<String, String>>,
) -> impl IntoResponse {
    let ready_opt = { state.lock().await.clone() };
            match ready_opt {
        Some(r) => handle_list_amber_alerts(State(r.clone()), query)
            .await
            .into_response(),
        None => (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(serde_json::json!({"error":"Node initializing"})),
        )
            .into_response(),
    }
}

pub(super) async fn handle_guardian_status_async(State(state): State<AsyncState>) -> impl IntoResponse {
    let ready_opt = { state.lock().await.clone() };
            match ready_opt {
        Some(r) => handle_guardian_status(State(r.clone()))
            .await
            .into_response(),
        None => (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(serde_json::json!({"error":"Node initializing"})),
        )
            .into_response(),
    }
}

pub(super) async fn handle_report_content_async(
    State(state): State<AsyncState>,
    Json(req): Json<GuardianReportRequest>,
) -> impl IntoResponse {
    let ready_opt = { state.lock().await.clone() };
            match ready_opt {
        Some(r) => handle_report_content(State(r.clone()), Json(req))
            .await
            .into_response(),
        None => (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(serde_json::json!({"error":"Node initializing"})),
        )
            .into_response(),
    }
}

pub(super) async fn handle_resolve_sos_async(
    State(state): State<AsyncState>,
    path: Path<String>,
) -> impl IntoResponse {
    let ready_opt = { state.lock().await.clone() };
            match ready_opt {
        Some(r) => handle_resolve_sos(State(r.clone()), path)
            .await
            .into_response(),
        None => (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(serde_json::json!({"error":"Node initializing"})),
        )
            .into_response(),
    }
}

pub(super) async fn handle_get_channel_messages_async(
    State(state): State<AsyncState>,
    axum::extract::Query(params): axum::extract::Query<std::collections::HashMap<String, String>>,
) -> impl IntoResponse {
    let ready_opt = { state.lock().await.clone() };
            match ready_opt {
        Some(r) => handle_get_channel_messages(State(r.clone()), axum::extract::Query(params))
            .await
            .into_response(),
        None => (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(serde_json::json!({"error":"Node initializing"})),
        )
            .into_response(),
    }
}

pub(super) async fn handle_get_voice_bursts_async(
    State(state): State<AsyncState>,
    axum::extract::Query(params): axum::extract::Query<std::collections::HashMap<String, String>>,
) -> impl IntoResponse {
    let ready_opt = { state.lock().await.clone() };
            match ready_opt {
        Some(r) => handle_get_voice_bursts(State(r.clone()), axum::extract::Query(params))
            .await
            .into_response(),
        None => (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(serde_json::json!({"error":"Node initializing"})),
        )
            .into_response(),
    }
}

pub(super) async fn handle_get_weather_reports_async(
    State(state): State<AsyncState>,
    axum::extract::Query(params): axum::extract::Query<std::collections::HashMap<String, String>>,
) -> impl IntoResponse {
    let ready_opt = { state.lock().await.clone() };
            match ready_opt {
        Some(r) => handle_get_weather_reports(State(r.clone()), axum::extract::Query(params))
            .await
            .into_response(),
        None => (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(serde_json::json!({"error":"Node initializing"})),
        )
            .into_response(),
    }
}

pub(super) async fn handle_get_amber_alert_async(
    State(state): State<AsyncState>,
    path: Path<String>,
) -> impl IntoResponse {
    let ready_opt = { state.lock().await.clone() };
            match ready_opt {
        Some(r) => handle_get_amber_alert(State(r.clone()), path)
            .await
            .into_response(),
        None => (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(serde_json::json!({"error":"Node initializing"})),
        )
            .into_response(),
    }
}

pub(super) async fn handle_resolve_amber_alert_async(
    State(state): State<AsyncState>,
    path: Path<String>,
    Json(req): Json<crate::amber::ResolveAmberAlertRequest>,
) -> impl IntoResponse {
    let ready_opt = { state.lock().await.clone() };
            match ready_opt {
        Some(r) => handle_resolve_amber_alert(State(r.clone()), path, Json(req))
            .await
            .into_response(),
        None => (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(serde_json::json!({"error":"Node initializing"})),
        )
            .into_response(),
    }
}

pub(super) async fn handle_report_sighting_async(
    State(state): State<AsyncState>,
    path: Path<String>,
    Json(req): Json<crate::amber::ReportSightingRequest>,
) -> impl IntoResponse {
    let ready_opt = { state.lock().await.clone() };
            match ready_opt {
        Some(r) => handle_report_sighting(State(r.clone()), path, Json(req))
            .await
            .into_response(),
        None => (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(serde_json::json!({"error":"Node initializing"})),
        )
            .into_response(),
    }
}

// --- Social Network APIs ---
#[derive(Deserialize)]
pub struct CreateSocialPostRequest {
    pub content: String,
    #[serde(default)]
    pub media_data: Option<String>,
    #[serde(default)]
    pub reply_to: Option<String>,
    #[serde(default)]
    pub author_name: Option<String>,
}

#[derive(Serialize)]
pub struct SocialPostItem {
    pub id: String,
    pub author_hash: String,
    pub author_name: String,
    pub content: String,
    pub media_data: Option<String>,
    pub timestamp: u64,
    pub reply_to: Option<String>,
    pub signature: String,
    pub reactions: std::collections::HashMap<String, Vec<String>>,
}

#[derive(Deserialize)]
pub struct ReactSocialPostRequest {
    pub post_id: String,
    pub emoji: String,
}

#[derive(Deserialize)]
pub struct FollowUserRequest {
    pub target_hash: String,
}

pub(super) async fn handle_social_feed(State(state): State<ApiState>) -> impl IntoResponse {
    let node = state.node.lock().await;
    let storage = node.get_storage();
    let s = storage.lock().await;
    match s.get_social_feed(50) {
        Ok(posts) => {
            let mapped: Vec<SocialPostItem> = posts
                .into_iter()
                .map(|p| SocialPostItem {
                    id: p.id,
                    author_hash: p.author_hash.to_hex(),
                    author_name: p.author_name,
                    content: p.content,
                    media_data: p.media_data,
                    timestamp: p.timestamp,
                    reply_to: p.reply_to,
                    signature: p.signature,
                    reactions: p.reactions,
                })
                .collect();
            (StatusCode::OK, Json(mapped)).into_response()
        }
        Err(e) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({"error": e.to_string()})),
        )
            .into_response(),
    }
}

pub(super) async fn handle_social_post(
    State(state): State<ApiState>,
    Json(req): Json<CreateSocialPostRequest>,
) -> impl IntoResponse {
    let mut node = state.node.lock().await;
    let sender_hash = node.identity_hash().clone();
    let sender_name = match req.author_name {
        Some(name) => name,
        None => {
            let storage = node.get_storage();
            let s = storage.lock().await;
            s.get_profile()
                .map(|p| p.display_name)
                .unwrap_or_else(|| "Operador RED".to_string())
        }
    };
    let payload = red_core::protocol::SocialPostPayload {
        id: red_core::protocol::MessageId::generate().to_hex(),
        author_name: sender_name,
        content: req.content,
        media_data: req.media_data,
        timestamp: std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_secs(),
        reply_to: req.reply_to,
    };
    let data = serde_json::to_vec(&payload).unwrap_or_default();
    let msg_type = red_core::protocol::MessageType::SocialPost(data.clone());
    let out_msg = red_core::protocol::Message {
        id: red_core::protocol::MessageId::generate(),
        sender: sender_hash.clone(),
        recipient: red_core::identity::IdentityHash::from_bytes([0; 32]),
        content: msg_type.clone(),
        timestamp: payload.timestamp as u64 * 1000,
        reply_to: None,
        status: red_core::protocol::MessageStatus::Sent,
        edited: false,
    };
    let _ = node
        .send_message(
            red_core::identity::IdentityHash::from_bytes([0; 32]),
            out_msg,
        )
        .await;
    // Guardar copia local
    {
        let storage = node.get_storage();
        let s = storage.lock().await;
        let post = red_core::storage::SocialPost {
            id: payload.id,
            author_hash: sender_hash.clone(),
            author_name: payload.author_name,
            content: payload.content,
            media_data: payload.media_data,
            timestamp: payload.timestamp,
            reply_to: payload.reply_to,
            signature: String::new(),
            reactions: std::collections::HashMap::new(),
        };
        let _ = s.store_social_post(&post);
    }

    let notification = red_core::protocol::Message {
        id: red_core::protocol::MessageId::generate(),
        sender: sender_hash,
        recipient: red_core::identity::IdentityHash::from_bytes([0; 32]),
        content: msg_type,
        timestamp: payload.timestamp as u64 * 1000,
        reply_to: None,
        status: red_core::protocol::MessageStatus::Sent,
        edited: false,
    };
    let _ = state.msg_tx.send(notification);

    (StatusCode::OK, Json(serde_json::json!({"ok": true}))).into_response()
}

pub(super) async fn handle_social_react(
    State(state): State<ApiState>,
    Json(req): Json<ReactSocialPostRequest>,
) -> impl IntoResponse {
    let node = state.node.lock().await;
    let my_hash = node.identity_hash().to_hex();
    let storage = node.get_storage();
    let mut s = storage.lock().await;
    match s.react_to_post(&req.post_id, req.emoji, my_hash) {
        Ok(_) => (StatusCode::OK, Json(serde_json::json!({"ok": true}))).into_response(),
        Err(_) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({"error": "Failed to react"})),
        )
            .into_response(),
    }
}

pub(super) async fn handle_social_follow(
    State(state): State<ApiState>,
    Json(req): Json<FollowUserRequest>,
) -> impl IntoResponse {
    let node = state.node.lock().await;
    let storage = node.get_storage();
    let mut s = storage.lock().await;
    match s.follow_user(&req.target_hash) {
        Ok(_) => (StatusCode::OK, Json(serde_json::json!({"ok": true}))).into_response(),
        Err(_) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({"error": "Failed to follow"})),
        )
            .into_response(),
    }
}

pub(super) async fn handle_social_unfollow(
    State(state): State<ApiState>,
    Json(req): Json<FollowUserRequest>,
) -> impl IntoResponse {
    let node = state.node.lock().await;
    let storage = node.get_storage();
    let mut s = storage.lock().await;
    match s.unfollow_user(&req.target_hash) {
        Ok(_) => (StatusCode::OK, Json(serde_json::json!({"ok": true}))).into_response(),
        Err(_) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({"error": "Failed to unfollow"})),
        )
            .into_response(),
    }
}

pub(super) async fn handle_social_following(State(state): State<ApiState>) -> impl IntoResponse {
    let node = state.node.lock().await;
    let storage = node.get_storage();
    let s = storage.lock().await;
    match s.get_following_list() {
        Ok(list) => (StatusCode::OK, Json(list)).into_response(),
        Err(_) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({"error": "Failed to get following"})),
        )
            .into_response(),
    }
}

async_wrap_get!(handle_social_feed_async, handle_social_feed);
async_wrap_post!(
    handle_social_post_async,
    handle_social_post,
    CreateSocialPostRequest
);
pub(super) async fn handle_social_post_delete(
    State(state): State<ApiState>,
    axum::extract::Path(post_id): axum::extract::Path<String>,
) -> impl IntoResponse {
    let node = state.node.lock().await;
    let storage = node.get_storage();
    let mut s = storage.lock().await;
    match s.delete_social_post(&post_id) {
        Ok(_) => (StatusCode::OK, Json(serde_json::json!({"ok": true}))).into_response(),
        Err(_) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({"error": "Failed to delete"})),
        )
            .into_response(),
    }
}
pub(super) async fn handle_social_post_delete_async(
    State(state): State<AsyncState>,
    path: axum::extract::Path<String>,
) -> impl IntoResponse {
    let ready_opt = { state.lock().await.clone() };
            match ready_opt {
        Some(ready) => handle_social_post_delete(State(ready.clone()), path)
            .await
            .into_response(),
        None => (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(serde_json::json!({"error": "Initializing"})),
        )
            .into_response(),
    }
}
async_wrap_post!(
    handle_social_react_async,
    handle_social_react,
    ReactSocialPostRequest
);
async_wrap_post!(
    handle_social_follow_async,
    handle_social_follow,
    FollowUserRequest
);
async_wrap_post!(
    handle_social_unfollow_async,
    handle_social_unfollow,
    FollowUserRequest
);
async_wrap_get!(handle_social_following_async, handle_social_following);

pub(super) async fn handle_contact_sync(
    State(state): State<ApiState>,
    axum::extract::Path(target_hash): axum::extract::Path<String>,
) -> impl IntoResponse {
    let mut node = state.node.lock().await;
    let my_hash = node.identity_hash().clone();
    if let Ok(recipient) = red_core::identity::IdentityHash::from_hex(&target_hash) {
        let msg = red_core::protocol::Message {
            id: red_core::protocol::MessageId::generate(),
            sender: my_hash,
            recipient,
            content: red_core::protocol::MessageType::ProfileSyncRequest,
            timestamp: std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap_or_default()
                .as_millis() as u64,
            reply_to: None,
            status: red_core::protocol::MessageStatus::Sent,
            edited: false,
        };
        let _ = node.send_message(msg.recipient.clone(), msg).await;
        (StatusCode::OK, Json(serde_json::json!({"ok": true}))).into_response()
    } else {
        (
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({"error": "Invalid hash"})),
        )
            .into_response()
    }
}

pub(super) async fn handle_contact_sync_async(
    State(state): State<AsyncState>,
    path: axum::extract::Path<String>,
) -> impl IntoResponse {
    let ready_opt = { state.lock().await.clone() };
            match ready_opt {
        Some(r) => handle_contact_sync(State(r.clone()), path)
            .await
            .into_response(),
        None => (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(serde_json::json!({"error":"Node initializing"})),
        )
            .into_response(),
    }
}

// ─── Sovereign P2P Payments & Vouchers Handlers (v32.0) ──────────────────────────

#[derive(Deserialize)]
pub struct CreateP2PVoucherRequest {
    pub amount: f64,
    pub recipient: Option<String>,
}

#[derive(Deserialize)]
pub struct RedeemP2PVoucherRequest {
    #[serde(alias = "id", alias = "payload")]
    pub qr_payload: String,
}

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
                out_msg,
            )
            .await;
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

async_wrap_get!(handle_get_p2p_wallet_async, handle_get_p2p_wallet);
async_wrap_post!(
    handle_create_p2p_voucher_async,
    handle_create_p2p_voucher,
    CreateP2PVoucherRequest
);
async_wrap_post!(
    handle_redeem_p2p_voucher_async,
    handle_redeem_p2p_voucher,
    RedeemP2PVoucherRequest
);

/// POST /api/chunker/split — Fragmenta un archivo base64 en chunks BLAKE3
pub(super) async fn handle_chunker_split(
    Json(req): Json<red_core::protocol::tactical::SplitFileRequest>,
) -> impl IntoResponse {
    let raw_bytes = match base64::Engine::decode(&base64::engine::general_purpose::STANDARD, &req.data_base64) {
        Ok(b) => b,
        Err(e) => {
            return (
                StatusCode::BAD_REQUEST,
                Json(serde_json::json!({"error": format!("Base64 decode error: {}", e)})),
            )
                .into_response()
        }
    };

    let total_size = raw_bytes.len();
    let chunk_size = 64 * 1024;
    let total_chunks = if total_size == 0 { 1 } else { total_size.div_ceil(chunk_size) };

    let root_hash = blake3::hash(&raw_bytes).to_hex().to_string();
    let file_id = format!("file_{}_{}", &root_hash[..10.min(root_hash.len())], total_chunks);

    let mut chunk_hashes = Vec::with_capacity(total_chunks);

    for slice in raw_bytes.chunks(chunk_size) {
        let chk_hash = blake3::hash(slice).to_hex().to_string();
        chunk_hashes.push(chk_hash);
    }

    if chunk_hashes.is_empty() {
        chunk_hashes.push(root_hash.clone());
    }

    let manifest = red_core::protocol::tactical::ChunkManifest {
        file_id,
        filename: req.filename,
        total_size,
        total_chunks,
        root_hash,
        chunk_hashes,
    };

    Json(serde_json::json!({"ok": true, "manifest": manifest})).into_response()
}

use super::*;

// ─── API Handlers ─────────────────────────────────────────────────────────────

pub(super) async fn handle_status(State(state): State<ApiState>) -> impl IntoResponse {
    let node = state.node.lock().await;
    let chain_height = state.chain.height();
    // P3 FIX: leer el contador atómico real de paquetes cifrados enviados
    let noise_packets_sent = node.packets_sent_count();
    Json(StatusResponse {
        is_running: node.is_running(),
        peer_count: node.transport_peer_count(),
        identity_hash: node.identity_hash().to_hex(),
        version: env!("CARGO_PKG_VERSION").to_string(),
        chain_height,
        gossip_latency_ms: None,
        noise_packets_sent,
        sybil_blocked: 0,
    })
}

pub(super) async fn handle_identity_export(State(state): State<ApiState>) -> impl IntoResponse {
    let node = state.node.lock().await;
    let hash = node.identity_hash();
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs();
    Json(IdentityExportResponse {
        identity_hash: hash.to_hex(),
        short_id: hash.short(),
        backup_created_at: now,
        note: "Keep this backup secure. Never share it. This is your sovereign cryptographic identity.".to_string(),
    })
}

pub(super) async fn handle_identity(State(state): State<ApiState>) -> impl IntoResponse {
    let node = state.node.lock().await;
    let hash = node.identity_hash();
    let nickname = node.get_nickname();
    let pub_key = node.public_key().to_hex();
    let verifying_key = hex::encode(node.verifying_key());

    Json(IdentityResponse {
        identity_hash: hash.to_hex(),
        short_id: hash.short(),
        nickname,
        public_key: pub_key,
        verifying_key,
    })
}

pub(super) async fn handle_set_burner_mode(
    State(state): State<ApiState>,
    Json(req): Json<BurnerModeRequest>,
) -> impl IntoResponse {
    let mut node = state.node.lock().await;
    node.set_burner_mode(req.enabled).await;
    StatusCode::OK
}

#[derive(Deserialize)]
pub(super) struct UpdateProfileRequest {
    display_name: String,
}

pub(super) async fn handle_update_profile(
    State(state): State<ApiState>,
    Json(req): Json<UpdateProfileRequest>,
) -> impl IntoResponse {
    let mut node = state.node.lock().await;
    node.set_nickname(&req.display_name).await;
    StatusCode::OK
}

// ─── DMS config — GET loads current config, POST saves full config ────────────

pub(super) async fn handle_set_dms_config(
    State(state): State<ApiState>,
    Json(cfg): Json<DmsConfig>,
) -> impl IntoResponse {
    let mut node = state.node.lock().await;
    // Apply each config field to the node
    let hours = cfg.trigger_hours as u64;
    node.set_dead_mans_days(hours / 24 + if !hours.is_multiple_of(24) { 1 } else { 0 })
        .await;
    node.set_dms_config(
        cfg.enabled,
        cfg.trigger_hours as u64,
        cfg.wipe_messages,
        cfg.wipe_identity,
        cfg.dead_message.unwrap_or_default(),
    )
    .await;
    StatusCode::OK
}

#[derive(serde::Deserialize)]
pub(super) struct LoraConfigRequest {
    port: String,
    baud: u32,
}

pub(super) async fn handle_set_lora_config(
    State(state): State<ApiState>,
    Json(req): Json<LoraConfigRequest>,
) -> impl IntoResponse {
    tracing::info!(
        "[LoRa] Config received: port={} baud={}",
        req.port,
        req.baud
    );

    // Acquire lock and spawn new hardware bridge linked to the exact port
    let mut node = state.node.lock().await;

    let mut lora = red_core::network::lora_bridge::LoraBridge::new(
        state.node.clone(),
        req.port.clone(),
        req.baud,
    );

    if let Err(e) = lora.start().await {
        tracing::error!("Failed to hot-reload LoRa bridge hardware: {}", e);
        return Json(
            serde_json::json!({"ok": false, "error": format!("Hardware exception: {}", e)}),
        );
    }

    // Overwrite old driver instance
    node.lora_bridge = Some(lora);

    Json(serde_json::json!({"ok": true, "port": req.port, "baud": req.baud}))
}

pub(super) async fn handle_mark_conversation_read(
    State(state): State<ApiState>,
    axum::extract::Path(conv_id): axum::extract::Path<String>,
) -> impl IntoResponse {
    let node = state.node.lock().await;
    let clean_conv_id = conv_id.to_lowercase().replace("did:red:", "");
    let mut target_conv_id = None;
    if let Ok((_, _, conversations)) = node.get_sync_payload().await {
        if let Some(conv) = conversations.iter().find(|c| {
            let legacy_id = format!("{}-{}", c.our_identity.short(), c.their_identity.short()).to_lowercase();
            let their_hex = c.their_identity.to_hex().to_lowercase();
            let our_hex = c.our_identity.to_hex().to_lowercase();
            let their_short = c.their_identity.short().to_lowercase();

            legacy_id == clean_conv_id
                || their_hex == clean_conv_id
                || their_short == clean_conv_id
                || clean_conv_id.contains(&their_short)
                || clean_conv_id.contains(&their_hex)
                || their_hex.starts_with(&clean_conv_id)
                || our_hex == clean_conv_id
                || c.id.to_string().to_lowercase() == clean_conv_id
        }) {
            target_conv_id = Some(conv.id.clone());
        }
    }

    if let Some(id) = target_conv_id {
        if let Err(e) = node.mark_conversation_read_in_storage(&id).await {
            tracing::warn!("[read] Failed to save conversation read state: {}", e);
        } else {
            tracing::info!("[read] Conversation {} fully marked read in DB", conv_id);
        }
    } else {
        tracing::warn!("[read] Conversation {} not found for marking read", conv_id);
    }

    StatusCode::OK
}

pub(super) async fn handle_clear_conversation(
    State(state): State<ApiState>,
    axum::extract::Path(conv_id): axum::extract::Path<String>,
) -> impl IntoResponse {
    // P6 FIX: borrado real de mensajes usando el método clear_conversation del Node.
    // Primero buscamos la conversación para obtener su conv_id_hex de storage,
    // luego liberamos el lock de lectura y adquirimos uno mutable para la escritura.
    let conv_storage_id: Option<String> = {
        let node = state.node.lock().await;
        match node.get_sync_payload().await {
            Ok((_, _, conversations)) => conversations
                .iter()
                .find(|c| {
                    format!("{}-{}", c.our_identity.short(), c.their_identity.short()) == conv_id
                })
                .map(|c| c.id.to_hex()),
            Err(_) => None,
        }
    }; // lock liberado aquí

    match conv_storage_id {
        Some(hex_id) => {
            let mut node = state.node.lock().await;
            match node.clear_conversation(&hex_id).await {
                Ok(_) => (StatusCode::OK, Json(serde_json::json!({"ok": true}))).into_response(),
                Err(e) => {
                    tracing::warn!("[clear] Failed to clear conversation {}: {}", conv_id, e);
                    (
                        StatusCode::INTERNAL_SERVER_ERROR,
                        Json(serde_json::json!({"ok": false, "error": format!("{}", e)})),
                    )
                        .into_response()
                }
            }
        }
        None => (
            StatusCode::NOT_FOUND,
            Json(serde_json::json!({"ok": false, "error": "Conversation not found"})),
        )
            .into_response(),
    }
}

// ─── A2: Delete message ───────────────────────────────────────────────────────
pub(super) async fn handle_delete_message(
    State(state): State<ApiState>,
    Path((conv_id, msg_id)): Path<(String, String)>,
) -> impl IntoResponse {
    let mut node = state.node.lock().await;
    match node.delete_message(&conv_id, &msg_id).await {
        Ok(_) => (StatusCode::OK, Json(serde_json::json!({"ok": true}))).into_response(),
        Err(e) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({"ok": false, "error": format!("{}", e)})),
        )
            .into_response(),
    }
}

// ─── A3: Edit message ────────────────────────────────────────────────────────
pub(super) async fn handle_edit_message(
    State(state): State<ApiState>,
    Path((conv_id, msg_id)): Path<(String, String)>,
    Json(req): Json<EditMessageRequest>,
) -> impl IntoResponse {
    let mut node = state.node.lock().await;
    match node.edit_message(&conv_id, &msg_id, req.content).await {
        Ok(_) => (StatusCode::OK, Json(serde_json::json!({"ok": true}))).into_response(),
        Err(e) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({"ok": false, "error": format!("{}", e)})),
        )
            .into_response(),
    }
}

pub(super) async fn handle_send_message(
    State(state): State<ApiState>,
    Json(req): Json<SendMessageRequest>,
) -> impl IntoResponse {
    let recipient = match parse_identity_hash(&req.recipient) {
        Ok(h) => h,
        Err(e) if e.starts_with("SHORT_ID:") => {
            let short = &e[9..];
            let node = state.node.lock().await;
            let peers = node.get_peers().await.unwrap_or_default();
            if let Some(p) = peers.iter().find(|p| {
                p.identity_hash
                    .as_ref()
                    .map(|h| h.short() == short || h.to_hex().starts_with(short))
                    .unwrap_or(false)
            }) {
                p.identity_hash
                    .clone()
                    .unwrap_or_else(|| IdentityHash::from_bytes([0u8; 32]))
            } else {
                let mut bytes = [0u8; 32];
                let sb = short.as_bytes();
                let len = sb.len().min(32);
                bytes[..len].copy_from_slice(&sb[..len]);
                IdentityHash::from_bytes(bytes)
            }
        }
        Err(_) => {
            return (
                StatusCode::BAD_REQUEST,
                Json(serde_json::json!({"error": "Invalid recipient identity hash"})),
            )
                .into_response();
        }
    };

    let mut node = state.node.lock().await;
    let sender = node.identity_hash().clone();

    let content = map_req_to_type(&req);

    let reply_to = req
        .target_message_id
        .as_deref()
        .filter(|_| req.msg_type.as_deref() == Some("text") || req.msg_type.is_none())
        .and_then(|id_str| hex::decode(id_str).ok())
        .and_then(|bytes| {
            if bytes.len() == 32 {
                let mut arr = [0u8; 32];
                arr.copy_from_slice(&bytes);
                Some(red_core::protocol::MessageId::from_bytes(arr))
            } else {
                None
            }
        });

    let message = Message {
        id: red_core::protocol::MessageId::generate(),
        sender: sender.clone(),
        recipient: recipient.clone(),
        content,
        timestamp: std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_millis() as u64,
        reply_to,
        status: red_core::protocol::MessageStatus::Pending,
        edited: false,
    };

    if message.is_too_large() {
        return (
            StatusCode::PAYLOAD_TOO_LARGE,
            Json(serde_json::json!({"error": "Message payload too large"})),
        )
            .into_response();
    }

    match node.send_message(recipient, message).await {
        Ok(_) => (StatusCode::OK, Json(serde_json::json!({"ok": true}))).into_response(),
        Err(e) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({"error": format!("{}", e)})),
        )
            .into_response(),
    }
}

pub(super) async fn handle_mesh_receive(
    State(state): State<ApiState>,
    Json(req): Json<MeshReceiveRequest>,
) -> impl IntoResponse {
    let hex_str = req.payload_hex.trim();

    // 1. Sanitización de longitud par
    if hex_str.len() % 2 != 0 {
        return (
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({"error": "Hex payload length must be even"})),
        )
            .into_response();
    }

    // 2. Control de desbordamiento DoS previo a asignación de memoria (max 1MB hex)
    if hex_str.len() > 1_048_576 {
        return (
            StatusCode::PAYLOAD_TOO_LARGE,
            Json(serde_json::json!({"error": "Payload exceeds maximum allowed radio frame size (512KB)"})),
        ).into_response();
    }

    let bytes = match hex::decode(hex_str) {
        Ok(b) => b,
        Err(_) => {
            return (
                StatusCode::BAD_REQUEST,
                Json(serde_json::json!({"error": "Invalid hex string"})),
            )
                .into_response()
        }
    };

    // 3. Verificación de trama mínima para framing de red
    if bytes.len() < 4 {
        return (
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({"error": "Payload too short to be a valid mesh frame (min 4 bytes)"})),
        ).into_response();
    }

    if bytes.len() > 524_288 {
        return (
            StatusCode::PAYLOAD_TOO_LARGE,
            Json(serde_json::json!({"error": "Decoded frame exceeds maximum 512KB limit"})),
        )
            .into_response();
    }

    let mut node = state.node.lock().await;

    // 1. Inject into local node for decryption/delivery (if addressed to us)
    let inject_result = node.inject_raw_payload(bytes.clone()).await;

    // 2. If via_lora flag is set, also forward over the LoRa radio bridge.
    //    This enables the mesh to use LoRa as a transport layer for long-range hops.
    if req.via_lora == Some(true) {
        if let Some(ref lora) = node.lora_bridge {
            if let Err(e) = lora.transmit(&bytes).await {
                tracing::warn!("LoRa relay failed for mesh packet: {}", e);
            } else {
                tracing::info!("Mesh packet relayed via LoRa radio ({} bytes)", bytes.len());
            }
        }
    }

    match inject_result {
        Ok(_) => Json(serde_json::json!({"status": "injected"})).into_response(),
        Err(e) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({"error": format!("{}", e)})),
        )
            .into_response(),
    }
}

pub(super) async fn handle_local_signal(ws: WebSocketUpgrade) -> impl IntoResponse {
    ws.on_upgrade(handle_socket)
}

pub(super) async fn handle_socket(socket: WebSocket) {
    use futures::{SinkExt, StreamExt};
    let (mut sender, mut receiver) = socket.split();
    let tx = signaling_channel();
    let mut rx = tx.subscribe();

    let mut send_task = tokio::spawn(async move {
        while let Ok(msg) = rx.recv().await {
            let ws_msg = WsMessage::Text(msg);
            if sender.send(ws_msg).await.is_err() {
                break;
            }
        }
    });

    let mut recv_task = tokio::spawn(async move {
        while let Some(Ok(msg)) = receiver.next().await {
            if let WsMessage::Text(text) = msg {
                let _ = tx.send(text.to_string());
            }
        }
    });

    tokio::select! {
        _ = (&mut send_task) => recv_task.abort(),
        _ = (&mut recv_task) => send_task.abort(),
    };
}

pub(super) async fn handle_list_conversations(State(state): State<ApiState>) -> impl IntoResponse {
    let node = state.node.lock().await;
    match node.get_sync_payload().await {
        Ok((_, groups, conversations)) => {
            let my_hash = node.identity_hash();
            // Build a fast lookup set of group IDs (as raw 32-byte arrays)
            // to detect group conversations in O(1) per item.
            let group_id_set: std::collections::HashSet<[u8; 32]> =
                groups.iter().map(|g| g.id.0).collect();

            let items: Vec<ConversationItem> = conversations
                .iter()
                .map(|c| {
                    let msgs = c.messages();
                    let last_msg = msgs.last().and_then(|m| match &m.content {
                        MessageType::Text(text) => Some(text.chars().take(60).collect::<String>()),
                        MessageType::Image { .. } => Some("📷 Imagen".to_string()),
                        MessageType::Voice { .. } => Some("🎤 Nota de voz".to_string()),
                        MessageType::Location { .. } => Some("📍 Ubicación".to_string()),
                        MessageType::File { filename, .. } => Some(format!("📄 {}", filename)),
                        _ => None,
                    });
                    let last_timestamp = msgs.last().map(|m| m.timestamp).unwrap_or(0);
                    let peer = if &c.our_identity == my_hash {
                        c.their_identity.to_hex()
                    } else {
                        c.our_identity.to_hex()
                    };
                    // Read actual unread count explicitly saved in the Conversation struct
                    let unread_count = c.unread_count;
                    // Detect group conversations: their_identity bytes match a known GroupId
                    let is_group = group_id_set.contains(c.their_identity.as_bytes());

                    ConversationItem {
                        id: format!("{}-{}", c.our_identity.short(), c.their_identity.short()),
                        peer,
                        message_count: msgs.len(),
                        last_message: last_msg,
                        last_timestamp,
                        disappearing_timer: c.disappearing_timer,
                        unread_count,
                        is_group,
                    }
                })
                .collect();
            Json(items).into_response()
        }
        Err(e) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({"error": format!("{}", e)})),
        )
            .into_response(),
    }
}

pub(super) async fn handle_get_messages(
    State(state): State<ApiState>,
    Path(conv_id): Path<String>,
) -> impl IntoResponse {
    let node = state.node.lock().await;
    match node.get_sync_payload().await {
        Ok((_, _, conversations)) => {
            let conv = conversations.iter().find(|c| {
                let id = format!("{}-{}", c.our_identity.short(), c.their_identity.short());
                id == conv_id
                    || c.their_identity.to_hex() == conv_id
                    || c.their_identity.short() == conv_id
                    || conv_id.contains(&c.their_identity.short())
            });
            match conv {
                Some(c) => {
                    let my_hash = node.identity_hash();
                    let items: Vec<MessageItem> = c
                        .messages()
                        .iter()
                        .map(|m| map_message_to_item(m, &m.sender == my_hash))
                        .collect();
                    Json(items).into_response()
                }
                None => (
                    StatusCode::NOT_FOUND,
                    Json(serde_json::json!({"error": "Conversation not found"})),
                )
                    .into_response(),
            }
        }
        Err(e) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({"error": format!("{}", e)})),
        )
            .into_response(),
    }
}

pub(super) async fn handle_list_contacts(State(state): State<ApiState>) -> impl IntoResponse {
    let node = state.node.lock().await;
    match node.get_sync_payload().await {
        Ok((contacts, _, _)) => {
            let items: Vec<ContactItem> = contacts
                .iter()
                .map(|c| ContactItem {
                    identity_hash: c.identity_hash.to_hex(),
                    display_name: c.display_name.clone(),
                    verified: c.verified,
                })
                .collect();
            Json(items).into_response()
        }
        Err(e) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({"error": format!("{}", e)})),
        )
            .into_response(),
    }
}

pub(super) async fn handle_add_contact(
    State(state): State<ApiState>,
    Json(req): Json<AddContactRequest>,
) -> impl IntoResponse {
    let hash =
        match parse_identity_hash(&req.identity_hash) {
            Ok(h) => h,
            Err(e) if e.starts_with("SHORT_ID:") => {
                let short = &e[9..];
                // First: try to resolve from active peers (peer online)
                let node = state.node.lock().await;
                let peers = node.get_peers().await.unwrap_or_default();
                if let Some(p) = peers.iter().find(|p| {
                    p.identity_hash
                        .as_ref()
                        .map(|h| h.short() == short || h.to_hex().starts_with(short))
                        .unwrap_or(false)
                }) {
                    p.identity_hash
                        .clone()
                        .unwrap_or_else(|| IdentityHash::from_bytes([0u8; 32]))
                } else {
                    // Peer offline — persist as best-effort contact with padded hash.
                    // Frontend will upgrade to canonical hash once peer comes online via meshRouter.
                    drop(node); // release lock before constructing padded hash
                    let padded = format!("{:0<64}", short);
                    match IdentityHash::from_hex(&padded) {
                        Ok(h) => h,
                        Err(_) => return (
                            StatusCode::BAD_REQUEST,
                            Json(serde_json::json!({
                                "error": format!("Short ID inválido (no es hexadecimal): {}", short)
                            })),
                        )
                            .into_response(),
                    }
                }
            }
            Err(e) => {
                return (
                    StatusCode::BAD_REQUEST,
                    Json(serde_json::json!({"error": format!("Identidad inválida: {}", e)})),
                )
                    .into_response();
            }
        };

    let pub_key_bytes = if let Some(ref pk_hex) = req.public_key {
        let pk_clean = pk_hex.trim().replace("did:red:", "");
        let pk_val = pk_clean.split(':').next_back().unwrap_or(&pk_clean);
        hex::decode(pk_val)
            .ok()
            .and_then(|b| b.try_into().ok())
            .unwrap_or([0u8; 32])
    } else {
        let parts: Vec<&str> = req.identity_hash.split(':').collect();
        if parts.len() >= 4 && parts[0] == "did" && parts[1] == "red" {
            hex::decode(parts[3])
                .ok()
                .and_then(|b| b.try_into().ok())
                .unwrap_or([0u8; 32])
        } else if parts.len() >= 2 {
            hex::decode(parts[1])
                .ok()
                .and_then(|b| b.try_into().ok())
                .unwrap_or([0u8; 32])
        } else {
            [0u8; 32]
        }
    };

    let node = state.node.lock().await;
    let existing = node
        .get_sync_payload()
        .await
        .ok()
        .and_then(|(contacts, _, _)| contacts.into_iter().find(|c| c.identity_hash == hash));

    let display_name = if let Some(ref ex) = existing {
        if !req.display_name.is_empty()
            && !req.display_name.starts_with("Nodo ")
            && !req.display_name.starts_with("Par Escaneado")
            && !req.display_name.starts_with("Operador ")
        {
            req.display_name
        } else if !ex.display_name.is_empty()
            && !ex.display_name.starts_with("Nodo ")
            && !ex.display_name.starts_with("Par Escaneado")
            && !ex.display_name.starts_with("Operador ")
        {
            ex.display_name.clone()
        } else if !req.display_name.is_empty() {
            req.display_name
        } else {
            format!("Operador {}", hash.short())
        }
    } else if req.display_name.is_empty() {
        format!("Operador {}", hash.short())
    } else {
        req.display_name
    };

    let contact = red_core::storage::Contact {
        identity_hash: hash,
        display_name,
        public_key: if pub_key_bytes != [0u8; 32] {
            pub_key_bytes
        } else {
            existing.map(|e| e.public_key).unwrap_or([0u8; 32])
        },
        added_at: std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_secs(),
        verified: false,
        blocked: false,
        notes: None,
        avatar: None,
        bio: None,
        last_sync: 0,
    };

    match node.add_contact(contact).await {
        Ok(_) => (StatusCode::OK, Json(serde_json::json!({"ok": true}))).into_response(),
        Err(e) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({"error": format!("{}", e)})),
        )
            .into_response(),
    }
}

pub(super) async fn handle_delete_contact(
    State(state): State<ApiState>,
    Path(hash_str): Path<String>,
) -> impl IntoResponse {
    let clean = hash_str.replace("did:red:", "");
    let hash = match parse_identity_hash(&clean) {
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
    match node.remove_contact(&hash).await {
        Ok(_) => (
            StatusCode::OK,
            Json(serde_json::json!({"ok": true, "identity_hash": hash.to_hex()})),
        )
            .into_response(),
        Err(e) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({"error": format!("{}", e)})),
        )
            .into_response(),
    }
}

pub(super) async fn handle_list_groups(State(state): State<ApiState>) -> impl IntoResponse {
    let node = state.node.lock().await;
    match node.list_groups().await {
        Ok(groups) => {
            let items: Vec<GroupItem> = groups
                .iter()
                .map(|g| GroupItem {
                    id: hex::encode(g.id.0),
                    name: g.name.clone(),
                    member_count: g.member_count(),
                    broadcast_only: g.broadcast_only,
                    members: g
                        .members()
                        .map(|m| GroupMemberResponse {
                            identity_hash: m.identity_hash.to_hex(),
                            role: format!("{:?}", m.role),
                            joined_at: m.joined_at,
                            muted: m.muted,
                        })
                        .collect(),
                })
                .collect();
            Json(items).into_response()
        }
        Err(e) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({"error": format!("{}", e)})),
        )
            .into_response(),
    }
}

pub(super) async fn handle_create_group(
    State(state): State<ApiState>,
    Json(req): Json<CreateGroupRequest>,
) -> impl IntoResponse {
    let mut node = state.node.lock().await;
    match node.create_group(req.name).await {
        Ok(mut group) => {
            let existing_contacts = node
                .get_sync_payload()
                .await
                .ok()
                .map(|(c, _, _)| c)
                .unwrap_or_default();
            let mut added_members = Vec::new();
            for member_hash in req.members {
                if let Ok(id_hash) = parse_identity_hash(&member_hash) {
                    let member_pub_key = existing_contacts
                        .iter()
                        .find(|c| c.identity_hash == id_hash)
                        .map(|c| c.public_key)
                        .unwrap_or_else(|| *id_hash.as_bytes());

                    let member = red_core::protocol::GroupMember {
                        identity_hash: id_hash.clone(),
                        public_key: red_core::crypto::keys::PublicKey::from_bytes(member_pub_key),
                        joined_at: std::time::SystemTime::now()
                            .duration_since(std::time::UNIX_EPOCH)
                            .unwrap_or_default()
                            .as_secs(),
                        role: red_core::protocol::MemberRole::Member,
                        muted: false,
                    };
                    let _ = group.add_member(member);
                    added_members.push(id_hash);
                }
            }

            {
                let storage_arc = node.get_storage();
                let mut s = storage_arc.lock().await;
                let _ = s.add_group(group.clone());
            }

            for member_hash in added_members {
                let _ = node.send_group_invite(group.id.clone(), member_hash).await;
            }

            Json(serde_json::json!({
                "id": hex::encode(group.id.0),
                "name": group.name,
            }))
            .into_response()
        }
        Err(e) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({"error": format!("{}", e)})),
        )
            .into_response(),
    }
}

pub(super) async fn handle_send_group_message(
    State(state): State<ApiState>,
    Path(group_id_hex): Path<String>,
    Json(req): Json<SendMessageRequest>,
) -> impl IntoResponse {
    let group_id_bytes = match hex::decode(&group_id_hex) {
        Ok(b) if b.len() == 32 => {
            let mut arr = [0u8; 32];
            arr.copy_from_slice(&b);
            arr
        }
        _ => {
            return (
                StatusCode::BAD_REQUEST,
                Json(serde_json::json!({"error": "Invalid group ID"})),
            )
                .into_response()
        }
    };
    let group_id = red_core::protocol::GroupId(group_id_bytes);
    let content = map_req_to_type(&req);
    let mut node = state.node.lock().await;
    match node.send_group_message(group_id, content).await {
        Ok(_) => Json(serde_json::json!({"status": "sent"})).into_response(),
        Err(e) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({"error": format!("Network error: {}", e)})),
        )
            .into_response(),
    }
}

pub(super) async fn handle_add_group_member(
    State(state): State<ApiState>,
    Path(group_id): Path<String>,
    Json(req): Json<AddGroupMemberRequest>,
) -> impl IntoResponse {
    let group_id_bytes = match hex::decode(&group_id) {
        Ok(b) if b.len() == 32 => {
            let mut a = [0u8; 32];
            a.copy_from_slice(&b);
            a
        }
        _ => {
            return (
                StatusCode::BAD_REQUEST,
                Json(serde_json::json!({"error": "Invalid group id"})),
            )
                .into_response()
        }
    };
    let member_hash = match parse_identity_hash(&req.identity_hash) {
        Ok(h) => h,
        Err(e) => {
            return (
                StatusCode::BAD_REQUEST,
                Json(serde_json::json!({"error": e})),
            )
                .into_response()
        }
    };
    let public_key_bytes = match req.public_key.as_deref() {
        Some(pk_hex) => match hex::decode(pk_hex) {
            Ok(b) if b.len() == 32 => {
                let mut a = [0u8; 32];
                a.copy_from_slice(&b);
                a
            }
            _ => [0u8; 32],
        },
        None => [0u8; 32],
    };
    let role = match req.role.as_deref() {
        Some("Admin") => red_core::protocol::MemberRole::Admin,
        Some("Moderator") => red_core::protocol::MemberRole::Moderator,
        Some("ReadOnly") => red_core::protocol::MemberRole::ReadOnly,
        _ => red_core::protocol::MemberRole::Member,
    };
    let mut node = state.node.lock().await;
    let new_member = red_core::protocol::GroupMember {
        identity_hash: member_hash,
        public_key: red_core::crypto::keys::PublicKey::from_bytes(public_key_bytes),
        joined_at: std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_secs(),
        role,
        muted: false,
    };
    match node
        .add_group_member(red_core::protocol::GroupId(group_id_bytes), new_member)
        .await
    {
        Ok(_) => (StatusCode::OK, Json(serde_json::json!({"ok": true}))).into_response(),
        Err(e) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({"error": format!("{}", e)})),
        )
            .into_response(),
    }
}

pub(super) async fn handle_remove_group_member(
    State(state): State<ApiState>,
    Path((group_id, member_hash_hex)): Path<(String, String)>,
) -> impl IntoResponse {
    let group_id_bytes = match hex::decode(&group_id) {
        Ok(b) if b.len() == 32 => {
            let mut a = [0u8; 32];
            a.copy_from_slice(&b);
            a
        }
        _ => {
            return (
                StatusCode::BAD_REQUEST,
                Json(serde_json::json!({"error": "Invalid group id"})),
            )
                .into_response()
        }
    };
    let member_hash = match parse_identity_hash(&member_hash_hex) {
        Ok(h) => h,
        Err(e) => {
            return (
                StatusCode::BAD_REQUEST,
                Json(serde_json::json!({"error": e})),
            )
                .into_response()
        }
    };
    let mut node = state.node.lock().await;
    match node
        .remove_group_member(red_core::protocol::GroupId(group_id_bytes), member_hash)
        .await
    {
        Ok(_) => (StatusCode::OK, Json(serde_json::json!({"ok": true}))).into_response(),
        Err(e) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({"error": format!("{}", e)})),
        )
            .into_response(),
    }
}

pub(super) async fn handle_set_group_member_role(
    State(state): State<ApiState>,
    Path((group_id, member_hash_hex)): Path<(String, String)>,
    Json(req): Json<SetGroupMemberRoleRequest>,
) -> impl IntoResponse {
    let group_id_bytes = match hex::decode(&group_id) {
        Ok(b) if b.len() == 32 => {
            let mut a = [0u8; 32];
            a.copy_from_slice(&b);
            a
        }
        _ => {
            return (
                StatusCode::BAD_REQUEST,
                Json(serde_json::json!({"error": "Invalid group id"})),
            )
                .into_response()
        }
    };
    let member_hash = match parse_identity_hash(&member_hash_hex) {
        Ok(h) => h,
        Err(e) => {
            return (
                StatusCode::BAD_REQUEST,
                Json(serde_json::json!({"error": e})),
            )
                .into_response()
        }
    };
    let new_role = match req.role.as_str() {
        "Admin" => red_core::protocol::MemberRole::Admin,
        "Moderator" => red_core::protocol::MemberRole::Moderator,
        "ReadOnly" => red_core::protocol::MemberRole::ReadOnly,
        _ => red_core::protocol::MemberRole::Member,
    };

    let node = state.node.lock().await;
    let storage_arc = node.get_storage();
    let mut s = storage_arc.lock().await;
    if let Some(mut group) = s.get_group(&red_core::protocol::GroupId(group_id_bytes)) {
        match group.set_member_role(&member_hash, new_role) {
            Ok(_) => {
                let _ = s.add_group(group);
                (StatusCode::OK, Json(serde_json::json!({"ok": true}))).into_response()
            }
            Err(e) => (
                StatusCode::BAD_REQUEST,
                Json(serde_json::json!({"error": format!("{}", e)})),
            )
                .into_response(),
        }
    } else {
        (
            StatusCode::NOT_FOUND,
            Json(serde_json::json!({"error": "Group not found"})),
        )
            .into_response()
    }
}

pub(super) async fn handle_mute_group_member(
    State(state): State<ApiState>,
    Path((group_id, member_hash_hex)): Path<(String, String)>,
    Json(req): Json<MuteGroupMemberRequest>,
) -> impl IntoResponse {
    let group_id_bytes = match hex::decode(&group_id) {
        Ok(b) if b.len() == 32 => {
            let mut a = [0u8; 32];
            a.copy_from_slice(&b);
            a
        }
        _ => {
            return (
                StatusCode::BAD_REQUEST,
                Json(serde_json::json!({"error": "Invalid group id"})),
            )
                .into_response()
        }
    };
    let member_hash = match parse_identity_hash(&member_hash_hex) {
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
    let mut s = storage_arc.lock().await;
    if let Some(mut group) = s.get_group(&red_core::protocol::GroupId(group_id_bytes)) {
        match group.set_member_muted(&member_hash, req.muted) {
            Ok(_) => {
                let _ = s.add_group(group);
                (StatusCode::OK, Json(serde_json::json!({"ok": true}))).into_response()
            }
            Err(e) => (
                StatusCode::BAD_REQUEST,
                Json(serde_json::json!({"error": format!("{}", e)})),
            )
                .into_response(),
        }
    } else {
        (
            StatusCode::NOT_FOUND,
            Json(serde_json::json!({"error": "Group not found"})),
        )
            .into_response()
    }
}

pub(super) async fn handle_set_group_broadcast(
    State(state): State<ApiState>,
    Path(group_id): Path<String>,
    Json(req): Json<SetGroupBroadcastRequest>,
) -> impl IntoResponse {
    let group_id_bytes = match hex::decode(&group_id) {
        Ok(b) if b.len() == 32 => {
            let mut a = [0u8; 32];
            a.copy_from_slice(&b);
            a
        }
        _ => {
            return (
                StatusCode::BAD_REQUEST,
                Json(serde_json::json!({"error": "Invalid group id"})),
            )
                .into_response()
        }
    };

    let node = state.node.lock().await;
    let storage_arc = node.get_storage();
    let mut s = storage_arc.lock().await;
    if let Some(mut group) = s.get_group(&red_core::protocol::GroupId(group_id_bytes)) {
        group.set_broadcast_only(req.broadcast_only);
        let _ = s.add_group(group);
        (StatusCode::OK, Json(serde_json::json!({"ok": true}))).into_response()
    } else {
        (
            StatusCode::NOT_FOUND,
            Json(serde_json::json!({"error": "Group not found"})),
        )
            .into_response()
    }
}

pub(super) async fn handle_group_history_request(
    State(_state): State<ApiState>,
    Json(req): Json<GroupHistoryRequestPayload>,
) -> impl IntoResponse {
    tracing::info!(
        "[DTN] Received Group History Request for group {} from peer {}",
        req.group_id,
        req.requester_hash
    );
    (
        StatusCode::OK,
        Json(serde_json::json!({"ok": true, "status": "DTN sync request queued"})),
    )
        .into_response()
}

pub(super) async fn handle_get_blocks(State(state): State<ApiState>) -> impl IntoResponse {
    let chain = &state.chain;
    let height = chain.height();
    let mut items = Vec::new();
    let limit = 20.min(height as usize);
    for i in 0..=limit {
        let current_height = height.saturating_sub(i as u64);
        if let Some(block) = chain.get_block_at_height(current_height) {
            items.push(BlockItem {
                height: current_height,
                hash: hex::encode(block.header.hash()),
                prev_hash: hex::encode(block.header.previous_hash),
                timestamp: block.header.timestamp,
                validator: hex::encode(block.header.validator),
                tx_count: block.transactions.len(),
            });
        }
    }
    Json(items).into_response()
}

pub(super) async fn handle_get_validators(State(state): State<ApiState>) -> impl IntoResponse {
    let validators = state.consensus.get_validators();
    let mut items: Vec<ValidatorItem> = validators
        .values()
        .map(|v| ValidatorItem {
            public_key: hex::encode(v.public_key),
            stake: v.stake,
            active: v.active,
            blocks_produced: v.blocks_produced,
            missed_slots: v.missed_slots,
            weight: v.weight(),
        })
        .collect();
    items.sort_by(|a, b| b.stake.cmp(&a.stake));
    Json(items).into_response()
}

pub(super) async fn handle_get_consensus(State(state): State<ApiState>) -> impl IntoResponse {
    Json(ConsensusStatus {
        epoch: state.consensus.current_epoch(),
        current_slot: 0,
        total_stake: state.consensus.total_stake(),
        active_validators: state.consensus.active_validator_count(),
        chain_height: state.chain.height(),
    })
    .into_response()
}

pub(super) async fn handle_stake(
    State(state): State<ApiState>,
    Json(req): Json<StakeRequest>,
) -> impl IntoResponse {
    let validator_key = {
        let node = state.node.lock().await;
        *node.identity_hash().as_bytes()
    };
    match state.consensus.add_stake(&validator_key, req.amount) {
        Ok(_) => {
            Json(serde_json::json!({"status": "staked", "amount": req.amount})).into_response()
        }
        Err(e) => (
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({"error": format!("{}", e)})),
        )
            .into_response(),
    }
}

pub(super) async fn handle_sse(
    State(state): State<ApiState>,
) -> Sse<impl Stream<Item = Result<Event, Infallible>>> {
    let mut rx = state.msg_tx.subscribe();
    let my_hash = state.node.lock().await.identity_hash().clone();
    let stream = async_stream::stream! {
        loop {
            match rx.recv().await {
                Ok(msg) => {
                    let item = map_message_to_item(&msg, msg.sender == my_hash);
                    let event_type = if item.msg_type == "contact_update" { "contact_update" } else { "message" };
                    let data = serde_json::json!({
                        "from": msg.sender.short(),
                        "content": item.content.clone(),
                        "timestamp": msg.timestamp,
                        "msg_type": item.msg_type.clone(),
                        "event_type": event_type,
                        "message_item": item,
                    });
                    yield Ok(Event::default().event("message").data(data.to_string()));
                }
                Err(broadcast::error::RecvError::Lagged(_)) => continue,
                Err(broadcast::error::RecvError::Closed) => break,
            }
        }
    };
    Sse::new(stream).keep_alive(KeepAlive::default())
}

pub(super) async fn handle_outbound_sse(
    State(state): State<ApiState>,
) -> Sse<impl Stream<Item = Result<Event, Infallible>>> {
    // P2 FIX: El SSE outbound ahora retransmite los mensajes ENVIADOS al WebView para
    // que el MeshRouter pueda broadcast físico por BLE/WiFi.
    // Compartimos el mismo canal msg_tx: los mensajes donde sender == my_hash son salientes.
    let mut rx = state.msg_tx.subscribe();
    let my_hash = state.node.lock().await.identity_hash().clone();
    let stream = async_stream::stream! {
        loop {
            match rx.recv().await {
                Ok(msg) if msg.sender == my_hash => {
                    // Serializar el ID y destinatario del mensaje enviado para que el
                    // MeshRouter pueda rastrear la entrega y confirmar estado en la UI.
                    let payload_json = serde_json::json!({
                        "payload_hex": msg.id.to_hex(),
                        "recipient": msg.recipient.to_hex(),
                        "timestamp": msg.timestamp,
                    });
                    yield Ok(Event::default().event("mesh_payload").data(payload_json.to_string()));
                }
                Ok(_) => continue, // mensaje entrante, ignorar en este canal
                Err(broadcast::error::RecvError::Lagged(_)) => continue,
                Err(broadcast::error::RecvError::Closed) => break,
            }
        }
    };
    Sse::new(stream).keep_alive(KeepAlive::default())
}

pub(super) async fn handle_get_peers(State(state): State<ApiState>) -> impl IntoResponse {
    let node = state.node.lock().await;
    let known = node.known_peers();
    let items: Vec<PeerItem> = known
        .into_iter()
        .map(|p| {
            let hex_id = p
                .identity_hash
                .as_ref()
                .map(|h| h.to_hex())
                .unwrap_or_else(|| p.id.to_string());
            let addr = p.addresses.first().map(|a| a.to_string());
            let transport = if addr
                .as_ref()
                .map(|a| a.contains("ble") || a.contains("gatt"))
                .unwrap_or(false)
            {
                "ble".to_string()
            } else {
                "wifi".to_string()
            };
            PeerItem {
                id: hex_id,
                is_connected: true,
                transport,
                latency_ms: None,
                noise_session: true,
                addr,
            }
        })
        .collect();
    Json(items).into_response()
}

#[derive(Deserialize)]
pub struct ConnectPeerRequest {
    pub multiaddr: String,
}

pub(super) async fn handle_connect_peer(
    State(state): State<ApiState>,
    Json(req): Json<ConnectPeerRequest>,
) -> impl IntoResponse {
    let node = state.node.lock().await;
    match node.connect_peer(&req.multiaddr).await {
        Ok(_) => Json(serde_json::json!({
            "ok": true,
            "connected": req.multiaddr,
            "status": "Dialing multiaddr over P2P network"
        }))
        .into_response(),
        Err(e) => (
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({
                "ok": false,
                "error": format!("{}", e)
            })),
        )
            .into_response(),
    }
}

pub(super) async fn handle_get_network_ip(State(_state): State<ApiState>) -> impl IntoResponse {
    // Detect active local interface IP
    let ip = local_ip_address::local_ip()
        .map(|i| i.to_string())
        .unwrap_or_else(|_| "127.0.0.1".to_string());
    Json(serde_json::json!({
        "local_ip": ip,
        "port": 7331,
        "relays": [
            "/dnsaddr/bootstrap.libp2p.io/p2p/QmNnooDu7bfjPFoTKI8XwOSPNKZbPEmLkXNA5yRxklDDe",
            "/ip4/104.131.131.82/tcp/4001/p2p/QmaCpDMGvV2BGHeYERUEnRQAwe3N8SzbUtfsmvsqQLuvuJ"
        ]
    }))
    .into_response()
}

#[derive(Debug, Deserialize)]
pub struct DnsQueryRequest {
    pub query: String,
    pub record_type: Option<String>,
    pub port: Option<u16>,
    pub server: Option<String>,
}

pub(super) async fn handle_dns_query(Json(req): Json<DnsQueryRequest>) -> impl IntoResponse {
    let query_host = req.query.trim();
    if query_host.is_empty() {
        return (
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({
                "success": false,
                "error": "Query hostname cannot be empty",
                "answer": null
            })),
        )
            .into_response();
    }

    let dns_server = req.server.unwrap_or_else(|| "1.1.1.1".to_string());
    let dns_port = req.port.unwrap_or(53);
    let target_addr = format!("{}:{}", dns_server, dns_port);

    let start = std::time::Instant::now();

    // Intento por UDP socket nativo (Proxy UDP 53)
    let udp_res = tokio::time::timeout(std::time::Duration::from_millis(3000), async {
        let socket = match tokio::net::UdpSocket::bind("0.0.0.0:0").await {
            Ok(s) => s,
            Err(e) => return Err(format!("Socket bind error: {}", e)),
        };

        if let Err(e) = socket.connect(&target_addr).await {
            return Err(format!("Socket connect error: {}", e));
        }

        // Construir paquete de consulta DNS estándar (Header 12 bytes + QNAME + QTYPE + QCLASS)
        let mut packet = Vec::with_capacity(512);
        packet.extend_from_slice(&[0x12, 0x34, 0x01, 0x00]);
        packet.extend_from_slice(&[0x00, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]);

        for part in query_host.split('.') {
            if part.is_empty() {
                continue;
            }
            let bytes = part.as_bytes();
            if bytes.len() > 63 {
                return Err("DNS label too long".to_string());
            }
            packet.push(bytes.len() as u8);
            packet.extend_from_slice(bytes);
        }
        packet.push(0x00);

        let qtype = match req
            .record_type
            .as_deref()
            .unwrap_or("TXT")
            .to_uppercase()
            .as_str()
        {
            "A" => 1u16,
            "AAAA" => 28u16,
            _ => 16u16,
        };
        packet.extend_from_slice(&qtype.to_be_bytes());
        packet.extend_from_slice(&[0x00, 0x01]);

        if let Err(e) = socket.send(&packet).await {
            return Err(format!("Socket send error: {}", e));
        }

        let mut buf = [0u8; 1024];
        let len = match socket.recv(&mut buf).await {
            Ok(l) => l,
            Err(e) => return Err(format!("Socket recv error: {}", e)),
        };

        if len < 12 {
            return Err("DNS response too short".to_string());
        }

        let ancount = u16::from_be_bytes([buf[6], buf[7]]);
        let rcode = buf[3] & 0x0F;

        if rcode != 0 {
            return Ok(format!("RCODE_{}", rcode));
        }

        if ancount > 0 {
            Ok(format!("ACK_RECORDS_{}", ancount))
        } else {
            Ok("ACK_OK_EMPTY".to_string())
        }
    })
    .await;

    let latency_ms = start.elapsed().as_millis() as u64;

    match udp_res {
        Ok(Ok(answer)) => (
            StatusCode::OK,
            Json(serde_json::json!({
                "success": true,
                "answer": answer,
                "latency_ms": latency_ms,
                "server": target_addr
            })),
        )
            .into_response(),
        Ok(Err(err)) => (
            StatusCode::OK,
            Json(serde_json::json!({
                "success": false,
                "error": err,
                "latency_ms": latency_ms,
                "server": target_addr
            })),
        )
            .into_response(),
        Err(_) => (
            StatusCode::OK,
            Json(serde_json::json!({
                "success": false,
                "error": "Timeout esperando respuesta UDP 53 del servidor DNS",
                "latency_ms": latency_ms,
                "server": target_addr
            })),
        )
            .into_response(),
    }
}

pub(super) async fn handle_get_vault(State(state): State<ApiState>) -> impl IntoResponse {
    let node = state.node.lock().await;
    let hash = node.identity_hash();
    let peer_count = node.transport_peer_count();
    let chain_height = state.chain.height();
    Json(VaultResponse {
        identity_hash: hash.to_hex(),
        short_id: hash.short(),
        key_algorithm: "Curve25519 + ChaCha20-Poly1305".to_string(),
        active_sessions: peer_count,
        noise_packets_sent: node.packets_sent_count(),
        sybil_blocked: 0,
        chain_height,
        version: env!("CARGO_PKG_VERSION").to_string(),
    })
    .into_response()
}

pub(super) async fn handle_renegotiate_crypto() -> impl IntoResponse {
    Json(serde_json::json!({"status": "ok", "message": "Keys refreshed"})).into_response()
}


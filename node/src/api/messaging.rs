use super::*;

// ─── API Handlers ─────────────────────────────────────────────────────────────

/// Phase 17: P2P APK Self-Updating Mesh
/// Serves the actual signed RED .apk installer directly from the device's storage.
pub(super) async fn handle_download_apk() -> impl IntoResponse {
    use axum::body::Body;
    use axum::http::StatusCode;
    use axum::response::Response;

    let candidate_paths = [
        "client/app/android/app/build/outputs/apk/debug/app-debug.apk",
        "../client/app/android/app/build/outputs/apk/debug/app-debug.apk",
        "app-debug.apk",
        "red-mesh.apk",
    ];

    let mut found_bytes: Option<Vec<u8>> = None;
    for path in candidate_paths {
        if let Ok(bytes) = tokio::fs::read(path).await {
            found_bytes = Some(bytes);
            break;
        }
    }

    if let Some(apk_bytes) = found_bytes {
        Response::builder()
            .status(StatusCode::OK)
            .header("Content-Type", "application/vnd.android.package-archive")
            .header(
                "Content-Disposition",
                "attachment; filename=\"red-v5-mesh.apk\"",
            )
            .body(Body::from(apk_bytes))
            .unwrap_or_else(|_| Response::new(Body::empty()))
    } else {
        Response::builder()
            .status(StatusCode::NOT_FOUND)
            .header("Content-Type", "text/plain")
            .body(Body::from(
                "404 Not Found: No real APK binary stored on node disk.",
            ))
            .unwrap_or_else(|_| Response::new(Body::empty()))
    }
}

/// FIX A4: includes chain_height and gossip_latency_ms
pub(super) async fn handle_status(State(state): State<ApiState>) -> impl IntoResponse {
    let node = state.node.lock().await;
    let chain_height = state.chain.height();
    let gossip_latency_ms = 0; // node.average_peer_latency_ms() was removed
    Json(StatusResponse {
        is_running: node.is_running(),
        peer_count: node.transport_peer_count(),
        identity_hash: node.identity_hash().to_hex(),
        version: env!("CARGO_PKG_VERSION").to_string(),
        chain_height,
        gossip_latency_ms: Some(gossip_latency_ms),
    })
}

pub(super) async fn handle_identity(State(state): State<ApiState>) -> impl IntoResponse {
    let node = state.node.lock().await;
    let hash = node.identity_hash();
    let pub_key = node.public_key().to_hex();
    let verifying_key = hex::encode(node.verifying_key());
    let nickname = node.get_profile().await.map(|p| p.display_name);
    Json(IdentityResponse {
        identity_hash: hash.to_hex(),
        short_id: hash.short(),
        public_key: pub_key,
        verifying_key,
        nickname,
    })
}

/// FIX C2 + v19.0 Guardian: accepts rich metadata + IA moderation pre-cifrado
pub(super) async fn handle_send_message(
    State(state): State<ApiState>,
    Json(req): Json<SendMessageRequest>,
) -> impl IntoResponse {
    let recipient = match parse_identity_hash(&req.recipient) {
        Ok(h) => h,
        Err(e) if e.starts_with("SHORT_ID:") => {
            let short = &e[9..];
            let mut bytes = [0u8; 32];
            let sb = short.as_bytes();
            let len = sb.len().min(32);
            bytes[..len].copy_from_slice(&sb[..len]);
            IdentityHash::from_bytes(bytes)
        }
        Err(_) => {
            return (
                StatusCode::BAD_REQUEST,
                Json(serde_json::json!({"error": "Invalid recipient identity hash"})),
            )
                .into_response()
        }
    };

    // ── v19.0: Guardian IA — Análisis PRE-CIFRADO ────────────────────────────
    // El análisis ocurre en el nodo EMISOR, antes de cifrar.
    // No rompe E2E ni compromete la privacidad del receptor.
    let msg_type_str = req.msg_type.as_deref().unwrap_or("text");

    // Skip network dispatch only for local typing indicators
    if msg_type_str == "typing"
        || msg_type_str == "typing_status"
        || req.content.starts_with("{\"status\":\"typing\"")
    {
        return (
            StatusCode::OK,
            Json(serde_json::json!({
                "status": "ephemeral_ok",
                "recipient": recipient.to_hex()
            })),
        )
            .into_response();
    }

    // Analizar texto (con ventana de contexto reciente si está disponible)
    let mut context_msgs: Vec<String> = Vec::new();
    if msg_type_str == "text" || msg_type_str == "system" {
        if let Some(ref conv_id_str) = req.conversation_id {
            if let Ok(conv_id) = ConversationId::from_hex(conv_id_str) {
                let n = state.node.lock().await;
                if let Ok((_, _, convs)) = n.get_sync_payload().await {
                    if let Some(c) = convs.iter().find(|c| c.id == conv_id) {
                        context_msgs = c
                            .messages()
                            .iter()
                            .rev()
                            .take(5)
                            .rev()
                            .map(|m| match &m.content {
                                red_core::protocol::MessageType::Text(t) => t.clone(),
                                _ => "".to_string(),
                            })
                            .filter(|s| !s.is_empty())
                            .collect();
                    }
                }
            }
        }
    }

    // Analizar imágenes por pHash
    if msg_type_str == "image" {
        if let Some(ref media_data) = req.media_data {
            let verdict = state.guardian.analyze_image_hash(media_data);
            if let GuardianVerdict::Block {
                category,
                reason: _,
            } = verdict
            {
                tracing::warn!("Guardian bloqueó imagen: category={}", category);
                return (
                    StatusCode::FORBIDDEN,
                    Json(serde_json::json!({
                        "error": "Imagen bloqueada por el sistema de moderación RED Guardian",
                        "category": category,
                        "code": "GUARDIAN_BLOCK_IMAGE"
                    })),
                )
                    .into_response();
            }
        }
    }
    // ── Fin Guardian ─────────────────────────────────────────────────────────

    let mut node = state.node.lock().await;
    let sender = node.identity_hash().clone();

    let is_media_data = req.media_data.is_some()
        || req.content.starts_with("data:image")
        || req.content.starts_with("data:audio")
        || req.content.starts_with("data:video");
    let detected_media_data = req.media_data.clone().or_else(|| {
        if req.content.starts_with("data:") {
            Some(req.content.clone())
        } else {
            None
        }
    });
    let detected_msg_type = if (msg_type_str == "text" || msg_type_str.is_empty()) && is_media_data
    {
        if req.content.starts_with("data:image") {
            "image".to_string()
        } else if req.content.starts_with("data:audio") {
            "voice".to_string()
        } else if req.content.starts_with("data:video") {
            "video".to_string()
        } else {
            msg_type_str.to_string()
        }
    } else {
        msg_type_str.to_string()
    };

    let content = if let Ok(mut parsed) = serde_json::from_str::<serde_json::Value>(&req.content) {
        if parsed.get("msg_type").is_some() {
            if parsed.get("latitude").is_none() && req.latitude.is_some() {
                parsed["latitude"] = serde_json::json!(req.latitude);
            }
            if parsed.get("longitude").is_none() && req.longitude.is_some() {
                parsed["longitude"] = serde_json::json!(req.longitude);
            }
            if parsed.get("accuracy").is_none() && req.accuracy.is_some() {
                parsed["accuracy"] = serde_json::json!(req.accuracy);
            }
            parsed.to_string()
        } else if detected_msg_type != "text"
            && (is_media_data
                || detected_media_data.is_some()
                || req.latitude.is_some()
                || detected_msg_type == "location")
        {
            let text_caption = if req.content.starts_with("data:") {
                ""
            } else {
                &req.content
            };
            serde_json::json!({
                "text": text_caption,
                "msg_type": detected_msg_type,
                "media_data": detected_media_data,
                "mime_type": req.mime_type,
                "width": req.width,
                "height": req.height,
                "duration_ms": req.duration_ms,
                "latitude": req.latitude,
                "longitude": req.longitude,
                "accuracy": req.accuracy,
                "target_message_id": req.target_message_id,
            })
            .to_string()
        } else {
            req.content.clone()
        }
    } else if detected_msg_type != "text"
        && (is_media_data
            || detected_media_data.is_some()
            || req.latitude.is_some()
            || detected_msg_type == "location")
    {
        let text_caption = if req.content.starts_with("data:") {
            ""
        } else {
            &req.content
        };
        serde_json::json!({
            "text": text_caption,
            "msg_type": detected_msg_type,
            "media_data": detected_media_data,
            "mime_type": req.mime_type,
            "width": req.width,
            "height": req.height,
            "duration_ms": req.duration_ms,
            "latitude": req.latitude,
            "longitude": req.longitude,
            "accuracy": req.accuracy,
            "target_message_id": req.target_message_id,
        })
        .to_string()
    } else {
        req.content.clone()
    };

    let message = if msg_type_str == "status" || msg_type_str == "status_packet" {
        let payload = serde_json::json!({
            "content": req.content,
            "media_data": detected_media_data,
            "mime_type": req.mime_type,
        });
        Message {
            id: red_core::protocol::MessageId::generate(),
            sender: sender.clone(),
            recipient: recipient.clone(),
            content: MessageType::StatusPacket(serde_json::to_vec(&payload).unwrap_or_default()),
            timestamp: std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap_or_default()
                .as_millis() as u64,
            reply_to: None,
            status: red_core::protocol::MessageStatus::Pending,
            edited: false,
        }
    } else {
        match Message::text(sender.clone(), recipient.clone(), content) {
            Ok(m) => m,
            Err(e) => {
                return (
                    StatusCode::INTERNAL_SERVER_ERROR,
                    Json(serde_json::json!({"error": format!("{}", e)})),
                )
                    .into_response()
            }
        }
    };

    // Obtenemos id para ofuscación asíncrona
    let msg_id = message.id.clone();
    let recipient_clone = recipient.clone();

    // SEC-FIX A-5: Burner Chats skip persistence via core storage logic
    let send_res = node.send_message(recipient, message).await;

    // Guardian IA - Post-escaneo asíncrono (Zero-Block)
    if send_res.is_ok() && (msg_type_str == "text" || msg_type_str == "system") {
        let state_async = state.clone();
        let content_clone = req.content.clone();
        let sender_clone = sender.clone();

        tokio::spawn(async move {
            let verdict = state_async
                .guardian
                .analyze_conversation_context(&context_msgs, &content_clone)
                .await;
            if let GuardianVerdict::Block { reason, .. } = verdict {
                let conv_id = red_core::protocol::ConversationId::from_participants(
                    &sender_clone,
                    &recipient_clone,
                );
                let new_content = format!("[Auto-Censurado por Guardian IA: {}]", reason);
                let mut n = state_async.node.lock().await;
                let _ = n
                    .edit_message(&conv_id.to_hex(), &msg_id.to_hex(), new_content.clone())
                    .await;

                // Re-emitir evento para que la UI del emisor re-renderice el ofuscado
                match Message::text(sender_clone, recipient_clone, new_content) {
                    Ok(mut dummy_msg) => {
                        dummy_msg.id = msg_id;
                        let _ = state_async.msg_tx.send(dummy_msg);
                    }
                    Err(e) => {
                        tracing::warn!(
                            "[Guardian] Error creando mensaje dummy tras censura: {:?}",
                            e
                        );
                    }
                }
            }
        });
    }

    match send_res {
        Ok(_) => (StatusCode::OK, Json(serde_json::json!({"ok": true}))).into_response(),
        Err(e) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({"error": format!("{}", e)})),
        )
            .into_response(),
    }
}

pub(super) async fn handle_set_burner_mode(
    State(state): State<ApiState>,
    Json(req): Json<BurnerModeRequest>,
) -> impl IntoResponse {
    let mut node = state.node.lock().await;
    node.set_burner_mode(req.enabled).await;
    StatusCode::OK
}

pub(super) async fn handle_list_conversations(State(state): State<ApiState>) -> impl IntoResponse {
    let node = state.node.lock().await;
    match node.get_sync_payload().await {
        Ok((_, _, conversations)) => {
            let my_hash = node.identity_hash().clone();
            let items: Vec<ConversationItem> = conversations
                .iter()
                .map(|c| {
                    let msgs = c.messages();
                    let last_msg = msgs.last().and_then(|m| {
                        if let MessageType::Text(text) = &m.content {
                            // Strip JSON wrapper if present
                            if let Ok(meta) = serde_json::from_str::<serde_json::Value>(text) {
                                if let Some(t) = meta["text"].as_str() {
                                    if !t.is_empty() {
                                        return Some(t.chars().take(60).collect::<String>());
                                    }
                                }
                                if let Some(mt) = meta["msg_type"].as_str() {
                                    let label = match mt {
                                        "location" => "📍 Ubicación",
                                        "contact" => "👤 Contacto",
                                        "poll" => "📊 Encuesta",
                                        "voice" | "audio" => "🎤 Nota de voz",
                                        "image" => "📷 Foto",
                                        "video" => "📹 Video",
                                        _ => "Mensaje",
                                    };
                                    return Some(label.to_string());
                                }
                            }
                            Some(text.chars().take(60).collect::<String>())
                        } else {
                            None
                        }
                    });
                    let last_ts = msgs.last().map(|m| m.timestamp);
                    let peer = if c.our_identity == my_hash {
                        c.their_identity.to_hex()
                    } else {
                        c.our_identity.to_hex()
                    };
                    ConversationItem {
                        id: peer.clone(),
                        peer,
                        message_count: msgs.len(),
                        last_message: last_msg,
                        last_timestamp: last_ts,
                        unread_count: 0,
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
                let our_short = c.our_identity.short();
                let their_short = c.their_identity.short();
                let our_hex = c.our_identity.to_hex();
                let their_hex = c.their_identity.to_hex();
                let cid_hex = c.id.to_hex();

                format!("{}-{}", our_short, their_short) == conv_id
                    || format!("{}-{}", their_short, our_short) == conv_id
                    || their_hex == conv_id
                    || our_hex == conv_id
                    || their_short == conv_id
                    || our_short == conv_id
                    || cid_hex == conv_id
                    || (conv_id.len() >= 8
                        && (their_hex.starts_with(&conv_id)
                            || cid_hex.starts_with(&conv_id)
                            || our_hex.starts_with(&conv_id)))
            });
            match conv {
                Some(c) => {
                    let my_hash = node.identity_hash();
                    let items: Vec<MessageItem> = c
                        .messages()
                        .iter()
                        .map(|m| {
                            let (
                                content,
                                msg_type,
                                media_data,
                                mime_type,
                                width,
                                height,
                                duration_ms,
                                latitude,
                                longitude,
                                accuracy,
                                target_message_id,
                            ) = if let MessageType::Text(text) = &m.content {
                                if let Ok(meta) = serde_json::from_str::<serde_json::Value>(text) {
                                    if meta.get("msg_type").is_some() {
                                        let raw_text =
                                            meta.get("text").and_then(|v| v.as_str()).unwrap_or("");
                                        let final_content = if raw_text.is_empty() {
                                            text.clone()
                                        } else {
                                            raw_text.to_string()
                                        };
                                        (
                                            final_content,
                                            meta["msg_type"].as_str().unwrap_or("text").to_string(),
                                            meta["media_data"].as_str().map(String::from),
                                            meta["mime_type"].as_str().map(String::from),
                                            meta["width"].as_u64().map(|v| v as u32),
                                            meta["height"].as_u64().map(|v| v as u32),
                                            meta["duration_ms"].as_u64(),
                                            meta.get("latitude").and_then(|v| v.as_f64()).or_else(
                                                || meta.get("lat").and_then(|v| v.as_f64()),
                                            ),
                                            meta.get("longitude").and_then(|v| v.as_f64()).or_else(
                                                || meta.get("lon").and_then(|v| v.as_f64()),
                                            ),
                                            meta.get("accuracy").and_then(|v| v.as_f64()),
                                            meta["target_message_id"].as_str().map(String::from),
                                        )
                                    } else if text.starts_with("data:image")
                                        || text.starts_with("/9j/")
                                        || text.starts_with("iVBORw0")
                                    {
                                        (
                                            text.clone(),
                                            "image".into(),
                                            Some(text.clone()),
                                            Some("image/jpeg".into()),
                                            None,
                                            None,
                                            None,
                                            None,
                                            None,
                                            None,
                                            None,
                                        )
                                    } else if text.starts_with("data:audio") {
                                        (
                                            text.clone(),
                                            "voice".into(),
                                            Some(text.clone()),
                                            Some("audio/webm".into()),
                                            None,
                                            None,
                                            None,
                                            None,
                                            None,
                                            None,
                                            None,
                                        )
                                    } else if text.starts_with("data:video") {
                                        (
                                            text.clone(),
                                            "video".into(),
                                            Some(text.clone()),
                                            Some("video/mp4".into()),
                                            None,
                                            None,
                                            None,
                                            None,
                                            None,
                                            None,
                                            None,
                                        )
                                    } else {
                                        (
                                            text.clone(),
                                            "text".into(),
                                            None,
                                            None,
                                            None,
                                            None,
                                            None,
                                            None,
                                            None,
                                            None,
                                            None,
                                        )
                                    }
                                } else if text.starts_with("data:image")
                                    || text.starts_with("/9j/")
                                    || text.starts_with("iVBORw0")
                                {
                                    (
                                        text.clone(),
                                        "image".into(),
                                        Some(text.clone()),
                                        Some("image/jpeg".into()),
                                        None,
                                        None,
                                        None,
                                        None,
                                        None,
                                        None,
                                        None,
                                    )
                                } else if text.starts_with("data:audio") {
                                    (
                                        text.clone(),
                                        "voice".into(),
                                        Some(text.clone()),
                                        Some("audio/webm".into()),
                                        None,
                                        None,
                                        None,
                                        None,
                                        None,
                                        None,
                                        None,
                                    )
                                } else if text.starts_with("data:video") {
                                    (
                                        text.clone(),
                                        "video".into(),
                                        Some(text.clone()),
                                        Some("video/mp4".into()),
                                        None,
                                        None,
                                        None,
                                        None,
                                        None,
                                        None,
                                        None,
                                    )
                                } else {
                                    (
                                        text.clone(),
                                        "text".into(),
                                        None,
                                        None,
                                        None,
                                        None,
                                        None,
                                        None,
                                        None,
                                        None,
                                        None,
                                    )
                                }
                            } else {
                                (
                                    "[media]".into(),
                                    "file".into(),
                                    None,
                                    None,
                                    None,
                                    None,
                                    None,
                                    None,
                                    None,
                                    None,
                                    None,
                                )
                            };

                            let meta = if let MessageType::Text(text) = &m.content {
                                serde_json::from_str::<serde_json::Value>(text).ok()
                            } else {
                                None
                            };

                            let reply_to_val =
                                meta.as_ref().and_then(|m| m.get("reply_to")).and_then(|r| {
                                    serde_json::from_value::<serde_json::Value>(r.clone()).ok()
                                });
                            let media_name = meta
                                .as_ref()
                                .and_then(|m| m["media_name"].as_str().map(String::from));

                            MessageItem {
                                id: m.id.to_hex(),
                                sender: m.sender.short(),
                                content,
                                msg_type,
                                timestamp: m.timestamp,
                                is_mine: &m.sender == my_hash,
                                status: Some(match &m.status {
                                    red_core::protocol::MessageStatus::Pending => "Pending".into(),
                                    red_core::protocol::MessageStatus::Sent => "Sent".into(),
                                    red_core::protocol::MessageStatus::Delivered => {
                                        "Delivered".into()
                                    }
                                    red_core::protocol::MessageStatus::Read => "Read".into(),
                                    red_core::protocol::MessageStatus::Failed(_) => "Failed".into(),
                                }),
                                media_data,
                                mime_type,
                                media_name,
                                width,
                                height,
                                duration_ms,
                                latitude,
                                longitude,
                                accuracy,
                                target_message_id,
                                edited: m.edited,
                                conversation_id: Some(c.id.to_hex()),
                                reply_to: reply_to_val,
                            }
                        })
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
    let hash = match parse_identity_hash(&req.identity_hash) {
        Ok(h) => h,
        Err(e) => {
            return (
                StatusCode::BAD_REQUEST,
                Json(serde_json::json!({"error": e})),
            )
                .into_response()
        }
    };

    // Intentar extraer la clave pública del request JSON, o de los formatos did:red:hash:pk / hash:pk
    let pub_key_bytes = if let Some(ref pk_hex) = req.public_key {
        hex::decode(pk_hex)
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
    let contact = red_core::storage::Contact {
        identity_hash: hash,
        display_name: req.display_name,
        public_key: pub_key_bytes,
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

pub(super) async fn handle_block_contact(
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
    match node.block_contact(&hash).await {
        Ok(_) => (StatusCode::OK, Json(serde_json::json!({"ok": true}))).into_response(),
        Err(e) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({"error": format!("{}", e)})),
        )
            .into_response(),
    }
}

pub(super) async fn handle_unblock_contact(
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
    match node.unblock_contact(&hash).await {
        Ok(_) => (StatusCode::OK, Json(serde_json::json!({"ok": true}))).into_response(),
        Err(e) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({"error": format!("{}", e)})),
        )
            .into_response(),
    }
}

pub(super) async fn handle_verify_contact(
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
    match node.toggle_verify_contact(&hash).await {
        Ok(verified) => (
            StatusCode::OK,
            Json(serde_json::json!({"ok": true, "verified": verified})),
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
            let mut added_members = Vec::new();
            // Add initial members if provided
            for member_hash in req.members {
                if let Ok(id_hash) = parse_identity_hash(&member_hash) {
                    let member = red_core::protocol::GroupMember {
                        identity_hash: id_hash.clone(),
                        public_key: red_core::crypto::keys::PublicKey::from_bytes([0u8; 32]), // Placeholder until resolved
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

            // Persist the updated group with its members in node storage
            {
                let storage_arc = node.get_storage();
                let mut s = storage_arc.lock().await;
                let _ = s.add_group(group.clone());
            }

            // Broadcast GroupInvite descriptors to each member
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

/// FIX A8: Send a message to a group — new HTTP endpoint
pub(super) async fn handle_send_group_message(
    State(state): State<ApiState>,
    Path(group_id): Path<String>,
    Json(req): Json<SendGroupMessageRequest>,
) -> impl IntoResponse {
    let mut node = state.node.lock().await;

    let group_id_bytes = match hex::decode(&group_id) {
        Ok(b) if b.len() == 32 => {
            let mut arr = [0u8; 32];
            arr.copy_from_slice(&b);
            arr
        }
        _ => {
            return (
                StatusCode::BAD_REQUEST,
                Json(serde_json::json!({"error": "Invalid group id — must be 32-byte hex"})),
            )
                .into_response()
        }
    };

    let content = if req.msg_type.as_deref().unwrap_or("text") != "text" {
        serde_json::json!({
            "text": req.content,
            "msg_type": req.msg_type,
            "media_data": req.media_data,
            "mime_type": req.mime_type,
            "target_message_id": req.target_message_id,
        })
        .to_string()
    } else {
        req.content
    };

    match node
        .send_group_message(
            red_core::protocol::GroupId(group_id_bytes),
            red_core::protocol::MessageType::Text(content.clone()),
        )
        .await
    {
        Ok(_) => {
            // FIX B7 (Rust side): emit a loopback SSE so the sender's UI receives
            // the sent message via the same SSE stream as all other messages.
            // Without this, handle_send_group_message was the only send handler
            // that did NOT echo back to the sender, causing the frontend to rely
            // solely on localStorage persistence (which caused duplication).
            let sender_hash = node.identity_hash().clone();
            let now_ms = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap_or_default()
                .as_millis() as u64;
            // Build a synthetic loopback Message so SSE delivers it to the WebView
            let loopback_recipient = sender_hash.clone(); // self-addressed for SSE routing
            if let Ok(echo_msg) = red_core::protocol::Message::text(
                sender_hash,
                loopback_recipient,
                format!("{{\"type\":\"group_message\",\"group_id\":\"{}\",\"content\":{},\"timestamp\":{}}}", group_id, serde_json::json!(content), now_ms),
            ) {
                let _ = state.msg_tx.send(echo_msg);
            }
            (StatusCode::OK, Json(serde_json::json!({"ok": true}))).into_response()
        }
        Err(e) => (
            StatusCode::INTERNAL_SERVER_ERROR,
            Json(serde_json::json!({"error": format!("{}", e)})),
        )
            .into_response(),
    }
}

pub(super) async fn handle_set_dms(
    State(state): State<ApiState>,
    Json(req): Json<DmsRequest>,
) -> impl IntoResponse {
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs();

    let mut node = state.node.lock().await;
    node.set_dms_config(
        req.enabled,
        req.trigger_hours as u64,
        req.wipe_messages,
        req.wipe_identity,
        req.dead_message.unwrap_or_default(),
    )
    .await;

    // Update dms_last_active when configuring so countdown starts from now
    {
        let storage_arc = node.get_storage();
        let mut s = storage_arc.lock().await;
        let _ = s.set_config("dms_last_active", now.to_string());
    }

    tracing::info!(
        "[API] Dead Man's Switch persisted: enabled={}, trigger_hours={}, wipe_messages={}, wipe_identity={}",
        req.enabled, req.trigger_hours, req.wipe_messages, req.wipe_identity
    );
    (StatusCode::OK, Json(serde_json::json!({"ok": true})))
}

pub(super) async fn handle_get_dms(State(state): State<ApiState>) -> impl IntoResponse {
    let node = state.node.lock().await;
    let enabled = node.dms_enabled();
    let trigger_hours = node.dms_trigger_hours();
    let wipe_messages = node.dms_wipe_messages();
    let wipe_identity = node.dms_wipe_identity();
    let dead_message = node.dms_dead_message().unwrap_or_default();

    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs();

    let storage_arc = node.get_storage();
    let s = storage_arc.lock().await;
    let last_active: u64 = s
        .get_config("dms_last_active")
        .and_then(|v| v.parse().ok())
        .unwrap_or(now);

    let elapsed = now.saturating_sub(last_active);
    let trigger_secs = trigger_hours * 3600;
    let seconds_remaining = if enabled {
        (trigger_secs as i64) - (elapsed as i64)
    } else {
        trigger_secs as i64
    };
    let is_triggered = enabled && seconds_remaining <= 0;

    Json(serde_json::json!({
        "enabled": enabled,
        "trigger_hours": trigger_hours,
        "wipe_messages": wipe_messages,
        "wipe_identity": wipe_identity,
        "dead_message": dead_message,
        "last_active_timestamp": last_active,
        "seconds_remaining": seconds_remaining.max(0),
        "is_triggered": is_triggered
    }))
}

pub(super) async fn handle_ping_dms(State(state): State<ApiState>) -> impl IntoResponse {
    let node = state.node.lock().await;
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs();
    let storage_arc = node.get_storage();
    let mut s = storage_arc.lock().await;
    let _ = s.set_config("dms_last_active", now.to_string());
    tracing::info!("[API] DMS Check-in: operator presence recorded at {}", now);
    (
        StatusCode::OK,
        Json(serde_json::json!({"success": true, "last_active_timestamp": now})),
    )
}

pub(super) async fn handle_panic_wipe(State(state): State<ApiState>) -> impl IntoResponse {
    let node = state.node.lock().await;
    let storage_arc = node.get_storage();
    let mut s = storage_arc.lock().await;
    let _ = s.self_destruct();
    tracing::warn!("[API] 🚨 PANIC WIPE EXECUTED: Storage self-destructed");
    (
        StatusCode::OK,
        Json(serde_json::json!({"success": true, "wiped": true})),
    )
}


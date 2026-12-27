use super::*;

// ─── Response types ───────────────────────────────────────────────────────────

#[derive(Serialize)]
pub struct StatusResponse {
    pub is_running: bool,
    pub peer_count: usize,
    pub identity_hash: String,
    pub version: String,
    /// Altura del bloque actual en la blockchain local
    pub chain_height: u64,
    /// Latencia estimada del gossip en ms (None si aún no hay peers)
    pub gossip_latency_ms: Option<u64>,
    /// Paquetes de ruido blanco enviados (anti-análisis de tráfico)
    pub noise_packets_sent: u64,
    /// Conexiones rechazadas por detección Sybil
    pub sybil_blocked: u64,
}

#[derive(Serialize)]
pub struct IdentityResponse {
    pub identity_hash: String,
    pub short_id: String,
    pub nickname: Option<String>,
    pub public_key: String,
    pub verifying_key: String,
}

#[derive(Serialize)]
pub struct IdentityExportResponse {
    pub identity_hash: String,
    pub short_id: String,
    pub backup_created_at: u64,
    pub note: String,
}

#[derive(Serialize)]
pub struct ConversationItem {
    pub id: String,
    pub peer: String,
    pub message_count: usize,
    pub last_message: Option<String>,
    pub last_timestamp: u64,
    pub disappearing_timer: Option<u32>,
    /// Número de mensajes recibidos que el usuario no ha visto aún
    pub unread_count: usize,
    /// Indica si la conversación es un grupo/escuadrón P2P
    pub is_group: bool,
}

#[derive(Serialize)]
pub struct MessageItem {
    pub id: String,
    pub sender: String,
    pub content: String,
    pub msg_type: String,
    pub timestamp: u64,
    pub is_mine: bool,
    pub reply_to: Option<String>,
    pub media_data: Option<String>,
    pub mime_type: Option<String>,
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub duration_ms: Option<u32>,
    pub latitude: Option<f64>,
    pub longitude: Option<f64>,
    pub accuracy: Option<f32>,
    pub target_message_id: Option<String>,
    pub message_ids: Option<Vec<String>>,
}

pub(super) fn map_message_to_item(m: &Message, is_mine: bool) -> MessageItem {
    use base64::{engine::general_purpose, Engine as _};
    let mut item = MessageItem {
        id: m.id.to_hex(),
        sender: m.sender.to_hex(),
        content: String::new(),
        msg_type: String::new(),
        timestamp: m.timestamp,
        is_mine,
        reply_to: m.reply_to.as_ref().map(|id| id.to_hex()),
        media_data: None,
        mime_type: None,
        width: None,
        height: None,
        duration_ms: None,
        latitude: None,
        longitude: None,
        accuracy: None,
        target_message_id: None,
        message_ids: None,
    };

    match &m.content {
        MessageType::Text(text) => {
            item.msg_type = "text".to_string();
            item.content = text.clone();
        }
        MessageType::Image {
            data,
            mime_type,
            width,
            height,
        } => {
            item.msg_type = "image".to_string();
            item.content = "[Image]".to_string();
            item.media_data = Some(format!(
                "data:{};base64,{}",
                mime_type,
                general_purpose::STANDARD.encode(data)
            ));
            item.mime_type = Some(mime_type.clone());
            item.width = Some(*width);
            item.height = Some(*height);
        }
        MessageType::Voice { data, duration_ms } => {
            item.msg_type = "voice".to_string();
            item.content = "[Voice Note]".to_string();
            item.media_data = Some(format!(
                "data:audio/webm;base64,{}",
                general_purpose::STANDARD.encode(data)
            ));
            item.duration_ms = Some(*duration_ms);
        }
        MessageType::Video {
            data,
            duration_ms,
            mime_type,
            width,
            height,
        } => {
            item.msg_type = "video".to_string();
            item.content = "[Video]".to_string();
            item.media_data = Some(format!(
                "data:{};base64,{}",
                mime_type,
                general_purpose::STANDARD.encode(data)
            ));
            item.mime_type = Some(mime_type.clone());
            item.duration_ms = Some(*duration_ms);
            item.width = Some(*width);
            item.height = Some(*height);
        }
        MessageType::File {
            data,
            filename,
            mime_type,
        } => {
            item.msg_type = "file".to_string();
            item.content = filename.clone();
            item.media_data = Some(format!(
                "data:{};base64,{}",
                mime_type,
                general_purpose::STANDARD.encode(data)
            ));
            item.mime_type = Some(mime_type.clone());
        }
        MessageType::Location {
            latitude,
            longitude,
            accuracy,
        } => {
            item.msg_type = "location".to_string();
            item.content = "[Location]".to_string();
            item.latitude = Some(*latitude);
            item.longitude = Some(*longitude);
            item.accuracy = *accuracy;
        }
        MessageType::Reaction {
            target_message_id,
            emoji,
        } => {
            item.msg_type = "reaction".to_string();
            item.content = emoji.clone();
            item.target_message_id = Some(target_message_id.to_hex());
        }
        MessageType::Delete { target_message_id } => {
            item.msg_type = "delete".to_string();
            item.content = "[Deleted]".to_string();
            item.target_message_id = Some(target_message_id.to_hex());
        }
        MessageType::ReadReceipt { message_ids } => {
            item.msg_type = "read_receipt".to_string();
            item.content = "[Read Receipt]".to_string();
            item.message_ids = Some(message_ids.iter().map(|id| id.to_hex()).collect());
        }
        MessageType::Typing { is_typing } => {
            item.msg_type = "typing".to_string();
            item.content = if *is_typing {
                "true".to_string()
            } else {
                "false".to_string()
            };
        }
        MessageType::Contact {
            identity_hash,
            display_name,
        } => {
            item.msg_type = "contact".to_string();
            item.content = display_name.clone();
            item.target_message_id = Some(identity_hash.to_hex());
        }
        MessageType::GroupPayload(_) => {
            item.msg_type = "error".to_string();
            item.content = "[Encrypted Group Payload]".to_string();
        }
        MessageType::TimerUpdate { seconds } => {
            item.msg_type = "timer_update".to_string();
            item.content = seconds.to_string();
        }
        MessageType::Ephemeral {
            expires_at: _expires_at,
            content,
        } => {
            let mut inner = map_message_to_item(
                &Message {
                    content: *content.clone(),
                    ..m.clone()
                },
                is_mine,
            );
            inner.msg_type = format!("ephemeral_{}", inner.msg_type);
            return inner;
        }
        MessageType::SocialPost(_) => {
            item.msg_type = "social_post".to_string();
            item.content = "[Social Post]".to_string();
        }
        MessageType::WeatherReport(_) => {
            item.msg_type = "weather_report".to_string();
            item.content = "[Weather Report]".to_string();
        }
        MessageType::P2PVoucher(_) => {
            item.msg_type = "p2p_voucher".to_string();
            item.content = "[P2P Voucher]".to_string();
        }
        MessageType::PresenceBeacon { .. } | MessageType::ProfileSyncRequest => {
            item.msg_type = "presence".to_string();
            item.content = String::new();
        }
        MessageType::ProfileSyncResponse { .. } => {
            item.msg_type = "contact_update".to_string();
            item.content = "[Contact Update]".to_string();
        }
        MessageType::ChannelHopCoordination {
            target_channel,
            frequency_mhz,
            ..
        } => {
            item.msg_type = "channel_hop".to_string();
            item.content = format!(
                "[Salto de Canal a Ch {} ({} MHz)]",
                target_channel, frequency_mhz
            );
        }
        MessageType::MedicalTriageReport(_) => {
            item.msg_type = "medical_triage".to_string();
            item.content = "[Reporte de Triaje START]".to_string();
        }
        MessageType::EmergencyBeacon {
            distress_type,
            message: msg,
            ..
        } => {
            item.msg_type = "emergency_beacon".to_string();
            item.content = format!("[BALIZA SOS: {} - {}]", distress_type, msg);
        }
        MessageType::WebRTCSignal(signal) => {
            item.msg_type = "webrtc_signal".to_string();
            item.content = signal.clone();
        }
        MessageType::ContactRequest(content) => {
            item.msg_type = "contact_request".to_string();
            item.content = content.clone();
        }
        MessageType::ContactResponse(content) => {
            item.msg_type = "contact_response".to_string();
            item.content = content.clone();
        }
        MessageType::GroupInvite { group_name, .. } => {
            item.msg_type = "group_invite".to_string();
            item.content = format!("Invitación al escuadrón: {}", group_name);
        }
        MessageType::StatusPacket(data) => {
            item.msg_type = "status_packet".to_string();
            if let Ok(val) = serde_json::from_slice::<serde_json::Value>(data) {
                if let Some(c) = val.get("content").and_then(|v| v.as_str()) {
                    item.content = c.to_string();
                }
                if let Some(m) = val.get("media_data").and_then(|v| v.as_str()) {
                    item.media_data = Some(m.to_string());
                }
                if let Some(mime) = val.get("mime_type").and_then(|v| v.as_str()) {
                    item.mime_type = Some(mime.to_string());
                }
            } else {
                item.content = "[Status Packet]".to_string();
            }
        }
    }
    item
}

pub(super) fn map_req_to_type(req: &SendMessageRequest) -> MessageType {
    let mut content = match req.msg_type.as_deref() {
        Some("status") | Some("status_packet") => {
            let payload = serde_json::json!({
                "content": req.content,
                "media_data": req.media_data,
                "mime_type": req.mime_type,
            });
            MessageType::StatusPacket(serde_json::to_vec(&payload).unwrap_or_default())
        }
        Some("webrtc_signal") => MessageType::WebRTCSignal(req.content.clone()),
        Some("contact_request") => MessageType::ContactRequest(req.content.clone()),
        Some("contact_response") => MessageType::ContactResponse(req.content.clone()),
        Some("image") => {
            use base64::{engine::general_purpose, Engine as _};
            let raw = req
                .media_data
                .as_deref()
                .filter(|s| !s.is_empty())
                .unwrap_or(req.content.as_str());
            let clean = if let Some(idx) = raw.find(',') {
                &raw[idx + 1..]
            } else {
                raw
            };
            let data = general_purpose::STANDARD
                .decode(clean.trim())
                .unwrap_or_default();
            MessageType::Image {
                data,
                mime_type: req
                    .mime_type
                    .clone()
                    .unwrap_or_else(|| "image/jpeg".to_string()),
                width: req.width.unwrap_or(0),
                height: req.height.unwrap_or(0),
            }
        }
        Some("voice") | Some("audio") => {
            use base64::{engine::general_purpose, Engine as _};
            let raw = req
                .media_data
                .as_deref()
                .filter(|s| !s.is_empty())
                .unwrap_or(req.content.as_str());
            let clean = if let Some(idx) = raw.find(',') {
                &raw[idx + 1..]
            } else {
                raw
            };
            let data = general_purpose::STANDARD
                .decode(clean.trim())
                .unwrap_or_default();
            MessageType::Voice {
                data,
                duration_ms: req.duration_ms.unwrap_or(0),
            }
        }
        Some("video") => {
            use base64::{engine::general_purpose, Engine as _};
            let raw = req
                .media_data
                .as_deref()
                .filter(|s| !s.is_empty())
                .unwrap_or(req.content.as_str());
            let clean = if let Some(idx) = raw.find(',') {
                &raw[idx + 1..]
            } else {
                raw
            };
            let data = general_purpose::STANDARD
                .decode(clean.trim())
                .unwrap_or_default();
            MessageType::Video {
                data,
                duration_ms: req.duration_ms.unwrap_or(0),
                mime_type: req
                    .mime_type
                    .clone()
                    .unwrap_or_else(|| "video/mp4".to_string()),
                width: req.width.unwrap_or(0),
                height: req.height.unwrap_or(0),
            }
        }
        Some("file") => {
            use base64::{engine::general_purpose, Engine as _};
            let raw = req
                .media_data
                .as_deref()
                .filter(|s| !s.is_empty())
                .unwrap_or(req.content.as_str());
            let clean = if let Some(idx) = raw.find(',') {
                &raw[idx + 1..]
            } else {
                raw
            };
            let data = general_purpose::STANDARD
                .decode(clean.trim())
                .unwrap_or_default();
            MessageType::File {
                data,
                filename: req.content.clone(),
                mime_type: req
                    .mime_type
                    .clone()
                    .unwrap_or_else(|| "application/octet-stream".to_string()),
            }
        }
        Some("location") => MessageType::Location {
            latitude: req.latitude.unwrap_or(0.0),
            longitude: req.longitude.unwrap_or(0.0),
            accuracy: req.accuracy,
        },
        Some("reaction") => {
            let target_id = req
                .target_message_id
                .as_deref()
                .and_then(|id_str| hex::decode(id_str).ok())
                .and_then(|bytes| {
                    if bytes.len() == 32 {
                        let mut arr = [0u8; 32];
                        arr.copy_from_slice(&bytes);
                        Some(red_core::protocol::MessageId::from_bytes(arr))
                    } else {
                        None
                    }
                })
                .unwrap_or_else(red_core::protocol::MessageId::generate);
            MessageType::Reaction {
                target_message_id: target_id,
                emoji: req.content.clone(),
            }
        }
        Some("delete") => {
            let target_id = req
                .target_message_id
                .as_deref()
                .and_then(|id_str| hex::decode(id_str).ok())
                .and_then(|bytes| {
                    if bytes.len() == 32 {
                        let mut arr = [0u8; 32];
                        arr.copy_from_slice(&bytes);
                        Some(red_core::protocol::MessageId::from_bytes(arr))
                    } else {
                        None
                    }
                })
                .unwrap_or_else(red_core::protocol::MessageId::generate);
            MessageType::Delete {
                target_message_id: target_id,
            }
        }
        Some("read_receipt") => {
            let message_ids = req
                .message_ids
                .as_ref()
                .unwrap_or(&vec![])
                .iter()
                .filter_map(|id_str| {
                    hex::decode(id_str).ok().and_then(|bytes| {
                        if bytes.len() == 32 {
                            let mut arr = [0u8; 32];
                            arr.copy_from_slice(&bytes);
                            Some(red_core::protocol::MessageId::from_bytes(arr))
                        } else {
                            None
                        }
                    })
                })
                .collect();
            MessageType::ReadReceipt { message_ids }
        }
        Some("typing") => MessageType::Typing {
            is_typing: req.content == "true",
        },
        Some("timer_update") => {
            let seconds = req.content.parse().unwrap_or(0);
            MessageType::TimerUpdate { seconds }
        }
        _ => MessageType::Text(req.content.clone()),
    };

    if let Some(expires_at) = req.expires_at {
        if expires_at > 0 {
            content = MessageType::Ephemeral {
                expires_at,
                content: Box::new(content),
            };
        }
    }
    content
}

#[derive(Serialize)]
pub struct ContactItem {
    pub identity_hash: String,
    pub display_name: String,
    pub verified: bool,
}

#[derive(Serialize)]
pub struct GroupMemberResponse {
    pub identity_hash: String,
    pub role: String,
    pub joined_at: u64,
    pub muted: bool,
}

#[derive(Serialize)]
pub struct GroupItem {
    pub id: String,
    pub name: String,
    pub member_count: usize,
    pub broadcast_only: bool,
    pub members: Vec<GroupMemberResponse>,
}

#[derive(Serialize)]
pub struct ApiError {
    pub error: String,
}

#[derive(Serialize)]
pub struct BlockItem {
    pub height: u64,
    pub hash: String,
    pub prev_hash: String,
    pub timestamp: u64,
    pub validator: String,
    pub tx_count: usize,
}

#[derive(Serialize)]
pub struct PeerItem {
    pub id: String,
    pub is_connected: bool,
    pub transport: String,
    pub latency_ms: Option<u64>,
    pub noise_session: bool,
    pub addr: Option<String>,
}

#[derive(Serialize)]
pub struct VaultResponse {
    pub identity_hash: String,
    pub short_id: String,
    pub key_algorithm: String,
    pub active_sessions: usize,
    pub noise_packets_sent: u64,
    pub sybil_blocked: u64,
    pub chain_height: u64,
    pub version: String,
}

#[derive(Serialize)]
pub struct ValidatorItem {
    pub public_key: String,
    pub stake: u64,
    pub active: bool,
    pub blocks_produced: u64,
    pub missed_slots: u64,
    pub weight: u64,
}

#[derive(Serialize)]
pub struct ConsensusStatus {
    pub epoch: u64,
    pub current_slot: u64,
    pub total_stake: u64,
    pub active_validators: usize,
    pub chain_height: u64,
}

#[derive(Serialize, Deserialize, Clone)]
pub struct DmsConfig {
    pub enabled: bool,
    pub trigger_hours: u32,
    pub wipe_messages: bool,
    pub wipe_identity: bool,
    pub dead_message: Option<String>,
}

// ─── Request types ────────────────────────────────────────────────────────────

#[derive(Deserialize)]
pub struct SendMessageRequest {
    pub recipient: String,
    pub content: String,
    pub msg_type: Option<String>,
    pub media_data: Option<String>,
    pub mime_type: Option<String>,
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub duration_ms: Option<u32>,
    pub latitude: Option<f64>,
    pub longitude: Option<f64>,
    pub accuracy: Option<f32>,
    pub target_message_id: Option<String>,
    pub message_ids: Option<Vec<String>>,
    pub expires_at: Option<u64>,
}

#[derive(Deserialize)]
pub struct EditMessageRequest {
    pub content: String,
}

#[derive(Deserialize)]
pub struct AddContactRequest {
    pub identity_hash: String,
    pub display_name: String,
    pub public_key: Option<String>,
}

#[derive(Deserialize)]
pub struct CreateGroupRequest {
    pub name: String,
    #[serde(default)]
    pub members: Vec<String>,
}

#[derive(Deserialize)]
pub struct AddGroupMemberRequest {
    pub identity_hash: String,
    #[serde(default)]
    pub public_key: Option<String>,
    #[serde(default)]
    pub role: Option<String>,
}

#[derive(Deserialize)]
pub struct SetGroupMemberRoleRequest {
    pub role: String,
}

#[derive(Deserialize)]
pub struct MuteGroupMemberRequest {
    pub muted: bool,
}

#[derive(Deserialize)]
pub struct SetGroupBroadcastRequest {
    pub broadcast_only: bool,
}

#[derive(Deserialize)]
pub struct GroupHistoryRequestPayload {
    pub group_id: String,
    pub requester_hash: String,
    #[serde(default)]
    pub since_timestamp: Option<f64>,
    #[serde(default)]
    pub limit: Option<usize>,
}

#[derive(Deserialize)]
pub struct StakeRequest {
    pub amount: u64,
}

#[derive(Deserialize)]
pub struct MeshReceiveRequest {
    pub payload_hex: String,
    pub from_device: Option<String>,
    /// If true, forward the payload to the LoRa radio bridge after injecting into the node.
    /// Used by the mesh router when the destination is only reachable via LoRa.
    pub via_lora: Option<bool>,
}

#[derive(Deserialize)]
pub struct BurnerModeRequest {
    pub enabled: bool,
}


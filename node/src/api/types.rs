use super::*;

// ─── Response types ───────────────────────────────────────────────────────────

/// FIX A4: Enhanced status with chain_height and gossip_latency_ms
#[derive(Serialize)]
pub struct StatusResponse {
    pub is_running: bool,
    pub peer_count: usize,
    pub identity_hash: String,
    pub version: String,
    pub chain_height: u64,
    pub gossip_latency_ms: Option<u64>,
}

#[derive(Serialize)]
pub struct IdentityResponse {
    pub identity_hash: String,
    pub short_id: String,
    pub public_key: String,
    pub verifying_key: String,
    pub nickname: Option<String>,
}

#[derive(Serialize)]
pub struct ConversationItem {
    pub id: String,
    pub peer: String,
    pub message_count: usize,
    pub last_message: Option<String>,
    pub last_timestamp: Option<u64>,
    pub unread_count: u32,
}

/// FIX C2: Enhanced MessageItem matching the frontend's full MessageItem interface
#[derive(Serialize, Clone)]
pub struct MessageItem {
    pub id: String,
    pub sender: String,
    pub content: String,
    pub msg_type: String,
    pub timestamp: u64,
    pub is_mine: bool,
    pub status: Option<String>,
    pub media_data: Option<String>,
    pub mime_type: Option<String>,
    pub media_name: Option<String>,
    pub width: Option<u32>,
    pub height: Option<u32>,
    pub duration_ms: Option<u64>,
    pub latitude: Option<f64>,
    pub longitude: Option<f64>,
    pub accuracy: Option<f64>,
    pub target_message_id: Option<String>,
    /// Whether this message was edited
    pub edited: bool,
    /// Conversation ID for SSE routing
    pub conversation_id: Option<String>,
    /// Reply-to snippet
    pub reply_to: Option<serde_json::Value>,
}

/// FIX M4: P2P peer info
#[derive(Serialize)]
pub struct PeerItem {
    pub id: String,
    pub address: String,
    pub is_connected: bool,
    pub latency_ms: Option<u64>,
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

// ─── Request types ────────────────────────────────────────────────────────────

/// FIX C2: Enhanced SendMessageRequest accepting all rich fields from the frontend
#[derive(Deserialize)]
pub struct SendMessageRequest {
    pub recipient: String,
    pub content: String,
    #[serde(default)]
    pub id: Option<String>,
    #[serde(default)]
    pub conversation_id: Option<String>,
    #[serde(default)]
    pub msg_type: Option<String>,
    #[serde(default)]
    pub media_data: Option<String>,
    #[serde(default)]
    pub mime_type: Option<String>,
    #[serde(default)]
    pub width: Option<u32>,
    #[serde(default)]
    pub height: Option<u32>,
    #[serde(default)]
    pub duration_ms: Option<u64>,
    #[serde(default)]
    pub latitude: Option<f64>,
    #[serde(default)]
    pub longitude: Option<f64>,
    #[serde(default)]
    pub accuracy: Option<f64>,
    #[serde(default)]
    pub target_message_id: Option<String>,
    #[serde(default)]
    pub expires_at: Option<u64>,
}

#[derive(Deserialize)]
pub struct AddContactRequest {
    pub identity_hash: String,
    pub display_name: String,
    pub public_key: Option<String>,
}

#[derive(Deserialize)]
pub(super) struct DmsRequest {
    #[serde(default)]
    pub(super) enabled: bool,
    #[serde(default)]
    pub(super) trigger_hours: u32,
    #[serde(default)]
    pub(super) wipe_messages: bool,
    #[serde(default)]
    pub(super) wipe_identity: bool,
    #[serde(default)]
    pub(super) dead_message: Option<String>,
    // Legacy field
    #[serde(default)]
    pub(super) days_threshold: u32,
}

#[derive(Deserialize)]
pub struct CreateGroupRequest {
    pub name: String,
    #[serde(default)]
    pub members: Vec<String>,
}

#[derive(Deserialize)]
pub struct SendGroupMessageRequest {
    pub content: String,
    #[serde(default)]
    pub msg_type: Option<String>,
    #[serde(default)]
    pub media_data: Option<String>,
    #[serde(default)]
    pub mime_type: Option<String>,
    #[serde(default)]
    pub target_message_id: Option<String>,
}

#[derive(Deserialize)]
pub struct BurnerModeRequest {
    pub enabled: bool,
}

#[derive(Deserialize)]
pub struct EditMessageRequest {
    pub content: String,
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

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct CreateP2PVoucherRequest {
    pub amount: f64,
    pub recipient: Option<String>,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct RedeemP2PVoucherRequest {
    #[serde(alias = "id", alias = "payload")]
    pub qr_payload: String,
}

// ─── Router ───────────────────────────────────────────────────────────────────

#[derive(Serialize)]
pub struct BlockItem {
    pub height: u64,
    pub hash: String,
    pub prev_hash: String,
    pub timestamp: u64,
    pub tx_count: usize,
    pub validator: String,
}

#[derive(Serialize, Deserialize)]
pub struct BlackoutStatusResponse {
    pub is_blackout: bool,
    pub isolated_wan: bool,
    pub active_transports: Vec<String>,
    pub local_peers: usize,
    pub epidemic_ttl: u8,
    pub blocked_wan_peers: usize,
    pub timestamp: u64,
}

#[derive(Deserialize)]
pub struct SetBlackoutRequest {
    pub enabled: bool,
}

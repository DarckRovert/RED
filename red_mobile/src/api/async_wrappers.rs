use super::*;


async_wrap_get!(handle_contacts_get_async, handle_list_contacts);
async_wrap_post!(
    handle_contacts_post_async,
    handle_add_contact,
    AddContactRequest
);
async_wrap_get!(handle_conversations_get_async, handle_list_conversations);
async_wrap_post!(
    handle_send_message_async,
    handle_send_message,
    SendMessageRequest
);
async_wrap_post!(
    handle_mesh_receive_async,
    handle_mesh_receive,
    MeshReceiveRequest
);
async_wrap_get!(handle_groups_get_async, handle_list_groups);
async_wrap_post!(
    handle_groups_post_async,
    handle_create_group,
    CreateGroupRequest
);
async_wrap_get!(handle_peers_get_async, handle_get_peers);
async_wrap_get!(handle_vault_get_async, handle_get_vault);
async_wrap_post!(
    handle_renegotiate_async,
    handle_renegotiate_crypto_body,
    EmptyRequest
);
async_wrap_get!(handle_blocks_get_async, handle_get_blocks);
async_wrap_get!(handle_validators_get_async, handle_get_validators);
async_wrap_get!(handle_consensus_get_async, handle_get_consensus);
async_wrap_post!(handle_stake_post_async, handle_stake, StakeRequest);
async_wrap_post!(
    handle_set_burner_mode_async,
    handle_set_burner_mode,
    BurnerModeRequest
);
async_wrap_post!(
    handle_profile_put_async,
    handle_update_profile,
    UpdateProfileRequest
);
async_wrap_get!(handle_get_dms_async, handle_get_dms_config);
async_wrap_post!(handle_set_dms_async, handle_set_dms_config, DmsConfig);
async_wrap_post!(
    handle_set_lora_async,
    handle_set_lora_config,
    LoraConfigRequest
);

// Path-param routes need manual wrappers (macros can't handle Path extractors generically)
pub(super) async fn handle_contacts_delete_async(
    State(state): State<AsyncState>,
    path: axum::extract::Path<String>,
) -> impl IntoResponse {
    let ready_opt = { state.lock().await.clone() };
            match ready_opt {
        Some(ready) => handle_delete_contact(State(ready.clone()), path)
            .await
            .into_response(),
        None => (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(serde_json::json!({"error": "Node still initializing (PoW in progress)"})),
        )
            .into_response(),
    }
}

pub(super) async fn handle_get_messages_async(
    State(state): State<AsyncState>,
    path: axum::extract::Path<String>,
) -> impl IntoResponse {
    let ready_opt = { state.lock().await.clone() };
            match ready_opt {
        Some(ready) => handle_get_messages(State(ready.clone()), path)
            .await
            .into_response(),
        None => (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(serde_json::json!({"error": "Node still initializing (PoW in progress)"})),
        )
            .into_response(),
    }
}

pub(super) async fn handle_groups_send_async(
    State(state): State<AsyncState>,
    path: axum::extract::Path<String>,
    Json(req): Json<SendMessageRequest>,
) -> impl IntoResponse {
    let ready_opt = { state.lock().await.clone() };
            match ready_opt {
        Some(ready) => handle_send_group_message(State(ready.clone()), path, Json(req))
            .await
            .into_response(),
        None => (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(serde_json::json!({"error": "Node still initializing (PoW in progress)"})),
        )
            .into_response(),
    }
}

pub(super) async fn handle_mark_read_async(
    State(state): State<AsyncState>,
    path: axum::extract::Path<String>,
) -> impl IntoResponse {
    let ready_opt = { state.lock().await.clone() };
            match ready_opt {
        Some(ready) => handle_mark_conversation_read(State(ready.clone()), path)
            .await
            .into_response(),
        None => (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(serde_json::json!({"error": "Node still initializing (PoW in progress)"})),
        )
            .into_response(),
    }
}

pub(super) async fn handle_clear_async(
    State(state): State<AsyncState>,
    path: axum::extract::Path<String>,
) -> impl IntoResponse {
    let ready_opt = { state.lock().await.clone() };
            match ready_opt {
        Some(ready) => handle_clear_conversation(State(ready.clone()), path)
            .await
            .into_response(),
        None => (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(serde_json::json!({"error": "Node still initializing (PoW in progress)"})),
        )
            .into_response(),
    }
}

pub(super) async fn handle_delete_message_async(
    State(state): State<AsyncState>,
    path: Path<(String, String)>,
) -> impl IntoResponse {
    let ready_opt = { state.lock().await.clone() };
            match ready_opt {
        Some(ready) => handle_delete_message(State(ready.clone()), path)
            .await
            .into_response(),
        None => (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(serde_json::json!({"error": "Node still initializing (PoW in progress)"})),
        )
            .into_response(),
    }
}

pub(super) async fn handle_edit_message_async(
    State(state): State<AsyncState>,
    path: Path<(String, String)>,
    body: Json<EditMessageRequest>,
) -> impl IntoResponse {
    let ready_opt = { state.lock().await.clone() };
            match ready_opt {
        Some(ready) => handle_edit_message(State(ready.clone()), path, body)
            .await
            .into_response(),
        None => (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(serde_json::json!({"error": "Node still initializing (PoW in progress)"})),
        )
            .into_response(),
    }
}

// Empty body helper for renegotiate (which takes no body)
#[derive(Deserialize, Default)]
pub(super) struct EmptyRequest {}

pub(super) async fn handle_renegotiate_crypto_body(
    _state: State<ApiState>,
    _req: Json<EmptyRequest>,
) -> impl IntoResponse {
    handle_renegotiate_crypto().await
}

pub(super) async fn handle_node_not_ready() -> impl IntoResponse {
    (
        StatusCode::SERVICE_UNAVAILABLE,
        Json(serde_json::json!({"error": "Node still initializing (PoW in progress)"})),
    )
}

pub(super) async fn handle_status_async(State(state): State<AsyncState>) -> impl IntoResponse {
    let ready_opt = { state.lock().await.clone() };
            match ready_opt {
        Some(ready) => handle_status(State(ready.clone())).await.into_response(),
        None => Json(StatusResponse {
            is_running: false,
            peer_count: 0,
            identity_hash: "INITIALIZING".to_string(),
            version: env!("CARGO_PKG_VERSION").to_string(),
            chain_height: 0,
            gossip_latency_ms: None,
            noise_packets_sent: 0,
            sybil_blocked: 0,
        })
        .into_response(),
    }
}

pub(super) async fn handle_identity_async(State(state): State<AsyncState>) -> impl IntoResponse {
    let ready_opt = { state.lock().await.clone() };
            match ready_opt {
        Some(ready) => handle_identity(State(ready.clone())).await.into_response(),
        None => Json(IdentityResponse {
            identity_hash: "INITIALIZING".to_string(),
            short_id: "INIT".to_string(),
            nickname: None,
            public_key: String::new(),
            verifying_key: String::new(),
        })
        .into_response(),
    }
}

pub(super) async fn handle_sse_async(State(state): State<AsyncState>) -> impl IntoResponse {
    let ready_opt = { state.lock().await.clone() };
            match ready_opt {
        Some(ready) => handle_sse(State(ready.clone())).await.into_response(),
        None => (StatusCode::SERVICE_UNAVAILABLE, "SSE Source not ready").into_response(),
    }
}

pub(super) async fn handle_outbound_sse_async(State(state): State<AsyncState>) -> impl IntoResponse {
    let ready_opt = { state.lock().await.clone() };
            match ready_opt {
        Some(ready) => handle_outbound_sse(State(ready.clone()))
            .await
            .into_response(),
        None => (
            StatusCode::SERVICE_UNAVAILABLE,
            "Outbound SSE Source not ready",
        )
            .into_response(),
    }
}


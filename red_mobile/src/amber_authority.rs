//! Autoridades AMBER-RED — Gestión de nodos autorizados para emitir alertas (fail-closed).

use std::sync::OnceLock;

static AUTHORIZED_AUTHORITIES: OnceLock<Vec<String>> = OnceLock::new();

pub fn initialize_authorities(local_verifying_key_hex: &str) {
    let _ = AUTHORIZED_AUTHORITIES.get_or_init(|| {
        let mut list: Vec<String> = Vec::new();

        if let Ok(env_ids) = std::env::var("AMBER_AUTHORITY_NODE_IDS") {
            for id in env_ids.split(',') {
                let trimmed = id.trim().to_string();
                if !trimmed.is_empty() {
                    list.push(trimmed);
                }
            }
        }

        let dev_mode = std::env::var("AMBER_DEV_MODE")
            .map(|v| v == "1" || v.eq_ignore_ascii_case("true"))
            .unwrap_or(false);

        if dev_mode && !local_verifying_key_hex.trim().is_empty() {
            let local = local_verifying_key_hex.trim().to_string();
            if !list.contains(&local) {
                list.push(local);
            }
        }

        list
    });
}

pub fn is_authorized_authority(node_id: &str) -> bool {
    match AUTHORIZED_AUTHORITIES.get() {
        Some(list) => list.iter().any(|id| id == node_id.trim()),
        None => false,
    }
}

pub fn list_authorities() -> Vec<String> {
    AUTHORIZED_AUTHORITIES.get().cloned().unwrap_or_default()
}

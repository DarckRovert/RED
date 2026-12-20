//! API key authentication middleware for RED node HTTP API.
//!
//! Protects all API endpoints with a Bearer token derived from the
//! RED_PASSWORD environment variable, providing a simple auth layer
//! without requiring JWT infrastructure.

use axum::{
    extract::Request,
    http::{HeaderMap, StatusCode},
    middleware::Next,
    response::{IntoResponse, Response},
    Json,
};
use red_core::crypto::hashing::blake3_hash;
use serde_json::json;
use tracing::warn;

/// Extract the token from Authorization, X-API-Key or X-Red-Session-Token header
fn extract_token(headers: &HeaderMap) -> Option<&str> {
    headers
        .get("authorization")
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.strip_prefix("Bearer "))
        .or_else(|| headers.get("x-api-key").and_then(|v| v.to_str().ok()))
        .or_else(|| {
            headers
                .get("x-red-session-token")
                .and_then(|v| v.to_str().ok())
        })
}

/// Axum middleware for API key authentication.
///
/// The expected token is a BLAKE3 hash of the RED_PASSWORD env var,
/// or the generated session token in session.token.
///
/// Skip auth for:
/// - `GET /api/status` — needed for the UI to show "online" before login
/// - `GET /` and static assets — public landing page
fn is_allowed_local_origin(origin: &str) -> bool {
    let o = origin.trim().to_ascii_lowercase();
    if o.is_empty() || o == "capacitor://localhost" || o == "ionic://localhost" {
        return true;
    }
    let rest = if let Some(r) = o.strip_prefix("http://") {
        r
    } else if let Some(r) = o.strip_prefix("https://") {
        r
    } else {
        return false;
    };
    let authority = rest.split('/').next().unwrap_or("");
    let host = if let Some(after) = authority.strip_prefix('[') {
        match after.find(']') {
            Some(end) => {
                let tail = &after[end + 1..];
                if !tail.is_empty()
                    && !tail
                        .strip_prefix(':')
                        .is_some_and(|p| !p.is_empty() && p.chars().all(|c| c.is_ascii_digit()))
                {
                    return false;
                }
                &after[..end]
            }
            None => return false,
        }
    } else if let Some((h, p)) = authority.rsplit_once(':') {
        if !p.is_empty() && p.chars().all(|c| c.is_ascii_digit()) {
            h
        } else {
            return false;
        }
    } else {
        authority
    };
    matches!(host, "127.0.0.1" | "localhost" | "::1")
}

pub async fn auth_middleware(
    axum::extract::State(state): axum::extract::State<crate::api::ApiState>,
    headers: axum::http::header::HeaderMap,
    request: Request,
    next: Next,
) -> Response {
    let path = request.uri().path().to_string();

    // Unified public endpoint list (single source of truth)
    let public_paths = [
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
        "/api/status",
        "/api/identity",
        "/api/network/lan-endpoints",
        "/api/hardware/lora/ports",
        "/api/events",
        "/relay/stats",
        "/relay/health",
        "/relay/ws",
        "/local-signal",
        "/api/ai/status",
        "/api/tags",
        "/v1/models",
        "/api/mesh/apk",
    ];

    if public_paths.iter().any(|p| path == *p) || path.starts_with("/relay/") {
        return next.run(request).await;
    }

    // Loopback access strictly via peer socket address (never Host header)
    let is_loopback = request
        .extensions()
        .get::<axum::extract::ConnectInfo<std::net::SocketAddr>>()
        .map(|ci| ci.0.ip().is_loopback())
        .unwrap_or(false);
    let is_panic_wipe = path == "/api/settings/dms/panic_wipe";
    if is_loopback && !is_panic_wipe {
        let is_mutation = !matches!(
            request.method().as_str(),
            "GET" | "HEAD" | "OPTIONS"
        );
        if is_mutation {
            let sfs = headers
                .get("sec-fetch-site")
                .and_then(|v| v.to_str().ok())
                .unwrap_or("")
                .trim()
                .to_lowercase();
            let origin = headers
                .get("origin")
                .and_then(|v| v.to_str().ok())
                .unwrap_or("");
            if sfs == "cross-site" || !is_allowed_local_origin(origin) {
                return (
                    StatusCode::FORBIDDEN,
                    Json(json!({"error": "Cross-site loopback mutation blocked (CSRF)"})),
                )
                    .into_response();
            }
        }
        return next.run(request).await;
    }

    // Determine expected token from runtime state.session_token, RED_PASSWORD, or session.token files
    let mut expected_tokens = Vec::new();
    if !state.session_token.is_empty() {
        expected_tokens.push(state.session_token.as_ref().clone());
    }
    if let Ok(password) = std::env::var("RED_PASSWORD") {
        if !password.is_empty() {
            expected_tokens.push(hex::encode(blake3_hash(password.as_bytes())));
        }
    }

    // Try reading session.token from standard locations
    for p in [
        "session.token",
        "red_node/session.token",
        ".red/session.token",
    ] {
        if let Ok(tok) = std::fs::read_to_string(p) {
            let t = tok.trim().to_string();
            if t.len() == 64 {
                expected_tokens.push(t);
            }
        }
    }

    if expected_tokens.is_empty() {
        // Fail-closed: refuse unauthenticated non-loopback requests when no token is configured
        return (StatusCode::UNAUTHORIZED, "Authentication required").into_response();
    }

    // Check the provided token
    match extract_token(&headers) {
        Some(provided) => {
            let prov_clean = provided.trim();
            let is_valid = expected_tokens.iter().any(|exp| {
                subtle::ConstantTimeEq::ct_eq(prov_clean.as_bytes(), exp.as_bytes()).unwrap_u8()
                    == 1
            });
            if is_valid {
                if is_panic_wipe {
                    let ctype = headers
                        .get("content-type")
                        .and_then(|v| v.to_str().ok())
                        .unwrap_or("")
                        .to_lowercase();
                    if !ctype.starts_with("application/json") {
                        return (
                            StatusCode::UNSUPPORTED_MEDIA_TYPE,
                            Json(json!({"error": "application/json required"})),
                        )
                            .into_response();
                    }
                }
                next.run(request).await
            } else {
                warn!("Auth failed: invalid token for {}", path);
                (
                    StatusCode::UNAUTHORIZED,
                    Json(json!({"error": "Invalid API token"})),
                )
                    .into_response()
            }
        }
        None => {
            warn!("Auth failed: no token provided for {}", path);
            (
                StatusCode::UNAUTHORIZED,
                Json(json!({
                    "error": "Authentication required",
                    "hint": "Set Authorization: Bearer <token> where token = blake3(RED_PASSWORD) hex"
                })),
            ).into_response()
        }
    }
}

/// Generate the API token string for a given password.
/// Useful for the CLI `red-node status` command to show the token.
pub fn generate_token(password: &str) -> String {
    hex::encode(blake3_hash(password.as_bytes()))
}

# RED v126.6.3 — Security & Reliability Hardening

## Security Fixes
- **Core Cryptography (`red_core`):**
  - Made Double Ratchet decryption atomic (candidate state commits only after AEAD verification succeeds) with regression test `test_forged_packet_does_not_corrupt_ratchet_state`.
  - Validated `proof.path.len() == proof.indices.len()` in ZK Merkle proof verification.
  - Added `verifying_key()` and `sign_message()` helpers to `Node`.
- **Node & Mobile Rust (`red-node`, `red_mobile`):**
  - Consolidated authentication middleware in `node/src/auth.rs` with strict local-origin host parsing, unified public path list, `RED_PASSWORD` + session token validation, and `application/json` guard on `panic_wipe`.
  - Exposed Ed25519 `verifying_key` on `IdentityResponse` and added `POST /api/amber/sign` (restricted to canonical `AMBER_CREATE:` / `AMBER_RESOLVE:` payloads); enforced fail-closed Ed25519 signature verification in `red_mobile/src/amber_authority.rs` and `amber.rs` (`dev_mode=false`).
  - Removed `/sdcard/Download/app-debug.apk` fallback in `node/src/api.rs` and switched to `tokio::fs::read`; replaced `reqwest::Client::builder().build().unwrap_or_default()` with explicit HTTP 500 error responses.
  - Fixed Dead Man's Switch config keys (`dms_enabled`, `dms_trigger_hours`, `dms_last_active`) in `node/src/main.rs` and used `identity.verifying_key()` for consensus and Amber authority initialization.
  - Hardened `BlindRelayState` with `persist_lock`, unique atomic `.tmp` writes, minimum `peer_id` length/charset validation, envelope re-queue on `try_send` failure, and rollback on registration failure.
  - Switched DNS tunnel session detection to non-Base32 `SID-`/`S-` prefixes.
  - Hardened JPEG `0xFF 0xFF` fill-byte skipping and WebP `VP8X` EXIF/XMP flag clearing in `node/src/sanitizer.rs` and ported the full sanitizer to `red_mobile/src/sanitizer.rs`.
  - Converted `GLOBAL_API_STATE` / `GLOBAL_TOKIO_HANDLE` to `RwLock<Option<...>>`, used `compare_exchange` on `NODE_STARTED`, seeded `api_key` from `/dev/urandom`, removed GitHub Pages from `red_mobile` CORS, authenticated `/api/events`, `/api/network/outbound`, `/api/dns/query`, `/v1/chat/completions`, `/api/generate`, and `/api/ai/copilot`, and released `state.lock().await` before `.await` across all 69 async handlers.
- **Android Native Layer & Signaling:**
  - Replaced API 26 `Files.readAllBytes` with `FileInputStream` + `ByteArrayOutputStream` in `RedActionReceiver` and `RedReplyReceiver`.
  - Hardened `RedProxyServer` (CGNAT/ULA SSRF blocking including `activeIpTarget`, IPv6 `[addr]:port` parsing, `RejectedExecutionException` cleanup, per-request `responseStarted`).
  - Added SSRF/CRLF validation in `RedNodePlugin.probeCaptivePermeability`, `X-Red-Session-Token` + launch intent in `RedNodeService`, and `instance = null` cleanup in `RedShieldPlugin.handleOnDestroy`.
  - Hardened `signaling/server.js` with exact `peers.get(targetRecipient)` matching, re-register cleanup, room membership checks, and room/peer caps.
- **Client, Vault & Packaging:**
  - Updated `AmberAdminPanel` to sign canonical payloads via `POST /api/amber/sign` and removed simulated SHA-256 signing; made `api/core.ts` fail closed on HTTP 4xx errors.
  - Replaced inline `onclick` and raw `innerHTML` in `bazaarApp.ts` with DOM APIs (`createElement`, `textContent`, `addEventListener`).
  - Unified encrypted `red_pqc_hybrid_keys`, WebAuthn PIN, and `RedSDKBridge` ephemeral HMAC key under `deviceKeyVault`, removed `btoa(pin)` fallback, verified WebAuthn UV flag (`0x04`), ordered remote `panicWipe()` before local wipe, and enforced Ed25519 signature verification on PQC key updates in `meshRouter.ts`.
  - Upgraded `scripts/bump_version.js` to `--set X.Y.Z` with collision-free monotonic `versionCode = major*10000 + minor*100 + patch`.
  - Removed obsolete stale `libif_watch*.so` and duplicate `libred_mobile.so` binaries; verified `libred_mobile.so` (`arm64-v8a`) links only against `libc.so`, `libdl.so`, `liblog.so`, and `libm.so`.

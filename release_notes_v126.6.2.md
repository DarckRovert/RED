# RED v126.6.2 — Security & Reliability Hardening

## Security Fixes
- **Node Rust (`red-node`, `red_mobile`):**
  - Separated graceful JNI `stopNode()` shutdown from panic-wipe `destroyNode()` so Android service stops never erase user data.
  - Hardened `BlindRelayState`: eliminated `RwLock` deadlock across `.await`, added `conn_id`-safe cleanup post-`tokio::select!`, enforced HTTPS DNS-pinned `push_endpoint` with `Policy::none()`, capped mailbox/push maps, and debounced disk persistence.
  - Hardened `DnsTunnelServer`: removed unauthenticated `bincode::deserialize::<Message>` path, enforced 64 KB raw payload limits and bounded shard assembly tables.
  - Enforced mandatory Ed25519 signature verification in `AmberStore` (`create_alert`, `resolve_alert`, `ingest_gossip_alert`) and defaulted `AMBER_DEV_MODE=false`.
  - Fixed loopback CSRF guard + required session token on `panic_wipe`, moved `auth_middleware` inside `CorsLayer`, added DNS pinning and streaming 10 MB caps in outbound tunnel/proxy handlers, restricted `/local-signal` to loopback with 64 KB frame cap, added sender authorization on `social_delete`, and added periodic `RateLimiter::cleanup()` with bounded map capacity.
  - Fixed real metadata stripping in `sanitizer.rs` for JPEG (`APP1..APP15`, `COM`), PNG (`tEXt`, `iTXt`, `zTXt`, `eXIf`, `tIME`), and WebP (`EXIF`, `XMP `).
- **Client, Crypto, MiniApps & Signaling:**
  - Hardened `RedHyperBrowserModal`: removed `allow-same-origin` from blob iframe sandbox, replaced `dangerouslySetInnerHTML` with JSX / empty-sandbox `srcDoc`, and revoked Blob URLs.
  - Protected `DeviceKeyVault` against destructive key overwrites on transient Keystore errors; encrypted `red_pqc_hybrid_keys` with header AAD on `PQC1`.
  - Upgraded `RedSDKBridge` signatures to Ed25519, removed `iframeWindow` auto-binding, blocked plaintext TOFU `x25519_pub_hex` override, guarded `rpcChunks`, and tightened `safeFolder`.
  - Preserved user-revoked permissions and blocked builtin overwrite in `RedAppRegistry`; sanitized unverified `.redapp` imports; reloaded permissions on `bundle.manifest.id` changes in `MiniAppContainerModal`.
  - Added deterministic fallback nonces, PQC missing-key drop, `DELIVERY_ACK` sender checks, Ed25519 `IDENTITY_ANNOUNCE`/`IDENTITY_RESPONSE` signing and pin enforcement, and `VSE1` receiver anti-replay cache.
  - Upgraded duress/PIN KDF to PBKDF2-SHA256 (210k iterations with CSPRNG salt and legacy fallback) and awaited full IndexedDB + Cache Storage cleanup on wipe.
  - Fixed `SovereignShieldEngine` blacklist persistence, `indexedMediaVault` shared DB handling, Service Worker private API/cross-origin bypass, and `signaling/server.js` URL parsing / `maxPayload` / anti-hijack / room cap.
- **Android Native Layer:**
  - Removed both `setHostnameVerifier((h,s)->true)` overrides in `RedNodePlugin`, added `stopNode()`, and enforced sanitized `.apk` filenames + HTTPS public redirects in `downloadApk`.
  - Wired `RedNodeService.onDestroy()` to `stopNode()`, computed dynamic Android 14/15 FGS types, added foreground suppression, synced `notif_id`, and implemented real `silenceAlerts()`.
  - Hardened `MainActivity.onPermissionRequest`, `RedProxyServer` (literal IP check, HTML-escaped 502, loopback/private block, bounded pool), `RedActionReceiver`/`RedReplyReceiver` (`goAsync()`, `JSONObject`, session token, honest SOS status), and `RedShieldPlugin` (API 31+ Wi-Fi security & honest cellular state).
- **Public Repo Hygiene:**
  - Extended `check_release_integrity.js` to scan tracked files and externalize private patterns; removed hardcoded internal overlay defaults from `prepare_edition.js` and replaced legacy local gateway model defaults with `local-gateway`.

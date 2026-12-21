# RED Sovereign Mesh — v126.6.4 (2026-12-20)

## Security, Android & Core Reliability

- **Android SSE Auth, FGS & Disguise:**
  - Accepted constant-time `?token=` query auth exclusively on `/api/events` and `/api/network/outbound` SSE streams, resolving permanent HTTP 401 loops in Android WebView, and injected `X-Red-Session-Token` in `RedNodeService` with `activeDataDir` propagation across receivers.
  - Added `.DefaultLauncherAlias` + `.CalculatorAlias` in `AndroidManifest.xml` so disguise mode never disables `.MainActivity`.
  - Handled `START_STICKY` restarts (`intent == null`) and Android 15 `onTimeout()` in `RedNodeService`.
  - Hardened `validateHttpsPublicUrl()` (`InetAddress.getAllByName`, CGNAT `100.64.0.0/10` and ULA `fc00::/7` block, flavor `vs` OTA download block) and honored custom `fileName` in cached APK helpers.
- **Rust Core, Blind Relay & Mobile Runtime:**
  - Validated `FecChunk` bounds/lengths and converted `GF::inv` to `Option<u8>` (prevents remote `SIGABRT`).
  - Fixed `OnionRouter::create_packet` multi-hop index (`route.hops.len() - i`) with multi-hop regression test.
  - Added IPv6 support in `Libp2pTransport` and poison-safe lock recovery across `core`.
  - Enforced finite positive amounts, recipient matching, and Ed25519 signature checks on P2P vouchers.
  - Added CSPRNG `Challenge` + Ed25519 registration proof (`blake3`/`sha256`) + anti-hijack pinning in `blind_relay.rs`.
  - Wired Axum `.with_graceful_shutdown(...)` + `JoinHandle` / generation counter in `red_mobile` and aligned mobile GGUF OOM cap to `2.45 GB`.
- **Frontend, Sandbox & Packaging:**
  - Created singleton `capacitorPlugins.ts`, eliminating duplicate `registerPlugin('RedNode')` logcat warnings.
  - Enforced immutable `FLAG_SECURE` in corporate `vs` builds.
  - Switched MiniApp storage/vault delimiters to `::` with safe legacy migration, strict iframe CSP, `ID_REGEX` validation, and `<` escaping.
  - Stabilized `AuthWall` init, `WebCompanionLinkModal` listener cleanup, `RedAppRegistry` permission upgrades, `localAiEngine` `AbortController` timeouts, and DOM-safe `meshWikiApp`.
  - Unified `versionCode` formula (`maj * 10000 + min * 100 + pat`), fixed `build_android.ps1`, and externalized private test patterns.

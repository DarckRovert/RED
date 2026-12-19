# RED v126.6.1 — Security Hardening & E2E Reliability Release

## Security Fixes
- **Node HTTP Auth & Anti-SSRF (`red-node`):**
  - Connected `auth_middleware` with `ApiState` in fail-closed mode using `ConnectInfo<SocketAddr>` loopback checks (removed spoofable `Host: localhost` bypass).
  - Removed unauthenticated access to `/api/conversations`, `/api/events`, `/api/network/outbound`, `/v1/chat/completions`, `/api/generate`, `/api/ai/copilot`, and `/api/messages/*`.
  - Applied constant-time token comparison (`subtle::ConstantTimeEq`) in `verify_session_token`.
  - Added outbound URL/DNS SSRF filtering (`validate_outbound_tunnel_url`) blocking loopback, RFC1918, ULA, link-local/metadata, redirects, and responses over 10 MB in tunnel/proxy handlers.
- **MiniApp Sandbox & Bridge Isolation (`RedSDKBridge.ts`):**
  - Scoped `media.*VaultMedia` operations strictly to each MiniApp's `miniapp_<id>_` namespace and returned truthful encryption state.
  - Restricted `mesh.configureRelayTrust` to non-exportable non-public distributions with strict `x25519PubHex` and `wss://` (or loopback `ws://`) validation.
  - Enforced strict `event.source` binding, blocked plaintext downgrade when a peer X25519 key is pinned, validated `targetDid` on RPC responses/chunks, and prevented unencrypted X25519 key poisoning.
- **Edition Isolation & OTA Hardening:**
  - Switched `allowPublicOta` in `prepare_edition.js` to fail-closed (`=== true`).
  - Removed hardcoded edition-specific package identifier literals from `SovereignShieldEngine.ts`.

## Reliability & Crypto Fixes
- Fixed AES-GCM empty-payload off-by-one checks in `DeviceKeyVault` (`ct.length < 16`) and `bridgeE2e` (`bytes.length >= E2E_HEADER_SIZE + 16`).
- Cleared rejected `cachedAesKeyPromise` in `DeviceKeyVault` and deduplicated concurrent `getOrCreateLocalX25519KeyPair()` calls without overwriting persisted keys on transient errors.
- Switched `IndexedMediaVault` writes/deletes/clears to `tx.oncomplete` / `tx.onabort` and closed `IDBDatabase` handles before resetting `dbPromise`.
- Preserved `packetFlags` (`FLAG_ENCRYPTED`, `FLAG_PHEROMONE`) across `meshRouter.sendBonded()` shards and DTN queue entries.
- Aligned `sw.js` header parity to `v126.6.1`.

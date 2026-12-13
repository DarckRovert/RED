# PROYECTO RED v126.4.0 — Remote Mesh Relay, TURN/PTT & Safe HiveMind

- **Durable Blind Relay (`red-node`):** Persists encrypted `offline_mailbox` envelopes on disk (`RED_RELAY_MAILBOX_PATH`, 7-day TTL, up to 64 envelopes per peer).
- **Dynamic Ed25519 Relay Beacons:** `BlindRelayTransport` and `MqttRelayTransport` verify signed `RED_RELAY_BEACON` announcements with anti-replay `seq` tracking.
- **Resilient Calls (`CallScreen.tsx`):** Optional TURN server configuration, automatic ICE Restart on failed/disconnected states, and graceful fallback guidance to relay voice/PTT under symmetric CGNAT.
- **MiniApp SDK v2 (`RedSDKBridge` + `RedAppBundleEngine`):** Native `@capacitor-community/barcode-scanner` Tier-1 scanning with Web/photo fallback and correlated `mesh.rpc` with automatic chunking.
- **Safe HiveMind (`hiveMindEngine.ts` + `api/ai.ts`):** `trustedHiveDids` isolation, hop/loop prevention (`ttlHops`, `visitedNodes`), RAM/battery `consumer` self-protection, `super_node` priority routing, and complexity-aware cognitive routing.

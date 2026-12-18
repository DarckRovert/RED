# Notas de Versión — RED v126.6.0 (2026-12-18)

## Seguridad Criptográfica, E2E y Hardening Móvil
- **Contenedor E2E `VSE1` para Bridge RPC (`X25519 + HKDF-SHA256 + AES-256-GCM`)**: Nuevo motor `bridgeE2e.ts` interoperable 1:1 en capa wire con `MeshPacket`, vinculando `senderDid` y `recipientDid` en derivación HKDF y AAD autenticado, y corrigiendo `FLAG_ENCRYPTED` en `meshRouter.ts` para reflejar únicamente paquetes cifrados reales.
- **Bóveda Cifrada Hardware-Backed (`DeviceKeyVault`)**: Nuevo módulo `deviceKeyVault.ts` respaldado por Android Keystore (`capacitor-secure-storage-plugin`) en plataforma nativa y `CryptoKey` no extraíble en IndexedDB (`RED_KEYSTORE_FALLBACK_DB`) en web.
- **Cifrado en Reposo de Media, Storage y Outbox**: `indexedMediaVault.ts`, `RedSDKBridge.ts` (`storage.setItem`/`getItem` y `outboxPush`/`query`) y `RedSDK.media` (`saveVaultMedia`, `getVaultMedia`, `deleteVaultMedia`) cifran y autentican registros y evidencias locales con `REDENC1` AES-256-GCM.
- **Hardening Release Android & Aislamiento de Edición**:
  - `WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG)` y `copyDebugLogsToPublicStorage()` restringidos exclusivamente a compilaciones `DEBUG`.
  - `FLAG_SECURE` nativo activado por defecto en sabor corporativo junto con preferencia inicial `privacyScreen` acorde a edición.
  - `network_security_config.xml` deshabilita tráfico cleartext global y elimina `<certificates src="user" />`, conservando acceso local únicamente para `127.0.0.1` y `localhost`.
  - Separación de keystores de firma en `build.gradle` sin fallback a `signingConfigs.debug` en `release`.
  - Aislamiento por defecto de catálogo público en ediciones restringidas y verificaciones automáticas ampliadas en `check_release_integrity.js`.

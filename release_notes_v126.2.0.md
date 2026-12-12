# RED v126.2.0 Sovereign Mesh — Release Notes

## Novedades principales (v126.2.0)
- **RedSDK.media (`camera`):** Nueva API genérica para MiniApps sandboxeadas (`RedSDK.media.capturePhoto` con compresión JPEG + hash criptográfico SHA-256 y `RedSDK.media.scanBarcode` vía `BarcodeDetector` nativo con fallback manual seguro).
- **Gobernanza SemVer (`bump_version.js`):** Sincronización unificada de versión desde `client/app/src/lib/version.ts` (`SSOT`) hacia crates Rust, Android `build.gradle`, `RedProxyServer`, contratos y portales estáticos.
- **Integridad de lanzamiento:** Verificación estricta `check_release_integrity.js --strict` y separación limpia de ediciones `standard` (`f.red.app`).

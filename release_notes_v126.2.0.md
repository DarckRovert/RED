# RED v126.2.0 Sovereign Mesh — Release Notes

## Novedades principales (v126.2.0)
- **RedSDK.media (`camera`):** Nueva API genérica para MiniApps sandboxeadas (`RedSDK.media.capturePhoto` con `@capacitor/camera` nativo en Android + fallback web con evento `cancel`, compresión JPEG ≤ 1280 px y hash criptográfico SHA-256; `RedSDK.media.scanBarcode` vía `BarcodeDetector` nativo con fallback manual seguro).
- **Gobernanza SemVer (`bump_version.js`):** Sincronización unificada de versión desde `client/app/src/lib/version.ts` (`SSOT`) hacia crates Rust, Android `build.gradle` (`versionCode 126200`), `RedProxyServer`, contratos y portales estáticos.
- **Integridad de lanzamiento:** APK estándar `red-v126.2.0-release.apk` (`69,507,443` bytes, `SHA-256: B08211FBA9D22E51608494A1194F7110A4A8FE51DB872E45681D1600A3C9647B`) validado con `check_release_integrity.js --strict` (**41/41**) y separación limpia de edición `standard` (`f.red.app`).

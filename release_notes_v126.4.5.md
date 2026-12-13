# PROYECTO RED v126.4.5

Fecha: 2026-12-13

## Mejoras y Correcciones (`/caceria-bugs`)
- **`MiniAppContainerModal.tsx` (BUG-01):** El interceptor `BackHandlerRegistry` ya no encoge a `92dvh` cuando `isMobile` está activo (`if (isFullscreen && !isMobile)`), cerrando la Mini-App al primer toque del botón físico Atrás en Android.
- **`AuthWall.tsx` (BUG-02):** Detección síncrona de entorno nativo (`detectNativeSync()`) desde el primer render en `isNativeRef` y `handleResize`, eliminando cualquier ventana de carrera durante el montaje antes de `@capacitor/core`.
- **Separación de marca pública (BUG-03):** Etiqueta neutral `Corporativa` en `SovereignAppStoreModal.tsx` y limpieza de comentario en `editionCatalog.ts`.
- **Pulido UI móvil y tablet (BUG-05):** Micro-tarjetas simétricas en Telemetry HUD Bar (`TacticalCommandCenter.tsx`) y cabecera izquierda optimizada en `SidebarHeader.tsx` para evitar truncamiento de `LEO` en el panel dividido de tablet.
- **Integridad de Release:** APK público `red-v126.4.5-release.apk` verificado `42/42` con `check_release_integrity.js --strict`.

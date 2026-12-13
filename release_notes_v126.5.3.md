# PROYECTO RED v126.5.3

Fecha: 2026-12-13

## Estabilidad de Runtime Mini-Apps (`RedSDK` + `LiveVision`)
- **RPC `mesh.rpc` y Listeners (`RedAppBundleEngine.ts`, `RedSDKBridge.ts`):** Timeout dinámico en iframe (`30–120 s`), tope en bridge ampliado a `90 s`, limpieza de listeners de audio/visión en `.finally()` tras el flush final, mapeo de `publicKey` en `identity.verifySignature` y escape seguro en `compileBundleToHtml`.
- **Audio, IndexedDB y `pickFile` (`RedSDKBridge.ts`):** Guardas generacionales contra carreras en `startAudioCapture`/`stopAudioCapture`, manejo completo `tx.onabort`/`tx.onerror`/`req.onblocked` en IndexedDB outbox, cancelación de `speechSynthesis` al cerrar y fallback robusto `1800 ms` + `cancel` en `pickFile`.
- **LiveVision y Contenedor (`LiveVisionSessionModal.tsx`, `MiniAppContainerModal.tsx`):** Prevención de turnos fantasma al cerrar o cambiar cámara, sincronización de dimensiones de video/canvas, limpieza de prompt tras cada turno, prioridad LIFO estable en `BackHandlerRegistry` y liberación de sesiones activas al recargar.

# PROYECTO RED v126.5.0

Fecha: 2026-12-13

## Novedades del Runtime Mini-Apps (`RedSDK`)
- **Captura de audio autocontenida (`RedSDK.media.startAudioCapture` / `stopAudioCapture`):** Ventanas independientes WebM/Opus con permiso `'microphone'` y adquisición `WakeLock` best-effort desde el Host Shell, evitando bloques truncados en streaming continuo.
- **Cola offline persistente en Host Shell (`RedSDK.storage.outboxPush` / `outboxList` / `outboxRemove`):** Respaldo IndexedDB (`red_miniapp_outbox_v1`) con nombre aislado por `appId` para reenviar capturas o mensajes al recuperar enlace.
- **Overlay nativo Live Vision (`LiveVisionSessionModal.tsx` + `RedSDK.media.openLiveVisionSession`):** Sesión de cámara en vivo con selector de cámara frontal/trasera, canvas de anotaciones (`bbox`, `label`, `score`), turnos de voz y lectura TTS integrados con `BackHandlerRegistry`.
- **Selector de archivos (`RedSDK.media.pickFile`):** Lectura segura en Host Shell con cálculo de hash SHA-256 sin romper el aislamiento del `iframe`.

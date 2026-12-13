# PROYECTO RED v126.5.1

Fecha: 2026-12-13

## Correcciones en Runtime Mini-Apps (`RedSDK` + `LiveVision`)
- **Alineación exacta del canvas (`LiveVisionSessionModal.tsx`):** Las cajas de detección superpuestas sobre cámara usan las dimensiones reales del último frame capturado (`lastFrameSizeRef`, máximo `640 px`) en lugar de la resolución nativa HD del video.
- **Flush determinista de audio (`RedSDKBridge.ts`):** `media.stopAudioCapture()` espera la finalización del último bloque `MediaRecorder.onstop` (con tope `2.5 s`) antes de resolver y liberar el stream, evitando pérdida de los últimos segundos de audio.

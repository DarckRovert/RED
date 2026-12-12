# RED v126.3.0 Sovereign Mesh — Release Notes

## Novedades principales (v126.3.0)
- **Enrutador IA Soberano de 4 Niveles (`api/ai.ts`, `modelManager.ts`, `localAiEngine.ts`):** Cascada automática entre Gateway OpenAI-compatible en LAN (`:7860/v1`) con emparejamiento QR 1-clic en `AICopilotModal`, modelo GGUF local con guardia de RAM (`RedNodePlugin.getDeviceMemoryInfo` + `canLoadModelInRam` para evitar OOM en dispositivos ≤ 4 GB), delegación P2P `HiveMindEngine` con bloqueo anti-bucle (`allowHiveDelegation: false`), y RAG determinista local.
- **Separación estricta de OTA por edición (`editionCatalog.ts`, `updateManager.ts`, `UpdateModal.tsx`):** La edición estándar (`f.red.app`) mantiene verificación y actualización automática contra GitHub Releases, mientras que las compilaciones con overlay licenciado (`ALLOW_PUBLIC_OTA=false`) desactivan la OTA pública y muestran aviso de distribución interna.
- **`RedSDK.ai` ampliado (`RedAppBundleEngine.ts`, `RedSDKBridge.ts`):** Soporte para `options` (`taskType`, `maxTokens`, `systemPrompt`) en `RedSDK.ai.prompt` y nuevo método `RedSDK.ai.getEngineStatus`.
- **Integridad de lanzamiento:** APK estándar `red-v126.3.0-release.apk` (`69,495,604` bytes, `SHA-256: 1E6366F4CFA1F920488F505426B484263559A4CC3D67DEE3CE600F02D1E561EA`) validado con `check_release_integrity.js --strict`.

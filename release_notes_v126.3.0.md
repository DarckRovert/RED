# RED v126.3.0 Sovereign Mesh — Release Notes

## Novedades principales (v126.3.0)
- **Enrutador IA Soberano de 4 Niveles (`api/ai.ts`, `modelManager.ts`, `localAiEngine.ts`):** Cascada automática entre Gateway OpenAI-compatible en LAN (`:7860/v1`) con emparejamiento QR 1-clic en `AICopilotModal`, modelo GGUF local con guardia de RAM (`RedNodePlugin.getDeviceMemoryInfo` + `canLoadModelInRam` para evitar OOM en dispositivos ≤ 4 GB), delegación P2P `HiveMindEngine` con bloqueo anti-bucle (`allowHiveDelegation: false`), y RAG determinista local.
- **Separación estricta de OTA por edición (`editionCatalog.ts`, `updateManager.ts`, `UpdateModal.tsx`):** La edición estándar (`f.red.app`) mantiene verificación y actualización automática contra GitHub Releases, mientras que las compilaciones con overlay licenciado (`ALLOW_PUBLIC_OTA=false`) desactivan la OTA pública y muestran aviso de distribución interna.
- **`RedSDK.ai` ampliado (`RedAppBundleEngine.ts`, `RedSDKBridge.ts`):** Soporte para `options` (`taskType`, `maxTokens`, `systemPrompt`) en `RedSDK.ai.prompt` y nuevo método `RedSDK.ai.getEngineStatus`.
- **Integridad de lanzamiento:** APK estándar `red-v126.3.0-release.apk` (`69,494,226` bytes, `SHA-256: 2EF386F4AE94589277DDF348263D1C42EBA70FF6CE836B1DE3037569E5AE69C6`) validado con `check_release_integrity.js --strict`.

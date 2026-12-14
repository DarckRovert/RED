# PROYECTO RED v126.5.5

Fecha: 2026-12-14

## Cacería de Bugs: Mente Colmena, RedSDK y Desacoplamiento
- **Contratos `RedSDK` RPC (`RedSDKBridge.ts`, `RedAppBundleEngine.ts`):** Ampliación del tope de timeout en `mesh.rpc` hasta `150 s` / `155 s` para evitar cortes prematuros en consultas profundas multi-repositorio.
- **HiveMind P2P Real (`hiveMindEngine.ts`):** Conteo real de trabajos locales en ejecución en `cpuUsagePercent`, inclusión de carga CPU en `getBestAvailableNode()` y limpieza de `activeStreamListeners` al recibir `HIVE_INFERENCE_RESP`.
- **Resiliencia de Inicialización (`api/core.ts`, `meshProtocol.ts`, `test-omnichannel-ai-resilience.js`):** Proxy perezoso seguro en `getApiHost()` y carga bajo demanda en `emitAerSpike` manteniendo cero ciclos de importación estáticos.

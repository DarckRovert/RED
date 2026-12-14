# PROYECTO RED v126.5.6

Fecha: 2026-12-14

## Auditoría Zero-Trust: Eliminación Total de Ciclos Dinámicos y Paridad 401
- **`api/core.ts`:** Reemplazo de `import('./client')` en `_lazyApiHost` por llamadas directas con `fetchWithFallback` (`/api/identity`, `/api/peers`, `/api/system/health`) e invalidación de caché de token en HTTP 401 dentro de `fetchNodeWithRetry`. Cero ciclos estáticos ni dinámicos en `api/core.ts`.
- **`lib/mesh/meshProtocol.ts`:** Eliminación de `import('./meshRouter')` en `emitAerSpike`, manteniendo la carga limpia vía registro sin ciclos dinámicos.

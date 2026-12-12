# RED — Catálogo Oficial de Mini-Apps y Política de Ediciones

`PROYECTO RED` incluye un entorno de ejecución soberano para Mini-Apps (`RedSDK`) con soporte para **edición pública estándar** y **ediciones licenciadas mediante overlay externo en tiempo de compilación**, manteniendo el repositorio público libre de código propietario de terceros.

---

## 1. Catálogo Oficial — Edición Pública (`f.red.app`)

| ID | Nombre | Categoría | Descripción |
| :--- | :--- | :--- | :--- |
| `org.redmesh.bazaar` | **Bazaar P2P** | `market` | Mercado descentralizado y trueque P2P sobre la malla RED con soporte multirraíl. |
| `org.redmesh.wiki` | **MeshWiki** | `utility` | Base de conocimiento colaborativa off-grid sincronizada entre nodos vecinos. |
| `org.redmesh.battleship` | **P2P Battleship** | `games` | Juego táctico por turnos directamente sobre mensajería cifrada P2P. |
| `org.redmesh.biocybernetic.habitat` | **Biocybernetic Habitat** | `utility` | Simulador bio-cibernético de homeostasis y resiliencia local. |

---

## 2. Arquitectura de Ediciones y Licenciamiento (`prepare_edition.js`)

- **`public` (por defecto en `build:mobile` y `build:apk`):**
  - Compila exclusivamente las **4 Mini-Apps públicas** bajo `AGPL-3.0-or-later`.
  - Genera un stub vacío en `client/app/src/lib/miniapp/corporate/index.ts` (excluido de Git).
- **`vs` (Edición Licenciada Corporativa — `f.red.app.vs`):**
  - Inyecta en tiempo de build las Mini-Apps privadas autorizadas desde un directorio externo (`RED_CORPORATE_OVERLAY_DIR` / `--source`) al compilar `build:mobile:vs` y `build:apk:vs`, generando dinámicamente `android/app/src/vs/res/values/strings.xml` (gitignored).
  - `RedAppRegistry.getAllApps()` prioriza las Mini-Apps del overlay licenciado al inicio de la tienda, mientras `RedSDK.storage.exportFile(filename, content, mime, share, folder)` permite especificar la subcarpeta de destino en `Documents/` (`RED_Exports` por defecto) y `RedSDK.media` (`capturePhoto` con hash SHA-256 y `scanBarcode` bajo permiso `'camera'`) habilita captura multimedia y lectura de códigos de barras/QR desde el contexto padre.
  - Mantiene interoperabilidad total con la red P2P de RED, con `applicationId` separado (`.vs`) para evitar sobrescrituras desde tiendas públicas y bloqueo `exportable: false` en Mini-Apps corporativas.

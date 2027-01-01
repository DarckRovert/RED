# 📋 Lista de Verificación de Release (Release Checklist) — RED v126.6.4

Este documento define el protocolo formal de validación y control de calidad previo a la publicación de cualquier versión de producción de **RED**.

---

## 🕒 1. Pre-Release (24 Horas Antes)

### Calidad de Código & Testing
- [x] **Tests de Workspace Rust:** `cargo test --workspace` → **131/131 pasados** (0 errores, 0 fallos).
- [x] **Known-Answer Tests (KAT):** Vectores criptográficos deterministas en `tests/crypto_known_answer_tests.rs` → **6/6 PASS**.
- [x] **Tests Criptográficos Avanzados:** `tests/crypto_tests.rs` → **6/6 PASS** (DH, ChaCha20, Double Ratchet, BLAKE3, Ed25519, ZK Merkle).
- [x] **Tests de Integración E2E:** `tests/integration_tests.rs` → **17/17 PASS** (cripto, protocolo, identidad, storage, blockchain).
- [x] **Tests de Enrutamiento Mesh Rust:** `tests/mesh_integration_test.rs` → **4/4 PASS** (TTL drop, 3-hop relay, partición, intercambio directo).
- [x] **Suite Cripto Post-Cuántica Wire (NIST FIPS 203 ML-KEM-768):** `node client/app/scripts/test-pqc-mesh-transport-resilience.js` → **8/8 PASS** (Contenedor PQC1, KDF híbrida, flag 0x20, rechazo bit-tampering).
- [x] **Suite de Bóveda Shamir Secret Sharing:** `node client/app/scripts/test-shamir-resilience.js` → **8/8 PASS** (GF(2^8) 3-de-5, redundancia 4/5, parser multiformato).
- [x] **Suite Clock Skew PLL & TDMA Guard Time:** `node client/app/scripts/test-tdma-clock-skew-pll.js` → **PASS** (15/25/35ms guard drift tracking).
- [x] **Build de Producción Next.js 16 (Turbopack):** `npm run build` → **EXIT 0** (0 errores TypeScript).
- [x] **Verificación de Compilación Rust Release:** `cargo check --workspace` → **EXIT 0**, 0 errores, 0 warnings.
- [x] **Sincronización de i18n (12 Locales):** Cobertura exhaustiva de claves en 12 idiomas con paridad 1:1 absoluta y 0 deuda de traducción.
- [x] **Auditoría AST de TypeScript:** Escaneo de archivos confirmando 0 claves literales `t()` faltantes y 0 deuda técnica (0 mocks, 0 stubs).
- [x] **Ciclo de Depuración Táctica Integral (17 Bugs Subsanados):** Protocolo Amber Alert con `?all=true`, visor de medios en bóveda `red_vault://`, enrutamiento de canales, reproducción cifrada y supresión de tramas JSON en lista de conversaciones.
- [x] **Economía Soberana Off-Grid & Pedagogía:** Publicación de `SOVEREIGN_ECONOMY_MANIFESTO.md`, `MERCHANT_OFFLINE_GUIDE.md` e integración de `SovereignEconomyGuideModal.tsx` in-app.

### Sincronización de Versión & Documentación
- [x] Versión **`v126.6.4`** unificada en los archivos maestros (`version.ts`, `build.gradle`, Cargo workspaces, service workers y documentación).
- [x] `ARCHITECTURE.md` → Sincronizado a v126.6.4 con 7 capas, Vivarium Biocibernético 3D, Hábitat In-Silico, MaleCNS Connectome, Kuramoto Sync, Duress Zeroize y contenedor E2E `VSE1`.
- [x] `GOVERNANCE.md` → Sincronizado con reglas de pre-flight build hygiene y SSOT atómico.
- [x] `CHANGELOG.md` → Entrada de v126.6.4 registrando SSE `?token=`, alias Disguise, FGS `onTimeout`, auth `blind_relay`/FEC/Onion/IPv6/voucher, singleton `RedNode`, CSP y `FLAG_SECURE`.
- [x] `SHA256SUMS.txt` → Hash `E2EC047D76B5F09184B7C01C3C3CDE01C36677BA21CA96306FAD880056055B45` para `red-v126.6.4-release.apk` y `red-latest.apk`.
- [x] **Integridad Canónica:** `node client/app/scripts/check_release_integrity.js --strict` ejecutado (`2027-01-01`, post-hardening de signaling room cap y safe takeover) con **50/50 checks aprobados (100%)**, `test:miniapps` **91/91**, `cargo test` **131/131** y `signaling/test_signaling.js` **PASS**.

### Higiene del Repositorio & Soberanía CI/CD
- [x] **0 errores** de tipos TypeScript en la compilación de producción (`tsc --noEmit`).
- [x] **Soberanía Anti-Billing (Costo $0.00):** Todos los flujos en `.github/workflows/` restringidos a `workflow_dispatch`. Ningún runner automático de pago en la nube.
- [x] `.gitignore` verificado para evitar inclusiones accidentales de binarios intermedios o cachés (`.next/`, `out/` ignorados).

---

## 🚀 2. Día de Lanzamiento (Release Day)

### Compilación y Firma de Artefactos
- [x] **APK Android v126.6.4:** `release-assets/red-v126.6.4-release.apk` — SHA-256: `E2EC047D76B5F09184B7C01C3C3CDE01C36677BA21CA96306FAD880056055B45`.
- [x] **Verificación de Sumas de Comprobación:** Checksums SHA-256 publicados en `SHA256SUMS.txt` y `release-assets/RED-v126.6.4.apk.sha256`.
- [x] **Validación en Hardware Real:** Instalación y smoke test verificados en Motorola Moto G22 (`ZT322B386P`) y Lenovo Tab (`HA2CHKZ2`) con `FATAL_COUNT=0` en Logcat.

### Etiquetado y Despliegue Git
- [x] Tag y Release oficial publicados en GitHub:
  ```bash
  gh release create v126.6.4 release-assets/red-v126.6.4-release.apk release-assets/red-latest.apk release-assets/RED-v126.6.4.apk.sha256 release-assets/SHA256SUMS.txt --title "RED v126.6.4 — Security & Reliability Hardening" --notes-file release_notes_v126.6.4.md
  ```
- [x] Validar que GitHub Pages ([darckrovert.github.io/RED/](https://darckrovert.github.io/RED/)) responda HTTP 200.
- [x] Publicar assets y notas de release en GitHub Releases v126.6.4 ([Releases v126.6.4](https://github.com/DarckRovert/RED/releases/tag/v126.6.4)).

---

## 🛡️ 3. Post-Release & Procedimiento de Rollback

### Monitoreo Inmediato (48 Horas)
- [x] Canales de seguridad activos en `darckrovert@gmail.com` y [GitHub Security Advisories](https://github.com/DarckRovert/RED/security/advisories/new).
- [x] Monitoreo de estabilidad del servidor de señalización P2P y telemetría de enlace LQS.

### Procedimiento de Rollback de Emergencia
Si se detecta una vulnerabilidad crítica o fallo fatal de desincronización en la malla:
1. Crear rama de hotfix: `git checkout -b hotfix/v126.4.6`.
2. Aplicar el parche mínimo sin refactorizaciones cosméticas.
3. Ejecutar la suite completa `tsc --noEmit` + `cargo test --workspace` + `check_release_integrity.js --strict`.
4. Incrementar versión a `v126.4.6` y desplegar nueva release prioritaria.

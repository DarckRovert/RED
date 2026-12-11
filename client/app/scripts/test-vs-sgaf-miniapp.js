#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');

let passed = 0;
let failed = 0;

function assert(cond, msg) {
    if (cond) {
        console.log('  ✅', msg);
        passed++;
    } else {
        console.error('  ❌ FAIL:', msg);
        failed++;
    }
}

const ROOT = path.resolve(__dirname, '..');
const sgafAppSrc = fs.readFileSync(path.join(ROOT, 'src/lib/miniapp/builtin/vsSgafFieldApp.ts'), 'utf8');
const registrySrc = fs.readFileSync(path.join(ROOT, 'src/lib/miniapp/RedAppRegistry.ts'), 'utf8');
const bundleEngineSrc = fs.readFileSync(path.join(ROOT, 'src/lib/miniapp/RedAppBundleEngine.ts'), 'utf8');
const bridgeSrc = fs.readFileSync(path.join(ROOT, 'src/lib/miniapp/RedSDKBridge.ts'), 'utf8');
const modalSrc = fs.readFileSync(path.join(ROOT, 'src/components/miniapp/MiniAppContainerModal.tsx'), 'utf8');

console.log('\n── 1. Registro y contrato de MiniApp SGAF Campo ──');
assert(sgafAppSrc.includes("id: 'com.vegaysanchez.sgaf-campo'"), 'ID corporativo correcto');
assert(registrySrc.includes('vsSgafFieldAppBundle'), 'vsSgafFieldAppBundle registrado en RedAppRegistry');
assert(!/\b(zebra|pericial)\b/i.test(sgafAppSrc), 'Sin términos prohibidos (Zebra / Pericial)');
assert(sgafAppSrc.includes('vs_sgaf_conteos_v1'), 'Tópico mesh P2P vs_sgaf_conteos_v1 presente');
assert(sgafAppSrc.includes('SGAF-RED-BATCH-V1'), 'Formato de exportación SGAF-RED-BATCH-V1 presente');

console.log('\n── 2. Validación sintáctica real del app.js embebido ──');
const match = sgafAppSrc.match(/'app\.js': `([\s\S]*?)`,\s*\n\s*\}/);
assert(Boolean(match && match[1]), 'Bloque app.js extraído de vsSgafFieldApp.ts');
if (match && match[1]) {
    const jsBody = match[1].replace(/\\\\/g, '\\');
    let parseOk = false;
    try {
        new Function(jsBody);
        parseOk = true;
    } catch (e) {
        console.error('Error de sintaxis en app.js:', e.message);
    }
    assert(parseOk, 'app.js embebido compila sin errores de sintaxis JS');
}

console.log('\n── 3. Verificación de correcciones en SDK y Sandbox ──');
assert(registrySrc.includes('Object.keys(parsed.bundle.files).length > 0'), 'importAppPackage valida files en lugar de html');
assert(bundleEngineSrc.includes('clipboard:'), 'RedAppBundleEngine expone window.RedSDK.clipboard');
assert(bridgeSrc.includes("case 'clipboard.writeText':"), 'RedSDKBridge implementa clipboard.writeText');
assert(bridgeSrc.includes("case 'ui.setHeaderTitle':"), 'RedSDKBridge implementa ui.setHeaderTitle');
assert(bridgeSrc.includes('red_sdk_ephemeral_hmac_key'), 'RedSDKBridge genera clave aleatoria sin fallback predecible');
assert(modalSrc.includes('allow-downloads'), 'MiniAppContainerModal permite descargas CSV/JSON en sandbox');

console.log('\n── 4. Paridad normativa con VS-SGAF IntelligentBookParser ──');
assert(
    ['OPTIMO', 'BUENO', 'REGULAR', 'MALO', 'CHATARRA'].every((st) => sgafAppSrc.includes(`value="${st}"`)),
    'Estados físicos Ross-Heidecke alineados con MAPA_ESTADOS (sin C huérfano)'
);
assert(!sgafAppSrc.includes('<option value="C">'), 'Sin option value="C" ambiguo');
assert(
    sgafAppSrc.includes("'CANTIDAD_FISICA'") && sgafAppSrc.includes("'UNIDAD'") && sgafAppSrc.includes("'OBSERVACIONES'"),
    'Cabeceras CSV de Existencias alineadas con PATRONES_EXISTENCIAS'
);
assert(
    sgafAppSrc.includes('Number.isFinite(rawQty) && rawQty >= 0'),
    'Cantidad 0 en existencias preservada sin caer a 1'
);

console.log('\n── 5. Exportación y portapapeles nativos Android (Capacitor) ──');
assert(bridgeSrc.includes("case 'storage.exportFile':"), 'RedSDKBridge implementa storage.exportFile nativo');
assert(bundleEngineSrc.includes('exportFile:'), 'RedAppBundleEngine expone window.RedSDK.storage.exportFile');
assert(bridgeSrc.includes("import('@capacitor/clipboard')"), 'RedSDKBridge usa @capacitor/clipboard nativo');
assert(sgafAppSrc.includes('id="btn-share-csv"'), 'vsSgafFieldApp incluye botón Compartir CSV');

console.log('\n── 6. Aislamiento AF/EX y separación CSV por modo ──');
assert(
    sgafAppSrc.includes("const isAf = currentMode === 'AF';") && sgafAppSrc.includes("brand: isAf ? el('inp-brand').value.trim() : '',"),
    'handleSave aísla campos AF vs EX sin contaminación cruzada'
);
assert(
    sgafAppSrc.includes('const modeList = activeRecordsList().filter(function (r) { return r.mode === currentMode; });')
    && sgafAppSrc.includes("'sgaf_red_' + currentMode + '_'"),
    'exportCsv filtra por modo activo y genera archivo separado sgaf_red_AF/EX'
);

console.log(`\nResultado: ${passed} pasados, ${failed} fallidos`);
if (failed > 0) process.exit(1);

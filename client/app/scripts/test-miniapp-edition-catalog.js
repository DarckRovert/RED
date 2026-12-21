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

const CLIENT_APP = path.resolve(__dirname, '..');
const RED_ROOT = path.resolve(CLIENT_APP, '..', '..');

console.log('\n── 1. Catálogo Público Limpio (sin código corporativo en repo público) ──');
const builtinDir = path.join(CLIENT_APP, 'src/lib/miniapp/builtin');
const builtinFiles = fs.readdirSync(builtinDir).filter(f => f.endsWith('.ts'));
assert(builtinFiles.length === 4, `Exactamente 4 MiniApps públicas en builtin/ (encontradas: ${builtinFiles.length})`);
assert(!builtinFiles.some(f => /^vs[A-Z].*App\.ts$/i.test(f)), 'No hay bundles corporativos privados en el repo público');
const localCfgPath = path.join(RED_ROOT, '.release-integrity.local.json');
const privatePatterns = fs.existsSync(localCfgPath)
    ? (JSON.parse(fs.readFileSync(localCfgPath, 'utf8')).privatePatterns || []).map(p => String(p).toLowerCase())
    : [];
for (const f of builtinFiles) {
    const low = fs.readFileSync(path.join(builtinDir, f), 'utf8').toLowerCase();
    for (const pat of privatePatterns) {
        assert(!low.includes(pat), `${f} libre de patrón privado '${pat}'`);
    }
    assert(!/\bcom\.[a-z0-9_]+\.vs\b/i.test(low), `${f} libre de namespaces privados`);
}

console.log('\n── 2. Mecanismo de Ediciones, Purga y Bloqueo de Exportación ──');
const catalogSrc = fs.readFileSync(path.join(CLIENT_APP, 'src/lib/miniapp/editionCatalog.ts'), 'utf8');
const registrySrc = fs.readFileSync(path.join(CLIENT_APP, 'src/lib/miniapp/RedAppRegistry.ts'), 'utf8');
const modalSrc = fs.readFileSync(path.join(CLIENT_APP, 'src/components/miniapp/SovereignAppStoreModal.tsx'), 'utf8');
const typesSrc = fs.readFileSync(path.join(CLIENT_APP, 'src/lib/miniapp/RedSDKTypes.ts'), 'utf8');
const gitignoreSrc = fs.readFileSync(path.join(RED_ROOT, '.gitignore'), 'utf8');

assert(typesSrc.includes('exportable?: boolean;') && typesSrc.includes("distribution?: 'public' | 'corporate-vs';"), 'RedSDKTypes declara distribution y exportable');
assert(catalogSrc.includes('PUBLIC_BUILTIN_BUNDLES') && catalogSrc.includes('getActiveBuiltinBundles'), 'editionCatalog define catálogo por edición');
assert(registrySrc.includes('if (entry.isBuiltin && !activeIds.has(id))'), 'RedAppRegistry purga builtins obsoletos al cambiar de edición');
assert(registrySrc.includes('if (entry.manifest.exportable === false)'), 'RedAppRegistry bloquea exportAppPackage cuando exportable === false');
assert(registrySrc.includes("a.manifest.distribution === 'corporate-vs' ? 1 : 0"), 'RedAppRegistry prioriza MiniApps corporate-vs en getAllApps()');
assert(modalSrc.includes('entry.manifest.exportable !== false'), 'SovereignAppStoreModal oculta botones de exportación y broadcast cuando exportable === false');
assert(fs.existsSync(path.join(CLIENT_APP, 'scripts/prepare_edition.js')), 'scripts/prepare_edition.js presente');
assert(gitignoreSrc.includes('client/app/src/lib/miniapp/corporate/'), '.gitignore excluye client/app/src/lib/miniapp/corporate/');

console.log(`\nResultado: ${passed} pasados, ${failed} fallidos`);
if (failed > 0) process.exit(1);

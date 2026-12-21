#!/usr/bin/env node
/**
 * pre_build_check.js — Validador Pre-Flight de Limpieza, Higiene y Paridad SSOT
 * 
 * Se ejecuta automáticamente antes de cualquier build para:
 * 1. Purgar caché obsoleta (.next, out, android/app/build)
 * 2. Bloquear APKs o binarios recursivos en public/ o src/
 * 3. Verificar 100% de paridad de versiones entre los 12 archivos SSOT
 */

const fs = require('fs');
const path = require('path');

const ROOT_DIR = path.resolve(__dirname, '..');
const CLIENT_APP = path.join(ROOT_DIR, 'client', 'app');

console.log(`\n${"=".repeat(70)}`);
console.log(`🛡️  RED PRE-BUILD HYGIENE & SSOT PARITY CHECK`);
console.log(`${"=".repeat(70)}\n`);

let hasError = false;

// ── PASO 1: Purga de Directorios de Caché ────────────────────────────────────
console.log("🧹 1. Purgando directorios de caché...");
const dirsToClean = [
    path.join(CLIENT_APP, '.next'),
    path.join(CLIENT_APP, 'out'),
    path.join(ROOT_DIR, '_next'),
    path.join(ROOT_DIR, 'out'),
];

dirsToClean.forEach(dir => {
    if (fs.existsSync(dir)) {
        try {
            fs.rmSync(dir, { recursive: true, force: true });
            console.log(`  ✅ Purgado: ${path.relative(ROOT_DIR, dir)}`);
        } catch (e) {
            console.warn(`  ⚠️  No se pudo purgar ${path.relative(ROOT_DIR, dir)}: ${e.message}`);
        }
    } else {
        console.log(`  🔹 Limpio: ${path.relative(ROOT_DIR, dir)} (no existe)`);
    }
});

// ── PASO 2: Detección de Archivos Prohibidos (APKs / Binarios en public) ─────
console.log("\n🔍 2. Verificando que no existan APKs ni binarios recursivos en public/...");
const publicDir = path.join(CLIENT_APP, 'public');
if (fs.existsSync(publicDir)) {
    function scanRogueBinaries(dir) {
        const files = fs.readdirSync(dir, { withFileTypes: true });
        files.forEach(file => {
            const fullPath = path.join(dir, file.name);
            if (file.isDirectory()) {
                scanRogueBinaries(fullPath);
            } else {
                const ext = path.extname(file.name).toLowerCase();
                if (['.apk', '.exe', '.so', '.dll'].includes(ext)) {
                    console.error(`  ❌ [PROHIBIDO] Binario encontrado en carpeta web: ${path.relative(ROOT_DIR, fullPath)}`);
                    hasError = true;
                }
            }
        });
    }
    scanRogueBinaries(publicDir);
    if (!hasError) {
        console.log("  ✅ Directorio public/ libre de binarios infladores.");
    }
}

// ── PASO 3: Verificación Estricta de Paridad de Versión SSOT ─────────────────
console.log("\n📋 3. Verificando paridad de versión en los 12 archivos maestros...");

const versionTsPath = path.join(CLIENT_APP, 'src', 'lib', 'version.ts');
if (!fs.existsSync(versionTsPath)) {
    console.error("  ❌ No se encontró version.ts");
    process.exit(1);
}

const versionTsContent = fs.readFileSync(versionTsPath, 'utf8');
const versionMatch = versionTsContent.match(/export const RED_VERSION = ["']([^"']+)["'];/);
if (!versionMatch) {
    console.error("  ❌ No se pudo extraer RED_VERSION de version.ts");
    process.exit(1);
}

const authoritativeVersion = versionMatch[1];
const authoritativeMajor = parseInt(authoritativeVersion.split('.')[0], 10);
const expectedCacheName = `red-vault-cache-v${authoritativeMajor}`;
console.log(`  🎯 Versión Autorizada (SSOT): v${authoritativeVersion}`);

const filesToCheck = [
    {
        name: 'client/app/package.json',
        filePath: 'client/app/package.json',
        check: (c) => JSON.parse(c).version === authoritativeVersion,
        expected: authoritativeVersion
    },
    {
        name: 'client/app/android/app/build.gradle',
        filePath: 'client/app/android/app/build.gradle',
        check: (c) => c.includes(`versionName "${authoritativeVersion}"`),
        expected: `versionName "${authoritativeVersion}"`
    },
    {
        name: 'sw.js (root)',
        filePath: 'sw.js',
        check: (c) => c.includes(`v${authoritativeVersion}`) && c.includes(`'${expectedCacheName}'`),
        expected: `v${authoritativeVersion} & ${expectedCacheName}`
    },
    {
        name: 'client/app/public/sw.js',
        filePath: 'client/app/public/sw.js',
        check: (c) => c.includes(`v${authoritativeVersion}`) && c.includes(`'${expectedCacheName}'`),
        expected: `v${authoritativeVersion} & ${expectedCacheName}`
    },
    {
        name: 'Cargo.toml (workspace)',
        filePath: 'Cargo.toml',
        check: (c) => c.includes(`version = "${authoritativeVersion}"`),
        expected: `version = "${authoritativeVersion}"`
    },
    {
        name: 'core/Cargo.toml',
        filePath: 'core/Cargo.toml',
        check: (c) => c.includes(`version = "${authoritativeVersion}"`),
        expected: `version = "${authoritativeVersion}"`
    },
    {
        name: 'red_mobile/Cargo.toml',
        filePath: 'red_mobile/Cargo.toml',
        check: (c) => c.includes(`version = "${authoritativeVersion}"`),
        expected: `version = "${authoritativeVersion}"`
    },
    {
        name: 'node/Cargo.toml',
        filePath: 'node/Cargo.toml',
        check: (c) => c.includes(`version = "${authoritativeVersion}"`),
        expected: `version = "${authoritativeVersion}"`
    },
    {
        name: 'blockchain/Cargo.toml',
        filePath: 'blockchain/Cargo.toml',
        check: (c) => c.includes(`version = "${authoritativeVersion}"`),
        expected: `version = "${authoritativeVersion}"`
    },
    {
        name: 'client/Cargo.toml',
        filePath: 'client/Cargo.toml',
        check: (c) => c.includes(`version = "${authoritativeVersion}"`),
        expected: `version = "${authoritativeVersion}"`
    },
    {
        name: 'client/app/src/lib/legal/LegalAgreementManager.ts',
        filePath: 'client/app/src/lib/legal/LegalAgreementManager.ts',
        check: (c) => c.includes(`export const CURRENT_LEGAL_VERSION = "${authoritativeVersion}";`),
        expected: `export const CURRENT_LEGAL_VERSION = "${authoritativeVersion}";`
    },
    {
        name: 'DISCLAIMER.md',
        filePath: 'DISCLAIMER.md',
        check: (c) => c.includes(`Versión Canónica: v${authoritativeVersion}`),
        expected: `Versión Canónica: v${authoritativeVersion}`
    },
    {
        name: 'CREDITS.md',
        filePath: 'CREDITS.md',
        check: (c) => c.includes(`Versión Canónica: v${authoritativeVersion}`),
        expected: `Versión Canónica: v${authoritativeVersion}`
    },
    {
        name: 'terms.html (Root)',
        filePath: 'terms.html',
        check: (c) => c.includes(`TERMS & EULA v${authoritativeVersion}`),
        expected: `TERMS & EULA v${authoritativeVersion}`
    },
    {
        name: 'privacy.html (Root)',
        filePath: 'privacy.html',
        check: (c) => c.includes(`PRIVACY POLICY v${authoritativeVersion}`),
        expected: `PRIVACY POLICY v${authoritativeVersion}`
    },
    {
        name: 'credits.html (Root)',
        filePath: 'credits.html',
        check: (c) => c.includes(`HALL OF FAME v${authoritativeVersion}`),
        expected: `HALL OF FAME v${authoritativeVersion}`
    }
];

filesToCheck.forEach(item => {
    const p = path.join(ROOT_DIR, item.filePath);
    if (!fs.existsSync(p)) {
        console.error(`  ❌ [MISSING] Archivo no encontrado: ${item.name}`);
        hasError = true;
        return;
    }
    const content = fs.readFileSync(p, 'utf8');
    if (item.check(content)) {
        console.log(`  ✅ [PARIDAD OK] ${item.name}`);
    } else {
        console.error(`  ❌ [DESFASADO] ${item.name} no coincide con v${authoritativeVersion} (Esperado: ${item.expected})`);
        hasError = true;
    }
});

// ── PASO 3.1: Verificación de Paridad Bit-a-Bit de Archivos Satélites Web (Ecosistema 3 Destinos)
console.log("\n🌐 3.1. Verificando paridad bit-a-bit del ecosistema web de 3 destinos (Root vs public/ vs node/src/web/)...");

const satelliteTriplets = [
    { name: 'terms.html', root: 'terms.html', satellites: ['client/app/public/terms.html', 'node/src/web/terms.html'] },
    { name: 'privacy.html', root: 'privacy.html', satellites: ['client/app/public/privacy.html', 'node/src/web/privacy.html'] },
    { name: 'credits.html', root: 'credits.html', satellites: ['client/app/public/credits.html', 'node/src/web/credits.html'] },
    { name: 'economy.html', root: 'economy.html', satellites: ['client/app/public/economy.html', 'node/src/web/economy.html'] }
];

satelliteTriplets.forEach(triplet => {
    const rootPath = path.join(ROOT_DIR, triplet.root);
    if (!fs.existsSync(rootPath)) {
        console.error(`  ❌ [MISSING ROOT] ${triplet.root} no existe.`);
        hasError = true;
        return;
    }
    const rootContent = fs.readFileSync(rootPath, 'utf8');

    triplet.satellites.forEach(satRel => {
        const satPath = path.join(ROOT_DIR, satRel);
        if (!fs.existsSync(satPath)) {
            console.error(`  ❌ [MISSING SATELLITE] Archivo satélite no encontrado: ${satRel}`);
            hasError = true;
            return;
        }
        const satContent = fs.readFileSync(satPath, 'utf8');
        if (rootContent === satContent) {
            console.log(`  ✅ [PARIDAD 100%] ${triplet.name} === ${satRel}`);
        } else {
            console.error(`  ❌ [DISCREPANCIA SATÉLITE] ${satRel} difiere del archivo canónico raíz ${triplet.root} (${satContent.length} bytes vs ${rootContent.length} bytes)`);
            hasError = true;
        }
    });
});

// ── PASO 4: Verificación de Integridad del Workspace de Cargo & Crate Names ─
console.log("\n🦀 4. Verificando integridad de nombres y grafo en Cargo Workspace...");

// 4.1 Coherencia de nombre en blockchain/Cargo.toml
const blockchainTomlPath = path.join(ROOT_DIR, 'blockchain', 'Cargo.toml');
if (fs.existsSync(blockchainTomlPath)) {
    const bToml = fs.readFileSync(blockchainTomlPath, 'utf8');
    if (!bToml.includes('name = "red-blockchain"')) {
        console.error("  ❌ [ERROR DE NOMBRADO] blockchain/Cargo.toml DEBE tener `name = \"red-blockchain\"` para coincidir con dependientes.");
        hasError = true;
    } else {
        console.log("  ✅ blockchain/Cargo.toml: `name = \"red-blockchain\"` verificado.");
    }
}

// 4.2 Verificación de referencias de dependencia en core, node y red_mobile
const dependees = [
    { name: 'core/Cargo.toml', path: path.join(ROOT_DIR, 'core', 'Cargo.toml') },
    { name: 'node/Cargo.toml', path: path.join(ROOT_DIR, 'node', 'Cargo.toml') },
    { name: 'red_mobile/Cargo.toml', path: path.join(ROOT_DIR, 'red_mobile', 'Cargo.toml') },
];

dependees.forEach(dep => {
    if (fs.existsSync(dep.path)) {
        const depContent = fs.readFileSync(dep.path, 'utf8');
        if (!depContent.includes('red-blockchain = { path = "../blockchain" }') &&
            !depContent.includes('red-blockchain = { path = "../blockchain", package = "red_blockchain" }')) {
            console.error(`  ❌ [ERROR DE DEPENDENCIA] ${dep.name} no tiene referencia válida a red-blockchain.`);
            hasError = true;
        } else {
            console.log(`  ✅ ${dep.name}: dependencia red-blockchain alineada.`);
        }
    }
});

// 4.3 Verificación de Cargo.lock si existe
const cargoLockPath = path.join(ROOT_DIR, 'Cargo.lock');
if (fs.existsSync(cargoLockPath)) {
    const lockContent = fs.readFileSync(cargoLockPath, 'utf8');
    const localCrates = ['red-blockchain', 'red_core', 'red_mobile', 'red_node'];
    localCrates.forEach(crateName => {
        const crateRegex = new RegExp(`name = "${crateName}"[\\r\\n]+version = "([^"]+)"`);
        const lockMatch = lockContent.match(crateRegex);
        if (lockMatch) {
            if (lockMatch[1] === authoritativeVersion) {
                console.log(`  ✅ Cargo.lock [${crateName}]: v${lockMatch[1]} sincronizado.`);
            } else {
                console.error(`  ❌ [LOCKFILE DESFASADO] Cargo.lock [${crateName}] tiene v${lockMatch[1]} (Esperado: v${authoritativeVersion})`);
                hasError = true;
            }
        }
    });
}

// ── PASO 5: Higiene de Dependencias Gradle (Eliminación de jcenter obsoleto) ─
console.log("\n📦 5. Verificando higiene de plugins Android en node_modules...");
const barcodeGradlePath = path.join(CLIENT_APP, 'node_modules', '@capacitor-community', 'barcode-scanner', 'android', 'build.gradle');
if (fs.existsSync(barcodeGradlePath)) {
    let bgContent = fs.readFileSync(barcodeGradlePath, 'utf8');
    if (bgContent.includes('jcenter()')) {
        bgContent = bgContent.replace(/jcenter\(\)/g, 'mavenCentral()');
        fs.writeFileSync(barcodeGradlePath, bgContent, 'utf8');
        console.log("  🛠️ [AUTO-CORREGIDO] @capacitor-community/barcode-scanner: 'jcenter()' sustituido por 'mavenCentral()'.");
    } else {
        console.log("  ✅ @capacitor-community/barcode-scanner libre de jcenter().");
    }
}

// ── PASO 6: Higiene de Ediciones (Pública vs Overlay Corporativo) ─────────────
console.log("\n🛡️ 6. Verificando aislamiento de edición pública y stub corporate/...");
const corporateIndexPath = path.join(CLIENT_APP, 'src', 'lib', 'miniapp', 'corporate', 'index.ts');
if (!fs.existsSync(corporateIndexPath)) {
    const { execFileSync } = require('child_process');
    execFileSync(process.execPath, [path.join(CLIENT_APP, 'scripts', 'prepare_edition.js'), '--edition=public'], { stdio: 'inherit' });
}
const localCfgPath = path.join(ROOT_DIR, '.release-integrity.local.json');
const privatePatterns = fs.existsSync(localCfgPath)
    ? (JSON.parse(fs.readFileSync(localCfgPath, 'utf8')).privatePatterns || []).map(p => String(p).toLowerCase())
    : [];
const builtinDir = path.join(CLIENT_APP, 'src', 'lib', 'miniapp', 'builtin');
if (fs.existsSync(builtinDir)) {
    for (const file of fs.readdirSync(builtinDir)) {
        const content = fs.readFileSync(path.join(builtinDir, file), 'utf8').toLowerCase();
        if (privatePatterns.some(p => content.includes(p)) || /\bcom\.[a-z0-9_]+\.vs\b/i.test(content)) {
            console.error(`  ❌ [FUGA CORPORATIVA] ${file} dentro de builtin/ contiene namespace o marca privada.`);
            hasError = true;
        }
    }
}
try {
    const { execSync } = require('child_process');
    const trackedCorp = execSync('git ls-files client/app/src/lib/miniapp/corporate', { cwd: ROOT_DIR, encoding: 'utf8' }).trim();
    if (trackedCorp) {
        console.error(`  ❌ [FUGA GIT] Archivos en corporate/ rastreados por Git:\n${trackedCorp}`);
        hasError = true;
    } else {
        console.log("  ✅ corporate/ excluido de Git y builtin/ libre de código corporativo.");
    }
} catch (_e) {}

// ── RESULTADO FINAL ──────────────────────────────────────────────────────────
console.log(`\n${"=".repeat(70)}`);
if (hasError) {
    console.error("❌ FALLO EN LA VALIDACIÓN PRE-FLIGHT. Corrige los problemas o ejecuta:");
    console.error(`   node scripts/bump_version.js ${authoritativeVersion}`);
    console.log(`${"=".repeat(70)}\n`);
    process.exit(1);
} else {
    console.log("✅ SISTEMA 100% HIGIÉNICO Y SINCRONIZADO — LISTO PARA COMPILACIÓN.");
    console.log(`${"=".repeat(70)}\n`);
    process.exit(0);
}

#!/usr/bin/env node
/**
 * bump_version.js — Script Atómico Unificado de Gobernanza de Versiones RED
 * 
 * Sincroniza atómicamente el número de versión y versionCode en todos los archivos
 * del repositorio para garantizar 100% de paridad SSOT (Single Source of Truth).
 * 
 * Uso:
 *   node scripts/bump_version.js <version> [release_name]
 *   Ejemplo: node scripts/bump_version.js 66.0.0 "Sovereign App Store & Hyper-Browser Edition"
 */

const fs = require('fs');
const path = require('path');

const ROOT_DIR = path.resolve(__dirname, '..');

// Obtener versión objetivo de los argumentos (--set X.Y.Z o posicional) o de client/app/src/lib/version.ts
let targetVersion = null;
let releaseName = "Bio-Neuromorphic Connectome OS";
const rawArgs = process.argv.slice(2);
for (let i = 0; i < rawArgs.length; i++) {
    const a = String(rawArgs[i] || '').replace(/^["'\\]+|["'\\]+$/g, '').trim();
    if (a === '--set' && rawArgs[i + 1]) {
        targetVersion = String(rawArgs[++i]).replace(/^["'\\]+|["'\\]+$/g, '').trim();
    } else if (!a.startsWith('--')) {
        if (!targetVersion) targetVersion = a;
        else releaseName = a;
    }
}

if (!targetVersion) {
    // Si no se especifica, leer de version.ts
    const versionTsPath = path.join(ROOT_DIR, 'client/app/src/lib/version.ts');
    if (fs.existsSync(versionTsPath)) {
        const content = fs.readFileSync(versionTsPath, 'utf8');
        const match = content.match(/RED_VERSION\s*=\s*["']([^"']+)["']/);
        if (match) {
            targetVersion = match[1];
        }
    }
}

if (!targetVersion || !/^\d+\.\d+\.\d+$/.test(targetVersion)) {
    console.error("❌ Error: Debes especificar una versión válida en formato SemVer (ej. 66.0.0)");
    console.error("   Uso: node scripts/bump_version.js [--set] <X.Y.Z> [release_name]");
    process.exit(1);
}

const [majorStr, minorStr, patchStr] = targetVersion.split('.');
const major = parseInt(majorStr, 10);
const minor = parseInt(minorStr, 10);
const patch = parseInt(patchStr, 10);
// Monotonic collision-free scheme (> 126602 for 126.6.2 -> 1260602, safe for minor/patch up to 99)
const versionCode = major * 10000 + minor * 100 + patch;
const today = new Date().toISOString().split('T')[0];
const cacheName = `red-vault-cache-v${major}`;

console.log(`\n${"=".repeat(70)}`);
console.log(`🛡️  RED VERSION GOVERNANCE — ACTUALIZACIÓN ATÓMICA DE VERSIÓN`);
console.log(`${"=".repeat(70)}`);
console.log(`🎯 Versión Objetivo:  ${targetVersion}`);
console.log(`🔢 Version Code:      ${versionCode}`);
console.log(`📦 Cache Name (SW):   ${cacheName}`);
console.log(`📅 Fecha de Build:    ${today}`);
console.log(`🏷️  Release Tag:       v${targetVersion}\n`);

const results = [];

function updateFile(filePath, updaterFn, description) {
    const fullPath = path.join(ROOT_DIR, filePath);
    if (!fs.existsSync(fullPath)) {
        results.push({ file: filePath, status: 'SKIP (No encontrado)', success: false });
        return;
    }

    try {
        const originalContent = fs.readFileSync(fullPath, 'utf8');
        const updatedContent = updaterFn(originalContent);
        if (originalContent !== updatedContent) {
            fs.writeFileSync(fullPath, updatedContent, 'utf8');
            results.push({ file: filePath, status: 'UPDATED', success: true, description });
        } else {
            results.push({ file: filePath, status: 'PARITY (Sin cambios necesarios)', success: true, description });
        }
    } catch (err) {
        results.push({ file: filePath, status: `ERROR: ${err.message}`, success: false });
    }
}

// 1. client/app/src/lib/version.ts
updateFile('client/app/src/lib/version.ts', (originalContent) => {
    const shaMatch = originalContent && originalContent.match(/RED_APK_SHA256\s*=\s*["']([^"']+)["']/);
    const existingSha = shaMatch ? shaMatch[1] : "7B460682D459BE02A5092A2C68DF94A70809C0FBE0BFDFBAA6ED83A1E93541BD";
    return `/**
 * RED Sovereign Mesh — Single Source of Truth for System Version
 * Version: ${targetVersion} RED Sovereign Mesh — ${releaseName}
 */

export const RED_VERSION = "${targetVersion}";
export const RED_VERSION_MAJOR = ${major};
export const RED_VERSION_MINOR = ${minor};
export const RED_VERSION_PATCH = ${patch};
export const RED_VERSION_CODE = ${versionCode};
export const RED_BUILD_CODE = ${versionCode};
export const RED_VERSION_NAME = "RED v${targetVersion} Sovereign Mesh — ${releaseName}";
export const RED_BUILD_DATE = "${today}";
export const RED_PROTOCOL_VERSION = "RED/${major}.${minor}-NOISE-PQC";
export const RED_RELEASE_CHANNEL = "stable-p2p";
export const RED_APK_NAME = "red-latest.apk";
export const RED_APK_CANONICAL = "red-latest.apk";
export const RED_APK_SHA256 = "${existingSha}";
`;
}, 'Constantes TypeScript');

// 2. client/app/package.json
updateFile('client/app/package.json', (content) => {
    const pkg = JSON.parse(content);
    pkg.version = targetVersion;
    return JSON.stringify(pkg, null, 2) + '\n';
}, 'NPM Package Manifest');

// 3. client/app/package-lock.json
updateFile('client/app/package-lock.json', (content) => {
    try {
        const lock = JSON.parse(content);
        lock.version = targetVersion;
        if (lock.packages && lock.packages['']) {
            lock.packages[''].version = targetVersion;
        }
        return JSON.stringify(lock, null, 2) + '\n';
    } catch {
        return content;
    }
}, 'NPM Lockfile');

// 3.1 signaling/package.json
updateFile('signaling/package.json', (content) => {
    try {
        const pkg = JSON.parse(content);
        pkg.version = targetVersion;
        return JSON.stringify(pkg, null, 2) + '\n';
    } catch {
        return content;
    }
}, 'Signaling Server Package Manifest');

// 4. client/app/android/app/build.gradle
updateFile('client/app/android/app/build.gradle', (content) => {
    let updated = content.replace(/versionCode\s+\d+/, `versionCode ${versionCode}`);
    updated = updated.replace(/versionName\s+["'][^"']+["']/, `versionName "${targetVersion}"`);
    return updated;
}, 'Android Gradle Build');

// 5. Root sw.js
updateFile('sw.js', (content) => {
    let updated = content.replace(/\/\/ RED Service Worker v\d+\.\d+\.\d+/, `// RED Service Worker v${targetVersion}`);
    updated = updated.replace(/const CACHE_NAME = ['"]red-vault-cache-v\d+['"];/, `const CACHE_NAME = '${cacheName}';`);
    return updated;
}, 'Service Worker Root PWA');

// 6. client/app/public/sw.js
updateFile('client/app/public/sw.js', (content) => {
    let updated = content.replace(/\/\/ RED Service Worker v\d+\.\d+\.\d+/, `// RED Service Worker v${targetVersion}`);
    updated = updated.replace(/const CACHE_NAME = ['"]red-vault-cache-v\d+['"];/, `const CACHE_NAME = '${cacheName}';`);
    return updated;
}, 'Service Worker Public PWA');

// 7. Root Workspace Cargo.toml
updateFile('Cargo.toml', (content) => {
    return content.replace(/\[workspace\.package\][\s\S]*?version\s*=\s*"[^"]+"/, (match) => {
        return match.replace(/version\s*=\s*"[^"]+"/, `version = "${targetVersion}"`);
    });
}, 'Rust Workspace Root');

// 8. core/Cargo.toml
updateFile('core/Cargo.toml', (content) => {
    return content.replace(/^version\s*=\s*"[^"]+"/m, `version = "${targetVersion}"`);
}, 'Rust red_core Crate');

// 9. red_mobile/Cargo.toml
updateFile('red_mobile/Cargo.toml', (content) => {
    return content.replace(/^version\s*=\s*"[^"]+"/m, `version = "${targetVersion}"`);
}, 'Rust red_mobile JNI Crate');

// 10. node/Cargo.toml
updateFile('node/Cargo.toml', (content) => {
    return content.replace(/^version\s*=\s*"[^"]+"/m, `version = "${targetVersion}"`);
}, 'Rust red-node CLI Crate');

// 11. blockchain/Cargo.toml
updateFile('blockchain/Cargo.toml', (content) => {
    return content.replace(/^version\s*=\s*"[^"]+"/m, `version = "${targetVersion}"`);
}, 'Rust red_blockchain Crate');

// 12. client/Cargo.toml
updateFile('client/Cargo.toml', (content) => {
    return content.replace(/^version\s*=\s*"[^"]+"/m, `version = "${targetVersion}"`);
}, 'Rust client Crate');

// 12.1 Cargo.lock (Workspace Packages Synchronization)
updateFile('Cargo.lock', (content) => {
    const localCrates = ['red-blockchain', 'red_core', 'red_mobile', 'red_node'];
    let updated = content;
    localCrates.forEach(crateName => {
        const crateRegex = new RegExp(`(name = "${crateName}"[\\r\\n]+version = ")[^"]+(")`);
        updated = updated.replace(crateRegex, `$1${targetVersion}$2`);
    });
    return updated;
}, 'Rust Workspace Cargo.lock');

// 13. README.md
updateFile('README.md', (content) => {
    let updated = content.replace(/# 🛡️ RED — Sovereign Mesh OS v\d+\.\d+\.\d+/, `# 🛡️ RED — Sovereign Mesh OS v${targetVersion}`);
    updated = updated.replace(/badge\/Descargar_APK_v\d+\.\d+\.\d+-/g, `badge/Descargar_APK_v${targetVersion}-`);
    updated = updated.replace(/\/releases\/tag\/v\d+\.\d+\.\d+/g, `/releases/tag/v${targetVersion}`);
    updated = updated.replace(/RED v\d+\.\d+\.\d+/g, `RED v${targetVersion}`);
    return updated;
}, 'README Documentación Principal');

// 14. GOVERNANCE.md
updateFile('GOVERNANCE.md', (content) => {
    return content.replace(/# 🤖 RULESET AUTÓMATA RED v\d+\.\d+\.\d+/, `# 🤖 RULESET AUTÓMATA RED v${targetVersion}`);
}, 'Reglas de Gobernanza');

// 15. .agents/rules/governance.md
updateFile('.agents/rules/governance.md', (content) => {
    return content.replace(/# GOBERNANZA AUTOMÁTICA Y ESTÁNDARES RED v\d+\.\d+\.\d+/, `# GOBERNANZA AUTOMÁTICA Y ESTÁNDARES RED v${targetVersion}`);
}, 'Reglas de Gobernanza Local Agent');

// 16. USER_MANUAL.md
updateFile('USER_MANUAL.md', (content) => {
    return content.replace(/# 📘 Manual Operativo del Usuario — RED v\d+\.\d+\.\d+/, `# 📘 Manual Operativo del Usuario — RED v${targetVersion}`);
}, 'Manual Operativo de Usuario');

// 17. ARCHITECTURE.md
updateFile('ARCHITECTURE.md', (content) => {
    return content.replace(/# 🏛️ RED OS v\d+\.\d+\.\d+/, `# 🏛️ RED OS v${targetVersion}`);
}, 'Arquitectura Técnica');

// 18. ADMIN_MANUAL.md
updateFile('ADMIN_MANUAL.md', (content) => {
    let updated = content.replace(/# 🔴 RED - Manual del Administrador \(Node Ops v\d+\.\d+\.\d+\)/, `# 🔴 RED - Manual del Administrador (Node Ops v${targetVersion})`);
    updated = updated.replace(/RED v\d+\.\d+\.\d+/g, `RED v${targetVersion}`);
    updated = updated.replace(/v\d+\.\d+\.\d+:/g, `v${targetVersion}:`);
    return updated;
}, 'Manual de Administrador');

// 19. .env.example
updateFile('.env.example', (content) => {
    return content.replace(/NEXT_PUBLIC_APP_VERSION=\d+\.\d+\.\d+/, `NEXT_PUBLIC_APP_VERSION=${targetVersion}`);
}, 'Plantilla de Entorno');

// 20. scripts/sync_release_apk.js
updateFile('scripts/sync_release_apk.js', (content) => {
    return content.replace(/'\d+\.\d+\.\d+'/, `'${targetVersion}'`);
}, 'Script de Sincronización APK');

// 20b. .agents/skills/mesh-tactical-orchestration/SKILL.md
updateFile('.agents/skills/mesh-tactical-orchestration/SKILL.md', (content) => {
    return content.replace(/RED v\d+\.\d+\.\d+(?=\.)/, `RED v${targetVersion}`);
}, 'Skill Mesh Tactical Orchestration');

// 21. client/app/android/app/src/main/java/f/red/app/RedProxyServer.java
updateFile('client/app/android/app/src/main/java/f/red/app/RedProxyServer.java', (content) => {
    let updated = content.replace(/RedProxyServer — Servidor Proxy Local Soberano en Android \(v\d+\.\d+\.\d+\)/, `RedProxyServer — Servidor Proxy Local Soberano en Android (v${targetVersion})`);
    updated = updated.replace(/X-RED-ZeroRating-Tunnel: v\d+\.\d+\.\d+/, `X-RED-ZeroRating-Tunnel: v${targetVersion}`);
    return updated;
}, 'RedProxyServer Java Header');

// 22. client/app/scripts/test-cyber-tunnel-real-egress.js
updateFile('client/app/scripts/test-cyber-tunnel-real-egress.js', (content) => {
    let updated = content.replace(/RED v\d+\.\d+\.\d+ — Test Suite/g, `RED v${targetVersion} — Test Suite`);
    updated = updated.replace(/SUITE: REAL EGRESS & ZERO-BALANCE CELLULAR TUNNEL ARCHITECTURE \(v\d+\.\d+\.\d+\)/g, `SUITE: REAL EGRESS & ZERO-BALANCE CELLULAR TUNNEL ARCHITECTURE (v${targetVersion})`);
    updated = updated.replace(/X-RED-ZeroRating-Tunnel: v\d+\.\d+\.\d+/g, `X-RED-ZeroRating-Tunnel: v${targetVersion}`);
    return updated;
}, 'Test Suite CyberTunnel Egress');

// 23. client/app/src/lib/legal/LegalAgreementManager.ts
updateFile('client/app/src/lib/legal/LegalAgreementManager.ts', (content) => {
    return content.replace(/export const CURRENT_LEGAL_VERSION = ["'][^"']+["'];/, `export const CURRENT_LEGAL_VERSION = "${targetVersion}";`);
}, 'LegalAgreementManager SSOT');

// 24. DISCLAIMER.md
updateFile('DISCLAIMER.md', (content) => {
    let updated = content.replace(/\*Versión Canónica: v\d+\.\d+\.\d+/, `*Versión Canónica: v${targetVersion}`);
    updated = updated.replace(/Documento Canónico v\d+\.\d+\.\d+\./, `Documento Canónico v${targetVersion}.`);
    return updated;
}, 'DISCLAIMER.md Descargo Legal Canónico');

// 25. CREDITS.md
updateFile('CREDITS.md', (content) => {
    let updated = content.replace(/\*Versión Canónica: v\d+\.\d+\.\d+/, `*Versión Canónica: v${targetVersion}`);
    updated = updated.replace(/Documento Canónico v\d+\.\d+\.\d+\./, `Documento Canónico v${targetVersion}.`);
    return updated;
}, 'CREDITS.md Salón de la Fama Canónico');

// 26. terms.html (Root)
updateFile('terms.html', (content) => {
    return content.replace(/TERMS & EULA v\d+\.\d+\.\d+/, `TERMS & EULA v${targetVersion}`);
}, 'terms.html Términos Canónicos Web');

// 27. privacy.html (Root)
updateFile('privacy.html', (content) => {
    let updated = content.replace(/PRIVACY POLICY v\d+\.\d+\.\d+/, `PRIVACY POLICY v${targetVersion}`);
    updated = updated.replace(/v\d+\.\d+\.\d+/g, `v${targetVersion}`);
    return updated;
}, 'privacy.html Privacidad Canónica Web');

// 28. credits.html (Root)
updateFile('credits.html', (content) => {
    return content.replace(/HALL OF FAME v\d+\.\d+\.\d+/, `HALL OF FAME v${targetVersion}`);
}, 'credits.html Salón de la Fama Canónico Web');

// 28.1. economy.html (Root)
updateFile('economy.html', (content) => {
    return content.replace(/RED v\d+\.\d+\.\d+/g, `RED v${targetVersion}`);
}, 'economy.html Economía Soberana Canónico Web');

// 29. Sincronización Satélite Automática de Archivos Legales (Next.js public/ y Rust node/src/web/)
const satelliteSyncTargets = [
    { src: 'terms.html', dests: ['client/app/public/terms.html', 'node/src/web/terms.html'] },
    { src: 'privacy.html', dests: ['client/app/public/privacy.html', 'node/src/web/privacy.html'] },
    { src: 'credits.html', dests: ['client/app/public/credits.html', 'node/src/web/credits.html'] },
    { src: 'economy.html', dests: ['client/app/public/economy.html', 'node/src/web/economy.html'] },
];

satelliteSyncTargets.forEach(({ src, dests }) => {
    const srcPath = path.join(ROOT_DIR, src);
    if (!fs.existsSync(srcPath)) return;
    const content = fs.readFileSync(srcPath, 'utf8');
    dests.forEach(dest => {
        updateFile(dest, () => content, `Sincronización Satélite ${src} → ${dest}`);
    });
});

// Imprimir Reporte de Resultados
console.log("📋 REPORTE DE ACTUALIZACIÓN DE ARCHIVOS:");
let hasErrors = false;
results.forEach(res => {
    const icon = res.success ? (res.status === 'UPDATED' ? '✅' : '🔹') : '❌';
    console.log(`  ${icon} [${res.status}] ${res.file} ${res.description ? '(' + res.description + ')' : ''}`);
    if (!res.success) hasErrors = true;
});

if (hasErrors) {
    console.error("\n❌ Se produjeron errores durante la actualización de versión.");
    process.exit(1);
} else {
    console.log(`\n✨ Gobernanza de versión v${targetVersion} aplicada exitosamente en ${results.length} archivos.`);
}

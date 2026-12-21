#!/usr/bin/env node
/**
 * RED Sovereign Mesh — SemVer Synchronizer (SSOT: client/app/src/lib/version.ts)
 * Usage:
 *   node scripts/bump_version.js --check
 *   node scripts/bump_version.js --set 126.2.0
 */
const fs = require('fs');
const path = require('path');

const CLIENT_APP = path.resolve(__dirname, '..');
const REPO_ROOT = path.resolve(CLIENT_APP, '..', '..');
const VERSION_TS = path.join(CLIENT_APP, 'src', 'lib', 'version.ts');
const SEMVER_RE = /^(\d+)\.(\d+)\.(\d+)$/;

function readCanonicalVersion() {
    const src = fs.readFileSync(VERSION_TS, 'utf8');
    const m = src.match(/RED_VERSION\s*=\s*["']([^"']+)["']/);
    if (!m || !SEMVER_RE.test(m[1])) {
        throw new Error(`Invalid RED_VERSION in ${VERSION_TS}`);
    }
    return m[1];
}

function computeVersionCode(ver) {
    const [maj, min, pat] = ver.split('.').map(Number);
    return maj * 10000 + min * 100 + pat;
}

function syncVersion(ver, write) {
    const [maj, min, pat] = ver.split('.').map(Number);
    const code = computeVersionCode(ver);
    const shortProto = `${maj}.${min}`;
    const mismatches = [];

    const checkAndWrite = (relPath, replacers) => {
        const fp = path.join(REPO_ROOT, relPath);
        if (!fs.existsSync(fp)) return;
        let txt = fs.readFileSync(fp, 'utf8');
        let changed = false;
        for (const [rx, replacement] of replacers) {
            const next = txt.replace(rx, replacement);
            if (next !== txt) {
                if (write) {
                    txt = next;
                    changed = true;
                } else {
                    mismatches.push(`${relPath} (${rx})`);
                }
            }
        }
        if (write && changed) {
            fs.writeFileSync(fp, txt, 'utf8');
            console.log(`[UPDATED] ${relPath} -> ${ver}`);
        }
    };

    checkAndWrite('client/app/src/lib/version.ts', [
        [/(RED_VERSION\s*=\s*["'])\d+\.\d+\.\d+(["'])/g, `$1${ver}$2`],
        [/(RED_VERSION_MAJOR\s*=\s*)\d+/g, `$1${maj}`],
        [/(RED_VERSION_MINOR\s*=\s*)\d+/g, `$1${min}`],
        [/(RED_VERSION_PATCH\s*=\s*)\d+/g, `$1${pat}`],
        [/(RED_VERSION_CODE\s*=\s*)\d+/g, `$1${code}`],
        [/(RED_BUILD_CODE\s*=\s*)\d+/g, `$1${code}`],
        [/(RED v)\d+\.\d+\.\d+/g, `$1${ver}`],
        [/(RED\/)\d+\.\d+(-NOISE-PQC)/g, `$1${shortProto}$2`],
    ]);

    for (const cargoRel of ['Cargo.toml', 'core/Cargo.toml', 'node/Cargo.toml', 'blockchain/Cargo.toml', 'red_mobile/Cargo.toml', 'client/Cargo.toml']) {
        checkAndWrite(cargoRel, [
            [/^(version\s*=\s*["'])\d+\.\d+\.\d+(["'])/m, `$1${ver}$2`],
        ]);
    }

    for (const pkgRel of ['client/app/package.json', 'signaling/package.json']) {
        const pkgPath = path.join(REPO_ROOT, pkgRel);
        if (!fs.existsSync(pkgPath)) continue;
        const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
        if (pkg.version !== ver) {
            if (write) {
                pkg.version = ver;
                fs.writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\n', 'utf8');
                console.log(`[UPDATED] ${pkgRel} -> ${ver}`);
            } else {
                mismatches.push(`${pkgRel}: ${pkg.version} != ${ver}`);
            }
        }
    }

    // client/app/package-lock.json root version
    const lockPath = path.join(CLIENT_APP, 'package-lock.json');
    if (fs.existsSync(lockPath)) {
        const lockObj = JSON.parse(fs.readFileSync(lockPath, 'utf8'));
        let lockChanged = false;
        if (lockObj.version !== ver) { lockObj.version = ver; lockChanged = true; }
        if (lockObj.packages && lockObj.packages[''] && lockObj.packages[''].version !== ver) {
            lockObj.packages[''].version = ver;
            lockChanged = true;
        }
        if (lockChanged) {
            if (write) {
                fs.writeFileSync(lockPath, JSON.stringify(lockObj, null, 2) + '\n', 'utf8');
                console.log(`[UPDATED] client/app/package-lock.json -> ${ver}`);
            } else {
                mismatches.push(`client/app/package-lock.json != ${ver}`);
            }
        }
    }

    checkAndWrite('client/app/android/app/build.gradle', [
        [/(versionCode\s+)\d+/g, `$1${code}`],
        [/(versionName\s+["'])\d+\.\d+\.\d+(["'])/g, `$1${ver}$2`],
    ]);

    checkAndWrite('client/app/android/app/src/main/java/f/red/app/RedProxyServer.java', [
        [/(RED-Sovereign-Proxy\/)\d+\.\d+\.\d+/g, `$1${ver}`],
        [/(X-RED-ZeroRating-Tunnel:\s*v?)\d+\.\d+\.\d+/g, `$1${ver}`],
    ]);

    checkAndWrite('client/app/scripts/test-cyber-tunnel-real-egress.js', [
        [/v\d+\.\d+\.\d+/g, `v${ver}`],
    ]);

    checkAndWrite('client/app/src/lib/legal/LegalAgreementManager.ts', [
        [/(CURRENT_LEGAL_VERSION\s*=\s*["'])\d+\.\d+\.\d+(["'])/g, `$1${ver}$2`],
        [/(v)\d+\.\d+\.\d+/g, `$1${ver}`],
    ]);

    for (const mdRel of ['DISCLAIMER.md', 'CREDITS.md']) {
        checkAndWrite(mdRel, [
            [/(v)\d+\.\d+\.\d+/g, `$1${ver}`],
        ]);
    }

    // 3-destination HTML web parity: root, client/app/public, node/src/web
    for (const htmlName of ['terms.html', 'privacy.html', 'credits.html', 'economy.html']) {
        const rootHtml = path.join(REPO_ROOT, htmlName);
        if (fs.existsSync(rootHtml)) {
            checkAndWrite(htmlName, [[/(v)\d+\.\d+\.\d+/g, `$1${ver}`]]);
            if (write) {
                const body = fs.readFileSync(rootHtml, 'utf8');
                for (const mirrorDir of ['client/app/public', 'node/src/web']) {
                    const dest = path.join(REPO_ROOT, mirrorDir, htmlName);
                    if (fs.existsSync(dest)) {
                        fs.writeFileSync(dest, body, 'utf8');
                    }
                }
            }
        }
    }

    return mismatches;
}

const args = process.argv.slice(2);
if (args[0] === '--check') {
    const ver = readCanonicalVersion();
    const errs = syncVersion(ver, false);
    if (errs.length) {
        console.error(`[ERROR] SemVer mismatch against ${ver}:`, errs);
        process.exit(1);
    }
    console.log(`[OK] PROYECTO RED SemVer synchronized at ${ver}.`);
} else if (args[0] === '--set' && args[1] && SEMVER_RE.test(args[1])) {
    syncVersion(args[1], true);
    console.log(`[OK] PROYECTO RED bumped to ${args[1]}.`);
} else {
    console.error('Usage: node scripts/bump_version.js --check | --set X.Y.Z');
    process.exit(2);
}

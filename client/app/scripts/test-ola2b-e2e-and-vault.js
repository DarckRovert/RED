/**
 * test-ola2b-e2e-and-vault.js — Suite Ola 2B: VSE1 (X25519+AES-256-GCM),
 * DeviceKeyVault (REDENC1), bóveda media/storage/outbox y hardening Android.
 */
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const Module = require('module');
const ts = require('typescript');

const CLIENT_APP = path.resolve(__dirname, '..');
const SRC_LIB = path.join(CLIENT_APP, 'src', 'lib');

function loadTsModule(tsFilePath, cache = new Map()) {
    const abs = path.resolve(tsFilePath);
    if (cache.has(abs)) return cache.get(abs).exports;

    const mod = new Module(abs, module);
    mod.filename = abs;
    mod.paths = Module._nodeModulePaths(path.dirname(abs));
    cache.set(abs, mod);

    const raw = fs.readFileSync(abs, 'utf-8');
    const out = ts.transpileModule(raw, {
        compilerOptions: {
            module: ts.ModuleKind.CommonJS,
            target: ts.ScriptTarget.ES2022,
            esModuleInterop: true,
        },
        fileName: abs,
    });

    const localRequire = (req) => {
        if (req.startsWith('.')) {
            const candidate = path.resolve(path.dirname(abs), req);
            for (const ext of ['.ts', '.tsx', '.js']) {
                if (fs.existsSync(candidate + ext)) {
                    return loadTsModule(candidate + ext, cache);
                }
            }
        }
        return require(req);
    };

    const fn = new Function('exports', 'require', 'module', '__filename', '__dirname', out.outputText);
    fn(mod.exports, localRequire, mod, abs, path.dirname(abs));
    return mod.exports;
}

async function main() {
    let passed = 0;
    let failed = 0;

    async function check(name, fn) {
        try {
            await fn();
            console.log(`  ✅ [PASS] ${name}`);
            passed++;
        } catch (err) {
            console.error(`  ❌ [FAIL] ${name}: ${err && err.stack ? err.stack : err}`);
            failed++;
        }
    }

    const modCache = new Map();
    const { DeviceKeyVault } = loadTsModule(path.join(SRC_LIB, 'crypto', 'deviceKeyVault.ts'), modCache);
    const bridgeE2e = loadTsModule(path.join(SRC_LIB, 'crypto', 'bridgeE2e.ts'), modCache);

    await check('DeviceKeyVault cifra con REDENC1 y valida AAD', async () => {
        const plain = 'registro-confidencial-inventario-2026';
        const sealed = await DeviceKeyVault.encryptText(plain, 'storage:test_key');
        assert(DeviceKeyVault.isEncryptedValue(sealed), 'Debe tener prefijo REDENC1:');
        assert(!sealed.includes(plain), 'Texto plano no debe aparecer en el ciphertext');

        const restored = await DeviceKeyVault.decryptText(sealed, 'storage:test_key');
        assert.strictEqual(restored, plain);

        await assert.rejects(
            () => DeviceKeyVault.decryptText(sealed, 'storage:wrong_key'),
            'AAD incorrecto debe fallar autenticación GCM'
        );
    });

    await check('bridgeE2e VSE1 cifra/descifra y rechaza manipulación o DID distinto', async () => {
        const kpA = bridgeE2e.generateX25519KeyPair();
        const kpB = bridgeE2e.generateX25519KeyPair();
        assert.strictEqual(kpA.publicKeyHex.length, 64);
        assert.strictEqual(kpB.privateKeyHex.length, 64);

        const senderDid = 'did:red:' + '11'.repeat(32);
        const recipientDid = 'did:red:' + '22'.repeat(32);
        const payload = new TextEncoder().encode(JSON.stringify({ op: 'SCAN_RPC', code: 'AF-001' }));

        const container = await bridgeE2e.encryptBridgePayload(payload, kpB.publicKeyHex, senderDid, recipientDid);
        assert(bridgeE2e.isE2eContainer(container), 'Debe producir contenedor VSE1 válido');

        const plainOut = await bridgeE2e.decryptBridgePayload(container, kpB.privateKeyHex, senderDid, recipientDid);
        assert.strictEqual(new TextDecoder().decode(plainOut), new TextDecoder().decode(payload));

        // Manipulación de byte en ciphertext debe fallar GCM tag
        const tampered = new Uint8Array(container);
        tampered[tampered.length - 1] ^= 0xff;
        await assert.rejects(
            () => bridgeE2e.decryptBridgePayload(tampered, kpB.privateKeyHex, senderDid, recipientDid),
            'Manipulación de ciphertext VSE1 debe rechazarse'
        );

        // Sender DID falsificado debe fallar HKDF + AAD
        await assert.rejects(
            () => bridgeE2e.decryptBridgePayload(container, kpB.privateKeyHex, '99'.repeat(32), recipientDid),
            'Sender DID incorrecto debe rechazarse'
        );
    });

    await check('indexedMediaVault, RedSDKBridge y meshRouter aplican cifrado y FLAG_ENCRYPTED honesto', () => {
        const mediaSrc = fs.readFileSync(path.join(SRC_LIB, 'storage', 'indexedMediaVault.ts'), 'utf-8');
        assert(mediaSrc.includes('DeviceKeyVault.encryptText'), 'indexedMediaVault cifra dataUrl con DeviceKeyVault');
        assert(mediaSrc.includes('DeviceKeyVault.decryptText'), 'indexedMediaVault descifra dataUrl con DeviceKeyVault');

        const sdkBridgeSrc = fs.readFileSync(path.join(SRC_LIB, 'miniapp', 'RedSDKBridge.ts'), 'utf-8');
        assert(sdkBridgeSrc.includes('DeviceKeyVault.encryptText'), 'RedSDKBridge cifra storage y outbox');
        assert(sdkBridgeSrc.includes('saveVaultMedia') && sdkBridgeSrc.includes('getVaultMedia'), 'RedSDKBridge expone Media Vault');
        assert(sdkBridgeSrc.includes('encryptBridgePayload') && sdkBridgeSrc.includes('decryptBridgePayload'), 'RedSDKBridge aplica VSE1 en RPC');

        const routerSrc = fs.readFileSync(path.join(SRC_LIB, 'mesh', 'meshRouter.ts'), 'utf-8');
        assert(routerSrc.includes('isE2eContainer(payload) ? 0x01 : 0x00'), 'meshRouter usa FLAG_ENCRYPTED honesto');
    });

    await check('Hardening Android Release & Aislamiento de Edición configurados', () => {
        const mainAct = fs.readFileSync(path.join(CLIENT_APP, 'android/app/src/main/java/f/red/app/MainActivity.java'), 'utf-8');
        assert(mainAct.includes('setWebContentsDebuggingEnabled(BuildConfig.DEBUG)'));
        assert(mainAct.includes('if (BuildConfig.DEBUG)') && mainAct.includes('copyDebugLogsToPublicStorage()'));
        assert(mainAct.includes('"vs".equals(BuildConfig.FLAVOR)') && mainAct.includes('FLAG_SECURE'));

        const netXml = fs.readFileSync(path.join(CLIENT_APP, 'android/app/src/main/res/xml/network_security_config.xml'), 'utf-8');
        assert(netXml.includes('<base-config cleartextTrafficPermitted="false">'));
        assert(!netXml.includes('<certificates src="user"'));

        const gradle = fs.readFileSync(path.join(CLIENT_APP, 'android/app/build.gradle'), 'utf-8');
        assert(gradle.includes('vsRelease') && !gradle.includes('signingConfig signingConfigs.debug'));

        const cat = fs.readFileSync(path.join(SRC_LIB, 'miniapp', 'editionCatalog.ts'), 'utf-8');
        assert(cat.includes("RED_EDITION !== 'vs'"));

        const settings = fs.readFileSync(path.join(SRC_LIB, 'settingsManager.ts'), 'utf-8');
        assert(settings.includes("privacyScreen: RED_EDITION === 'vs'"));
    });

    console.log(`\nResultado Ola 2B JS: ${passed} pasados, ${failed} fallidos`);
    if (failed > 0) process.exit(1);
}

main().catch((err) => {
    console.error(err);
    process.exit(1);
});

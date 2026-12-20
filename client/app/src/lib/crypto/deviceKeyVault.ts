/**
 * deviceKeyVault.ts — Hardware-backed / non-extractable local encryption key vault for RED.
 *
 * Storage hierarchy for the AES-256-GCM vault key:
 *   1. Android / iOS native: Android Keystore / iOS Keychain via `capacitor-secure-storage-plugin`.
 *   2. Web / Desktop browser: Non-extractable `CryptoKey` persisted in dedicated IndexedDB
 *      (`RED_KEYSTORE_FALLBACK_DB`, never plaintext in localStorage).
 *   3. SSR / Node / headless test: Process-local random AES-256-GCM key cached in memory.
 */

import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js';

const NATIVE_KEY_ALIAS = 'red_vault_master_key_v1';
const IDB_NAME = 'RED_KEYSTORE_FALLBACK_DB';
const IDB_STORE = 'keys';
const IDB_KEY_ID = 'master_aes_gcm_v1';
const ENC_PREFIX = 'REDENC1:';

let cachedAesKeyPromise: Promise<CryptoKey> | null = null;
let memoryFallbackKey: CryptoKey | null = null;

function getSubtle(): SubtleCrypto {
    const c = (globalThis as any).crypto;
    if (!c || !c.subtle) {
        throw new Error('WebCrypto SubtleCrypto no disponible en este entorno.');
    }
    return c.subtle;
}

function bytesToBase64(bytes: Uint8Array): string {
    if (typeof Buffer !== 'undefined') {
        return Buffer.from(bytes).toString('base64');
    }
    let bin = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
        bin += String.fromCharCode(...bytes.subarray(i, Math.min(i + chunk, bytes.length)));
    }
    return btoa(bin);
}

function base64ToBytes(b64: string): Uint8Array {
    if (typeof Buffer !== 'undefined') {
        return new Uint8Array(Buffer.from(b64, 'base64'));
    }
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
        out[i] = bin.charCodeAt(i);
    }
    return out;
}

async function importRawAesKey(raw32: Uint8Array): Promise<CryptoKey> {
    return await getSubtle().importKey(
        'raw',
        raw32 as unknown as BufferSource,
        { name: 'AES-GCM', length: 256 },
        false,
        ['encrypt', 'decrypt']
    );
}

async function tryNativeAndroidKeystore(): Promise<{ isNative: boolean; key: CryptoKey | null }> {
    if (typeof window === 'undefined') return { isNative: false, key: null };
    let isNative = false;
    try {
        const { Capacitor } = await import('@capacitor/core');
        isNative = Capacitor.isNativePlatform();
        if (!isNative) return { isNative: false, key: null };
        const { SecureStoragePlugin } = await import('capacitor-secure-storage-plugin');
        try {
            const existing = await SecureStoragePlugin.get({ key: NATIVE_KEY_ALIAS });
            if (existing?.value && /^[0-9a-fA-F]{64}$/.test(existing.value.trim())) {
                return { isNative: true, key: await importRawAesKey(hexToBytes(existing.value.trim())) };
            }
            if (existing?.value) {
                throw new Error('Clave nativa de bóveda presente pero con formato inesperado; abortando para no sobrescribir.');
            }
        } catch (err: any) {
            const msg = String(err?.message || err || '');
            const isMissingKey = /not\s*found|does\s*not\s*exist|no\s*such|missing|item.*not|entry.*not/i.test(msg);
            if (!isMissingKey) {
                throw err;
            }
        }
        const raw = new Uint8Array(32);
        globalThis.crypto.getRandomValues(raw);
        await SecureStoragePlugin.set({ key: NATIVE_KEY_ALIAS, value: bytesToHex(raw) });
        return { isNative: true, key: await importRawAesKey(raw) };
    } catch (err) {
        if (isNative) {
            throw err;
        }
        return { isNative: false, key: null };
    }
}

async function tryIndexedDbNonExtractableKey(): Promise<CryptoKey | null> {
    if (typeof window === 'undefined' || typeof indexedDB === 'undefined') return null;
    try {
        const db = await new Promise<IDBDatabase>((resolve, reject) => {
            const req = indexedDB.open(IDB_NAME, 1);
            req.onupgradeneeded = () => {
                const d = req.result;
                if (!d.objectStoreNames.contains(IDB_STORE)) {
                    d.createObjectStore(IDB_STORE);
                }
            };
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error || new Error('IndexedDB keystore error'));
        });

        try {
            const existing = await new Promise<CryptoKey | null>((resolve) => {
                const tx = db.transaction(IDB_STORE, 'readonly');
                const req = tx.objectStore(IDB_STORE).get(IDB_KEY_ID);
                req.onsuccess = () => resolve((req.result as CryptoKey) || null);
                req.onerror = () => resolve(null);
            });
            if (existing) {
                return existing;
            }
            const generated = await getSubtle().generateKey(
                { name: 'AES-GCM', length: 256 },
                false,
                ['encrypt', 'decrypt']
            );
            await new Promise<void>((resolve, reject) => {
                const tx = db.transaction(IDB_STORE, 'readwrite');
                tx.objectStore(IDB_STORE).put(generated, IDB_KEY_ID);
                tx.oncomplete = () => resolve();
                tx.onerror = () => reject(tx.error || new Error('IndexedDB keystore put failed'));
            });
            return generated;
        } finally {
            try { db.close(); } catch {}
        }
    } catch {
        return null;
    }
}

async function getOrCreateVaultKey(): Promise<CryptoKey> {
    if (cachedAesKeyPromise) return await cachedAesKeyPromise;
    const p = (async () => {
        const nativeRes = await tryNativeAndroidKeystore();
        if (nativeRes.key) return nativeRes.key;
        if (nativeRes.isNative) {
            throw new Error('Android Keystore no disponible; bloqueado fallback inseguro en memoria/IDB.');
        }

        const idbKey = await tryIndexedDbNonExtractableKey();
        if (idbKey) return idbKey;

        if (!memoryFallbackKey) {
            memoryFallbackKey = await getSubtle().generateKey(
                { name: 'AES-GCM', length: 256 },
                false,
                ['encrypt', 'decrypt']
            );
        }
        return memoryFallbackKey;
    })();
    cachedAesKeyPromise = p.catch((err) => {
        cachedAesKeyPromise = null;
        throw err;
    });
    return await cachedAesKeyPromise;
}

export class DeviceKeyVault {
    public static isEncryptedValue(value: string): boolean {
        return typeof value === 'string' && value.startsWith(ENC_PREFIX);
    }

    public static async encryptText(plaintext: string, aad = 'red-vault-v1'): Promise<string> {
        const key = await getOrCreateVaultKey();
        const iv = new Uint8Array(12);
        globalThis.crypto.getRandomValues(iv);
        const enc = new TextEncoder();
        const ctBuf = await getSubtle().encrypt(
            {
                name: 'AES-GCM',
                iv: iv as unknown as BufferSource,
                additionalData: enc.encode(aad) as unknown as BufferSource,
            },
            key,
            enc.encode(plaintext) as unknown as BufferSource
        );
        return `${ENC_PREFIX}${bytesToBase64(iv)}:${bytesToBase64(new Uint8Array(ctBuf))}`;
    }

    public static async decryptText(cipherOrPlain: string, aad = 'red-vault-v1'): Promise<string> {
        if (!this.isEncryptedValue(cipherOrPlain)) {
            return cipherOrPlain;
        }
        const body = cipherOrPlain.slice(ENC_PREFIX.length);
        const sep = body.indexOf(':');
        if (sep <= 0) {
            throw new Error('Formato REDENC1 inválido.');
        }
        const iv = base64ToBytes(body.slice(0, sep));
        const ct = base64ToBytes(body.slice(sep + 1));
        if (iv.length !== 12 || ct.length < 16) {
            throw new Error('Cabecera o etiqueta AES-GCM inválida en REDENC1.');
        }
        const key = await getOrCreateVaultKey();
        const enc = new TextEncoder();
        const ptBuf = await getSubtle().decrypt(
            {
                name: 'AES-GCM',
                iv: iv as unknown as BufferSource,
                additionalData: enc.encode(aad) as unknown as BufferSource,
            },
            key,
            ct as unknown as BufferSource
        );
        return new TextDecoder().decode(ptBuf);
    }

    public static resetCachedKeyForTests(): void {
        cachedAesKeyPromise = null;
        memoryFallbackKey = null;
    }
}

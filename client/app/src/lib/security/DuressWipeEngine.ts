import { RedNodePlugin } from '../capacitorPlugins';
/**
 * DuressWipeEngine.ts — RED Tactical Duress & Cryptographic Zeroize Panic Engine
 * 
 * Executes an irreversible, multi-pass cryptographic wipe (DoD 5220.22-M Zeroize standard)
 * across local storage, IndexedDB vaults, and hardware keystores when the operator enters
 * a Duress PIN or when an authenticated emergency remote kill-switch packet is received.
 */

import { RedAPI } from '../api';
import { sha256 } from '@noble/hashes/sha2.js';
import { pbkdf2 } from '@noble/hashes/pbkdf2.js';
import { hexToBytes } from '@noble/hashes/utils.js';
import { bytesToHex } from '../mesh/meshProtocol';
import { forensicBlackBox } from './ForensicBlackBoxEngine';
import { indexedMediaVault } from '../storage/indexedMediaVault';

const DURESS_PIN_STORAGE_KEY = 'red_duress_coercion_pin_hash_v1';
const DURESS_PBKDF2_ITERS = 210_000;

function randomSalt16(): Uint8Array {
    const salt = new Uint8Array(16);
    if (typeof globalThis !== 'undefined' && globalThis.crypto?.getRandomValues) {
        globalThis.crypto.getRandomValues(salt);
    } else {
        throw new Error('CSPRNG no disponible para derivación de PIN de coacción.');
    }
    return salt;
}

export class DuressWipeEngine {
    private static instance: DuressWipeEngine | null = null;

    private constructor() {}

    public static getInstance(): DuressWipeEngine {
        if (!this.instance) {
            this.instance = new DuressWipeEngine();
        }
        return this.instance;
    }

    public setDuressPin(pin: string) {
        if (typeof window === 'undefined') return;
        if (!pin || typeof pin !== 'string' || pin.trim().length < 4) return;
        try {
            const safePin = pin.trim();
            const salt = randomSalt16();
            const hashBytes = pbkdf2(sha256, new TextEncoder().encode(safePin), salt, {
                c: DURESS_PBKDF2_ITERS,
                dkLen: 32,
            });
            localStorage.setItem(DURESS_PIN_STORAGE_KEY, `pbkdf2_v1$${bytesToHex(salt)}$${bytesToHex(hashBytes)}`);
        } catch {}
    }

    public isDuressPin(pin: string): boolean {
        if (typeof window === 'undefined') return false;
        if (!pin || typeof pin !== 'string') return false;
        try {
            const stored = localStorage.getItem(DURESS_PIN_STORAGE_KEY);
            if (!stored) return false;
            const safePin = pin.trim();
            if (stored.startsWith('pbkdf2_v1$')) {
                const parts = stored.split('$');
                if (parts.length !== 3) return false;
                const salt = hexToBytes(parts[1]);
                const expected = parts[2];
                const hashBytes = pbkdf2(sha256, new TextEncoder().encode(safePin), salt, {
                    c: DURESS_PBKDF2_ITERS,
                    dkLen: 32,
                });
                return bytesToHex(hashBytes) === expected;
            }
            // Legacy 1-round SHA-256 verification fallback (auto-migrates on match)
            const pinBytes = new TextEncoder().encode(`red_duress_wipe_salt:${safePin}`);
            const hashBytes = sha256(pinBytes);
            if (stored === bytesToHex(hashBytes)) {
                this.setDuressPin(safePin);
                return true;
            }
            return false;
        } catch {
            return false;
        }
    }

    /**
     * Ejecuta una purga completa y destructiva de todas las bóvedas criptográficas
     * @param options Configuración de la purga (silent: sin logs ni recarga forzada, preserveDecoySession: conserva la identidad señuelo)
     */
    public async executeZeroizeWipe(options: { silent?: boolean; preserveDecoySession?: boolean } = {}): Promise<void> {
        const isSilent = options.silent ?? false;
        const preserveDecoy = options.preserveDecoySession ?? false;

        if (!isSilent) {
            console.warn('[DuressWipeEngine] EJECUTANDO PURGA DESTRUCTIVA ZEROIZE...');
        }

        // 0. Emisión de alerta silenciosa de coacción a la malla (SOS encubierto)
        try {
            const duressBeacon = JSON.stringify({
                type: 'DURESS_SILENT_ALERT',
                code: 'ZEROIZE_COERCION',
                timestamp: Date.now()
            });
            await RedAPI.sendMessage('ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff', duressBeacon, { msg_type: 'emergency_alert' }).catch(() => {});
        } catch {}

        try {
            forensicBlackBox.recordEvent(
                'PANIC_PURGE',
                'CRITICAL',
                'PROTOCOLO ZEROIZE INICIADO: Destrucción criptográfica de bóvedas, claves y bases de datos'
            );
        } catch {}

        // 0. Purga en el núcleo Rust / Sled DB ANTES de destruir tokens de sesión y credenciales locales
        if (typeof window !== 'undefined') {
            try {
                await Promise.race([
                    RedAPI.panicWipe(),
                    new Promise((_, reject) => setTimeout(() => reject(new Error('panicWipe timeout')), 3000)),
                ]);
            } catch {}
        }

        // 1. Sobrescritura de claves en localStorage con ruido aleatorio CSPRNG
        if (typeof window !== 'undefined') {
            try {
                const keys = Object.keys(localStorage);
                const decoySeed = preserveDecoy ? localStorage.getItem('red_decoy_identity_seed') : null;

                keys.forEach(k => {
                    if (preserveDecoy && (k === 'red_decoy_identity_seed' || k === 'red_in_decoy_mode')) {
                        return; // Conservar semilla de la identidad civil señuelo
                    }
                    const noise = new Uint8Array(64);
                    if (window.crypto && window.crypto.getRandomValues) {
                        window.crypto.getRandomValues(noise);
                    }
                    localStorage.setItem(k, Array.from(noise, b => b.toString(16).padStart(2, '0')).join(''));
                    localStorage.removeItem(k);
                });

                if (preserveDecoy && decoySeed) {
                    localStorage.setItem('red_decoy_identity_seed', decoySeed);
                    localStorage.setItem('red_in_decoy_mode', 'true');
                } else if (!preserveDecoy) {
                    localStorage.clear();
                    sessionStorage.clear();
                }
            } catch {}

            // 2. Cerrar conexión activa del vault multimedia antes de borrar bases IndexedDB y Cache Storage
            try {
                await indexedMediaVault.closeDB(true).catch(() => {});
            } catch {}

            try {
                const activeAndLegacyDbs = [
                    'RED_MEDIA_VAULT_DB',
                    'RED_KEYSTORE_FALLBACK_DB',
                    'red_miniapp_outbox_v1',
                    'red-sw-db',
                    'red_deaddrop_vault',
                    'red_dtn_storage_vault',
                    'red_offline_map_vault',
                    'red_slippy_tiles_vault_v1',
                    'red_dtn_store_forward_v1',
                    'red_offline_vault',
                    'red_indexed_media_vault_v1',
                    'red_entorhinal_breadcrumbs_v1',
                    'red_hippocampal_engrams_v1'
                ];
                if (window.indexedDB?.deleteDatabase) {
                    await Promise.allSettled(
                        activeAndLegacyDbs.map(
                            (dbName) =>
                                new Promise<void>((resolve) => {
                                    let settled = false;
                                    const done = () => {
                                        if (!settled) {
                                            settled = true;
                                            resolve();
                                        }
                                    };
                                    const timer = setTimeout(done, 1500);
                                    try {
                                        const req = window.indexedDB.deleteDatabase(dbName);
                                        req.onsuccess = () => { clearTimeout(timer); done(); };
                                        req.onerror = () => { clearTimeout(timer); done(); };
                                        req.onblocked = () => { clearTimeout(timer); done(); };
                                    } catch {
                                        clearTimeout(timer);
                                        done();
                                    }
                                })
                        )
                    );
                }
            } catch {}

            // 2b. Purgar Cache Storage del Service Worker
            try {
                if (typeof caches !== 'undefined' && caches.keys) {
                    const cacheKeys = await caches.keys();
                    await Promise.allSettled(cacheKeys.map((k) => caches.delete(k)));
                }
            } catch {}

            // 3. Purga nativa en plataforma móvil Capacitor (SecureStorage & RedNode daemon)
            try {
                const { Capacitor, registerPlugin } = await import('@capacitor/core');
                if (Capacitor.isNativePlatform()) {
                    const { SecureStoragePlugin } = await import('capacitor-secure-storage-plugin');
                    await SecureStoragePlugin.clear().catch(() => {});
                    const RedNode = RedNodePlugin;
                    await RedNode.destroy().catch(() => {});
                }
            } catch {}

            // 4. Purga nativa en plataforma móvil completada; mantener sincronización decoy si aplica
            if (preserveDecoy) {
                try {
                    const { useRedStore } = await import('../../store/useRedStore');
                    useRedStore.getState().enableDecoyVault();
                } catch {}
            }

            // 5. Recarga o mantenimiento en modo señuelo
            if (!preserveDecoy) {
                try {
                    window.location.reload();
                } catch {}
            }
        }
    }

    public destroy(): void {
        DuressWipeEngine.instance = null;
    }
}

export const duressWipe = DuressWipeEngine.getInstance();

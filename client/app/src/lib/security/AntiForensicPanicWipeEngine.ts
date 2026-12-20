/**
 * AntiForensicPanicWipeEngine.ts — RED Cryptographic Duress PIN & Anti-Tamper Zeroization Sentinel
 * 
 * Provides hardware-grade anti-coercion security: if a captured operator is forced to unlock the device,
 * entering the secondary Duress PIN triggers instant CSPRNG zeroization of master private keys, replaces
 * the database with a plausible decoy civilian profile, and silently emits an encrypted hostage beacon across the mesh.
 */

import { meshSosBeacon } from '../emergency/MeshSosBeaconEngine';
import { sha256 } from '@noble/hashes/sha2.js';
import { pbkdf2 } from '@noble/hashes/pbkdf2.js';
import { hexToBytes } from '@noble/hashes/utils.js';
import { bytesToHex } from '../mesh/meshProtocol';
import { duressWipe } from './DuressWipeEngine';

const ANTI_FORENSIC_PBKDF2_ITERS = 210_000;

export interface DuressConfig {
    isDuressPinConfigured: boolean;
    duressPinHash: string | null;
    autoZeroizeMasterKeys: boolean;
    emitSilentMeshSos: boolean;
    mountDecoyVault: boolean;
}

const STORAGE_DURESS_CONFIG_KEY = 'red_duress_sentinel_cfg_v1';

export class AntiForensicPanicWipeEngine {
    private static instance: AntiForensicPanicWipeEngine | null = null;
    private config: DuressConfig = {
        isDuressPinConfigured: false,
        duressPinHash: null,
        autoZeroizeMasterKeys: true,
        emitSilentMeshSos: true,
        mountDecoyVault: true,
    };

    private constructor() {
        this.loadConfig();
    }

    public static getInstance(): AntiForensicPanicWipeEngine {
        if (!this.instance) {
            this.instance = new AntiForensicPanicWipeEngine();
        }
        return this.instance;
    }

    private loadConfig() {
        if (typeof window === 'undefined') return;
        try {
            const raw = localStorage.getItem(STORAGE_DURESS_CONFIG_KEY);
            if (raw) {
                const parsed = JSON.parse(raw);
                if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
                    this.config = { ...this.config, ...parsed };
                }
            }
        } catch {}
    }

    private saveConfig() {
        if (typeof window === 'undefined') return;
        try {
            localStorage.setItem(STORAGE_DURESS_CONFIG_KEY, JSON.stringify(this.config));
        } catch {}
    }

    /**
     * Configura el PIN de coacción / pánico
     */
    public setDuressPin(pin: string): boolean {
        if (!pin || typeof pin !== 'string' || pin.trim().length < 4) return false;
        try {
            const safePin = pin.trim();
            const salt = new Uint8Array(16);
            if (!globalThis.crypto?.getRandomValues) return false;
            globalThis.crypto.getRandomValues(salt);
            const hashBytes = pbkdf2(sha256, new TextEncoder().encode(safePin), salt, {
                c: ANTI_FORENSIC_PBKDF2_ITERS,
                dkLen: 32,
            });
            this.config.duressPinHash = `pbkdf2_v1$${bytesToHex(salt)}$${bytesToHex(hashBytes)}`;
            this.config.isDuressPinConfigured = true;
            this.saveConfig();
            return true;
        } catch {
            return false;
        }
    }

    /**
     * Valida si un PIN introducido corresponde al PIN de coacción
     */
    public isDuressPin(pin: string): boolean {
        if (!pin || typeof pin !== 'string' || !this.config.isDuressPinConfigured || !this.config.duressPinHash) return false;
        try {
            const safePin = pin.trim();
            if (this.config.duressPinHash.startsWith('pbkdf2_v1$')) {
                const parts = this.config.duressPinHash.split('$');
                if (parts.length !== 3) return false;
                const salt = hexToBytes(parts[1]);
                const expected = parts[2];
                const hashBytes = pbkdf2(sha256, new TextEncoder().encode(safePin), salt, {
                    c: ANTI_FORENSIC_PBKDF2_ITERS,
                    dkLen: 32,
                });
                return bytesToHex(hashBytes) === expected;
            }
            // Legacy 1-round SHA-256 verification fallback (auto-migrates on match)
            const pinBytes = new TextEncoder().encode(`red_duress_salt:${safePin}`);
            const hashBytes = sha256(pinBytes);
            if (bytesToHex(hashBytes) === this.config.duressPinHash) {
                this.setDuressPin(safePin);
                return true;
            }
            return false;
        } catch {
            return false;
        }
    }

    /**
     * Ejecuta el protocolo de pánico y zeroización selectiva
     */
    public async triggerDuressPanicProtocol(lastKnownCoords?: { lat: number; lon: number }): Promise<void> {
        console.warn("[AntiForensicPanicWipeEngine] !!! DURESS PANIC PROTOCOL ENGAGED !!!");

        const safeCoords = (lastKnownCoords && typeof lastKnownCoords.lat === 'number' && typeof lastKnownCoords.lon === 'number' && isFinite(lastKnownCoords.lat) && isFinite(lastKnownCoords.lon))
            ? { lat: lastKnownCoords.lat, lon: lastKnownCoords.lon }
            : {};

        // 1. Emisión Silenciosa de Baliza SOS por la Malla DTN
        if (this.config.emitSilentMeshSos) {
            try {
                let batt = 100;
                if (typeof window !== 'undefined' && typeof (window as any).__red_last_battery === 'number') {
                    batt = (window as any).__red_last_battery;
                } else if (typeof navigator !== 'undefined' && 'getBattery' in navigator) {
                    try {
                        const b: any = await (navigator as any).getBattery();
                        if (b && typeof b.level === 'number') batt = Math.round(b.level * 100);
                    } catch {}
                }
                await meshSosBeacon.activateSosBeacon({
                    distressType: 'GENERAL_DISTRESS',
                    triageColor: 'RED',
                    note: '🚨 ALERTA CRÍTICA: OPERADOR BAJO COACCIÓN / CAPTURA HOSTIL (PIN DE PÁNICO ACTIVADO)',
                    coords: safeCoords,
                    batteryLevel: batt
                }, 'DURESS_OPERATOR', 'Operador en Peligro');
            } catch (e) {
                console.error("[AntiForensic] Error broadcasting silent SOS:", e);
            }
        }

        // 2. Zeroización criptográfica integral delegada a DuressWipeEngine (localStorage, IDB vaults, Cache Storage, Keystore y Rust Sled)
        if (this.config.autoZeroizeMasterKeys && typeof window !== 'undefined') {
            try {
                await duressWipe.executeZeroizeWipe({
                    silent: true,
                    preserveDecoySession: this.config.mountDecoyVault,
                });
            } catch (e) {
                console.error("[AntiForensic] Error zeroizing master keys:", e);
            }
        }

        // 3. Montar Bóveda Señuelo Civil (clave unificada con DuressWipeEngine)
        if (this.config.mountDecoyVault && typeof window !== 'undefined') {
            try {
                localStorage.setItem('red_in_decoy_mode', 'true');
                localStorage.setItem('red_user_nickname', 'Ciudadano');
                const { useRedStore } = await import('../../store/useRedStore');
                useRedStore.getState().enableDecoyVault();
            } catch {}
        }
    }

    public destroy(): void {
        AntiForensicPanicWipeEngine.instance = null;
    }
}

export const antiForensicPanicWipe = AntiForensicPanicWipeEngine.getInstance();

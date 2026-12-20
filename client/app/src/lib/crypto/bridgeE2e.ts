/**
 * bridgeE2e.ts — E2E encryption container ("VSE1": X25519 + HKDF-SHA256 + AES-256-GCM)
 *
 * Wire-compatible 1:1 with the Python gateway service (`e2e_encrypt_payload` / `e2e_decrypt_payload`).
 * Layout:
 *   [4B]  "VSE1"
 *   [32B] Ephemeral X25519 public key
 *   [12B] AES-GCM IV
 *   [NB]  AES-256-GCM ciphertext + 16B authentication tag
 */

import { x25519 } from '@noble/curves/ed25519.js';
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js';
import { DeviceKeyVault } from './deviceKeyVault';

export const E2E_MAGIC_BYTES = new Uint8Array([0x56, 0x53, 0x45, 0x31]); // "VSE1"
export const E2E_HEADER_SIZE = 48;
const LOCAL_X25519_STORAGE_KEY = 'red_bridge_e2e_x25519_v1';

export interface X25519KeyPairHex {
    privateKeyHex: string;
    publicKeyHex: string;
}

const peerX25519Keys = new Map<string, string>();
let localX25519Cache: X25519KeyPairHex | null = null;

export function cleanBridgeDid(raw: string): string {
    let s = String(raw || '').trim().toLowerCase();
    if (s.startsWith('did:red:')) {
        s = s.slice(8);
    }
    const colon = s.indexOf(':');
    if (colon >= 0) {
        s = s.slice(0, colon);
    }
    return s.trim();
}

export function isE2eContainer(bytes: Uint8Array): boolean {
    return (
        bytes instanceof Uint8Array &&
        bytes.length >= E2E_HEADER_SIZE + 16 &&
        bytes[0] === 0x56 &&
        bytes[1] === 0x53 &&
        bytes[2] === 0x45 &&
        bytes[3] === 0x31
    );
}

export function generateX25519KeyPair(): X25519KeyPairHex {
    const kp = x25519.keygen();
    return {
        privateKeyHex: bytesToHex(kp.secretKey),
        publicKeyHex: bytesToHex(kp.publicKey),
    };
}

export function setPeerX25519Key(peerDid: string, pubHex: string): void {
    const did = cleanBridgeDid(peerDid);
    const cleanPub = String(pubHex || '').trim().toLowerCase();
    if (did && /^[0-9a-f]{64}$/.test(cleanPub)) {
        peerX25519Keys.set(did, cleanPub);
    }
}

export function getPeerX25519Key(peerDid: string): string | null {
    const did = cleanBridgeDid(peerDid);
    return peerX25519Keys.get(did) || null;
}

let localX25519InFlight: Promise<X25519KeyPairHex> | null = null;

export async function getOrCreateLocalX25519KeyPair(): Promise<X25519KeyPairHex> {
    if (localX25519Cache) return localX25519Cache;
    if (localX25519InFlight) return await localX25519InFlight;

    localX25519InFlight = (async () => {
        if (typeof localStorage !== 'undefined') {
            const raw = localStorage.getItem(LOCAL_X25519_STORAGE_KEY);
            if (raw) {
                const dec = await DeviceKeyVault.decryptText(raw, `storage:${LOCAL_X25519_STORAGE_KEY}`);
                const parsed = JSON.parse(dec) as Partial<X25519KeyPairHex>;
                if (
                    parsed?.privateKeyHex &&
                    parsed?.publicKeyHex &&
                    /^[0-9a-f]{64}$/i.test(parsed.privateKeyHex) &&
                    /^[0-9a-f]{64}$/i.test(parsed.publicKeyHex)
                ) {
                    localX25519Cache = {
                        privateKeyHex: parsed.privateKeyHex.toLowerCase(),
                        publicKeyHex: parsed.publicKeyHex.toLowerCase(),
                    };
                    return localX25519Cache;
                }
            }
        }

        const fresh = generateX25519KeyPair();
        localX25519Cache = fresh;
        if (typeof localStorage !== 'undefined') {
            try {
                const sealed = await DeviceKeyVault.encryptText(
                    JSON.stringify(fresh),
                    `storage:${LOCAL_X25519_STORAGE_KEY}`
                );
                localStorage.setItem(LOCAL_X25519_STORAGE_KEY, sealed);
            } catch {}
        }
        return fresh;
    })().finally(() => {
        localX25519InFlight = null;
    });

    return await localX25519InFlight;
}

function getSubtle(): SubtleCrypto {
    const c = (globalThis as any).crypto;
    if (!c || !c.subtle) {
        throw new Error('WebCrypto SubtleCrypto no disponible para E2E VSE1.');
    }
    return c.subtle;
}

async function deriveVse1AesKey(
    sharedSecret: Uint8Array,
    ephPub: Uint8Array,
    recipientPub: Uint8Array,
    senderDid: string,
    recipientDid: string
): Promise<CryptoKey> {
    const subtle = getSubtle();
    const enc = new TextEncoder();
    const salt = new Uint8Array(ephPub.length + recipientPub.length);
    salt.set(ephPub, 0);
    salt.set(recipientPub, ephPub.length);

    const info = enc.encode(`RED-BRIDGE-E2E-V1|${cleanBridgeDid(senderDid)}|${cleanBridgeDid(recipientDid)}`);
    const baseKey = await subtle.importKey(
        'raw',
        sharedSecret as unknown as BufferSource,
        'HKDF',
        false,
        ['deriveKey']
    );
    return await subtle.deriveKey(
        {
            name: 'HKDF',
            hash: 'SHA-256',
            salt: salt as unknown as BufferSource,
            info: info as unknown as BufferSource,
        },
        baseKey,
        { name: 'AES-GCM', length: 256 },
        false,
        ['encrypt', 'decrypt']
    );
}

function buildVse1Aad(senderDid: string, recipientDid: string): Uint8Array {
    return new TextEncoder().encode(`VSE1|${cleanBridgeDid(senderDid)}|${cleanBridgeDid(recipientDid)}`);
}

export async function encryptBridgePayload(
    plaintext: Uint8Array,
    recipientX25519PubHex: string,
    senderDid: string,
    recipientDid: string
): Promise<Uint8Array> {
    const recPubBytes = hexToBytes(String(recipientX25519PubHex).trim());
    if (recPubBytes.length !== 32) {
        throw new Error(`Clave X25519 inválida: ${recPubBytes.length} bytes (esperados 32).`);
    }
    const eph = x25519.keygen();
    const shared = x25519.getSharedSecret(eph.secretKey, recPubBytes);
    const aesKey = await deriveVse1AesKey(shared, eph.publicKey, recPubBytes, senderDid, recipientDid);

    const iv = new Uint8Array(12);
    globalThis.crypto.getRandomValues(iv);

    const ctBuf = await getSubtle().encrypt(
        {
            name: 'AES-GCM',
            iv: iv as unknown as BufferSource,
            additionalData: buildVse1Aad(senderDid, recipientDid) as unknown as BufferSource,
        },
        aesKey,
        plaintext as unknown as BufferSource
    );
    const ct = new Uint8Array(ctBuf);
    const out = new Uint8Array(E2E_HEADER_SIZE + ct.length);
    out.set(E2E_MAGIC_BYTES, 0);
    out.set(eph.publicKey, 4);
    out.set(iv, 36);
    out.set(ct, 48);
    return out;
}

const VSE1_REPLAY_TTL_MS = 10 * 60 * 1000;
const VSE1_REPLAY_MAX_ENTRIES = 4096;
const vse1SeenNonces = new Map<string, number>();

export function resetVse1ReplayCacheForTests(): void {
    vse1SeenNonces.clear();
}

export async function decryptBridgePayload(
    container: Uint8Array,
    recipientX25519PrivHex: string,
    senderDid: string,
    recipientDid: string
): Promise<Uint8Array> {
    if (!isE2eContainer(container)) {
        throw new Error('Contenedor VSE1 inválido o truncado.');
    }
    const now = Date.now();
    for (const [k, ts] of vse1SeenNonces.entries()) {
        if (now - ts > VSE1_REPLAY_TTL_MS) vse1SeenNonces.delete(k);
    }
    const replayKey = bytesToHex(container.subarray(4, 48));
    if (vse1SeenNonces.has(replayKey)) {
        throw new Error('Contenedor VSE1 repetido (replay detectado).');
    }
    const privBytes = hexToBytes(String(recipientX25519PrivHex).trim());
    if (privBytes.length !== 32) {
        throw new Error(`Clave privada X25519 inválida: ${privBytes.length} bytes.`);
    }
    const ephPub = container.slice(4, 36);
    const iv = container.slice(36, 48);
    const ct = container.slice(48);

    const recPubBytes = x25519.getPublicKey(privBytes);
    const shared = x25519.getSharedSecret(privBytes, ephPub);
    const aesKey = await deriveVse1AesKey(shared, ephPub, recPubBytes, senderDid, recipientDid);

    const ptBuf = await getSubtle().decrypt(
        {
            name: 'AES-GCM',
            iv: iv as unknown as BufferSource,
            additionalData: buildVse1Aad(senderDid, recipientDid) as unknown as BufferSource,
        },
        aesKey,
        ct as unknown as BufferSource
    );
    if (vse1SeenNonces.size >= VSE1_REPLAY_MAX_ENTRIES) {
        const oldestKey = vse1SeenNonces.keys().next().value;
        if (oldestKey !== undefined) vse1SeenNonces.delete(oldestKey);
    }
    vse1SeenNonces.set(replayKey, now);
    return new Uint8Array(ptBuf);
}

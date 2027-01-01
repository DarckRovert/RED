/**
 * RedSDKBridge.ts — RED Sovereign Host Dispatcher & IPC Security Bridge
 * 
 * Bridges communication between the isolated iframe sandbox and the host RED runtime.
 * Implements strict capability checks, origin validation, scoped encrypted storage,
 * real-time mesh messaging, multi-rail checkout execution, and local AI prompts.
 */

import { 
    RedAppManifest, 
    RedIPCRequest, 
    RedIPCResponse, 
    RedIPCEvent, 
    RedPermissionScope,
    PaymentIntentRequest,
    LiveVisionSessionConfig,
    LiveVisionStateUpdate,
    LiveVisionTurnPayload,
} from './RedSDKTypes';
import { redPaymentGateway } from './RedPaymentGatewayEngine';
import { meshRouter } from '../mesh/meshRouter';
import { encode, createPacket } from '../mesh/meshProtocol';
import { ed25519 } from '@noble/curves/ed25519.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js';
import { DeviceKeyVault } from '../crypto/deviceKeyVault';
import {
    decryptBridgePayload,
    encryptBridgePayload,
    getOrCreateLocalX25519KeyPair,
    getPeerX25519Key,
    isE2eContainer,
    setPeerX25519Key,
} from '../crypto/bridgeE2e';
import { indexedMediaVault } from '../storage/indexedMediaVault';
import { Web3BridgeEngine } from '../network/Web3BridgeEngine';
import { MonetizationEngine } from '../network/MonetizationEngine';
import { LocalAIEngine } from '../ai/localAiEngine';
import { queryAICopilot } from '../../api/ai';
import { toast } from '../../components/Toast';
import { TacticalLocationEngine } from '../sensors/TacticalLocationEngine';
import { BackHandlerRegistry } from '../navigation/BackHandlerRegistry';

const BROADCAST_RECIPIENT = 'ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff';

export interface HostContext {
    userDid: string;
    nickname: string;
    publicKey: string;
    grantedPermissions: Set<RedPermissionScope>;
}

export interface LiveVisionUIHandler {
    onOpenLiveVision: (
        config: LiveVisionSessionConfig,
        onTurn: (payload: LiveVisionTurnPayload) => void,
        onClose: () => void
    ) => void;
    onUpdateLiveVision: (state: LiveVisionStateUpdate) => void;
    onCloseLiveVision: () => void;
}

const OUTBOX_DB_NAME = 'red_miniapp_outbox_v1';
const OUTBOX_STORE = 'items';
const memoryOutbox = new Map<string, any>();

export class RedSDKBridge {
    private iframeWindow: Window | null = null;
    private manifest: RedAppManifest;
    private context: HostContext;
    private meshSubscriptions: Map<string, boolean> = new Map();
    private storagePrefix: string;
    private unsubscribeMeshRouter: (() => void) | null = null;
    private onTitleChange?: (title: string) => void;
    private pendingRpcRequests: Map<string, { targetDid: string; resolve: (val: any) => void; reject: (err: Error) => void; timer: ReturnType<typeof setTimeout> }> = new Map();
    private rpcChunks: Map<string, { total: number; parts: string[]; ts: number }> = new Map();
    private liveVisionHandler: LiveVisionUIHandler | null = null;
    private audioStream: MediaStream | null = null;
    private audioRecorder: MediaRecorder | null = null;
    private audioInterval: ReturnType<typeof setInterval> | null = null;
    private audioStartTs = 0;
    private audioSeq = 0;
    private audioMinBytes = 400;
    private wakeLockSentinel: any = null;
    private audioStopFlushResolver: (() => void) | null = null;
    private stoppingRecorder: MediaRecorder | null = null;
    private audioSessionGen = 0;
    private nativeBackgroundAudioActive = false;
    private destroyed = false;

    constructor(
        manifest: RedAppManifest,
        context: HostContext,
        iframeWindow?: Window | null,
        onTitleChange?: (title: string) => void
    ) {
        this.manifest = manifest;
        this.context = context;
        this.iframeWindow = iframeWindow || null;
        this.storagePrefix = `red_app_storage::${manifest.id}::`;
        this.onTitleChange = onTitleChange;
    }

    public setLiveVisionHandler(handler: LiveVisionUIHandler | null) {
        this.liveVisionHandler = handler;
    }

    private async getOrCreateSigningKey(): Promise<string> {
        if (typeof window === 'undefined') {
            return `${this.context.userDid}_node_hmac_key`;
        }
        const primary =
            localStorage.getItem('red_private_key') ||
            localStorage.getItem('red_mnemonic_seed') ||
            localStorage.getItem('red_signing_key');
        if (primary) return primary;

        const existingRaw = localStorage.getItem('red_sdk_ephemeral_hmac_key');
        if (existingRaw) {
            try {
                const dec = await DeviceKeyVault.decryptText(existingRaw, 'red-sdk-ephemeral-hmac-v1');
                if (!DeviceKeyVault.isEncryptedValue(existingRaw)) {
                    const sealed = await DeviceKeyVault.encryptText(dec, 'red-sdk-ephemeral-hmac-v1');
                    localStorage.setItem('red_sdk_ephemeral_hmac_key', sealed);
                }
                return dec;
            } catch {
                // Fall back to existing value only if vault unavailable in headless test
                if (!DeviceKeyVault.isEncryptedValue(existingRaw)) return existingRaw;
            }
        }

        const rnd = new Uint8Array(32);
        crypto.getRandomValues(rnd);
        const hex = Array.from(rnd).map(b => b.toString(16).padStart(2, '0')).join('');
        try {
            const sealed = await DeviceKeyVault.encryptText(hex, 'red-sdk-ephemeral-hmac-v1');
            localStorage.setItem('red_sdk_ephemeral_hmac_key', sealed);
        } catch {
            localStorage.setItem('red_sdk_ephemeral_hmac_key', hex);
        }
        return hex;
    }

    public setIframeWindow(win: Window | null) {
        this.iframeWindow = win;
    }

    public updateGrantedPermissions(permissions: Set<RedPermissionScope>) {
        this.context.grantedPermissions = permissions;
        if (!permissions.has('microphone')) {
            this.stopAudioCaptureInternal().catch(() => {});
        }
        if (!permissions.has('camera') && this.liveVisionHandler) {
            this.stopSpeech();
            try { this.liveVisionHandler.onCloseLiveVision(); } catch {}
        }
    }

    /**
     * Lazy setup for incoming mesh routing to sandbox
     */
    private setupMeshRouterListener() {
        if (this.unsubscribeMeshRouter) return;
        this.unsubscribeMeshRouter = meshRouter.onLocalDelivery((packet) => {
            if (!packet || !packet.payload) return;
            void (async () => {
                try {
                    let rawBytes: Uint8Array = packet.payload;
                    const wasE2e = isE2eContainer(rawBytes);
                    if (wasE2e) {
                        const localX = await getOrCreateLocalX25519KeyPair();
                        rawBytes = await decryptBridgePayload(
                            rawBytes,
                            localX.privateKeyHex,
                            packet.sender || '',
                            this.context.userDid || ''
                        );
                    }
                    const text = new TextDecoder().decode(rawBytes);
                    if (!text.startsWith('{')) return;
                    const parsed = JSON.parse(text);

                    if (parsed.appId === this.manifest.id) {
                        if (parsed.type === 'APP_DATA') {
                            const subTopic = parsed.topic || 'default';
                            if (this.meshSubscriptions.has(subTopic) || this.meshSubscriptions.has('*')) {
                                this.sendEvent('mesh.message', {
                                    topic: subTopic,
                                    from: packet.sender || 'unknown',
                                    payload: parsed.payload,
                                    timestamp: parsed.timestamp || packet.timestamp || Date.now(),
                                });
                            }
                        } else if (parsed.type === 'APP_DATA_DIRECT') {
                            this.sendEvent('mesh.directMessage', {
                                from: packet.sender || 'unknown',
                                payload: parsed.payload,
                                timestamp: parsed.timestamp || packet.timestamp || Date.now(),
                            });
                        } else if (parsed.type === 'APP_RPC_RESP' && parsed.reqId) {
                            const reqKey = String(parsed.reqId);
                            const pending = this.pendingRpcRequests.get(reqKey);
                            const senderNorm = String(packet.sender || '').replace(/^did:red:/i, '').split(':')[0].trim().toLowerCase();
                            if (pending && pending.targetDid && senderNorm && senderNorm !== pending.targetDid) {
                                return;
                            }
                            if (!wasE2e && senderNorm && getPeerX25519Key(senderNorm)) {
                                return;
                            }
                            const resData = parsed.result ?? parsed.payload;
                            if (
                                wasE2e &&
                                resData &&
                                typeof resData === 'object' &&
                                typeof resData.x25519_pub_hex === 'string'
                            ) {
                                setPeerX25519Key(packet.sender || resData.central_did || '', resData.x25519_pub_hex);
                            }
                            if (pending) {
                                clearTimeout(pending.timer);
                                this.pendingRpcRequests.delete(reqKey);
                                if (parsed.ok === false) {
                                    pending.reject(new Error(String(parsed.error || 'RPC error')));
                                } else {
                                    pending.resolve(resData);
                                }
                            }
                        } else if (parsed.type === 'APP_RPC_CHUNK' && parsed.reqId) {
                            const key = String(parsed.reqId);
                            const pendingCheck = this.pendingRpcRequests.get(key);
                            if (!pendingCheck) {
                                return;
                            }
                            const senderNorm = String(packet.sender || '').replace(/^did:red:/i, '').split(':')[0].trim().toLowerCase();
                            if (pendingCheck.targetDid && senderNorm && senderNorm !== pendingCheck.targetDid) {
                                return;
                            }
                            if (!wasE2e && senderNorm && getPeerX25519Key(senderNorm)) {
                                return;
                            }
                            const nowMs = Date.now();
                            for (const [ck, cv] of this.rpcChunks.entries()) {
                                if (nowMs - cv.ts > 60_000) this.rpcChunks.delete(ck);
                            }
                            if (this.rpcChunks.size >= 128 && !this.rpcChunks.has(key)) {
                                return;
                            }
                            const totalChunks = Number(parsed.total || 1);
                            if (!Number.isInteger(totalChunks) || totalChunks < 1 || totalChunks > 64) {
                                return;
                            }
                            const existingChunk = this.rpcChunks.get(key);
                            if (existingChunk && existingChunk.total !== totalChunks) {
                                return;
                            }
                            const entry = existingChunk || {
                                total: totalChunks,
                                parts: new Array(totalChunks).fill(''),
                                ts: nowMs,
                            };
                            const idx = Number(parsed.idx);
                            if (Number.isInteger(idx) && idx >= 0 && idx < entry.total) {
                                entry.parts[idx] = String(parsed.data || '');
                            }
                            this.rpcChunks.set(key, entry);
                            if (entry.parts.every((p) => p !== '')) {
                                this.rpcChunks.delete(key);
                                const pending = this.pendingRpcRequests.get(key);
                                try {
                                    const joined = JSON.parse(entry.parts.join(''));
                                    const jRes = joined.result ?? joined.payload ?? joined;
                                    if (
                                        wasE2e &&
                                        jRes &&
                                        typeof jRes === 'object' &&
                                        typeof jRes.x25519_pub_hex === 'string'
                                    ) {
                                        setPeerX25519Key(packet.sender || jRes.central_did || '', jRes.x25519_pub_hex);
                                    }
                                    if (pending) {
                                        clearTimeout(pending.timer);
                                        this.pendingRpcRequests.delete(key);
                                        if (joined.ok === false) {
                                            pending.reject(new Error(String(joined.error || 'RPC error')));
                                        } else {
                                            pending.resolve(jRes);
                                        }
                                    }
                                } catch (parseErr) {
                                    if (pending) {
                                        clearTimeout(pending.timer);
                                        this.pendingRpcRequests.delete(key);
                                        pending.reject(parseErr instanceof Error ? parseErr : new Error('Invalid chunked RPC JSON'));
                                    }
                                }
                            }
                        }
                    }
                } catch {}
            })();
        });
    }

    /**
     * Handles an incoming message from the iframe sandbox
     */
    public async handleMessage(event: MessageEvent): Promise<void> {
        const data = event.data;
        if (!data || data.channel !== 'RED_SDK' || data.type !== 'RED_SDK_REQUEST') {
            return;
        }
        if (!event.source) {
            return;
        }
        if (!this.iframeWindow || event.source !== this.iframeWindow) {
            return;
        }

        const req = data as RedIPCRequest;
        if (req.appId !== this.manifest.id) {
            this.sendResponse(req.requestId, false, undefined, "App ID mismatch");
            return;
        }

        try {
            const result = await this.dispatchMethod(req.method, req.params);
            this.sendResponse(req.requestId, true, result);
        } catch (err: any) {
            console.error(`[RedSDKBridge] Error executing ${req.method} for ${this.manifest.id}:`, err);
            this.sendResponse(req.requestId, false, undefined, err.message || "Internal error");
        }
    }

    /**
     * Dispatch RPC method with capability enforcement
     */
    private async dispatchMethod(method: string, params: any): Promise<any> {
        switch (method) {
            // --- 1. Identidad & Criptografía ---
            case 'identity.getProfile':
                this.requirePermission('identity');
                return {
                    did: this.context.userDid,
                    nickname: this.context.nickname,
                    publicKey: this.context.publicKey,
                    appId: this.manifest.id,
                };

            case 'identity.signData': {
                this.requirePermission('identity');
                const dataToSign: string = String(params?.data ?? '');
                const ts = Date.now();
                const encoder = new TextEncoder();
                const signingKey = await this.getOrCreateSigningKey();
                const privSeed = sha256(encoder.encode(`red_ed25519_app:${this.manifest.id}:${signingKey}`));
                const pubBytes = ed25519.getPublicKey(privSeed);
                const msgBytes = encoder.encode(`${this.context.userDid}:${ts}:${dataToSign}`);
                const sigBytes = ed25519.sign(msgBytes, privSeed);
                const sigHex = bytesToHex(sigBytes);
                const pubHex = bytesToHex(pubBytes);
                return {
                    signature: `ed25519:${sigHex}`,
                    publicKey: pubHex,
                    signerDid: this.context.userDid,
                    timestamp: ts,
                    payload: dataToSign,
                    algorithm: 'ed25519',
                };
            }

            case 'identity.verifySignature': {
                this.requirePermission('identity');
                const { signature, payload: sigPayloadRaw, data: sigDataRaw, timestamp: sigTs, signerPublicKey, publicKey, signerDid } = params || {};
                const sigPayload = sigPayloadRaw ?? sigDataRaw;
                if (!signature || sigPayload === undefined || sigPayload === null) return { valid: false, timestamp: Date.now() };
                try {
                    const enc = new TextEncoder();
                    const effectiveSignerDid = signerDid || this.context.userDid;
                    if (typeof signature === 'string' && signature.startsWith('ed25519:')) {
                        const sigHex = signature.slice('ed25519:'.length).trim();
                        const providedPub = String(signerPublicKey ?? publicKey ?? '').trim();
                        if (!/^[0-9a-f]{128}$/i.test(sigHex) || !/^[0-9a-f]{64}$/i.test(providedPub)) {
                            return { valid: false, timestamp: Date.now(), reason: 'malformed_ed25519' };
                        }
                        const sigBytes = hexToBytes(sigHex);
                        const pubBytes = hexToBytes(providedPub);
                        const primaryMsg = sigTs ? `${effectiveSignerDid}:${sigTs}:${sigPayload}` : String(sigPayload);
                        let valid = ed25519.verify(sigBytes, enc.encode(primaryMsg), pubBytes);
                        if (!valid && sigTs) {
                            valid = ed25519.verify(sigBytes, enc.encode(String(sigPayload)), pubBytes);
                        }
                        return { valid, signerDid: effectiveSignerDid, algorithm: 'ed25519', timestamp: Date.now() };
                    }
                    if (signature.startsWith('ed25519_hmac_sha256:') || signature.startsWith('hmac_sha256:')) {
                        // Legacy HMAC verification allowed ONLY for local host's own secret key — never with a public key!
                        const providedPub = signerPublicKey ?? publicKey;
                        if (providedPub && providedPub !== this.context.publicKey) {
                            return { valid: false, timestamp: Date.now(), reason: 'third_party_hmac_forbidden' };
                        }
                        const prefix = signature.startsWith('ed25519_hmac_sha256:') ? 'ed25519_hmac_sha256:' : 'hmac_sha256:';
                        const privateKey = await this.getOrCreateSigningKey();
                        const vKey = await crypto.subtle.importKey(
                            'raw',
                            enc.encode(privateKey),
                            { name: 'HMAC', hash: 'SHA-256' },
                            false,
                            ['verify']
                        );
                        const hexPart = signature.slice(prefix.length).match(/.{1,2}/g);
                        if (!hexPart) return { valid: false, timestamp: Date.now(), reason: 'malformed_signature' };
                        const sigBytes = new Uint8Array(hexPart.map((b: string) => parseInt(b, 16)));
                        const primaryMsg = sigTs ? `${effectiveSignerDid}:${sigTs}:${sigPayload}` : String(sigPayload);
                        let valid = await crypto.subtle.verify('HMAC', vKey, sigBytes, enc.encode(primaryMsg));
                        if (!valid && sigTs) {
                            valid = await crypto.subtle.verify('HMAC', vKey, sigBytes, enc.encode(String(sigPayload)));
                        }
                        return { valid, signerDid: effectiveSignerDid, algorithm: 'hmac-sha256-local', timestamp: Date.now() };
                    }
                    return { valid: false, timestamp: Date.now(), reason: 'unknown_signature_scheme' };
                } catch {
                    return { valid: false, timestamp: Date.now(), reason: 'verification_error' };
                }
            }

            // --- 2. Comunicaciones Mesh en Tiempo Real ---
            case 'mesh.broadcast': {
                this.requirePermission('mesh_pubsub');
                this.setupMeshRouterListener();
                const topic = params?.topic || 'default';
                const payload = params?.payload;
                const randSuffix = typeof crypto !== 'undefined' && crypto.getRandomValues
                    ? Array.from(crypto.getRandomValues(new Uint8Array(4))).map(b => b.toString(16).padStart(2, '0')).join('')
                    : Date.now().toString(36);
                const msgId = `mesh_app_${Date.now()}_${randSuffix}`;
                
                // Broadcast through real RED mesh router using wire-format encoding and canonical broadcast address
                const broadcastEnvelope = { type: 'APP_DATA', appId: this.manifest.id, msgId, topic, payload, timestamp: Date.now() };
                const broadcastPayload = new TextEncoder().encode(JSON.stringify(broadcastEnvelope));
                const packet = createPacket(this.context.userDid, BROADCAST_RECIPIENT, broadcastPayload);
                await meshRouter.broadcast(encode(packet));

                return { messageId: msgId, status: 'broadcasted' };
            }

            case 'mesh.subscribe': {
                this.requirePermission('mesh_pubsub');
                this.setupMeshRouterListener();
                const subTopic = params?.topic || 'default';
                this.meshSubscriptions.set(subTopic, true);
                return { subscribed: true, topic: subTopic };
            }

            case 'mesh.sendDirect': {
                this.requirePermission('mesh_direct');
                this.setupMeshRouterListener();
                const targetDid = params?.targetDID;
                if (!targetDid) throw new Error("targetDID es requerido para sendDirect.");

                const directEnvelope = { type: 'APP_DATA_DIRECT', appId: this.manifest.id, target: targetDid, payload: params?.payload, timestamp: Date.now() };
                const directPayload = new TextEncoder().encode(JSON.stringify(directEnvelope));
                const status = await meshRouter.send(targetDid, directPayload);
                return { status, targetDID: targetDid };
            }

            case 'mesh.rpc': {
                this.requirePermission('mesh_direct');
                this.setupMeshRouterListener();
                const targetDid = String(params?.targetDID || '').trim();
                const topic = String(params?.topic || 'rpc').trim();
                if (!targetDid) throw new Error("targetDID es requerido para mesh.rpc.");
                const timeoutMs = Math.max(1000, Math.min(150000, Number(params?.timeoutMs || 12000)));
                const reqId = `rpc_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

                const localX = await getOrCreateLocalX25519KeyPair();
                const peerX = getPeerX25519Key(targetDid);
                const payloadObj = params?.payload ?? {};
                const canonicalize = (val: any): string => {
                    if (val === undefined) return 'null';
                    if (val === null || typeof val !== 'object') return JSON.stringify(val);
                    if (Array.isArray(val)) return '[' + val.map((item) => (item === undefined ? 'null' : canonicalize(item))).join(',') + ']';
                    const keys = Object.keys(val).filter((k) => val[k] !== undefined).sort();
                    return '{' + keys.map((k) => JSON.stringify(k) + ':' + canonicalize(val[k])).join(',') + '}';
                };
                let authObj: Record<string, any> | undefined;
                if (typeof localStorage !== 'undefined') {
                    try {
                        const rawPriv = (localStorage.getItem('red_private_key') || '').trim();
                        if (/^[0-9a-f]{64}$/i.test(rawPriv)) {
                            const privBytes = hexToBytes(rawPriv);
                            const pubBytes = ed25519.getPublicKey(privBytes);
                            const pubHex = bytesToHex(pubBytes);
                            const didClean = String(this.context.userDid || '').replace(/^did:red:/i, '').split(':')[0].trim().toLowerCase();
                            const tsMs = Date.now();
                            const nonceBytes = new Uint8Array(12);
                            crypto.getRandomValues(nonceBytes);
                            const nonce = bytesToHex(nonceBytes);
                            const payloadHash = bytesToHex(sha256(new TextEncoder().encode(canonicalize(payloadObj))));
                            const canonical = `VS_RPC_AUTH|${didClean}|${reqId}|${tsMs}|${nonce}|${payloadHash}`;
                            const sigHex = bytesToHex(ed25519.sign(new TextEncoder().encode(canonical), privBytes));
                            authObj = { pubKeyHex: pubHex, sigHex, nonce, ts: tsMs, x25519PubHex: localX.publicKeyHex };
                        }
                    } catch {}
                }
                const envelope: Record<string, any> = {
                    type: 'APP_RPC_REQ',
                    appId: this.manifest.id,
                    reqId,
                    topic,
                    clientX25519PubHex: localX.publicKeyHex,
                    payload: payloadObj,
                    timestamp: Date.now(),
                };
                if (authObj) envelope.auth = authObj;
                const rawJson = JSON.stringify(envelope);
                const CHUNK_SIZE = 18000;
                const maybeEncryptFrame = async (bytes: Uint8Array): Promise<Uint8Array> => {
                    if (peerX) {
                        return await encryptBridgePayload(bytes, peerX, this.context.userDid || '', targetDid);
                    }
                    return bytes;
                };

                const waitPromise = new Promise<any>((resolve, reject) => {
                    const timer = setTimeout(() => {
                        this.pendingRpcRequests.delete(reqId);
                        this.rpcChunks.delete(reqId);
                        reject(new Error(`Timeout RPC (${timeoutMs}ms) hacia ${targetDid.slice(0, 12)}`));
                    }, timeoutMs);
                    const normTargetDid = String(targetDid || '').replace(/^did:red:/i, '').split(':')[0].trim().toLowerCase();
                    this.pendingRpcRequests.set(reqId, { targetDid: normTargetDid, resolve, reject, timer });
                });
                waitPromise.catch(() => {});

                try {
                    if (rawJson.length <= CHUNK_SIZE) {
                        const wireBytes = await maybeEncryptFrame(new TextEncoder().encode(rawJson));
                        await meshRouter.send(targetDid, wireBytes, { noBond: true });
                    } else {
                        const total = Math.ceil(rawJson.length / CHUNK_SIZE);
                        for (let i = 0; i < total; i++) {
                            const chunkEnv = {
                                type: 'APP_RPC_REQ_CHUNK',
                                appId: this.manifest.id,
                                reqId,
                                idx: i,
                                total,
                                clientX25519PubHex: localX.publicKeyHex,
                                data: rawJson.slice(i * CHUNK_SIZE, (i + 1) * CHUNK_SIZE),
                            };
                            const wireBytes = await maybeEncryptFrame(new TextEncoder().encode(JSON.stringify(chunkEnv)));
                            await meshRouter.send(targetDid, wireBytes, { noBond: true });
                        }
                    }
                    return await waitPromise;
                } catch (err) {
                    const p = this.pendingRpcRequests.get(reqId);
                    if (p) {
                        clearTimeout(p.timer);
                        this.pendingRpcRequests.delete(reqId);
                    }
                    this.rpcChunks.delete(reqId);
                    throw err;
                }
            }

            case 'mesh.configureRelayTrust': {
                this.requirePermission('mesh_direct');
                const isPrivCorp = this.manifest.exportable === false && Boolean(this.manifest.distribution && this.manifest.distribution !== 'public');
                if (!isPrivCorp) {
                    throw new Error('mesh.configureRelayTrust está restringido a MiniApps corporativas no exportables.');
                }
                const hostDid = String(params?.hostDid || '').trim();
                const relayUrl = String(params?.relayUrl || '').trim();
                const lanRelayUrl = String(params?.lanRelayUrl || '').trim();
                const x25519PubHex = String(params?.x25519PubHex || '').trim();
                const trustedDids = Array.isArray(params?.trustedDids) ? params.trustedDids.map(String) : null;
                if (hostDid && x25519PubHex) {
                    if (!/^[0-9a-f]{64}$/i.test(x25519PubHex)) {
                        throw new Error('x25519PubHex inválido (se requieren 64 hex chars).');
                    }
                    setPeerX25519Key(hostDid, x25519PubHex);
                }
                if (hostDid) {
                    try {
                        const { mqttRelay } = await import('../mesh/mqttRelayTransport');
                        mqttRelay.subscribeBeaconForDid(hostDid);
                    } catch {}
                }
                // Push remote tunnel first (lower priority), then LAN WSS with priority=true so LAN stays first
                const candidateRelays = [
                    ...(relayUrl ? [{ url: relayUrl, prio: !lanRelayUrl }] : []),
                    ...(lanRelayUrl ? [{ url: lanRelayUrl, prio: true }] : []),
                ];
                for (const cand of candidateRelays) {
                    const rUrl = cand.url;
                    let parsedRelay: URL;
                    try {
                        parsedRelay = new URL(rUrl);
                    } catch {
                        throw new Error('relayUrl inválida.');
                    }
                    const okRelay =
                        parsedRelay.protocol === 'wss:' ||
                        (parsedRelay.protocol === 'ws:' && ['127.0.0.1', 'localhost', '::1'].includes(parsedRelay.hostname));
                    if (!okRelay) {
                        throw new Error('relayUrl debe usar wss:// (o ws:// solo en loopback).');
                    }
                    try {
                        const { blindRelay } = await import('../mesh/blindRelayTransport');
                        blindRelay.addDynamicRelayEndpoint(rUrl, cand.prio);
                    } catch {}
                }
                if (trustedDids) {
                    try {
                        const { HiveMindEngine } = await import('../network/hiveMindEngine');
                        HiveMindEngine.setTrustedHiveDids(trustedDids, params?.strict !== false);
                    } catch {}
                }
                return { configured: true, hostDid: hostDid || null, e2eReady: Boolean(hostDid && getPeerX25519Key(hostDid)) };
            }

            // --- 3. Pasarela de Pagos Multi-Rail ---
            case 'payments.requestPayment':
                this.requirePermission('payments');
                const intent: PaymentIntentRequest = params;
                return await redPaymentGateway.processPayment(intent, this.context.userDid);

            case 'payments.getBalance':
                this.requirePermission('payments');
                const web3 = Web3BridgeEngine.getInstance();
                return {
                    voucherBalance: MonetizationEngine.getProStatus().credits,
                    web3: web3.getState(),
                };

            // --- 4. Almacenamiento Aislado y Cifrado AES-256-GCM (Keystore / WebCrypto) ---
            case 'storage.getItem': {
                this.requirePermission('storage');
                const keyName = String(params?.key || '');
                const fullKey = this.storagePrefix + keyName;
                let rawVal = localStorage.getItem(fullKey);
                let aadKey = `storage:${fullKey}`;
                if (!rawVal && !this.manifest.id.includes('_')) {
                    const legacyKey = `red_app_storage_${this.manifest.id}_${keyName}`;
                    rawVal = localStorage.getItem(legacyKey);
                    aadKey = `storage:${legacyKey}`;
                }
                if (!rawVal) return null;
                try {
                    const plainVal = await DeviceKeyVault.decryptText(rawVal, aadKey);
                    try {
                        return JSON.parse(plainVal);
                    } catch {
                        return plainVal;
                    }
                } catch {
                    return null;
                }
            }

            case 'storage.setItem': {
                this.requirePermission('storage');
                if (!params?.key) throw new Error("Key es requerida");
                const fullKey = this.storagePrefix + String(params.key);
                const sealedVal = await DeviceKeyVault.encryptText(
                    JSON.stringify(params.value ?? null),
                    `storage:${fullKey}`
                );
                localStorage.setItem(fullKey, sealedVal);
                return { success: true, encrypted: true };
            }

            case 'storage.removeItem':
                this.requirePermission('storage');
                localStorage.removeItem(this.storagePrefix + params?.key);
                if (!this.manifest.id.includes('_')) {
                    localStorage.removeItem(`red_app_storage_${this.manifest.id}_${params?.key}`);
                }
                return { success: true };

            case 'storage.clear':
                this.requirePermission('storage');
                Object.keys(localStorage).forEach(k => {
                    if (k.startsWith(this.storagePrefix)) {
                        localStorage.removeItem(k);
                    }
                });
                return { success: true };

            case 'storage.exportFile': {
                this.requirePermission('storage');
                const rawName = String(params?.filename || 'export.txt').split(/[/\\]/).pop() || 'export.txt';
                let safeName = rawName.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/^\.+/, '');
                if (!/\.(csv|json|txt)$/i.test(safeName)) {
                    safeName = `${safeName || 'export'}.txt`;
                }
                const content = String(params?.content ?? '');
                const mime = String(params?.mime || 'text/plain;charset=utf-8');
                const shouldShare = Boolean(params?.share);

                try {
                    const { Capacitor } = await import('@capacitor/core');
                    if (Capacitor.isNativePlatform()) {
                        const { Filesystem, Directory, Encoding } = await import('@capacitor/filesystem');
                        const safeFolder = String(params?.folder || 'RED_Exports').replace(/[^a-zA-Z0-9_-]/g, '_') || 'RED_Exports';
                        const docRes = await Filesystem.writeFile({
                            path: `${safeFolder}/${safeName}`,
                            data: content,
                            directory: Directory.Documents,
                            encoding: Encoding.UTF8,
                            recursive: true,
                        });
                        if (shouldShare) {
                            const { Share } = await import('@capacitor/share');
                            const cacheRes = await Filesystem.writeFile({
                                path: safeName,
                                data: content,
                                directory: Directory.Cache,
                                encoding: Encoding.UTF8,
                                recursive: true,
                            });
                            await Share.share({
                                title: safeName,
                                text: params?.shareText || this.manifest.name || 'Archivo exportado desde RED',
                                url: cacheRes.uri,
                            });
                        }
                        return {
                            saved: true,
                            native: true,
                            path: `Documents/${safeFolder}/${safeName}`,
                            uri: docRes.uri,
                            shared: shouldShare,
                        };
                    }
                } catch (nativeErr) {
                    console.warn('[RedSDKBridge] storage.exportFile native fallback:', nativeErr);
                }

                if (typeof document !== 'undefined') {
                    const blob = new Blob([content], { type: mime });
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement('a');
                    a.href = url;
                    a.download = safeName;
                    document.body.appendChild(a);
                    a.click();
                    document.body.removeChild(a);
                    setTimeout(() => URL.revokeObjectURL(url), 1000);
                    return { saved: true, native: false, path: safeName, shared: false };
                }
                return { saved: false, native: false, path: safeName, shared: false };
            }

            case 'storage.outboxPush': {
                this.requirePermission('storage');
                const queue = String(params?.queue || 'default').trim() || 'default';
                const item = params?.item ?? {};
                const id = String(item?.id || `ob_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`);
                const rec = {
                    key: `${this.manifest.id}:${queue}:${id}`,
                    appId: this.manifest.id,
                    queue,
                    id,
                    payload: item,
                    createdAt: Date.now(),
                };
                await this.outboxPut(rec);
                return { ok: true, id, queue };
            }

            case 'storage.outboxList': {
                this.requirePermission('storage');
                const queue = String(params?.queue || 'default').trim() || 'default';
                const items = await this.outboxQuery(queue);
                return { queue, items };
            }

            case 'storage.outboxRemove': {
                this.requirePermission('storage');
                const queue = String(params?.queue || 'default').trim() || 'default';
                const id = String(params?.id || '').trim();
                if (!id) throw new Error('id requerido para outboxRemove');
                await this.outboxDelete(`${this.manifest.id}:${queue}:${id}`);
                return { removed: true, id };
            }

            // --- 5. Inteligencia Artificial Offline Real (LocalAIEngine ONNX WASM) ---
            case 'ai.prompt': {
                this.requirePermission('ai');
                const query = params?.query || '';
                if (!query.trim()) {
                    return {
                        response: 'Consulta vacía.',
                        model: 'RED-LocalAI-Engine',
                        latencyMs: 0
                    };
                }
                const startTime = Date.now();
                try {
                    const aiResult = await queryAICopilot(query, this.manifest.name, params?.options);
                    return {
                        response: aiResult.answer,
                        model: aiResult.source || 'RED-Unified-AI',
                        topicCategory: aiResult.topic_category,
                        confidence: 0.95,
                        latencyMs: aiResult.execution_time_ms || (Date.now() - startTime),
                    };
                } catch (aiErr: any) {
                    console.warn('[RedSDKBridge] queryAICopilot fallback error:', aiErr);
                    return {
                        response: `[RED AI]: No se pudo procesar la inferencia (${aiErr?.message || 'error'}).`,
                        model: 'RED-Local-Fallback',
                        latencyMs: Date.now() - startTime,
                    };
                }
            }

            case 'ai.getEngineStatus': {
                this.requirePermission('ai');
                const { ModelManager } = await import('../ai/modelManager');
                const { RED_EDITION } = await import('./editionCatalog');
                await ModelManager.discoverExternalGgufModels().catch(() => 0);
                const mem = await ModelManager.getDeviceMemoryStatus();
                const sovereign = ModelManager.getSovereignEndpoint();
                const activeModel = ModelManager.getActiveModel();
                return {
                    edition: RED_EDITION,
                    sovereignUrl: sovereign?.url || null,
                    sovereignModel: sovereign?.modelName || null,
                    activeLocalModel: activeModel?.name || null,
                    activeLocalDownloaded: Boolean(activeModel?.isDownloaded),
                    totalRamMb: mem.totalRamMb,
                    availRamMb: mem.availRamMb,
                    externalGgufCount: mem.externalGgufFiles.length,
                };
            }

            // --- 6. Sensores y Hardware ---
            case 'sensors.getLocation':
                this.requirePermission('sensors');
                try {
                    const loc = await TacticalLocationEngine.getEmergencyLocation(5000);
                    if (loc && TacticalLocationEngine.isValidCoordinates(loc.lat, loc.lon)) {
                        return {
                            latitude: loc.lat,
                            longitude: loc.lon,
                            altitude: loc.alt ?? null,
                            accuracy: loc.accuracy ?? null,
                            timestamp: loc.timestamp,
                        };
                    }
                } catch {}
                return { latitude: null, longitude: null, altitude: null, accuracy: null, timestamp: Date.now() };

            case 'clipboard.writeText': {
                this.requirePermission('clipboard');
                const textToCopy = String(params?.text ?? '');
                try {
                    const { Capacitor } = await import('@capacitor/core');
                    if (Capacitor.isNativePlatform()) {
                        const { Clipboard } = await import('@capacitor/clipboard');
                        await Clipboard.write({ string: textToCopy });
                        return { copied: true, native: true };
                    }
                } catch {}
                if (typeof window !== 'undefined' && navigator?.clipboard?.writeText) {
                    try {
                        await navigator.clipboard.writeText(textToCopy);
                        return { copied: true };
                    } catch {}
                }
                if (typeof document !== 'undefined') {
                    const ta = document.createElement('textarea');
                    ta.value = textToCopy;
                    ta.style.position = 'fixed';
                    ta.style.opacity = '0';
                    ta.style.pointerEvents = 'none';
                    document.body.appendChild(ta);
                    ta.select();
                    document.execCommand('copy');
                    document.body.removeChild(ta);
                    return { copied: true };
                }
                return { copied: false };
            }

            case 'media.capturePhoto': {
                this.requirePermission('camera');
                return await this.captureCompressedPhoto(Number(params?.maxDim || 1280), Number(params?.quality || 0.78));
            }

            case 'media.saveVaultMedia': {
                this.requirePermission('storage');
                const nsPrefix = `miniapp::${this.manifest.id}::`;
                const idRaw = String(params?.id || '').trim() || `media_${Date.now()}`;
                const scopedId = idRaw.startsWith(nsPrefix) ? idRaw : `${nsPrefix}${idRaw.replace(/^red_vault:\/\//i, '')}`;
                const dataUrl = String(params?.dataUrl || '');
                const mimeType = String(params?.mimeType || 'image/jpeg');
                if (!dataUrl) throw new Error('dataUrl requerido para saveVaultMedia');
                const uri = await indexedMediaVault.saveMedia(scopedId, dataUrl, mimeType, { appId: this.manifest.id });
                const hashHex = bytesToHex(sha256(new TextEncoder().encode(dataUrl)));
                return { uri, sha256: hashHex, encrypted: uri.startsWith('red_vault://') };
            }

            case 'media.getVaultMedia': {
                this.requirePermission('storage');
                const nsPrefix = `miniapp::${this.manifest.id}::`;
                const idOrUri = String(params?.idOrUri || '').trim();
                if (!idOrUri) return { dataUrl: '' };
                const bareId = idOrUri.replace(/^red_vault:\/\//i, '');
                const scopedId = bareId.startsWith(nsPrefix) ? bareId : `${nsPrefix}${bareId}`;
                let dataUrl = await indexedMediaVault.resolveMediaUrl(`red_vault://${scopedId}`);
                if (!dataUrl && !this.manifest.id.includes('_')) {
                    const legacyPrefix = `miniapp_${this.manifest.id}_`;
                    const legacyId = bareId.startsWith(legacyPrefix) ? bareId : `${legacyPrefix}${bareId}`;
                    dataUrl = await indexedMediaVault.resolveMediaUrl(`red_vault://${legacyId}`);
                }
                return { dataUrl: dataUrl || '' };
            }

            case 'media.deleteVaultMedia': {
                this.requirePermission('storage');
                const nsPrefix = `miniapp::${this.manifest.id}::`;
                const idOrUri = String(params?.idOrUri || '').trim();
                if (idOrUri) {
                    const bareId = idOrUri.replace(/^red_vault:\/\//i, '');
                    const scopedId = bareId.startsWith(nsPrefix) ? bareId : `${nsPrefix}${bareId}`;
                    await indexedMediaVault.deleteMedia(scopedId);
                    if (!this.manifest.id.includes('_')) {
                        const legacyPrefix = `miniapp_${this.manifest.id}_`;
                        const legacyId = bareId.startsWith(legacyPrefix) ? bareId : `${legacyPrefix}${bareId}`;
                        await indexedMediaVault.deleteMedia(legacyId);
                    }
                }
                return { deleted: true };
            }

            case 'media.scanBarcode': {
                this.requirePermission('camera');
                // Tier 1: @capacitor-community/barcode-scanner nativo en Android/iOS
                try {
                    const { Capacitor } = await import('@capacitor/core');
                    if (Capacitor.isNativePlatform()) {
                        const { BarcodeScanner } = await import('@capacitor-community/barcode-scanner');
                        const perm = await BarcodeScanner.checkPermission({ force: true });
                        if (perm.granted) {
                            document.documentElement.classList.add('scanner-active');
                            document.body.classList.add('scanner-active');
                            const overlay = document.createElement('div');
                            overlay.className = 'scanner-viewfinder-overlay';
                            overlay.style.cssText = 'position:fixed;inset:0;z-index:2147483647;display:flex;flex-direction:column;justify-content:space-between;align-items:center;padding:36px 20px;background:transparent;pointer-events:auto;';
                            overlay.innerHTML =
                                '<div style="background:rgba(15,23,42,0.85);color:#f8fafc;padding:8px 16px;border-radius:999px;font-size:13px;font-weight:600;border:1px solid rgba(34,211,238,0.4);">Apunta al código QR / barras</div>' +
                                '<div style="width:240px;height:240px;border:2px solid #22d3ee;border-radius:16px;pointer-events:none;box-shadow:0 0 0 9999px rgba(0,0,0,0.35);"></div>' +
                                '<button type="button" id="redsdk-scanner-cancel-btn" style="background:#dc2626;color:#fff;border:none;border-radius:12px;padding:14px 28px;font-weight:700;font-size:16px;cursor:pointer;pointer-events:auto;">✕ Cancelar / Entrada manual</button>';
                            document.body.appendChild(overlay);
                            let cancelled = false;
                            let resolveCancel!: (v: { hasContent: boolean; content?: string; format?: string }) => void;
                            const cancelPromise = new Promise<{ hasContent: boolean; content?: string; format?: string }>((res) => {
                                resolveCancel = res;
                            });
                            const cancelScan = () => {
                                if (cancelled) return;
                                cancelled = true;
                                resolveCancel({ hasContent: false });
                                (BarcodeScanner.stopScan as any)({ resolveScan: true }).catch(() => {});
                                BarcodeScanner.showBackground().catch(() => {});
                            };
                            const cancelBtn = overlay.querySelector('#redsdk-scanner-cancel-btn') as HTMLButtonElement | null;
                            if (cancelBtn) {
                                cancelBtn.onclick = cancelScan;
                            }
                            const unregisterBack = BackHandlerRegistry.register(() => {
                                cancelScan();
                                return true;
                            });
                            try {
                                await BarcodeScanner.hideBackground();
                                const scanRes = await Promise.race([BarcodeScanner.startScan(), cancelPromise]);
                                if (!cancelled && scanRes?.hasContent && scanRes.content) {
                                    return {
                                        supported: true,
                                        cancelled: false,
                                        rawValue: String(scanRes.content),
                                        format: String(scanRes.format || 'native'),
                                    };
                                }
                                return { supported: true, cancelled: true, rawValue: null, format: null };
                            } finally {
                                unregisterBack();
                                overlay.remove();
                                try { await BarcodeScanner.showBackground(); } catch {}
                                try { await (BarcodeScanner.stopScan as any)({ resolveScan: true }); } catch {}
                                document.documentElement.classList.remove('scanner-active');
                                document.body.classList.remove('scanner-active');
                            }
                        }
                    }
                } catch {}

                // Tier 2: Web BarcodeDetector + captura comprimida
                const Detector = (typeof window !== 'undefined' ? (window as any).BarcodeDetector : undefined);
                const photo = await this.captureCompressedPhoto(1600, 0.88);
                if (photo.cancelled || !photo.dataUrl) {
                    return { supported: !!Detector, cancelled: true, rawValue: null, format: null };
                }
                if (Detector) {
                    try {
                        const img = await new Promise<HTMLImageElement>((resolve, reject) => {
                            const el = new Image();
                            el.onload = () => resolve(el);
                            el.onerror = () => reject(new Error('No se pudo decodificar la imagen capturada.'));
                            el.src = photo.dataUrl!;
                        });
                        const detector = new Detector({ formats: ['qr_code', 'code_128', 'code_39', 'ean_13', 'ean_8', 'data_matrix'] });
                        const codes = await detector.detect(img);
                        if (codes && codes.length > 0) {
                            return { supported: true, cancelled: false, rawValue: String(codes[0].rawValue || ''), format: String(codes[0].format || '') };
                        }
                    } catch {}
                }
                // Tier 3: devolver foto comprimida para decodificacion asistida (NPU / Base)
                return {
                    supported: !!Detector,
                    cancelled: false,
                    rawValue: null,
                    format: null,
                    fallbackPhotoDataUrl: photo.dataUrl,
                };
            }

            case 'media.startAudioCapture': {
                this.requirePermission('microphone');
                const windowMs = Math.max(3000, Math.min(20000, Number(params?.windowMs || 8000)));
                this.audioMinBytes = Math.max(100, Number(params?.minBytes || 400));
                if (params?.background === true) {
                    const { Capacitor, registerPlugin } = await import('@capacitor/core');
                    if (Capacitor.isNativePlatform()) {
                        const nativeCap = registerPlugin<any>('RedAudioCapture');
                        const res = await nativeCap.startCapture({
                            sessionId: params?.sessionId ? String(params.sessionId) : '',
                            windowMs,
                            maxMinutes: Number(params?.maxMinutes || 60),
                            minBatteryPct: Number(params?.minBatteryPct || 15),
                            silenceStopMinutes: Number(params?.silenceStopMinutes || 10),
                        });
                        this.nativeBackgroundAudioActive = true;
                        return res;
                    }
                }
                return await this.startAudioCaptureInternal(windowMs);
            }

            case 'media.pauseAudioCapture': {
                this.requirePermission('microphone');
                const { Capacitor, registerPlugin } = await import('@capacitor/core');
                if (Capacitor.isNativePlatform()) {
                    const nativeCap = registerPlugin<any>('RedAudioCapture');
                    return await nativeCap.pauseCapture();
                }
                return { paused: false, unsupported: true };
            }

            case 'media.resumeAudioCapture': {
                this.requirePermission('microphone');
                const { Capacitor, registerPlugin } = await import('@capacitor/core');
                if (Capacitor.isNativePlatform()) {
                    const nativeCap = registerPlugin<any>('RedAudioCapture');
                    return await nativeCap.resumeCapture();
                }
                return { resumed: false, unsupported: true };
            }

            case 'media.getAudioCaptureStatus': {
                this.requirePermission('microphone');
                const { Capacitor, registerPlugin } = await import('@capacitor/core');
                if (Capacitor.isNativePlatform()) {
                    const nativeCap = registerPlugin<any>('RedAudioCapture');
                    const st = await nativeCap.getStatus();
                    this.nativeBackgroundAudioActive = Boolean(st?.running);
                    return st;
                }
                return {
                    running: Boolean(this.audioRecorder && this.audioRecorder.state === 'recording'),
                    paused: false,
                    seq: this.audioSeq,
                    background: false,
                };
            }

            case 'media.drainPendingAudioChunks': {
                this.requirePermission('microphone');
                const { Capacitor, registerPlugin } = await import('@capacitor/core');
                if (Capacitor.isNativePlatform()) {
                    const nativeCap = registerPlugin<any>('RedAudioCapture');
                    if (params?.sessionId && params?.chunkName) {
                        return await nativeCap.readChunkBase64({
                            sessionId: String(params.sessionId),
                            chunkName: String(params.chunkName),
                        });
                    }
                    return await nativeCap.listPendingChunks({
                        sessionId: params?.sessionId ? String(params.sessionId) : '',
                    });
                }
                return { chunks: [] };
            }

            case 'media.ackAudioChunk': {
                this.requirePermission('microphone');
                const { Capacitor, registerPlugin } = await import('@capacitor/core');
                if (Capacitor.isNativePlatform()) {
                    const nativeCap = registerPlugin<any>('RedAudioCapture');
                    return await nativeCap.ackChunk({
                        sessionId: String(params?.sessionId || ''),
                        chunkName: String(params?.chunkName || ''),
                    });
                }
                return { acked: false };
            }

            case 'media.checkAudioPermissions': {
                this.requirePermission('microphone');
                const { Capacitor, registerPlugin } = await import('@capacitor/core');
                if (Capacitor.isNativePlatform()) {
                    const nativeCap = registerPlugin<any>('RedAudioCapture');
                    return await nativeCap.checkPermissions();
                }
                return { microphone: true, notifications: true };
            }

            case 'media.requestAudioPermissions': {
                this.requirePermission('microphone');
                const { Capacitor, registerPlugin } = await import('@capacitor/core');
                if (Capacitor.isNativePlatform()) {
                    const nativeCap = registerPlugin<any>('RedAudioCapture');
                    return await nativeCap.requestCapturePermissions();
                }
                return { microphone: true, notifications: true };
            }

            case 'media.isOnWifi': {
                const { Capacitor, registerPlugin } = await import('@capacitor/core');
                if (Capacitor.isNativePlatform()) {
                    const nativeCap = registerPlugin<any>('RedAudioCapture');
                    return await nativeCap.isOnWifi();
                }
                return { wifi: true };
            }

            case 'media.stopAudioCapture': {
                this.requirePermission('microphone');
                try {
                    const { Capacitor, registerPlugin } = await import('@capacitor/core');
                    if (Capacitor.isNativePlatform()) {
                        const nativeCap = registerPlugin<any>('RedAudioCapture');
                        await nativeCap.stopCapture();
                    }
                } catch {}
                this.nativeBackgroundAudioActive = false;
                await this.stopAudioCaptureInternal();
                return { stopped: true, seq: this.audioSeq };
            }

            case 'media.pickFile': {
                this.requirePermission('storage');
                const accept = String(params?.accept || '*/*');
                const maxBytes = Math.min(8 * 1024 * 1024, Math.max(1024, Number(params?.maxBytes || 8 * 1024 * 1024)));
                return await this.pickFileInternal(accept, maxBytes);
            }

            case 'media.openLiveVisionSession': {
                this.requirePermission('camera');
                const config: LiveVisionSessionConfig = {
                    title: params?.title ? String(params.title) : 'Live Vision',
                    modes: Array.isArray(params?.modes) ? params.modes : undefined,
                    defaultMode: params?.defaultMode ? String(params.defaultMode) : undefined,
                    enableAudio: params?.enableAudio !== false,
                    defaultFacingMode: params?.defaultFacingMode === 'user' ? 'user' : 'environment',
                };
                if (config.enableAudio !== false) {
                    this.requirePermission('microphone');
                }
                if (!this.liveVisionHandler) {
                    throw new Error('Live Vision UI no está disponible en este contenedor.');
                }
                this.liveVisionHandler.onOpenLiveVision(
                    config,
                    (turnPayload: LiveVisionTurnPayload) => {
                        this.sendEvent('media.visionTurn', turnPayload);
                    },
                    () => {
                        this.sendEvent('media.visionClosed', { timestamp: Date.now() });
                    }
                );
                return { opened: true };
            }

            case 'media.updateLiveVisionState': {
                this.requirePermission('camera');
                if (this.liveVisionHandler) {
                    const st: LiveVisionStateUpdate = params || {};
                    this.liveVisionHandler.onUpdateLiveVision(st);
                    if (st.speak && st.answer) {
                        this.speakText(String(st.answer), st.lang || 'es-PE');
                    }
                }
                return { updated: true };
            }

            case 'media.closeLiveVisionSession': {
                this.requirePermission('camera');
                this.stopSpeech();
                if (this.liveVisionHandler) {
                    this.liveVisionHandler.onCloseLiveVision();
                }
                this.sendEvent('media.visionClosed', { reason: 'api', timestamp: Date.now() });
                return { closed: true };
            }

            case 'media.speak': {
                const text = String(params?.text || '').trim();
                const lang = String(params?.lang || 'es-PE');
                if (text) this.speakText(text, lang);
                return { spoken: Boolean(text) };
            }

            case 'ui.setHeaderTitle': {
                const nextTitle = String(params?.title || '').trim();
                if (nextTitle && this.onTitleChange) {
                    this.onTitleChange(nextTitle);
                }
                return { title: nextTitle || this.manifest.name };
            }

            case 'ui.showToast': {
                const message = String(params?.message || params || '');
                const toastType = params?.type || 'info';
                if (message) {
                    if (toastType === 'success') toast.success(message);
                    else if (toastType === 'error') toast.error(message);
                    else if (toastType === 'warning') toast.warning(message);
                    else toast.info(message);
                }
                return { shown: true };
            }

            default:
                throw new Error(`Método no soportado: ${method}`);
        }
    }

    private async captureCompressedPhoto(
        maxDim = 1280,
        quality = 0.78
    ): Promise<{ cancelled: boolean; dataUrl?: string; sha256?: string; width?: number; height?: number; bytes?: number }> {
        if (typeof document === 'undefined') {
            return { cancelled: true };
        }
        const clampedQuality = Math.min(0.95, Math.max(0.4, quality));
        let rawDataUrl = '';
        let fallbackSize = 0;

        try {
            const { Capacitor } = await import('@capacitor/core');
            if (Capacitor.isNativePlatform()) {
                const { Camera, CameraResultType, CameraSource } = await import('@capacitor/camera');
                const capPhoto = await Camera.getPhoto({
                    resultType: CameraResultType.DataUrl,
                    source: CameraSource.Prompt,
                    quality: Math.round(clampedQuality * 100),
                    width: maxDim,
                    correctOrientation: true,
                });
                if (!capPhoto?.dataUrl) {
                    return { cancelled: true };
                }
                rawDataUrl = capPhoto.dataUrl;
            }
        } catch (capErr: any) {
            const msg = String(capErr?.message || capErr || '').toLowerCase();
            if (msg.includes('cancel') || msg.includes('user cancelled')) {
                return { cancelled: true };
            }
            console.warn('[RedSDKBridge] Camera plugin fallback a input web:', capErr);
        }

        if (!rawDataUrl) {
            const file = await new Promise<File | null>((resolve) => {
                const input = document.createElement('input');
                input.type = 'file';
                input.accept = 'image/*';
                input.setAttribute('capture', 'environment');
                input.style.position = 'fixed';
                input.style.opacity = '0';
                input.style.pointerEvents = 'none';
                let settled = false;
                let focusTimer: ReturnType<typeof setTimeout> | null = null;
                const onFocus = () => {
                    focusTimer = setTimeout(() => cleanup(input.files?.[0] || null), 1800);
                };
                const cleanup = (picked: File | null) => {
                    if (settled) return;
                    settled = true;
                    window.removeEventListener('focus', onFocus);
                    if (focusTimer) clearTimeout(focusTimer);
                    input.remove();
                    resolve(picked);
                };
                input.onchange = () => cleanup(input.files?.[0] || null);
                input.addEventListener('cancel', () => cleanup(null), { once: true });
                window.addEventListener('focus', onFocus, { once: true });
                document.body.appendChild(input);
                input.click();
            });
            if (!file) {
                return { cancelled: true };
            }
            fallbackSize = file.size;
            rawDataUrl = await new Promise<string>((resolve, reject) => {
                const reader = new FileReader();
                reader.onload = () => resolve(String(reader.result || ''));
                reader.onerror = () => reject(new Error('No se pudo leer la fotografía capturada.'));
                reader.readAsDataURL(file);
            });
        }

        const img = await new Promise<HTMLImageElement>((resolve, reject) => {
            const el = new Image();
            el.onload = () => resolve(el);
            el.onerror = () => reject(new Error('Formato de imagen no válido.'));
            el.src = rawDataUrl;
        });

        const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
        const w = Math.max(1, Math.round((img.width || maxDim) * scale));
        const h = Math.max(1, Math.round((img.height || maxDim) * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        const outDataUrl = ctx
            ? (ctx.drawImage(img, 0, 0, w, h), canvas.toDataURL('image/jpeg', clampedQuality))
            : rawDataUrl;

        const b64 = outDataUrl.split(',')[1] || '';
        const binStr = atob(b64);
        const bytesArr = new Uint8Array(binStr.length);
        for (let i = 0; i < binStr.length; i++) bytesArr[i] = binStr.charCodeAt(i);
        let shaHex = '';
        if (typeof crypto !== 'undefined' && crypto.subtle) {
            const digest = await crypto.subtle.digest('SHA-256', bytesArr);
            shaHex = Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
        }
        return {
            cancelled: false,
            dataUrl: outDataUrl,
            sha256: shaHex,
            width: w,
            height: h,
            bytes: bytesArr.length || fallbackSize,
        };
    }

    private requirePermission(scope: RedPermissionScope) {
        if (!this.context.grantedPermissions.has(scope)) {
            throw new Error(`Permiso denegado: La aplicación '${this.manifest.name}' no tiene concedido el permiso '${scope}'.`);
        }
    }

    private sendResponse(requestId: string, success: boolean, data?: any, error?: string) {
        if (!this.iframeWindow) return;
        const resp: RedIPCResponse = {
            channel: 'RED_SDK',
            type: 'RED_SDK_RESPONSE',
            requestId,
            appId: this.manifest.id,
            success,
            data,
            error,
        };
        this.iframeWindow.postMessage(resp, '*');
    }

    public sendEvent(eventName: string, payload: any) {
        if (!this.iframeWindow) return;
        const evt: RedIPCEvent = {
            channel: 'RED_SDK',
            type: 'RED_SDK_EVENT',
            appId: this.manifest.id,
            eventName,
            payload,
        };
        this.iframeWindow.postMessage(evt, '*');
    }

    public resetSession() {
        this.stopSpeech();
        this.stopAudioCaptureInternal().catch(() => {});
        if (this.liveVisionHandler) {
            try { this.liveVisionHandler.onCloseLiveVision(); } catch {}
        }
        if (this.unsubscribeMeshRouter) {
            this.unsubscribeMeshRouter();
            this.unsubscribeMeshRouter = null;
        }
        for (const [, p] of this.pendingRpcRequests) {
            clearTimeout(p.timer);
            p.reject(new Error('Session reloaded'));
        }
        this.pendingRpcRequests.clear();
        this.rpcChunks.clear();
        this.meshSubscriptions.clear();
    }

    public destroy() {
        this.destroyed = true;
        this.audioSessionGen += 1;
        this.stopSpeech();
        if (!this.nativeBackgroundAudioActive) {
            this.stopAudioCaptureInternal().catch(() => {});
        }
        if (this.liveVisionHandler) {
            try { this.liveVisionHandler.onCloseLiveVision(); } catch {}
        }
        if (this.unsubscribeMeshRouter) {
            this.unsubscribeMeshRouter();
            this.unsubscribeMeshRouter = null;
        }
        for (const [, p] of this.pendingRpcRequests) {
            clearTimeout(p.timer);
            p.reject(new Error('Bridge destroyed'));
        }
        this.pendingRpcRequests.clear();
        this.rpcChunks.clear();
        this.meshSubscriptions.clear();
        this.iframeWindow = null;
    }

    private stopSpeech() {
        try {
            if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
                window.speechSynthesis.cancel();
            }
        } catch {}
    }

    private speakText(text: string, lang = 'es-PE') {
        try {
            if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
            window.speechSynthesis.cancel();
            const utter = new SpeechSynthesisUtterance(text.slice(0, 600));
            utter.lang = lang;
            utter.rate = 1.03;
            window.speechSynthesis.speak(utter);
        } catch {}
    }

    private openOutboxDb(): Promise<IDBDatabase> {
        return new Promise((resolve, reject) => {
            const req = indexedDB.open(OUTBOX_DB_NAME, 1);
            req.onupgradeneeded = () => {
                const db = req.result;
                if (!db.objectStoreNames.contains(OUTBOX_STORE)) {
                    db.createObjectStore(OUTBOX_STORE, { keyPath: 'key' });
                }
            };
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error || new Error('IndexedDB open failed'));
            req.onblocked = () => reject(new Error('IndexedDB blocked'));
        });
    }

    private async outboxPut(record: any): Promise<void> {
        const sealedPayload = await DeviceKeyVault.encryptText(
            JSON.stringify(record?.payload ?? {}),
            `outbox:${String(record?.key || '')}`
        );
        const storedRec = {
            key: String(record.key),
            appId: String(record.appId || ''),
            queue: String(record.queue || 'default'),
            id: String(record.id || ''),
            encryptedPayload: sealedPayload,
            encrypted: true,
            createdAt: Number(record.createdAt || Date.now()),
        };
        if (typeof indexedDB === 'undefined') {
            if (storedRec.encryptedPayload.length > 22000 && memoryOutbox.size >= 8) {
                const oldest = memoryOutbox.keys().next().value;
                if (oldest) memoryOutbox.delete(oldest);
            }
            memoryOutbox.set(storedRec.key, storedRec);
            return;
        }
        const db = await this.openOutboxDb();
        await new Promise<void>((resolve, reject) => {
            let closed = false;
            const closeOnce = () => {
                if (!closed) {
                    closed = true;
                    try { db.close(); } catch {}
                }
            };
            try {
                const tx = db.transaction(OUTBOX_STORE, 'readwrite');
                tx.objectStore(OUTBOX_STORE).put(storedRec);
                tx.oncomplete = () => { closeOnce(); resolve(); };
                tx.onerror = () => { closeOnce(); reject(tx.error || new Error('IndexedDB write failed')); };
                tx.onabort = () => { closeOnce(); reject(tx.error || new Error('IndexedDB transaction aborted')); };
            } catch (err) {
                closeOnce();
                reject(err);
            }
        });
    }

    private async decryptOutboxRecord(rawRec: any): Promise<any> {
        if (!rawRec || typeof rawRec !== 'object') return rawRec;
        if (typeof rawRec.encryptedPayload === 'string') {
            try {
                const plain = await DeviceKeyVault.decryptText(rawRec.encryptedPayload, `outbox:${String(rawRec.key || '')}`);
                return {
                    ...rawRec,
                    payload: JSON.parse(plain),
                };
            } catch {
                return { ...rawRec, payload: null, decryptError: true };
            }
        }
        return rawRec;
    }

    private async outboxQuery(queue: string): Promise<any[]> {
        const prefix = `${this.manifest.id}:${queue}:`;
        if (typeof indexedDB === 'undefined') {
            const rawList = Array.from(memoryOutbox.values())
                .filter((v) => String(v.key || '').startsWith(prefix))
                .sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
            return await Promise.all(rawList.map((r) => this.decryptOutboxRecord(r)));
        }
        const db = await this.openOutboxDb();
        const rawList = await new Promise<any[]>((resolve, reject) => {
            let closed = false;
            const closeOnce = () => {
                if (!closed) {
                    closed = true;
                    try { db.close(); } catch {}
                }
            };
            try {
                const tx = db.transaction(OUTBOX_STORE, 'readonly');
                const req = tx.objectStore(OUTBOX_STORE).getAll();
                req.onsuccess = () => {
                    closeOnce();
                    const list = (req.result || [])
                        .filter((v: any) => String(v?.key || '').startsWith(prefix))
                        .sort((a: any, b: any) => (a.createdAt || 0) - (b.createdAt || 0));
                    resolve(list);
                };
                req.onerror = () => { closeOnce(); reject(req.error || new Error('IndexedDB query failed')); };
                tx.onerror = () => { closeOnce(); reject(tx.error || new Error('IndexedDB query tx failed')); };
                tx.onabort = () => { closeOnce(); reject(tx.error || new Error('IndexedDB query aborted')); };
            } catch (err) {
                closeOnce();
                reject(err);
            }
        });
        return await Promise.all(rawList.map((r) => this.decryptOutboxRecord(r)));
    }

    private async outboxDelete(key: string): Promise<void> {
        if (typeof indexedDB === 'undefined') {
            memoryOutbox.delete(key);
            return;
        }
        const db = await this.openOutboxDb();
        await new Promise<void>((resolve, reject) => {
            let closed = false;
            const closeOnce = () => {
                if (!closed) {
                    closed = true;
                    try { db.close(); } catch {}
                }
            };
            try {
                const tx = db.transaction(OUTBOX_STORE, 'readwrite');
                tx.objectStore(OUTBOX_STORE).delete(key);
                tx.oncomplete = () => { closeOnce(); resolve(); };
                tx.onerror = () => { closeOnce(); reject(tx.error || new Error('IndexedDB delete failed')); };
                tx.onabort = () => { closeOnce(); reject(tx.error || new Error('IndexedDB delete aborted')); };
            } catch (err) {
                closeOnce();
                reject(err);
            }
        });
    }

    private async blobToBase64(blob: Blob): Promise<string> {
        const buf = await blob.arrayBuffer();
        const bytes = new Uint8Array(buf);
        let bin = '';
        const chunk = 0x8000;
        for (let i = 0; i < bytes.length; i += chunk) {
            bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
        }
        return btoa(bin);
    }

    private pickSupportedAudioMime(): string | undefined {
        if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
            return undefined;
        }
        const candidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4'];
        return candidates.find((m) => MediaRecorder.isTypeSupported(m));
    }

    private spawnAudioWindow(stream: MediaStream) {
        const mime = this.pickSupportedAudioMime();
        const mr = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
        const parts: BlobPart[] = [];
        const winStart = (Date.now() - this.audioStartTs) / 1000.0;

        mr.ondataavailable = (ev) => {
            if (ev.data && ev.data.size > 0) parts.push(ev.data);
        };
        mr.onstop = async () => {
            const winEnd = (Date.now() - this.audioStartTs) / 1000.0;
            const full = new Blob(parts, { type: mr.mimeType || mime || 'audio/webm' });
            try {
                if (full.size >= this.audioMinBytes && !this.destroyed) {
                    const base64 = await this.blobToBase64(full);
                    this.audioSeq += 1;
                    const ext = full.type.includes('mp4') ? 'm4a' : full.type.includes('ogg') ? 'ogg' : 'webm';
                    this.sendEvent('media.audioChunk', {
                        seq: this.audioSeq,
                        base64,
                        mime: full.type || mime || 'audio/webm',
                        filename: `chunk_${this.audioSeq}.${ext}`,
                        startSec: Math.max(0, winStart),
                        endSec: Math.max(winStart, winEnd),
                        bytes: full.size,
                        timestamp: Date.now(),
                    });
                }
            } catch {} finally {
                if (this.audioStopFlushResolver && this.stoppingRecorder === mr) {
                    const resolveFlush = this.audioStopFlushResolver;
                    this.audioStopFlushResolver = null;
                    this.stoppingRecorder = null;
                    resolveFlush();
                }
            }
        };
        mr.start();
        this.audioRecorder = mr;
    }

    private async startAudioCaptureInternal(windowMs: number): Promise<{ started: boolean; windowMs: number }> {
        await this.stopAudioCaptureInternal();
        if (this.destroyed) {
            throw new Error('Bridge destroyed');
        }
        if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
            throw new Error('Captura de micrófono no soportada en este dispositivo.');
        }
        const gen = ++this.audioSessionGen;
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        if (this.destroyed || gen !== this.audioSessionGen) {
            stream.getTracks().forEach((t) => { try { t.stop(); } catch {} });
            throw new Error('Captura de audio cancelada.');
        }
        this.audioStream = stream;
        this.audioStartTs = Date.now();
        this.audioSeq = 0;

        let lock: any = null;
        try {
            if ('wakeLock' in navigator && (navigator as any).wakeLock?.request) {
                lock = await (navigator as any).wakeLock.request('screen');
            }
        } catch {}
        if (this.destroyed || gen !== this.audioSessionGen) {
            if (lock) { try { await lock.release(); } catch {} }
            stream.getTracks().forEach((t) => { try { t.stop(); } catch {} });
            if (this.audioStream === stream) this.audioStream = null;
            throw new Error('Captura de audio cancelada.');
        }
        this.wakeLockSentinel = lock;

        try {
            this.spawnAudioWindow(stream);
        } catch (err) {
            await this.stopAudioCaptureInternal();
            throw err;
        }
        this.audioInterval = setInterval(() => {
            if (!this.audioStream || this.destroyed || gen !== this.audioSessionGen) return;
            const prev = this.audioRecorder;
            if (prev && prev.state === 'recording') {
                try { prev.stop(); } catch {}
            }
            try {
                this.spawnAudioWindow(this.audioStream);
            } catch {}
        }, windowMs);

        return { started: true, windowMs };
    }

    private async stopAudioCaptureInternal(): Promise<void> {
        this.audioSessionGen += 1;
        if (this.audioInterval) {
            clearInterval(this.audioInterval);
            this.audioInterval = null;
        }
        if (this.audioRecorder && this.audioRecorder.state === 'recording') {
            const mrToStop = this.audioRecorder;
            this.stoppingRecorder = mrToStop;
            const flushPromise = new Promise<void>((resolve) => {
                const timer = setTimeout(() => {
                    this.audioStopFlushResolver = null;
                    this.stoppingRecorder = null;
                    resolve();
                }, 2500);
                this.audioStopFlushResolver = () => {
                    clearTimeout(timer);
                    resolve();
                };
            });
            try {
                mrToStop.stop();
                await flushPromise;
            } catch {
                if (this.audioStopFlushResolver) {
                    const fn = this.audioStopFlushResolver;
                    this.audioStopFlushResolver = null;
                    this.stoppingRecorder = null;
                    fn();
                }
            }
        }
        this.audioRecorder = null;
        if (this.audioStream) {
            this.audioStream.getTracks().forEach((t) => {
                try { t.stop(); } catch {}
            });
            this.audioStream = null;
        }
        if (this.wakeLockSentinel) {
            try { await this.wakeLockSentinel.release(); } catch {}
            this.wakeLockSentinel = null;
        }
    }

    private async pickFileInternal(
        accept: string,
        maxBytes: number
    ): Promise<{ cancelled: boolean; filename?: string; mime?: string; size?: number; base64?: string; sha256?: string }> {
        if (typeof document === 'undefined') return { cancelled: true };
        const file = await new Promise<File | null>((resolve) => {
            const input = document.createElement('input');
            input.type = 'file';
            input.accept = accept;
            input.style.position = 'fixed';
            input.style.opacity = '0';
            input.style.pointerEvents = 'none';
            let settled = false;
            let focusTimer: ReturnType<typeof setTimeout> | null = null;
            const onFocus = () => {
                focusTimer = setTimeout(() => { if (!settled) cleanup(input.files?.[0] || null); }, 1800);
            };
            const cleanup = (picked: File | null) => {
                if (settled) return;
                settled = true;
                window.removeEventListener('focus', onFocus);
                if (focusTimer) clearTimeout(focusTimer);
                input.remove();
                resolve(picked);
            };
            input.onchange = () => cleanup(input.files?.[0] || null);
            input.addEventListener('cancel', () => cleanup(null), { once: true });
            window.addEventListener('focus', onFocus, { once: true });
            document.body.appendChild(input);
            input.click();
        });
        if (!file) return { cancelled: true };
        if (file.size > maxBytes) {
            const limitLabel = maxBytes < 1024 * 1024
                ? `${Math.max(1, Math.round(maxBytes / 1024))} KB`
                : `${(maxBytes / (1024 * 1024)).toFixed(1).replace(/\.0$/, '')} MB`;
            throw new Error(`El archivo excede el límite de ${limitLabel}.`);
        }
        const buf = await file.arrayBuffer();
        const bytes = new Uint8Array(buf);
        let shaHex = '';
        if (typeof crypto !== 'undefined' && crypto.subtle) {
            const digest = await crypto.subtle.digest('SHA-256', bytes);
            shaHex = Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
        }
        let bin = '';
        const chunk = 0x8000;
        for (let i = 0; i < bytes.length; i += chunk) {
            bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
        }
        return {
            cancelled: false,
            filename: file.name,
            mime: file.type || 'application/octet-stream',
            size: file.size,
            base64: btoa(bin),
            sha256: shaHex,
        };
    }
}

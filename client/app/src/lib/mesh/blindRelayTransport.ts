/**
 * blindRelayTransport.ts — RED Sovereign Blind Relay & DePIN Transit Transport
 * 
 * Provides guaranteed, zero-knowledge message forwarding and WebRTC signaling
 * across mobile devices and browsers worldwide via community-hosted, high-performance
 * Rust relays (red-node blind_relay).
 * 
 * Guarantees:
 * - Zero Plaintext Inspection: all payloads are end-to-end encrypted (Noise / ML-KEM-768).
 * - Multi-Relay Fault Tolerance: automatic parallel connectivity and sub-100ms failover.
 * - Full P2P WebRTC Signaling: negotiates direct DataChannels so relays only handle initial contact.
 */

import { ed25519 } from '@noble/curves/ed25519.js';
import { unifiedPush } from '../network/UnifiedPushManager';
import { RED_VERSION } from '../version';

export interface BlindRelayMessage {
    type: 'register' | 'challenge' | 'relay' | 'signal' | 'ping' | 'pong' | 'ack' | 'delivery' | 'signal_delivery';
    peer_id?: string;
    target_peer_id?: string;
    from_peer_id?: string;
    payload?: string;
    signal_data?: any;
    timestamp?: number;
    status?: string;
    version?: string;
    push_endpoint?: string;
    nonce?: string;
    pubkey_hex?: string;
    signature_hex?: string;
}

export class BlindRelayTransport {
    private sockets: Map<string, WebSocket> = new Map();
    private myId: string = '';
    private messageListeners: ((msg: { from: string; payload: Uint8Array }) => void)[] = [];
    private signalingListeners: ((msg: any) => void)[] = [];
    private connectListeners: (() => void)[] = [];
    private pingTimer: any = null;
    public isConnected: boolean = false;
    private reconnectTimers: Map<string, any> = new Map();
    private registerFallbackTimers: Map<WebSocket, any> = new Map();
    private registeredSockets: Set<WebSocket> = new Set();
    private seenPayloadHashes: Set<string> = new Set();
    private dynamicEndpoints: string[] = [];
    private verifiedBeaconSeq: Map<string, number> = new Map();

    // Default Sovereign Relay Seed Pool
    // Users can run `red-node relay` on any server and add it to localStorage or env
    private static readonly DEFAULT_RELAY_POOL: string[] = [
        // Local node fallback (desktop / dev / local mesh node: 7331 desktop, 7333 mobile)
        'ws://127.0.0.1:7331/relay/ws',
        'ws://localhost:7331/relay/ws',
        'ws://127.0.0.1:7333/relay/ws',
        'ws://localhost:7333/relay/ws',
    ];

    private static readonly HEX_LUT: string[] = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, '0'));

    private bytesToHex(bytes: Uint8Array): string {
        let hex = '';
        for (let i = 0; i < bytes.length; i++) {
            hex += BlindRelayTransport.HEX_LUT[bytes[i]];
        }
        return hex;
    }

    private hexToBytes(hex: string): Uint8Array {
        const len = hex.length;
        const bytes = new Uint8Array(len >>> 1);
        for (let i = 0; i < len; i += 2) {
            bytes[i >>> 1] = parseInt(hex.substring(i, i + 2), 16);
        }
        return bytes;
    }

    private cleanId(raw: string): string {
        if (!raw) return '';
        let clean = raw.trim().toLowerCase();
        if (clean.startsWith('did:red:')) clean = clean.replace(/^did:red:/i, '');
        if (clean.includes(':') && !/^([0-9a-fA-F]{2}:){5}[0-9a-fA-F]{2}$/i.test(clean)) {
            const parts = clean.split(':');
            if (parts[0].length >= 16) clean = parts[0].trim();
        }
        return clean;
    }

    constructor(myId: string = '') {
        this.myId = this.cleanId(myId);
        if (this.myId) {
            unifiedPush.register(this.myId);
        }
        unifiedPush.onWakeup(() => {
            console.log('[BlindRelayTransport] UnifiedPush wakeup triggered — reconnecting relay');
            this.reconnect();
        });
    }

    /**
     * Resolves the active list of sovereign blind relays to connect to.
     */
    public getRelayEndpoints(): string[] {
        const endpoints: string[] = [];

        if (typeof window === 'undefined') {
            return ['ws://127.0.0.1:7331/relay/ws'];
        }

        // 0. Dynamic verified relay endpoints (e.g. from signed Ed25519 relay beacons)
        const pageIsHttps = typeof window !== 'undefined' && window.location.protocol === 'https:';
        for (const dyn of this.dynamicEndpoints) {
            if (pageIsHttps && dyn.startsWith('ws://')) continue;
            endpoints.push(dyn);
        }

        // 1. Custom user-defined relay from localStorage
        try {
            const custom = localStorage.getItem('red_blind_relay_url');
            if (custom && custom.trim()) {
                endpoints.push(custom.trim());
            }
        } catch {}

        // 2. Environment variable if defined at build time
        if (process.env.NEXT_PUBLIC_BLIND_RELAY_URL) {
            endpoints.push(process.env.NEXT_PUBLIC_BLIND_RELAY_URL.trim());
        }

        // 3. Dynamic origin endpoint (if hosted alongside a red-node web interface)
        const isHttps = window.location.protocol === 'https:';
        const hostname = window.location.hostname;
        if (hostname && !hostname.endsWith('.github.io')) {
            const proto = isHttps ? 'wss:' : 'ws:';
            const relayPort = isHttps ? 7334 : 7331;
            endpoints.push(`${proto}//${hostname}:${relayPort}/relay/ws`);
        }

        // 4. Default community seed pool
        for (const seed of BlindRelayTransport.DEFAULT_RELAY_POOL) {
            // Avoid mixed-content blocking (do not attempt unencrypted ws: from an https: origin)
            if (isHttps && seed.startsWith('ws://')) continue;
            endpoints.push(seed);
        }

        return Array.from(new Set(endpoints));
    }

    public addDynamicRelayEndpoint(url: string, priority: boolean = true): boolean {
        const clean = (url || '').trim();
        if (!clean) return false;
        const isWss = clean.startsWith('wss://');
        const isLocalWs = /^ws:\/\/(127\.0\.0\.1|localhost|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/i.test(clean);
        if (!isWss && !isLocalWs) return false;

        this.dynamicEndpoints = this.dynamicEndpoints.filter((u) => u !== clean);
        if (priority) {
            this.dynamicEndpoints.unshift(clean);
        } else {
            this.dynamicEndpoints.push(clean);
        }
        try {
            localStorage.setItem('red_blind_relay_url', clean);
        } catch {}
        if (typeof window !== 'undefined') {
            this.connectRelay(clean);
        }
        return true;
    }

    /**
     * Verifies and applies a signed Ed25519 relay URL beacon (zero-domain dynamic tunnel discovery).
     */
    public async registerVerifiedRelayBeacon(beacon: {
        did: string;
        pubKeyHex: string;
        url: string;
        seq: number;
        ts: number;
        sigHex: string;
    }): Promise<boolean> {
        if (!beacon || !beacon.did || !beacon.pubKeyHex || !beacon.url || !beacon.sigHex) return false;
        const cleanDid = this.cleanId(beacon.did);
        const lastSeq = this.verifiedBeaconSeq.get(cleanDid) ?? -1;
        if (typeof beacon.seq !== 'number' || beacon.seq <= lastSeq) return false;
        if (Math.abs(Date.now() - Number(beacon.ts || 0)) > 15 * 60 * 1000) return false;

        try {
            const subtle = typeof crypto !== 'undefined' ? crypto.subtle : null;
            if (!subtle) return false;
            const pubBytes = this.hexToBytes(beacon.pubKeyHex.trim());
            const derivedDigest = await subtle.digest('SHA-256', pubBytes.buffer as ArrayBuffer);
            const derivedDid = this.bytesToHex(new Uint8Array(derivedDigest));
            if (derivedDid !== cleanDid) return false;
            const sigBytes = this.hexToBytes(beacon.sigHex.trim());
            const msgBytes = new TextEncoder().encode(`RED_RELAY_BEACON|${cleanDid}|${beacon.url.trim()}|${beacon.seq}|${beacon.ts}`);
            const ok = ed25519.verify(sigBytes, msgBytes, pubBytes);
            if (!ok) return false;
            this.verifiedBeaconSeq.set(cleanDid, beacon.seq);
            return this.addDynamicRelayEndpoint(beacon.url, true);
        } catch {
            return false;
        }
    }

    public updateIdentity(myId: string): void {
        if (!myId) return;
        const clean = this.cleanId(myId);
        if (this.myId === clean) return;
        this.myId = clean;
        unifiedPush.register(clean);
        this.registerOnAllSockets();
    }

    public onMessage(callback: (msg: { from: string; payload: Uint8Array }) => void): void {
        this.messageListeners.push(callback);
    }

    public onSignaling(callback: (msg: any) => void): void {
        this.signalingListeners.push(callback);
    }

    public onConnect(callback: () => void): void {
        this.connectListeners.push(callback);
        if (this.isConnected) {
            try { callback(); } catch {}
        }
    }

    public async connect(): Promise<void> {
        if (typeof window === 'undefined') return;

        const endpoints = this.getRelayEndpoints();
        for (const url of endpoints) {
            this.connectRelay(url);
        }

        this.startHeartbeat();
    }

    public reconnect(): void {
        if (typeof window === 'undefined') return;
        console.log('[BlindRelay] Refreshing connections on network transition...');
        for (const [, timer] of this.reconnectTimers) {
            clearTimeout(timer);
        }
        this.reconnectTimers.clear();

        const endpoints = this.getRelayEndpoints();
        for (const url of endpoints) {
            const socket = this.sockets.get(url);
            if (!socket || socket.readyState !== WebSocket.OPEN) {
                this.connectRelay(url);
            }
        }
    }

    private connectRelay(url: string): void {
        const existing = this.sockets.get(url);
        if (existing && (existing.readyState === WebSocket.OPEN || existing.readyState === WebSocket.CONNECTING)) {
            return;
        }

        try {
            const ws = new WebSocket(url);
            this.sockets.set(url, ws);

            ws.onopen = () => {
                console.log(`[BlindRelay] Connected to Sovereign Relay: ${url}`);
                this.isConnected = true;
                this.registeredSockets.delete(ws);
                // Wait briefly for optional red-node Ed25519 challenge frame before falling back to legacy register
                const prevTimer = this.registerFallbackTimers.get(ws);
                if (prevTimer) clearTimeout(prevTimer);
                const fbTimer = setTimeout(() => {
                    this.registerFallbackTimers.delete(ws);
                    if (!this.registeredSockets.has(ws) && ws.readyState === WebSocket.OPEN) {
                        this.registerOnSocket(ws);
                    }
                }, 1200);
                this.registerFallbackTimers.set(ws, fbTimer);
                this.notifyConnect();
            };

            ws.onmessage = (event) => {
                this.handleIncomingFrame(event.data, ws);
            };

            ws.onclose = () => {
                const fb = this.registerFallbackTimers.get(ws);
                if (fb) clearTimeout(fb);
                this.registerFallbackTimers.delete(ws);
                this.registeredSockets.delete(ws);
                this.sockets.delete(url);
                this.updateConnectedState();
                this.scheduleReconnect(url);
            };

            ws.onerror = () => {
                try { ws.close(); } catch {}
            };
        } catch {
            this.scheduleReconnect(url);
        }
    }

    private buildSignedRegistrationProof(nonce: string): { pubkey_hex?: string; signature_hex?: string } {
        if (!nonce || !this.myId || typeof localStorage === 'undefined') return {};
        try {
            const privHex = (localStorage.getItem('red_private_key') || '').trim();
            if (!/^[0-9a-f]{64}$/i.test(privHex)) return {};
            const privBytes = this.hexToBytes(privHex);
            const pubBytes = ed25519.getPublicKey(privBytes);
            const msg = new TextEncoder().encode(`red-relay-register:v1:${nonce}:${this.myId}`);
            const sigBytes = ed25519.sign(msg, privBytes);
            return {
                pubkey_hex: this.bytesToHex(pubBytes),
                signature_hex: this.bytesToHex(sigBytes),
            };
        } catch {
            return {};
        }
    }

    private registerOnSocket(ws: WebSocket, challengeNonce?: string): void {
        if (!this.myId || ws.readyState !== WebSocket.OPEN) return;
        const fb = this.registerFallbackTimers.get(ws);
        if (fb) {
            clearTimeout(fb);
            this.registerFallbackTimers.delete(ws);
        }
        const proof = challengeNonce ? this.buildSignedRegistrationProof(challengeNonce) : {};
        const msg: BlindRelayMessage = {
            type: 'register',
            peer_id: this.myId,
            version: RED_VERSION,
            push_endpoint: unifiedPush.getEndpoint() || undefined,
            ...(proof.pubkey_hex && proof.signature_hex ? proof : {}),
        };
        try {
            ws.send(JSON.stringify(msg));
            this.registeredSockets.add(ws);
        } catch {}
    }

    private socketChallenges = new WeakMap<WebSocket, string>();

    private registerOnAllSockets(): void {
        for (const [, ws] of this.sockets) {
            this.registerOnSocket(ws, this.socketChallenges.get(ws));
        }
    }

    private updateConnectedState(): void {
        let anyOpen = false;
        for (const [, ws] of this.sockets) {
            if (ws.readyState === WebSocket.OPEN) {
                anyOpen = true;
                break;
            }
        }
        this.isConnected = anyOpen;
    }

    private scheduleReconnect(url: string): void {
        if (this.reconnectTimers.has(url)) return;
        const timer = setTimeout(() => {
            this.reconnectTimers.delete(url);
            this.connectRelay(url);
        }, 5000);
        this.reconnectTimers.set(url, timer);
    }

    private handleIncomingFrame(data: any, sourceWs?: WebSocket): void {
        if (typeof data !== 'string') return;

        try {
            const msg = JSON.parse(data) as BlindRelayMessage;
            if (msg.type === 'challenge' && msg.nonce && sourceWs) {
                const nonceStr = String(msg.nonce);
                this.socketChallenges.set(sourceWs, nonceStr);
                this.registerOnSocket(sourceWs, nonceStr);
                return;
            }
            if (msg.type === 'delivery' && msg.from_peer_id && msg.payload) {
                // Fingerprint full frame (len + head + mid + tail) so multi-chunk RPCs in same ms never collide
                const plen = msg.payload.length;
                const mid = Math.floor(plen / 2);
                const sig = `${plen}:${msg.payload.slice(0, 24)}:${msg.payload.slice(mid, mid + 24)}:${msg.payload.slice(-24)}`;
                const dedupKey = `${msg.from_peer_id}:${msg.timestamp || 0}:${sig}`;
                if (this.seenPayloadHashes.has(dedupKey)) return;
                this.seenPayloadHashes.add(dedupKey);
                if (this.seenPayloadHashes.size > 5000) {
                    this.seenPayloadHashes.clear();
                }

                const payloadBytes = this.hexToBytes(msg.payload);
                for (const cb of this.messageListeners) {
                    try {
                        cb({ from: msg.from_peer_id, payload: payloadBytes });
                    } catch (err) {
                        console.error('[BlindRelay] Error in message listener:', err);
                    }
                }
            } else if (msg.type === 'signal_delivery' && msg.signal_data) {
                for (const cb of this.signalingListeners) {
                    try {
                        cb(msg.signal_data);
                    } catch (err) {
                        console.error('[BlindRelay] Error in signaling listener:', err);
                    }
                }
            }
        } catch {}
    }

    private notifyConnect(): void {
        for (const cb of this.connectListeners) {
            try { cb(); } catch {}
        }
    }

    private startHeartbeat(): void {
        if (this.pingTimer) clearInterval(this.pingTimer);
        this.pingTimer = setInterval(() => {
            const pingMsg = JSON.stringify({ type: 'ping' });
            for (const [, ws] of this.sockets) {
                if (ws.readyState === WebSocket.OPEN) {
                    try { ws.send(pingMsg); } catch {}
                }
            }
        }, 15000);
    }

    /**
     * Sends an encrypted binary packet to a target peer via the active sovereign relays.
     */
    public sendPacket(targetPeerId: string, payload: Uint8Array): boolean {
        const cleanTarget = this.cleanId(targetPeerId);
        if (!cleanTarget) return false;

        const hexPayload = this.bytesToHex(payload);
        const msg: BlindRelayMessage = {
            type: 'relay',
            target_peer_id: cleanTarget,
            payload: hexPayload,
            timestamp: Date.now(),
        };
        const json = JSON.stringify(msg);

        let sent = false;
        for (const [, ws] of this.sockets) {
            if (ws.readyState === WebSocket.OPEN) {
                try {
                    ws.send(json);
                    sent = true;
                } catch {}
            }
        }
        return sent;
    }

    /**
     * Relays WebRTC signaling payloads (SDP offer/answer, ICE candidate) to target peer.
     */
    public sendSignaling(targetPeerId: string, signalData: any): boolean {
        const cleanTarget = this.cleanId(targetPeerId);
        if (!cleanTarget) return false;

        const msg: BlindRelayMessage = {
            type: 'signal',
            target_peer_id: cleanTarget,
            signal_data: signalData,
        };
        const json = JSON.stringify(msg);

        let sent = false;
        for (const [, ws] of this.sockets) {
            if (ws.readyState === WebSocket.OPEN) {
                try {
                    ws.send(json);
                    sent = true;
                } catch {}
            }
        }
        return sent;
    }

    public disconnect(): void {
        if (this.pingTimer) clearInterval(this.pingTimer);
        for (const [, timer] of this.reconnectTimers) {
            clearTimeout(timer);
        }
        this.reconnectTimers.clear();
        for (const [, ws] of this.sockets) {
            try {
                ws.onclose = null;
                ws.onerror = null;
                ws.close();
            } catch {}
        }
        this.sockets.clear();
        this.isConnected = false;
    }
}

// Global Singleton Instance
export const blindRelay = new BlindRelayTransport();

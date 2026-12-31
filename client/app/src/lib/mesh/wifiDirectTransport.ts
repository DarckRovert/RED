import { blindRelay } from './blindRelayTransport';
import { mqttRelay, MqttRelayTransport } from './mqttRelayTransport';

const HEX_LUT: string[] = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, '0'));

function bytesToHexFast(bytes: Uint8Array): string {
    let hex = '';
    for (let i = 0; i < bytes.length; i++) {
        hex += HEX_LUT[bytes[i]];
    }
    return hex;
}

function hexToBytesFast(hex: string): Uint8Array {
    const len = hex.length;
    const bytes = new Uint8Array(len >>> 1);
    for (let i = 0; i < len; i += 2) {
        bytes[i >>> 1] = parseInt(hex.substring(i, i + 2), 16);
    }
    return bytes;
}

export class WifiDirectTransport {
    private ws: WebSocket | null = null;
    private peerConnections: Map<string, RTCPeerConnection> = new Map();
    private dataChannels: Map<string, RTCDataChannel> = new Map();
    private pendingCandidates: Map<string, RTCIceCandidateInit[]> = new Map();
    private myId: string;
    private messageListeners: ((msg: { from: string; payload: Uint8Array }) => void)[] = [];
    public onlinePeers: Set<string> = new Set();
    private isConnecting = false;
    private reconnectTimer: any = null;
    private heartbeatTimer: any = null;
    private currentCandidateIndex = 0;
    private activeSignalingUrl: string = '';
    private disconnectGraceTimers: Map<string, any> = new Map();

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

    private static readonly ICE_SERVERS: RTCIceServer[] = [
        { urls: 'stun:stun.l.google.com:19302' },
        { urls: 'stun:stun1.l.google.com:19302' },
        { urls: 'stun:stun2.l.google.com:19302' },
        { urls: 'stun:stun3.l.google.com:19302' },
        { urls: 'stun:stun4.l.google.com:19302' },
        { urls: 'stun:stun.cloudflare.com:3478' },
    ];

    constructor(myId: string) {
        this.myId = myId;
        blindRelay.updateIdentity(myId);
        mqttRelay.updateIdentity(myId);

        // Attach Sovereign Blind Relay message listeners (Primary WAN)
        blindRelay.onMessage(({ from, payload }) => {
            this.notifyMessageListeners(from, payload);
        });

        // Attach Sovereign Blind Relay WebRTC signaling listeners (Primary WAN)
        blindRelay.onSignaling((sigMsg) => {
            this.handleSignalingMessage(sigMsg);
        });

        // Attach MQTT Blind Relay message listeners (Secondary Fallback)
        mqttRelay.onMessage(({ from, payload }) => {
            this.notifyMessageListeners(from, payload);
        });

        // Attach MQTT WebRTC signaling listeners (Secondary Fallback)
        mqttRelay.onSignaling((sigMsg) => {
            this.handleSignalingMessage(sigMsg);
        });

        this.startHeartbeat();
    }

    private startHeartbeat(): void {
        if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
        this.heartbeatTimer = setInterval(() => {
            // 1. Send keepalive ping over all open WebRTC DataChannels
            for (const [peerId, channel] of this.dataChannels) {
                if (channel && channel.readyState === 'open') {
                    try {
                        const pingPayload = new TextEncoder().encode(JSON.stringify({
                            type: 'mesh-ping',
                            from: this.myId,
                            timestamp: Date.now()
                        }));
                        const safeBuf = pingPayload.buffer.slice(pingPayload.byteOffset, pingPayload.byteOffset + pingPayload.byteLength) as ArrayBuffer;
                        channel.send(safeBuf);
                    } catch (err) {
                        console.warn(`[WebRtcTransport] Keepalive ping failed for ${peerId.slice(0, 8)}:`, err);
                    }
                }
            }

            // 2. Send heartbeat to signaling WebSocket server
            if (this.ws && this.ws.readyState === WebSocket.OPEN) {
                try {
                    this.sendWs({
                        type: 'heartbeat',
                        peerId: this.myId,
                        timestamp: Date.now()
                    });
                } catch {}
            }
        }, 8000);
    }

    public updateIdentity(newId: string): void {
        if (!newId || newId === this.myId) return;
        const oldId = this.myId;
        this.myId = newId;
        blindRelay.updateIdentity(newId);
        mqttRelay.updateIdentity(newId);
        if (this.ws && this.ws.readyState === WebSocket.OPEN) {
            try {
                this.ws.send(JSON.stringify({ type: 'register', id: newId }));
            } catch {}
        }
        // Notificar identidad actualizada en todos los canales de datos abiertos
        const idAnnounce = JSON.stringify({ type: 'IDENTITY_UPDATE', oldId, newId });
        for (const [peerId, dc] of this.dataChannels.entries()) {
            if (dc && dc.readyState === 'open') {
                try { dc.send(idAnnounce); } catch {}
            }
        }
    }

    /**
     * Resolves an ordered list of candidate signaling/relay endpoints.
     */
    public getSignalingCandidates(): string[] {
        const candidates: string[] = [];

        if (typeof window === 'undefined') {
            return ['ws://localhost:3001', 'ws://127.0.0.1:3001'];
        }

        const isHttps = window.location.protocol === 'https:';
        const isNative = typeof window !== 'undefined' && !!(window as any).Capacitor?.isNativePlatform?.();

        // 1. User-customized signaling URL in localStorage
        const custom = localStorage.getItem('red_signaling_url');
        if (custom && custom.trim()) {
            if (!isHttps || custom.startsWith('wss://')) {
                candidates.push(custom.trim());
            }
        }

        // 2. Environment variable
        if (process.env.NEXT_PUBLIC_SIGNALING_URL) {
            const envUrl = process.env.NEXT_PUBLIC_SIGNALING_URL.trim();
            if (!isHttps || envUrl.startsWith('wss://')) {
                candidates.push(envUrl);
            }
        }

        // 3. Dynamic host / LAN candidates (only if not on native device loopback)
        const proto = isHttps ? 'wss:' : 'ws:';
        const hostname = window.location.hostname;

        if (hostname && hostname !== 'localhost' && hostname !== '127.0.0.1' && !hostname.endsWith('.github.io')) {
            candidates.push(`${proto}//${hostname}:3001`);
            candidates.push(`${proto}//${hostname}:7331/local-signal`);
            candidates.push(`${proto}//${hostname}:7333/local-signal`);
        }

        // 4. Local loopback candidates (strictly for desktop browser development, never on native Android/iOS)
        if (!isHttps && !isNative) {
            candidates.push('ws://localhost:3001');
            candidates.push('ws://127.0.0.1:3001');
            candidates.push('ws://localhost:7331/local-signal');
            candidates.push('ws://127.0.0.1:7331/local-signal');
            candidates.push('ws://localhost:7333/local-signal');
            candidates.push('ws://127.0.0.1:7333/local-signal');
        }

        // Remove duplicates while preserving order
        return Array.from(new Set(candidates));
    }

    public getSignalingUrl(): string {
        const list = this.getSignalingCandidates();
        if (list.length === 0) return '';
        return list[this.currentCandidateIndex % list.length] || '';
    }

    async connectToLocalSignaling(): Promise<void> {
        if (typeof window === 'undefined') return;

        // Ensure Sovereign Blind Relay connects concurrently (Primary)
        blindRelay.connect().catch(e => console.warn('[WebRtcTransport] Sovereign Blind Relay connect error:', e));

        // Ensure global MQTT Blind Relay connects concurrently (Transitional Fallback)
        mqttRelay.connect().catch(e => console.warn('[WebRtcTransport] MQTT connect error:', e));

        if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
            return;
        }

        const candidates = this.getSignalingCandidates();
        if (candidates.length === 0) {
            // No local WebSocket server required: MQTT Relay provides zero-config WAN signaling
            return;
        }

        return new Promise<void>((resolve) => {
            const tryCandidate = (index: number) => {
                if (index >= candidates.length) {
                    // Exhausted all candidates in this pass; schedule reconnect pass
                    this.currentCandidateIndex = 0;
                    this.scheduleReconnect();
                    resolve();
                    return;
                }

                const url = candidates[index];
                this.activeSignalingUrl = url;
                console.log(`[WebRtcTransport] Attempting signaling connection to candidate [${index + 1}/${candidates.length}]: ${url}...`);

                let connected = false;
                let socket: WebSocket;

                try {
                    socket = new WebSocket(url);
                } catch (err) {
                    console.warn(`[WebRtcTransport] Cannot construct WebSocket for ${url}:`, err);
                    tryCandidate(index + 1);
                    return;
                }

                this.ws = socket;

                // Timeout candidate connection attempt after 4 seconds
                const connectTimeout = setTimeout(() => {
                    if (!connected && socket.readyState !== WebSocket.OPEN) {
                        try { socket.close(); } catch {}
                        tryCandidate(index + 1);
                    }
                }, 4000);

                socket.onopen = () => {
                    connected = true;
                    clearTimeout(connectTimeout);
                    this.currentCandidateIndex = index;
                    console.log(`[WebRtcTransport] ✅ Connected to Signaling Relay at ${url}. Registering DID ${this.myId.slice(0, 8)}...`);
                    this.sendWs({
                        type: 'register',
                        peerId: this.myId,
                        roomId: 'red-global-mesh'
                    });
                    resolve();
                };

                socket.onmessage = async (event) => {
                    try {
                        const data = JSON.parse(event.data);
                        await this.handleSignalingMessage(data);
                    } catch (err) {
                        console.warn('[WebRtcTransport] Error handling signaling message:', err);
                    }
                };

                socket.onclose = () => {
                    clearTimeout(connectTimeout);
                    if (connected) {
                        console.log(`[WebRtcTransport] Active signaling WebSocket closed (${url}). Reconnecting in 4s...`);
                        this.scheduleReconnect();
                    } else {
                        tryCandidate(index + 1);
                    }
                };

                socket.onerror = (e) => {
                    clearTimeout(connectTimeout);
                    if (!connected) {
                        tryCandidate(index + 1);
                    }
                };
            };

            tryCandidate(this.currentCandidateIndex);
        });
    }

    /**
     * Proactively reconnects signaling and triggers ICE restarts across all active WebRTC peers.
     * Called whenever network transitions occur (e.g. WiFi -> 4G/5G or Offline -> Online).
     */
    public async reconnect(forceIceRestart = true): Promise<void> {
        console.log('[WebRtcTransport] Network transition detected — executing proactive transport refresh');
        if (this.reconnectTimer) clearTimeout(this.reconnectTimer);

        // 1. Proactively reconnect Sovereign Blind Relay & MQTT Relay pools
        blindRelay.reconnect();
        mqttRelay.reconnect();

        // 2. Refresh WebSocket Signaling Connection
        if (this.ws) {
            try { this.ws.close(); } catch {}
            this.ws = null;
        }
        await this.connectToLocalSignaling();

        // 3. Perform WebRTC ICE Restart on all existing PeerConnections
        if (forceIceRestart) {
            for (const [peerId, pc] of this.peerConnections) {
                try {
                    if (
                        pc.signalingState === 'stable' &&
                        !this.isMakingOffer.get(peerId)
                    ) {
                        console.log(`[WebRtcTransport] Triggering ICE restart for peer ${peerId.slice(0, 8)}`);
                        if (typeof pc.restartIce === 'function') {
                            try {
                                pc.restartIce();
                            } catch {}
                        }
                        await this.createOffer(peerId, true);
                    }
                } catch (err) {
                    console.warn(`[WebRtcTransport] ICE restart failed for peer ${peerId.slice(0, 8)}:`, err);
                }
            }
        }
    }

    private scheduleReconnect() {
        if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
        this.reconnectTimer = setTimeout(() => {
            this.connectToLocalSignaling().catch(() => {});
        }, 4000);
    }

    private sendWs(msg: any) {
        if (this.ws && this.ws.readyState === WebSocket.OPEN) {
            this.ws.send(JSON.stringify(msg));
        }
    }

    public get isConnected(): boolean {
        return (this.ws !== null && this.ws.readyState === WebSocket.OPEN) || mqttRelay.isConnected;
    }

    // ─── Signaling Message Dispatcher ──────────────────────────────────────────

    private async handleSignalingMessage(msg: any) {
        const sender = msg.fromPeer || msg.senderId || msg.peerId;
        if (sender === this.myId) return; // ignore self echo

        switch (msg.type) {
            case 'registered':
            case 'room-joined': {
                const peerList = Array.isArray(msg.onlinePeers) ? msg.onlinePeers : (Array.isArray(msg.peers) ? msg.peers : []);
                const cleanMy = this.cleanId(this.myId);
                for (const peerId of peerList) {
                    if (peerId && peerId !== this.myId) {
                        this.onlinePeers.add(peerId);
                        // Initiate P2P WebRTC offer if our normalized ID is greater to avoid double glare
                        const cleanPeer = this.cleanId(peerId);
                        if (cleanMy > cleanPeer && !this.peerConnections.has(peerId)) {
                            this.createOffer(peerId).catch(() => {});
                        }
                    }
                }
                break;
            }

            case 'peer-joined': {
                const peerId = msg.peerId || msg.fromPeer || sender;
                if (peerId && peerId !== this.myId) {
                    this.onlinePeers.add(peerId);
                    console.log(`[WebRtcTransport] Remote peer discovered on mesh: ${peerId.slice(0, 8)}`);
                    // Initiate P2P WebRTC offer if our normalized ID is greater to avoid double glare
                    const cleanMy = this.cleanId(this.myId);
                    const cleanPeer = this.cleanId(peerId);
                    if (cleanMy > cleanPeer && !this.peerConnections.has(peerId)) {
                        this.createOffer(peerId).catch(() => {});
                    }
                }
                break;
            }

            case 'peer-left': {
                const peerId = msg.peerId || msg.fromPeer || sender;
                if (peerId) {
                    this.onlinePeers.delete(peerId);
                    this.cleanupPeer(peerId);
                }
                break;
            }

            case 'offer':
                if (msg.sdp && sender) {
                    await this.handleOffer(sender, msg.sdp);
                }
                break;
            case 'answer':
                if (msg.sdp && sender) {
                    await this.handleAnswer(sender, msg.sdp);
                }
                break;
            case 'ice-candidate':
                if (msg.candidate && sender) {
                    await this.handleIceCandidate(sender, msg.candidate);
                }
                break;
            case 'mesh-relay': {
                const fromPeer = msg.fromPeer || sender;
                const payloadHex = msg.payloadHex;
                if (fromPeer && payloadHex && typeof payloadHex === 'string') {
                    const payloadBytes = hexToBytesFast(payloadHex);
                    this.notifyMessageListeners(fromPeer, payloadBytes);
                }
                break;
            }
        }
    }

    public static getIceServers(): RTCIceServer[] {
        const list: RTCIceServer[] = [...WifiDirectTransport.ICE_SERVERS];

        if (typeof window !== 'undefined') {
            try {
                const customTurn = localStorage.getItem('red_custom_turn_config');
                if (customTurn) {
                    const parsed = JSON.parse(customTurn);
                    if (parsed && (parsed.urls || parsed.url)) {
                        list.unshift(parsed);
                    }
                }
            } catch (err) {
                console.warn('[WebRtcTransport] Failed to parse custom TURN config:', err);
            }
        }

        return list;
    }

    private getOrCreatePeerConnection(peerId: string): RTCPeerConnection {
        let pc = this.peerConnections.get(peerId);
        if (pc && pc.signalingState !== 'closed') return pc;

        pc = new RTCPeerConnection({
            iceServers: WifiDirectTransport.getIceServers(),
            iceCandidatePoolSize: 2,
        });

        pc.onicecandidate = (event) => {
            if (event.candidate) {
                const icePayload = {
                    type: 'ice-candidate',
                    targetPeerId: peerId,
                    candidate: event.candidate,
                };
                this.sendWs(icePayload);
                blindRelay.sendSignaling(peerId, icePayload);
                mqttRelay.sendSignaling(peerId, icePayload);
            }
        };

        pc.ondatachannel = (event) => {
            const channel = event.channel;
            this.setupDataChannel(peerId, channel);
        };

        pc.onconnectionstatechange = () => {
            const state = pc?.connectionState;
            console.log(`[WebRtcTransport] Peer ${peerId.slice(0, 8)} state: ${state}`);
            if (state === 'connected') {
                const timer = this.disconnectGraceTimers.get(peerId);
                if (timer) {
                    clearTimeout(timer);
                    this.disconnectGraceTimers.delete(peerId);
                }
                this.onlinePeers.add(peerId);
            } else if (state === 'disconnected') {
                // Estado transitorio: conceder 5 segundos de gracia para recuperación automática ICE
                if (!this.disconnectGraceTimers.has(peerId)) {
                    const graceTimer = setTimeout(() => {
                        this.disconnectGraceTimers.delete(peerId);
                        if (pc?.connectionState === 'disconnected' || pc?.connectionState === 'failed') {
                            console.log(`[WebRtcTransport] Grace period expired for ${peerId.slice(0, 8)} — cleaning up`);
                            this.cleanupPeer(peerId);
                        }
                    }, 5000);
                    this.disconnectGraceTimers.set(peerId, graceTimer);
                }
            } else if (state === 'failed' || state === 'closed') {
                const timer = this.disconnectGraceTimers.get(peerId);
                if (timer) {
                    clearTimeout(timer);
                    this.disconnectGraceTimers.delete(peerId);
                }
                this.cleanupPeer(peerId);
            }
        };

        this.peerConnections.set(peerId, pc);
        return pc;
    }

    private setupDataChannel(peerId: string, channel: RTCDataChannel) {
        channel.binaryType = 'arraybuffer';

        channel.onopen = () => {
            console.log(`[WebRtcTransport] Direct WebRTC DataChannel OPEN with ${peerId.slice(0, 8)}`);
            this.onlinePeers.add(peerId);
            this.dataChannels.set(peerId, channel);
        };

        channel.onmessage = (event) => {
            let payload: Uint8Array;
            if (event.data instanceof ArrayBuffer) {
                payload = new Uint8Array(event.data);
            } else if (event.data instanceof Uint8Array) {
                payload = event.data;
            } else if (typeof event.data === 'string') {
                payload = new TextEncoder().encode(event.data);
            } else {
                return;
            }

            // In-band heartbeat ping-pong inspection
            try {
                if (payload.length > 0 && payload[0] === 123) { // starts with '{'
                    const str = new TextDecoder().decode(payload);
                    if (str.includes('"type":"mesh-ping"')) {
                        const ping = JSON.parse(str);
                        const pongPayload = new TextEncoder().encode(JSON.stringify({
                            type: 'mesh-pong',
                            from: this.myId,
                            echoTs: ping.timestamp,
                            timestamp: Date.now()
                        }));
                        const safePongBuf = pongPayload.buffer.slice(pongPayload.byteOffset, pongPayload.byteOffset + pongPayload.byteLength) as ArrayBuffer;
                        channel.send(safePongBuf);
                        return;
                    }
                    if (str.includes('"type":"mesh-pong"')) {
                        const pong = JSON.parse(str);
                        const rtt = Date.now() - (pong.echoTs || Date.now());
                        // RTT confirmed, keep channel warm
                        return;
                    }
                }
            } catch {}

            this.notifyMessageListeners(peerId, payload);
        };

        channel.onclose = () => {
            console.log(`[WebRtcTransport] DataChannel closed with ${peerId.slice(0, 8)}`);
            this.dataChannels.delete(peerId);
        };

        channel.onerror = (err) => {
            console.warn(`[WebRtcTransport] DataChannel error with ${peerId.slice(0, 8)}:`, err);
        };

        this.dataChannels.set(peerId, channel);
    }

    private isMakingOffer: Map<string, boolean> = new Map();
    private lastRemoteOfferSdp: Map<string, string> = new Map();
    private lastRemoteAnswerSdp: Map<string, string> = new Map();

    private isPolite(peerId: string): boolean {
        const myClean = (this.myId || '').trim().replace(/^did:red:/i, '').toLowerCase();
        const peerClean = (peerId || '').trim().replace(/^did:red:/i, '').toLowerCase();
        return myClean < peerClean;
    }

    /**
     * Triggers an immediate ICE Restart on all active peer connections upon network interface switch.
     */
    public restartAllIce(): void {
        console.log('[WebRtcTransport] Network switch detected — triggering fast ICE Restart on all peer connections');
        for (const [peerId, pc] of this.peerConnections) {
            if (pc && pc.signalingState === 'stable' && !this.isMakingOffer.get(peerId)) {
                if (typeof (pc as any).restartIce === 'function') {
                    try {
                        (pc as any).restartIce();
                    } catch {}
                }
                this.createOffer(peerId, true).catch(() => {});
            }
        }
    }

    public async createOffer(peerId: string, iceRestart = false): Promise<void> {
        if (this.isMakingOffer.get(peerId)) return;
        try {
            this.isMakingOffer.set(peerId, true);
            const pc = this.getOrCreatePeerConnection(peerId);
            if (pc.signalingState !== 'stable') return;
            const existingChannel = this.dataChannels.get(peerId);
            const canCreateInitialChannel =
                !existingChannel ||
                (existingChannel.readyState === 'closed' &&
                    !pc.localDescription &&
                    !pc.remoteDescription);
            if (canCreateInitialChannel) {
                const channel = pc.createDataChannel('red-mesh-data', { ordered: true });
                this.setupDataChannel(peerId, channel);
            }

            const offer = await pc.createOffer(iceRestart ? { iceRestart: true } : undefined);
            if (this.peerConnections.get(peerId) !== pc || pc.signalingState !== 'stable') return;
            await pc.setLocalDescription(offer);

            const sigPayload = {
                type: 'offer',
                targetPeerId: peerId,
                sdp: offer,
            };
            this.sendWs(sigPayload);
            blindRelay.sendSignaling(peerId, sigPayload);
            mqttRelay.sendSignaling(peerId, sigPayload);
        } catch (err) {
            console.warn(`[WebRtcTransport] Failed to create offer for ${peerId.slice(0, 8)}:`, err);
        } finally {
            this.isMakingOffer.set(peerId, false);
        }
    }

    private async handleOffer(peerId: string, sdp: RTCSessionDescriptionInit) {
        let cachedOfferSdp = false;
        try {
            if (sdp?.sdp && this.lastRemoteOfferSdp.get(peerId) === sdp.sdp) {
                return;
            }
            const pc = this.getOrCreatePeerConnection(peerId);
            const isOfferCollision = Boolean(this.isMakingOffer.get(peerId)) || pc.signalingState !== 'stable';
            
            if (isOfferCollision && !this.isPolite(peerId)) {
                console.log(`[WebRtcTransport] Glare detected with ${peerId.slice(0, 8)} — impolite node stands ground`);
                return;
            }

            if (isOfferCollision && this.isPolite(peerId)) {
                console.log(`[WebRtcTransport] Glare detected with ${peerId.slice(0, 8)} — polite node rolls back`);
                await pc.setLocalDescription({ type: 'rollback' } as any).catch(() => {});
            }

            if (sdp?.sdp) {
                this.lastRemoteOfferSdp.set(peerId, sdp.sdp);
                cachedOfferSdp = true;
            }
            await pc.setRemoteDescription(new RTCSessionDescription(sdp));

            // Process any pending ICE candidates queued before remote description was set
            const pending = this.pendingCandidates.get(peerId);
            if (pending && pending.length > 0) {
                for (const candidate of pending) {
                    await pc.addIceCandidate(new RTCIceCandidate(candidate)).catch(() => {});
                }
                this.pendingCandidates.delete(peerId);
            }

            if (this.peerConnections.get(peerId) !== pc || pc.signalingState !== 'have-remote-offer') {
                return;
            }
            const answer = await pc.createAnswer();
            if (this.peerConnections.get(peerId) !== pc || pc.signalingState !== 'have-remote-offer') {
                return;
            }
            await pc.setLocalDescription(answer);

            const ansPayload = {
                type: 'answer',
                targetPeerId: peerId,
                sdp: answer,
            };
            this.sendWs(ansPayload);
            blindRelay.sendSignaling(peerId, ansPayload);
            mqttRelay.sendSignaling(peerId, ansPayload);
        } catch (err) {
            if (cachedOfferSdp && sdp?.sdp && this.lastRemoteOfferSdp.get(peerId) === sdp.sdp) {
                this.lastRemoteOfferSdp.delete(peerId);
            }
            console.warn(`[WebRtcTransport] Failed to handle offer from ${peerId.slice(0, 8)}:`, err);
        }
    }

    private async handleAnswer(peerId: string, sdp: RTCSessionDescriptionInit) {
        let cachedAnswerSdp = false;
        try {
            const pc = this.peerConnections.get(peerId);
            if (!pc || pc.signalingState !== 'have-local-offer') {
                return;
            }
            if (sdp?.sdp && this.lastRemoteAnswerSdp.get(peerId) === sdp.sdp) {
                return;
            }
            if (sdp?.sdp) {
                this.lastRemoteAnswerSdp.set(peerId, sdp.sdp);
                cachedAnswerSdp = true;
            }
            await pc.setRemoteDescription(new RTCSessionDescription(sdp));
            const pending = this.pendingCandidates.get(peerId);
            if (pending && pending.length > 0) {
                for (const candidate of pending) {
                    await pc.addIceCandidate(new RTCIceCandidate(candidate)).catch(() => {});
                }
                this.pendingCandidates.delete(peerId);
            }
        } catch (err) {
            if (cachedAnswerSdp && sdp?.sdp && this.lastRemoteAnswerSdp.get(peerId) === sdp.sdp) {
                this.lastRemoteAnswerSdp.delete(peerId);
            }
            console.warn(`[WebRtcTransport] Failed to handle answer from ${peerId.slice(0, 8)}:`, err);
        }
    }

    private async handleIceCandidate(peerId: string, candidate: RTCIceCandidateInit) {
        try {
            const pc = this.peerConnections.get(peerId);
            if (pc && pc.remoteDescription && pc.remoteDescription.type) {
                await pc.addIceCandidate(new RTCIceCandidate(candidate)).catch(() => {});
            } else {
                const list = this.pendingCandidates.get(peerId) || [];
                list.push(candidate);
                this.pendingCandidates.set(peerId, list);
            }
        } catch (err) {
            console.warn(`[WebRtcTransport] Failed to handle ICE candidate from ${peerId.slice(0, 8)}:`, err);
        }
    }

    private cleanupPeer(peerId: string) {
        const timer = this.disconnectGraceTimers.get(peerId);
        if (timer) {
            clearTimeout(timer);
            this.disconnectGraceTimers.delete(peerId);
        }
        const channel = this.dataChannels.get(peerId);
        if (channel) {
            try { channel.close(); } catch {}
            this.dataChannels.delete(peerId);
        }
        const pc = this.peerConnections.get(peerId);
        if (pc) {
            try { pc.close(); } catch {}
            this.peerConnections.delete(peerId);
        }
        this.pendingCandidates.delete(peerId);
        this.isMakingOffer.delete(peerId);
        this.lastRemoteOfferSdp.delete(peerId);
        this.lastRemoteAnswerSdp.delete(peerId);
    }

    private notifyMessageListeners(from: string, payload: Uint8Array) {
        for (const cb of this.messageListeners) {
            try {
                cb({ from, payload });
            } catch (err) {
                console.error('[WebRtcTransport] Error in message listener callback:', err);
            }
        }
    }

    // ─── Public API ─────────────────────────────────────────────────────────────

    /**
     * Sends a binary packet to the target peer.
     * Uses direct WebRTC DataChannel if open; otherwise falls back to Encrypted Blind MQTT & WebSocket Relays.
     */
    async send(peerId: string, payload: Uint8Array): Promise<boolean> {
        // 1. Direct WebRTC DataChannel (P2P High Speed, Zero Relay Overhead)
        const channel = this.dataChannels.get(peerId);
        if (channel && channel.readyState === 'open') {
            try {
                const safeBuffer = payload.buffer.slice(payload.byteOffset, payload.byteOffset + payload.byteLength) as ArrayBuffer;
                channel.send(safeBuffer);
                return true;
            } catch (err) {
                console.warn(`[WebRtcTransport] DataChannel send failed for ${peerId.slice(0, 8)}, falling back to relay:`, err);
            }
        }

        // Proactively negotiate WebRTC P2P for future messages if not yet connected
        if (!this.peerConnections.has(peerId) || this.peerConnections.get(peerId)?.connectionState === 'disconnected') {
            this.createOffer(peerId).catch(() => {});
        }

        // 2. Sovereign DePIN Blind Relay Transport (Primary Sovereign WAN Route)
        const blindSent = blindRelay.sendPacket(peerId, payload);

        // 3. High-Availability Global MQTT Blind Relay (Multi-Rail WAN Delivery)
        // Concurrently transmitted over verified global MQTT clusters (EMQX / HiveMQ / Mosquitto)
        // to guarantee instant cross-carrier delivery across different cellular operators / networks.
        const mqttSent = mqttRelay.sendPacket(peerId, payload);

        // 4. Encrypted Blind WebSocket Relay Fallback (Fallback 3, Zero-Knowledge Local)
        let wsSent = false;
        if (this.ws && this.ws.readyState === WebSocket.OPEN) {
            try {
                const hex = bytesToHexFast(payload);
                this.sendWs({
                    type: 'mesh-relay',
                    targetPeerId: peerId,
                    payloadHex: hex,
                });
                wsSent = true;
            } catch (err) {
                console.warn(`[WebRtcTransport] Blind relay failed for ${peerId.slice(0, 8)}:`, err);
            }
        }

        return blindSent || mqttSent || wsSent;
    }

    onMessage(callback: (msg: { from: string; payload: Uint8Array }) => void) {
        this.messageListeners.push(callback);
    }

    public destroy(): void {
        this.disconnect();
    }

    public disconnect(): void {
        if (this.heartbeatTimer) {
            clearInterval(this.heartbeatTimer);
            this.heartbeatTimer = null;
        }
        if (this.reconnectTimer) {
            clearTimeout(this.reconnectTimer);
            this.reconnectTimer = null;
        }
        if (this.ws) {
            try {
                this.ws.onclose = null;
                this.ws.onerror = null;
                this.ws.close();
            } catch {}
            this.ws = null;
        }
        this.dataChannels.forEach(channel => {
            try { channel.close(); } catch {}
        });
        this.dataChannels.clear();
        this.peerConnections.forEach(pc => {
            try { pc.close(); } catch {}
        });
        this.peerConnections.clear();
        this.disconnectGraceTimers.forEach(timer => clearTimeout(timer));
        this.disconnectGraceTimers.clear();
        this.pendingCandidates.clear();
        this.isMakingOffer.clear();
        this.lastRemoteOfferSdp.clear();
        this.lastRemoteAnswerSdp.clear();
        this.onlinePeers.clear();
        this.messageListeners = [];
        this.isConnecting = false;
        blindRelay.disconnect();
        mqttRelay.disconnect();
    }
}

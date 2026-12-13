/**
 * RED Decentralized MQTT over WebSockets Blind Relay & Signaling Transport
 * 
 * Provides guaranteed, zero-knowledge, real-time message forwarding and WebRTC
 * signaling across Web browsers and Mobile devices worldwide via high-availability
 * global broker pools (EMQX, HiveMQ, Mosquitto).
 * 
 * Features:
 * - Pure Zero-Dependency MQTT v3.1.1 packet parser & serializer
 * - Multi-Broker fallback & auto-reconnect
 * - Direct DID routing (topic: red/mesh/dm/<identity_hash>)
 * - WebRTC SDP / ICE signaling over MQTT
 */

export interface MqttMessage {
  topic: string;
  payload: Uint8Array;
}

export interface OutboxItem {
  id: string;
  topic: string;
  packetBuffer: ArrayBuffer;
  timestamp: number;
}

export class MqttRelayTransport {
  private brokerSockets: Map<string, { ws: WebSocket; isAuthed: boolean }> = new Map();
  private myId: string;
  private messageListeners: ((msg: { from: string; payload: Uint8Array }) => void)[] = [];
  private signalingListeners: ((msg: any) => void)[] = [];
  private connectListeners: (() => void)[] = [];
  private pingInterval: any = null;
  public isConnected = false;
  private seenMqttHashes: Set<string> = new Set();
  private reconnectTimers: Map<string, any> = new Map();
  private reconnectAttempts: Map<string, number> = new Map();
  private pendingOutbox: OutboxItem[] = [];
  private beaconDids: Set<string> = new Set();

  private static readonly MAX_OUTBOX_CAPACITY = 150;
  private static readonly OUTBOX_TTL_MS = 2 * 60 * 1000; // 2 minutes

  private encodeRemainingLength(length: number): number[] {
    const bytes: number[] = [];
    let temp = length;
    do {
      let b = temp % 128;
      temp = Math.floor(temp / 128);
      if (temp > 0) b |= 128;
      bytes.push(b);
    } while (temp > 0);
    return bytes;
  }

  private static readonly BROKER_POOL: string[] = [
    'wss://broker.emqx.io:8084/mqtt',
    'wss://broker.hivemq.com:8884/mqtt',
    'wss://test.mosquitto.org:8081/mqtt',
  ];

  private static readonly HEX_LUT: string[] = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, '0'));

  private cleanId(raw: string): string {
    if (!raw) return '';
    let clean = raw.trim();
    if (clean.startsWith('did:red:')) clean = clean.replace(/^did:red:/i, '');
    if (clean.includes(':') && !/^([0-9a-fA-F]{2}:){5}[0-9a-fA-F]{2}$/i.test(clean)) {
      const parts = clean.split(':');
      if (parts[0].length >= 16) clean = parts[0].trim();
    }
    return clean.toLowerCase();
  }

  constructor(myId: string) {
    this.myId = this.cleanId(myId);
  }

  public subscribeBeaconForDid(hostDid: string): void {
    const clean = this.cleanId(hostDid);
    if (!clean) return;
    this.beaconDids.add(clean);
    const topic = `red/v65/beacon/${clean}`;
    for (const [, entry] of this.brokerSockets) {
      if (entry.isAuthed && entry.ws.readyState === WebSocket.OPEN) {
        try {
          this.subscribe(topic, 0, entry.ws);
        } catch {}
      }
    }
  }

  public updateIdentity(myId: string) {
    if (!myId) return;
    const clean = this.cleanId(myId);
    if (this.myId && this.myId !== clean) {
      this.unsubscribeFromTopics(this.myId);
    }
    this.myId = clean;
    this.subscribeToMyTopics();
  }

  private unsubscribeFromTopics(oldId: string, targetWs?: WebSocket) {
    if (!oldId) return;
    const topics: string[] = [
      `red/v65/dm/${oldId}`,
      `red/v65/sig/${oldId}`,
      `red/v65/mb/${oldId}`,
      `red/mesh/dm/${oldId}`,
      `red/mesh/sig/${oldId}`,
      `red/v40/dm/${oldId}`,
      `red/v40/sig/${oldId}`,
      `red/v40/mb/${oldId}`,
      `red/v32/dm/${oldId}`,
      `red/v32/sig/${oldId}`,
      `red/v32/mb/${oldId}`
    ];

    if (oldId.length >= 8) {
      const short = oldId.slice(0, 8);
      topics.push(`red/v65/dm/${short}`);
      topics.push(`red/v65/sig/${short}`);
      topics.push(`red/v65/mb/${short}`);
      topics.push(`red/mesh/dm/${short}`);
      topics.push(`red/mesh/sig/${short}`);
      topics.push(`red/v40/dm/${short}`);
      topics.push(`red/v40/sig/${short}`);
      topics.push(`red/v40/mb/${short}`);
      topics.push(`red/v32/dm/${short}`);
      topics.push(`red/v32/sig/${short}`);
      topics.push(`red/v32/mb/${short}`);
    }

    topics.forEach(t => this.unsubscribe(t, targetWs));
    console.log(`[MqttRelay] Unsubscribed from ${topics.length} routing topics for old DID ${oldId.slice(0, 8)}`);
  }

  private unsubscribe(topic: string, targetWs?: WebSocket) {
    const topicBytes = new TextEncoder().encode(topic);
    const packetId = (typeof crypto !== 'undefined' && crypto.getRandomValues ? crypto.getRandomValues(new Uint16Array(1))[0] : ((Date.now() ^ 0x5a5a) & 0xFFFF)) + 1;
    const remainingLen = 2 + (2 + topicBytes.length);

    const lenBytes: number[] = [];
    let tempLen = remainingLen;
    do {
      let encodedByte = tempLen % 128;
      tempLen = Math.floor(tempLen / 128);
      if (tempLen > 0) encodedByte |= 128;
      lenBytes.push(encodedByte);
    } while (tempLen > 0);

    const packet = new Uint8Array(1 + lenBytes.length + remainingLen);
    let offset = 0;

    packet[offset++] = 0xA2; // UNSUBSCRIBE (QoS 1 header)
    for (const b of lenBytes) packet[offset++] = b;

    // Packet ID
    packet[offset++] = (packetId >> 8) & 0xFF;
    packet[offset++] = packetId & 0xFF;

    // Topic
    packet[offset++] = (topicBytes.length >> 8) & 0xFF;
    packet[offset++] = topicBytes.length & 0xFF;
    packet.set(topicBytes, offset);

    if (targetWs) {
      if (targetWs.readyState === WebSocket.OPEN) {
        try { targetWs.send(packet.buffer); } catch {}
      }
    } else {
      for (const [, entry] of this.brokerSockets) {
        if (entry.ws.readyState === WebSocket.OPEN) {
          try { entry.ws.send(packet.buffer); } catch {}
        }
      }
    }
  }

  public onConnect(callback: () => void) {
    this.connectListeners.push(callback);
    if (this.isConnected) {
      try { callback(); } catch {}
    }
  }

  async connect(): Promise<void> {
    if (typeof window === 'undefined') return;

    for (const url of MqttRelayTransport.BROKER_POOL) {
      this.connectBroker(url);
    }
    this.startPing();
  }

  public reconnect(): void {
    if (typeof window === 'undefined') return;
    console.log('[MqttRelay] Proactively refreshing broker connections on network transition...');
    for (const [, timer] of this.reconnectTimers) {
      clearTimeout(timer);
    }
    this.reconnectTimers.clear();
    this.reconnectAttempts.clear();

    for (const [url, entry] of this.brokerSockets) {
      if (entry.ws.readyState !== WebSocket.OPEN) {
        try {
          entry.ws.onclose = null;
          entry.ws.onerror = null;
          entry.ws.close();
        } catch {}
      }
    }

    for (const url of MqttRelayTransport.BROKER_POOL) {
      const existing = this.brokerSockets.get(url);
      if (!existing || existing.ws.readyState !== WebSocket.OPEN) {
        this.connectBroker(url);
      }
    }
  }

  private connectBroker(url: string) {
    const existing = this.brokerSockets.get(url);
    if (existing && (existing.ws.readyState === WebSocket.OPEN || existing.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }

    try {
      console.log(`[MqttRelay] Connecting to global broker: ${url}...`);
      const socket = new WebSocket(url, ['mqtt', 'mqttv3.1']);
      socket.binaryType = 'arraybuffer';
      this.brokerSockets.set(url, { ws: socket, isAuthed: false });

      socket.onopen = () => {
        this.sendMqttConnect(socket);
      };

      socket.onmessage = (event: MessageEvent) => {
        try {
          const data = new Uint8Array(event.data as ArrayBuffer);
          this.handleMqttPacket(data, socket, url);
        } catch (e) {
          console.warn(`[MqttRelay] Error handling packet on ${url}:`, e);
        }
      };

      socket.onclose = () => {
        const entry = this.brokerSockets.get(url);
        if (entry) entry.isAuthed = false;
        this.updateConnectedState();
        this.scheduleBrokerReconnect(url);
      };

      socket.onerror = () => {
        try { socket.close(); } catch {}
      };
    } catch (err) {
      console.warn(`[MqttRelay] WebSocket creation failed for ${url}:`, err);
      this.scheduleBrokerReconnect(url);
    }
  }

  private scheduleBrokerReconnect(url: string) {
    if (this.reconnectTimers.has(url)) return;
    const attempts = this.reconnectAttempts.get(url) || 0;
    this.reconnectAttempts.set(url, attempts + 1);
    // Exponential backoff with jitter to conserve battery: 2s -> 3s -> 4.5s -> 6.7s ... up to 30s max
    const baseDelay = Math.min(30000, Math.floor(2000 * Math.pow(1.5, Math.min(attempts, 8))));
    const jitter = Math.floor(Math.random() * 800);
    const delay = baseDelay + jitter;
    const timer = setTimeout(() => {
      this.reconnectTimers.delete(url);
      this.connectBroker(url);
    }, delay);
    this.reconnectTimers.set(url, timer);
  }

  private updateConnectedState() {
    let anyAuthed = false;
    for (const [, entry] of this.brokerSockets) {
      if (entry.isAuthed && entry.ws.readyState === WebSocket.OPEN) {
        anyAuthed = true;
        break;
      }
    }
    this.isConnected = anyAuthed;
  }

  private startPing() {
    if (this.pingInterval) clearInterval(this.pingInterval);
    this.pingInterval = setInterval(() => {
      const pingPacket = new Uint8Array([0xC0, 0x00]);
      for (const [, entry] of this.brokerSockets) {
        if (entry.ws.readyState === WebSocket.OPEN) {
          try { entry.ws.send(pingPacket); } catch {}
        }
      }
    }, 20000);
  }

  // ─── MQTT Protocol Implementation ──────────────────────────────────────────

  private sendMqttConnect(socket: WebSocket) {
    if (socket.readyState !== WebSocket.OPEN) return;

    const randClient = typeof crypto !== 'undefined' && crypto.getRandomValues
      ? Array.from(crypto.getRandomValues(new Uint8Array(4))).map(b => b.toString(16).padStart(2, '0')).join('')
      : Date.now().toString(36);
    const clientId = `red_${this.myId ? this.myId.slice(0, 12) : 'node'}_${randClient}`;
    const protocolName = 'MQTT';
    const protocolLevel = 4; // v3.1.1
    const connectFlags = 0x02; // Clean Session
    const keepAlive = 60;

    const protoBytes = new TextEncoder().encode(protocolName);
    const clientBytes = new TextEncoder().encode(clientId);

    const varHeaderLen = 2 + protoBytes.length + 1 + 1 + 2;
    const payloadLen = 2 + clientBytes.length;
    const remainingLen = varHeaderLen + payloadLen;
    const lenBytes = this.encodeRemainingLength(remainingLen);

    const packet = new Uint8Array(1 + lenBytes.length + remainingLen);
    let offset = 0;

    packet[offset++] = 0x10; // CONNECT packet type
    for (const b of lenBytes) packet[offset++] = b;

    // Protocol Name
    packet[offset++] = (protoBytes.length >> 8) & 0xFF;
    packet[offset++] = protoBytes.length & 0xFF;
    packet.set(protoBytes, offset);
    offset += protoBytes.length;

    packet[offset++] = protocolLevel;
    packet[offset++] = connectFlags;
    packet[offset++] = (keepAlive >> 8) & 0xFF;
    packet[offset++] = keepAlive & 0xFF;

    // Client ID
    packet[offset++] = (clientBytes.length >> 8) & 0xFF;
    packet[offset++] = clientBytes.length & 0xFF;
    packet.set(clientBytes, offset);

    try {
      socket.send(packet.buffer);
    } catch {}
  }

  private subscribeToMyTopics(targetWs?: WebSocket) {
    if (!this.myId) return;

    const topics = [
      `red/v65/dm/${this.myId}`,
      `red/v65/sig/${this.myId}`,
      `red/v65/mb/${this.myId}`,
      `red/mesh/dm/${this.myId}`,
      `red/mesh/sig/${this.myId}`,
      `red/v40/dm/${this.myId}`,
      `red/v40/sig/${this.myId}`,
      `red/v40/mb/${this.myId}`,
      `red/v32/dm/${this.myId}`,
      `red/v32/sig/${this.myId}`,
      `red/v32/mb/${this.myId}`,
      'red/v65/broadcast',
      'red/mesh/broadcast',
      'red/v40/broadcast',
      'red/v32/broadcast'
    ];
    for (const bd of this.beaconDids) {
      topics.push(`red/v65/beacon/${bd}`);
    }

    if (this.myId.length >= 8) {
      const short = this.myId.slice(0, 8);
      topics.push(`red/v65/dm/${short}`);
      topics.push(`red/v65/sig/${short}`);
      topics.push(`red/v65/mb/${short}`);
      topics.push(`red/mesh/dm/${short}`);
      topics.push(`red/mesh/sig/${short}`);
      topics.push(`red/v40/dm/${short}`);
      topics.push(`red/v40/sig/${short}`);
      topics.push(`red/v40/mb/${short}`);
      topics.push(`red/v32/dm/${short}`);
      topics.push(`red/v32/sig/${short}`);
      topics.push(`red/v32/mb/${short}`);
    }

    topics.forEach(t => this.subscribe(t, 0, targetWs));
    console.log(`[MqttRelay] Subscribed to ${topics.length} routing topics for DID ${this.myId.slice(0, 8)} across active brokers`);
  }

  private subscribe(topic: string, qos: number = 0, targetWs?: WebSocket) {
    const topicBytes = new TextEncoder().encode(topic);
    const packetId = (typeof crypto !== 'undefined' && crypto.getRandomValues ? crypto.getRandomValues(new Uint16Array(1))[0] : ((Date.now() ^ 0xa5a5) & 0xFFFF)) + 1;
    const remainingLen = 2 + (2 + topicBytes.length + 1);

    // Variable length remaining length encoding
    const lenBytes: number[] = [];
    let tempLen = remainingLen;
    do {
      let encodedByte = tempLen % 128;
      tempLen = Math.floor(tempLen / 128);
      if (tempLen > 0) encodedByte |= 128;
      lenBytes.push(encodedByte);
    } while (tempLen > 0);

    const packet = new Uint8Array(1 + lenBytes.length + remainingLen);
    let offset = 0;

    packet[offset++] = 0x82; // SUBSCRIBE (QoS 1 header)
    for (const b of lenBytes) packet[offset++] = b;

    // Packet ID
    packet[offset++] = (packetId >> 8) & 0xFF;
    packet[offset++] = packetId & 0xFF;

    // Topic
    packet[offset++] = (topicBytes.length >> 8) & 0xFF;
    packet[offset++] = topicBytes.length & 0xFF;
    packet.set(topicBytes, offset);
    offset += topicBytes.length;

    packet[offset++] = qos;

    if (targetWs) {
      if (targetWs.readyState === WebSocket.OPEN) {
        try { targetWs.send(packet.buffer); } catch {}
      }
    } else {
      for (const [, entry] of this.brokerSockets) {
        if (entry.ws.readyState === WebSocket.OPEN) {
          try { entry.ws.send(packet.buffer); } catch {}
        }
      }
    }
  }

  public publish(topic: string, payload: Uint8Array | string): boolean {
    const payloadBytes = typeof payload === 'string' ? new TextEncoder().encode(payload) : payload;
    const topicBytes = new TextEncoder().encode(topic);
    const remainingLen = 2 + topicBytes.length + payloadBytes.length;
    const lenBytes = this.encodeRemainingLength(remainingLen);

    const packet = new Uint8Array(1 + lenBytes.length + remainingLen);
    let offset = 0;

    packet[offset++] = 0x30; // PUBLISH (QoS 0)
    for (const b of lenBytes) packet[offset++] = b;

    // Topic
    packet[offset++] = (topicBytes.length >> 8) & 0xFF;
    packet[offset++] = topicBytes.length & 0xFF;
    packet.set(topicBytes, offset);
    offset += topicBytes.length;

    // Payload
    packet.set(payloadBytes, offset);

    const packetBuffer = packet.buffer.slice(packet.byteOffset, packet.byteOffset + packet.byteLength);

    let publishedCount = 0;
    for (const [, entry] of this.brokerSockets) {
      if (entry.isAuthed && entry.ws.readyState === WebSocket.OPEN) {
        try {
          entry.ws.send(packetBuffer);
          publishedCount++;
        } catch {}
      }
    }

    // Store-and-Forward: Solo almacenar en outbox si NINGÚN broker pudo enviar el paquete (offline)
    if (publishedCount === 0) {
      const now = Date.now();
      const id = `${topic}_${now}_${(Math.random() * 1e6) | 0}`;
      this.pendingOutbox.push({
        id,
        topic,
        packetBuffer,
        timestamp: now,
      });

      if (this.pendingOutbox.length > MqttRelayTransport.MAX_OUTBOX_CAPACITY) {
        this.pendingOutbox.shift();
      }
    }

    return publishedCount > 0;
  }

  private flushOutboxForBroker(url: string, socket: WebSocket) {
    if (socket.readyState !== WebSocket.OPEN || this.pendingOutbox.length === 0) return;
    const now = Date.now();

    // Purgar expirados por TTL
    const activeItems = this.pendingOutbox.filter(item => (now - item.timestamp) < MqttRelayTransport.OUTBOX_TTL_MS);

    let flushed = 0;
    const remaining: OutboxItem[] = [];

    for (const item of activeItems) {
      try {
        socket.send(item.packetBuffer);
        flushed++;
      } catch (err) {
        console.warn(`[MqttRelay] Failed to flush packet ${item.id} to broker ${url}:`, err);
        remaining.push(item);
      }
    }

    this.pendingOutbox = remaining;

    if (flushed > 0) {
      console.log(`[MqttRelay] 🚀 Flushed ${flushed} pending outbox packet(s) to newly authenticated broker: ${url}`);
    }
  }

  // ─── Packet Dispatcher ──────────────────────────────────────────────────────

  private handleMqttPacket(data: Uint8Array, socket: WebSocket, url: string) {
    let cursor = 0;
    while (cursor < data.length) {
      if (data.length - cursor < 2) break;
      const packetType = data[cursor] >> 4;
      let offset = cursor + 1;
      let multiplier = 1;
      let remainingLength = 0;
      let byte = 0;
      do {
        if (offset >= data.length) break;
        byte = data[offset++];
        remainingLength += (byte & 127) * multiplier;
        multiplier *= 128;
      } while ((byte & 128) !== 0 && offset < data.length);

      const packetEnd = offset + remainingLength;
      if (packetEnd > data.length) break;

      // 1. CONNACK (Type 2)
      if (packetType === 2) {
        const returnCode = data[offset + 1];
        if (returnCode === 0) {
          const entry = this.brokerSockets.get(url);
          if (entry) entry.isAuthed = true;
          this.reconnectAttempts.set(url, 0); // Reset backoff on successful connection
          this.updateConnectedState();
          console.log(`[MqttRelay] ✅ Connected and authenticated with broker: ${url}`);
          this.subscribeToMyTopics(socket);
          this.flushOutboxForBroker(url, socket);
          this.connectListeners.forEach(cb => {
            try { cb(); } catch (err) { console.warn('[MqttRelay] Error in connect listener:', err); }
          });
        } else {
          console.warn(`[MqttRelay] Connection rejected by broker ${url} (code ${returnCode})`);
          try { socket.close(); } catch {}
        }
      }
      // 2. PINGRESP (Type 13)
      else if (packetType === 13) {
        // Keep-alive ack, no action needed
      }
      // 3. PUBLISH (Type 3)
      else if (packetType === 3) {
        const qos = (data[cursor] & 0x06) >> 1;
        const topicLen = (data[offset] << 8) | data[offset + 1];
        offset += 2;
        const topic = new TextDecoder().decode(data.slice(offset, offset + topicLen));
        offset += topicLen;
        if (qos > 0) {
          const packetId = (data[offset] << 8) | data[offset + 1];
          offset += 2;
          if (qos === 1 && socket.readyState === WebSocket.OPEN) {
            try {
              socket.send(new Uint8Array([0x40, 0x02, (packetId >> 8) & 0xFF, packetId & 0xFF]));
            } catch {}
          }
        }
        const payload = data.slice(offset, packetEnd);
        this.routeIncomingMqttMessage(topic, payload);
      }

      cursor = packetEnd;
    }
  }

  private routeIncomingMqttMessage(topic: string, payload: Uint8Array) {
    try {
      // Deduplicate identical MQTT payloads delivered across multiple topic subscriptions & brokers
      let hash = '';
      const lut = MqttRelayTransport.HEX_LUT;
      if (payload.length <= 48) {
        for (let i = 0; i < payload.length; i++) hash += lut[payload[i]];
      } else {
        const midStart = (payload.length >> 1) - 8;
        for (let i = 0; i < 16; i++) hash += lut[payload[i]];
        for (let i = 0; i < 16; i++) hash += lut[payload[midStart + i]];
        for (let i = payload.length - 16; i < payload.length; i++) hash += lut[payload[i]];
      }
      hash += '_' + payload.length;
      if (this.seenMqttHashes.has(hash)) return;
      this.seenMqttHashes.add(hash);
      if (this.seenMqttHashes.size > 1000) {
        const first = this.seenMqttHashes.values().next().value;
        if (first) this.seenMqttHashes.delete(first);
      }

      const payloadStr = new TextDecoder().decode(payload);

      // 0) Signed Ed25519 Relay Beacon (dynamic zero-domain tunnel discovery)
      if (topic.includes('/beacon/') && payloadStr.startsWith('{')) {
        try {
          const beacon = JSON.parse(payloadStr);
          if (beacon && beacon.type === 'RED_RELAY_BEACON' && beacon.url && beacon.sigHex) {
            import('./blindRelayTransport').then(({ blindRelay }) => {
              blindRelay.registerVerifiedRelayBeacon(beacon).catch(() => {});
            }).catch(() => {});
            return;
          }
        } catch {}
      }

      // A) Signaling message (SDP / ICE / Handshake)
      const isSignaling = topic.includes('/sig/') ||
        (payloadStr.startsWith('{') && (
          payloadStr.includes('"offer":') ||
          payloadStr.includes('"answer":') ||
          payloadStr.includes('"candidate":') ||
          payloadStr.includes('"hangup":') ||
          payloadStr.includes('webrtc_signal')
        ));

      if (isSignaling) {
        const sigMsg = JSON.parse(payloadStr);
        this.signalingListeners.forEach(cb => {
          try { cb(sigMsg); } catch {}
        });
        return;
      }

      // B) Mesh Data / Chat / Binary Packet
      let senderId = 'remote_peer';
      if (payload.length >= 96 && payload[0] === 0x52 && payload[1] === 0x45 && payload[2] === 0x44 && payload[3] === 0x01) {
        // Direct extraction of 32-byte sender DID from RED MeshPacket binary wire header (offset 36..68)
        const lut = MqttRelayTransport.HEX_LUT;
        let sHex = '';
        for (let i = 36; i < 68; i++) sHex += lut[payload[i]];
        senderId = sHex;
      } else if (payloadStr.startsWith('{')) {
        try {
          const parsed = JSON.parse(payloadStr);
          if (parsed.sender) senderId = parsed.sender;
        } catch {}
      }

      this.messageListeners.forEach(cb => {
        try { cb({ from: senderId, payload }); } catch {}
      });
    } catch (err) {
      console.warn('[MqttRelay] Error routing incoming message:', err);
    }
  }

  // ─── High-Level Messaging & Signaling API ───────────────────────────────────

  /**
   * Sends an encrypted packet directly to a recipient's topics (realtime DM + Blind Mailbox).
   */
  public sendPacket(recipientHash: string, payload: Uint8Array): boolean {
    const clean = this.cleanId(recipientHash);
    if (!clean) return false;

    const isBroadcast =
      clean === 'ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff' ||
      clean === '0000000000000000000000000000000000000000000000000000000000000000' ||
      clean === 'broadcast';

    if (isBroadcast) {
      let published = this.publish('red/v65/broadcast', payload);
      if (this.publish('red/mesh/broadcast', payload)) published = true;
      return published;
    }
    
    // Publish to primary active v65 & mesh realtime topics
    let published = this.publish(`red/v65/dm/${clean}`, payload);
    if (this.publish(`red/v65/mb/${clean}`, payload)) published = true;
    if (this.publish(`red/mesh/dm/${clean}`, payload)) published = true;

    if (clean.length > 8) {
      const short = clean.slice(0, 8);
      if (this.publish(`red/v65/dm/${short}`, payload)) published = true;
      if (this.publish(`red/mesh/dm/${short}`, payload)) published = true;
    }
    return published;
  }

  /**
   * Sends a WebRTC signaling payload (offer/answer/ice) to a peer.
   */
  public sendSignaling(targetHash: string, signalData: any): boolean {
    const clean = this.cleanId(targetHash);
    if (!clean) return false;
    const jsonStr = JSON.stringify({
      fromPeer: this.myId,
      targetPeerId: clean,
      timestamp: Date.now(),
      ...signalData
    });

    let published = this.publish(`red/v65/sig/${clean}`, jsonStr);
    if (this.publish(`red/mesh/sig/${clean}`, jsonStr)) published = true;

    if (clean.length > 8) {
      const short = clean.slice(0, 8);
      if (this.publish(`red/v65/sig/${short}`, jsonStr)) published = true;
      if (this.publish(`red/mesh/sig/${short}`, jsonStr)) published = true;
    }
    return published;
  }

  public onMessage(callback: (msg: { from: string; payload: Uint8Array }) => void) {
    this.messageListeners.push(callback);
  }

  public onSignaling(callback: (msg: any) => void) {
    this.signalingListeners.push(callback);
  }

  public disconnect() {
    this.isConnected = false;
    if (this.pingInterval) {
      clearInterval(this.pingInterval);
      this.pingInterval = null;
    }
    for (const [, timer] of this.reconnectTimers) {
      clearTimeout(timer);
    }
    this.reconnectTimers.clear();
    for (const [, entry] of this.brokerSockets) {
      try {
        entry.ws.onclose = null;
        entry.ws.onerror = null;
        entry.ws.close();
      } catch {}
    }
    this.brokerSockets.clear();
    this.pendingOutbox = [];
    this.messageListeners = [];
    this.signalingListeners = [];
    this.connectListeners = [];
    this.seenMqttHashes.clear();
  }
}

export const mqttRelay = new MqttRelayTransport('');

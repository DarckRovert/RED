/**
 * RED Signaling Server — v1.0
 * 
 * WebSocket-based WebRTC signaling server.
 * Routes offer/answer/ICE candidates between peers without seeing
 * any message content (metadata-minimal design).
 *
 * Message protocol:
 *   { type: "register",       peerId, roomId }
 *   { type: "offer",          roomId, sdp }
 *   { type: "answer",         roomId, sdp }
 *   { type: "ice-candidate",  roomId, candidate }
 *   { type: "call-request",   roomId, callType: "voice"|"video", callerName }
 *   { type: "call-accepted",  roomId }
 *   { type: "call-rejected",  roomId }
 *   { type: "hangup",         roomId }
 *   { type: "error",          message }
 */

const WebSocket = require("ws");
const express = require("express");
const cors = require("cors");
const http = require("http");
const crypto = require("crypto");

const PORT = process.env.PORT || 3001;

const app = express();
const server = http.createServer(app);

app.use(cors());
app.use(express.json());

// Health check
app.get("/health", (_, res) => res.json({
    status: "ok",
    uptime: process.uptime(),
    rooms: rooms.size,
    peers: peers.size,
    version: "1.0.0"
}));

// In-memory state
// rooms: roomId  → Set<peerId>
// peers: peerId  → { ws, rooms: Set<roomId>, registeredAt }
const rooms = new Map();
const peers = new Map();

const wss = new WebSocket.Server({ server, maxPayload: 64 * 1024 });

// ── Helpers ──────────────────────────────────────────────────────────────────
function safeEqualToken(a, b) {
    if (typeof a !== "string" || typeof b !== "string") return false;
    const bufA = Buffer.from(a, "utf8");
    const bufB = Buffer.from(b, "utf8");
    if (bufA.length !== bufB.length) return false;
    return crypto.timingSafeEqual(bufA, bufB);
}

function isValidId(val, maxLen = 128) {
    return typeof val === "string" && val.length > 0 && val.length <= maxLen;
}

function send(ws, data) {
    if (ws && ws.readyState === WebSocket.OPEN) {
        try {
            ws.send(JSON.stringify(data));
        } catch {}
    }
}

function getOrCreateRoom(roomId) {
    if (!rooms.has(roomId)) rooms.set(roomId, new Set());
    return rooms.get(roomId);
}

function broadcastToRoom(roomId, senderId, data) {
    const room = rooms.get(roomId);
    if (!room) return;
    for (const peerId of room) {
        if (peerId === senderId) continue;
        const peer = peers.get(peerId);
        if (peer) send(peer.ws, data);
    }
}

function removePeer(peerId, expectedWs) {
    const peer = peers.get(peerId);
    if (!peer) return;
    if (expectedWs && peer.ws !== expectedWs) return;
    for (const rId of peer.rooms) {
        const room = rooms.get(rId);
        if (room) {
            room.delete(peerId);
            if (room.size === 0) rooms.delete(rId);
            else broadcastToRoom(rId, peerId, { type: "peer-left", peerId, roomId: rId });
        }
    }
    peers.delete(peerId);
    console.log(`[RED Signaling] Peer disconnected: ${peerId}`);
}

// ── WebSocket ─────────────────────────────────────────────────────────────────
wss.on("connection", (ws, req) => {
    // SEC-FIX M-3: Mandatory Token Authentication (Enforced only if configured)
    let url;
    try {
        url = new URL(req.url || "/", "http://localhost");
    } catch {
        ws.close(1008, "Invalid request URL");
        return;
    }
    const token = url.searchParams.get("token");
    const requiredToken = process.env.SIGNALING_TOKEN;

    if (requiredToken) {
        if (!token || !safeEqualToken(token, requiredToken)) {
            console.error(`[RED Signaling] Unauthorized connection attempt from ${req.socket.remoteAddress} — missing or invalid token`);
            send(ws, { type: "error", message: "Unauthorized: Invalid signaling token" });
            ws.close();
            return;
        }
    } else {
        console.log(`[RED Signaling] Connection from ${req.socket.remoteAddress} accepted without token`);
    }

    const ip = req.socket.remoteAddress;
    let peerId = null;

    console.log(`[RED Signaling] Authorized client connected from ${ip}`);

    ws.on("message", (raw) => {
        let msg;
        try { msg = JSON.parse(raw); } catch { return; }
        if (!msg || typeof msg !== "object" || Array.isArray(msg)) return;

        const { type, roomId, targetPeerId } = msg;

        switch (type) {
            // ── Register peer (optionally in a room) ─────────────────────
            case "register": {
                if (
                    (msg.peerId !== undefined && !isValidId(msg.peerId)) ||
                    (msg.roomId !== undefined && !isValidId(msg.roomId))
                ) {
                    send(ws, { type: "error", message: "Invalid peerId or roomId" });
                    return;
                }
                const requestedPeerId = msg.peerId || crypto.randomUUID?.() || `peer_${Date.now()}_${Math.random().toString(36).slice(2)}`;
                const initialRoomId = msg.roomId || "red-global-mesh";

                const existing = peers.get(requestedPeerId);
                if (
                    existing &&
                    existing.ws !== ws &&
                    (existing.ws.readyState === WebSocket.OPEN || existing.ws.readyState === WebSocket.CONNECTING)
                ) {
                    send(ws, { type: "error", message: "peerId already connected" });
                    return;
                }
                if (
                    existing &&
                    existing.ws === ws &&
                    !existing.rooms.has(initialRoomId) &&
                    existing.rooms.size >= 50
                ) {
                    send(ws, { type: "error", message: "Peer room limit reached (max 50)" });
                    return;
                }

                if (!rooms.has(initialRoomId) && rooms.size >= 5000) {
                    send(ws, { type: "error", message: "Server room limit reached" });
                    return;
                }

                const room = getOrCreateRoom(initialRoomId);
                if (!room.has(requestedPeerId) && room.size >= 500) {
                    send(ws, { type: "error", message: "Room is full (max 500 peers)" });
                    return;
                }

                if (existing && existing.ws !== ws) {
                    // Stale CLOSING/CLOSED socket: evict old room memberships before takeover
                    removePeer(requestedPeerId, existing.ws);
                }

                if (peerId && peerId !== requestedPeerId) {
                    removePeer(peerId, ws);
                }

                peerId = requestedPeerId;
                let peerEntry = peers.get(peerId);
                if (!peerEntry) {
                    peerEntry = { ws, rooms: new Set(), registeredAt: Date.now() };
                    peers.set(peerId, peerEntry);
                } else {
                    peerEntry.ws = ws;
                }

                room.add(peerId);
                peerEntry.rooms.add(initialRoomId);

                send(ws, { 
                    type: "registered", 
                    peerId, 
                    roomId: initialRoomId, 
                    peerCount: room.size,
                    onlinePeers: Array.from(room).filter(id => id !== peerId)
                });
                broadcastToRoom(initialRoomId, peerId, { type: "peer-joined", peerId, roomId: initialRoomId });

                console.log(`[RED Signaling] Peer registered: ${peerId} → room: ${initialRoomId} (peers: ${room.size})`);
                break;
            }

            // ── Join additional room (e.g. direct conversation pair room) ─
            case "join-room": {
                if (!peerId || !peers.has(peerId)) {
                    send(ws, { type: "error", message: "Not registered" });
                    return;
                }
                const targetRoom = msg.roomId;
                if (!isValidId(targetRoom)) {
                    send(ws, { type: "error", message: "Invalid roomId" });
                    return;
                }

                const peerEntry = peers.get(peerId);
                if (!peerEntry.rooms.has(targetRoom) && peerEntry.rooms.size >= 50) {
                    send(ws, { type: "error", message: "Peer room limit reached (max 50)" });
                    return;
                }
                if (!rooms.has(targetRoom) && rooms.size >= 5000) {
                    send(ws, { type: "error", message: "Server room limit reached" });
                    return;
                }

                const room = getOrCreateRoom(targetRoom);
                if (!room.has(peerId) && room.size >= 500) {
                    send(ws, { type: "error", message: "Room is full (max 500 peers)" });
                    return;
                }
                room.add(peerId);
                peers.get(peerId).rooms.add(targetRoom);

                send(ws, { 
                    type: "room-joined", 
                    roomId: targetRoom, 
                    peerCount: room.size,
                    onlinePeers: Array.from(room).filter(id => id !== peerId)
                });
                broadcastToRoom(targetRoom, peerId, { type: "peer-joined", peerId, roomId: targetRoom });
                break;
            }

            // ── Leave a specific room ─────────────────────────────────────
            case "leave-room": {
                if (peerId && peers.has(peerId) && isValidId(msg.roomId)) {
                    const room = rooms.get(msg.roomId);
                    if (room) {
                        room.delete(peerId);
                        if (room.size === 0) rooms.delete(msg.roomId);
                        else broadcastToRoom(msg.roomId, peerId, { type: "peer-left", peerId, roomId: msg.roomId });
                    }
                    peers.get(peerId).rooms.delete(msg.roomId);
                }
                break;
            }

            // ── WebRTC Signaling (offer, answer, ICE) ────────────────────
            case "offer":
            case "answer":
            case "ice-candidate":
            case "call-request":
            case "call-accepted":
            case "call-rejected":
            case "hangup":
            case "signal": {
                if (!peerId || !peers.has(peerId)) {
                    send(ws, { type: "error", message: "Not registered" });
                    return;
                }

                // If explicit targetPeerId is specified, route directly to that peer
                if (targetPeerId !== undefined && targetPeerId !== null) {
                    if (!isValidId(targetPeerId)) {
                        send(ws, { type: "error", message: "Invalid targetPeerId" });
                        return;
                    }
                    const target = peers.get(targetPeerId);
                    if (target && target.ws.readyState === WebSocket.OPEN) {
                        send(target.ws, { ...msg, fromPeer: peerId, senderId: peerId });
                    } else {
                        send(ws, { type: "peer-offline", targetPeerId, originalType: type });
                    }
                    return;
                }

                // Fallback: broadcast to room only if sender belongs to targetRoomId
                const senderRooms = peers.get(peerId).rooms;
                const targetRoomId = roomId || Array.from(senderRooms)[0];
                if (targetRoomId) {
                    if (!senderRooms.has(targetRoomId)) {
                        send(ws, { type: "error", message: "Not a member of target room" });
                        return;
                    }
                    broadcastToRoom(targetRoomId, peerId, { ...msg, fromPeer: peerId, senderId: peerId });
                }
                break;
            }

            // ── Blind Encrypted Mesh Relay (Zero-Knowledge Packet Forward) ─
            case "mesh-relay": {
                if (!peerId || !peers.has(peerId)) {
                    send(ws, { type: "error", message: "Not registered" });
                    return;
                }
                const targetRecipient = targetPeerId !== undefined && targetPeerId !== null ? targetPeerId : msg.recipient;
                if (!isValidId(targetRecipient)) {
                    send(ws, { type: "error", message: "Missing or invalid recipient for mesh-relay" });
                    return;
                }

                // Exact DID match only (prevents 1-char / short-prefix hijack)
                const target = peers.get(targetRecipient);

                if (target && target.ws.readyState === WebSocket.OPEN) {
                    send(target.ws, {
                        type: "mesh-relay",
                        fromPeer: peerId,
                        recipient: targetRecipient,
                        payload: msg.payload,
                        payloadHex: msg.payloadHex
                    });
                    send(ws, { type: "mesh-relay-ack", recipient: targetRecipient, status: "delivered" });
                } else {
                    send(ws, { type: "peer-offline", targetPeerId: targetRecipient, status: "queued_locally" });
                }
                break;
            }

            default:
                send(ws, { type: "error", message: `Unknown message type: ${type}` });
        }
    });

    ws.on("close", () => {
        if (peerId) removePeer(peerId, ws);
    });

    ws.on("error", (err) => {
        console.error(`[RED Signaling] WS error (${peerId || "unregistered"}):`, err.message);
        if (peerId) removePeer(peerId, ws);
    });

    // Ping / pong to detect dead connections
    ws.isAlive = true;
    ws.on("pong", () => { ws.isAlive = true; });
});

// Heartbeat — evict dead connections every 30s
const heartbeatInterval = setInterval(() => {
    wss.clients.forEach(ws => {
        if (!ws.isAlive) { ws.terminate(); return; }
        ws.isAlive = false;
        ws.ping();
    });
}, 30000);
if (typeof heartbeatInterval.unref === "function") heartbeatInterval.unref();
server.on("close", () => clearInterval(heartbeatInterval));

// ── Start ─────────────────────────────────────────────────────────────────────
if (require.main === module) {
    server.listen(PORT, () => {
        console.log(`\n🔴 RED Signaling Server v1.0 running`);
        console.log(`   WebSocket: ws://localhost:${PORT}`);
        console.log(`   Health:    http://localhost:${PORT}/health\n`);
    });
}

module.exports = { app, server };

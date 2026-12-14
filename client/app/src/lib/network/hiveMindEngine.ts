/**
 * hiveMindEngine.ts — RED Distributed Mesh AI Coordinator
 *
 * Coordinates offline AI execution across the P2P mesh network.
 * Handles:
 * 1. Advertising local node RAM/CPU, real battery, and model state over mesh.
 * 2. Evaluating and selecting the best available mesh node for inference.
 * 3. Delegating inference tasks to remote mesh peers over meshRouter.
 * 4. Responding to incoming inference requests when acting as a provider.
 * 5. Streaming tokens back to requesting client nodes.
 */

import {
    NodeCapacityAdvertisement,
    HiveInferenceRequest,
    HiveInferenceResponse,
    HiveInferenceStreamChunk
} from './hiveMindProtocol';
import { meshRouter } from '../mesh/meshRouter';
import { ModelManager } from '../ai/modelManager';
import { queryAICopilot } from '../../api/ai';

class HiveMindEngineClass {
    private knownNodeCapabilities: Map<string, NodeCapacityAdvertisement> = new Map();
    private activeStreamListeners: Map<string, (chunk: HiveInferenceStreamChunk) => void> = new Map();
    private activeRequestResolvers: Map<string, (resp: HiveInferenceResponse) => void> = new Map();
    private activeLocalInferenceJobs: number = 0;
    private broadcastIntervalId: any = null;
    private trustedHiveDids: Set<string> = new Set();
    private strictTrustMode: boolean = false;

    public setTrustedHiveDids(dids: string[], strict: boolean = true): void {
        this.trustedHiveDids = new Set(
            (dids || []).map((d) => String(d || '').trim().toLowerCase().replace(/^did:red:/, '')).filter(Boolean)
        );
        this.strictTrustMode = strict;
    }

    private isTrustedPeer(did: string): boolean {
        if (!this.strictTrustMode) return true;
        const clean = String(did || '').trim().toLowerCase().replace(/^did:red:/, '');
        return this.trustedHiveDids.has(clean);
    }

    constructor() {
        this.listenToMesh();
        if (typeof window !== 'undefined') {
            this.broadcastIntervalId = setInterval(() => this.broadcastCapacity(), 30_000);
        }
    }

    /** Helper to read real battery information */
    private async getRealBattery(): Promise<{ level: number; isCharging: boolean }> {
        let batteryLevel = 80;
        let isCharging = false;

        try {
            const cap = typeof window !== 'undefined' ? (window as any).Capacitor : null;
            if (cap?.Plugins?.Device) {
                const info = await cap.Plugins.Device.getBatteryInfo();
                if (info && typeof info.batteryLevel === 'number') {
                    batteryLevel = Math.round(info.batteryLevel * 100);
                    isCharging = !!info.isCharging;
                    return { level: batteryLevel, isCharging };
                }
            }
        } catch {}

        if (typeof navigator !== 'undefined' && 'getBattery' in navigator) {
            try {
                const batt: any = await (navigator as any).getBattery();
                batteryLevel = Math.round((batt.level ?? 0.8) * 100);
                isCharging = !!batt.charging;
            } catch {}
        }

        return { level: batteryLevel, isCharging };
    }

    /** Broadcasts this node's real hardware & model capabilities to the mesh */
    public async broadcastCapacity() {
        if (typeof window === 'undefined') return;

        // ── Guard: conservar energía en batería crítica o modo survival ──────
        // En estos estados, el nodo no debe consumir CPU/radio en telemetría
        // de capacidad — solo responde peticiones entrantes si llegan.
        try {
            const batt = await this.getRealBattery();
            if (!batt.isCharging && batt.level < 15) return;

            const rawPrefs = localStorage.getItem('red_preferences');
            if (rawPrefs) {
                const prefs = JSON.parse(rawPrefs) as { operationalMode?: string };
                if (prefs.operationalMode === 'survival') return;
            }
        } catch {
            // Si no podemos leer la batería, continuamos (fail-open es seguro aquí)
        }

        let availableRamMb = 2048;
        try {
            const mem = await ModelManager.getDeviceMemoryStatus().catch(() => null);
            if (mem && mem.totalRamMb > 0) {
                availableRamMb = mem.totalRamMb;
            } else if ('deviceMemory' in navigator) {
                availableRamMb = ((navigator as any).deviceMemory || 2) * 1024;
            }
        } catch {}

        const batt = await this.getRealBattery();
        const activeModel = ModelManager.getActiveModel();
        const sovereign = ModelManager.getSovereignEndpoint();

        let myId = meshRouter.myIdentityHash;
        if (!myId && typeof window !== 'undefined') {
            try {
                myId = localStorage.getItem('red_identity_hash') || '';
            } catch {}
        }
        if (!myId) myId = 'local_node';

        const cpuUsagePercent = Math.min(100, this.activeLocalInferenceJobs * 35 + this.activeRequestResolvers.size * 5);
        const isConsumerOnly = availableRamMb < 4096 || (!batt.isCharging && batt.level < 30);

        const ad: NodeCapacityAdvertisement = {
            nodeId: myId,
            availableRamMb,
            cpuUsagePercent,
            batteryLevel: batt.level,
            isCharging: batt.isCharging,
            activeModel: isConsumerOnly
                ? null
                : (activeModel?.isDownloaded
                    ? activeModel.id
                    : (sovereign?.url ? `lan:${sovereign.modelName || 'gravity-enterprise'}` : null)),
            maxContextTokens: 4096,
            supportsStreaming: !isConsumerOnly,
            timestamp: Date.now(),
            nodeRole: isConsumerOnly ? 'consumer' : 'peer',
        };

        const payload = new TextEncoder().encode(JSON.stringify({
            type: 'HIVE_CAPACITY_AD',
            isEphemeral: true,
            payload: ad
        }));

        meshRouter.broadcast(payload).catch(() => {});
    }


    private meshUnsubscribe: (() => void) | null = null;

    /** Listens for incoming mesh protocol packets related to Hive Mind */
    private listenToMesh() {
        if (this.meshUnsubscribe) return;
        this.meshUnsubscribe = meshRouter.onLocalDelivery(async (packet) => {
            try {
                const text = new TextDecoder().decode(packet.payload);
                const data = JSON.parse(text);

                if (data.type === 'HIVE_CAPACITY_AD') {
                    const ad: NodeCapacityAdvertisement = data.payload;
                    const resolvedNodeId = (packet.sender && packet.sender !== 'unknown')
                        ? packet.sender
                        : (ad.nodeId || 'unknown');
                    ad.nodeId = resolvedNodeId;
                    this.knownNodeCapabilities.set(resolvedNodeId, ad);
                } else if (data.type === 'HIVE_STREAM_CHUNK') {
                    const chunk: HiveInferenceStreamChunk = data.payload;
                    const listener = this.activeStreamListeners.get(chunk.requestId);
                    if (listener) {
                        listener(chunk);
                        if (chunk.isFinal) {
                            this.activeStreamListeners.delete(chunk.requestId);
                        }
                    }
                } else if (data.type === 'HIVE_INFERENCE_RESP') {
                    const resp: HiveInferenceResponse = data.payload;
                    this.activeStreamListeners.delete(resp.requestId);
                    const resolver = this.activeRequestResolvers.get(resp.requestId);
                    if (resolver) {
                        resolver(resp);
                        this.activeRequestResolvers.delete(resp.requestId);
                    }
                } else if (data.type === 'HIVE_INFERENCE_REQ') {
                    // Handle incoming execution request when acting as Hive Provider
                    const req: HiveInferenceRequest = data.payload;
                    this.handleIncomingInferenceRequest(packet.sender, req);
                }
            } catch (e) {
                // Ignore non-JSON packets
            }
        });
    }

    /** Executes local inference on behalf of a remote mesh peer */
    private async handleIncomingInferenceRequest(senderId: string, req: HiveInferenceRequest) {
        const start = performance.now();
        let myId = meshRouter.myIdentityHash || (typeof window !== 'undefined' ? localStorage.getItem('red_identity_hash') : '') || 'local_node';
        if (!this.isTrustedPeer(senderId)) {
            return;
        }
        const visited = Array.isArray(req.visitedNodes) ? req.visitedNodes : [];
        const ttl = typeof req.ttlHops === 'number' ? req.ttlHops : 3;
        if (ttl <= 0 || visited.includes(myId)) {
            return;
        }
        this.activeLocalInferenceJobs += 1;
        try {
            const copilotRes = await queryAICopilot(req.prompt, undefined, { allowHiveDelegation: false });
            const execTime = Math.round(performance.now() - start);

            // Si el solicitante pidió streaming, enviar bloques MTU seguros (<= 240 chars) sin retardos simulados
            if (req.stream && copilotRes.answer) {
                const fullText = copilotRes.answer;
                const chunkLen = 240;
                const totalChunks = Math.max(1, Math.ceil(fullText.length / chunkLen));
                for (let i = 0; i < totalChunks; i++) {
                    const token = fullText.slice(i * chunkLen, (i + 1) * chunkLen);
                    const isFinal = i === totalChunks - 1;
                    const streamPayload: HiveInferenceStreamChunk = {
                        requestId: req.requestId,
                        chunkIndex: i,
                        token,
                        isFinal,
                        totalTokensGenerated: totalChunks,
                        executionTimeMs: Math.round(performance.now() - start)
                    };
                    const encChunk = new TextEncoder().encode(JSON.stringify({
                        type: 'HIVE_STREAM_CHUNK',
                        payload: streamPayload
                    }));
                    await meshRouter.send(senderId, encChunk);
                }
            }

            const respPayload: HiveInferenceResponse = {
                requestId: req.requestId,
                fullAnswer: copilotRes.answer,
                executorNodeId: myId,
                modelUsed: copilotRes.source || 'Unified-Node-AI',
                executionTimeMs: execTime,
                tokensPerSecond: Math.round((copilotRes.answer.length / 4) / (execTime / 1000 || 1))
            };

            const encodedResp = new TextEncoder().encode(JSON.stringify({
                type: 'HIVE_INFERENCE_RESP',
                payload: respPayload
            }));

            await meshRouter.send(senderId, encodedResp);
        } catch (err: any) {
            const errorResp: HiveInferenceResponse = {
                requestId: req.requestId,
                fullAnswer: `⚠️ Error en inferencia local del proveedor: ${err.message}`,
                executorNodeId: myId,
                modelUsed: 'Error',
                executionTimeMs: Math.round(performance.now() - start),
                tokensPerSecond: 0
            };

            const encodedErr = new TextEncoder().encode(JSON.stringify({
                type: 'HIVE_INFERENCE_RESP',
                payload: errorResp
            }));

            await meshRouter.send(senderId, encodedErr);
        } finally {
            this.activeLocalInferenceJobs = Math.max(0, this.activeLocalInferenceJobs - 1);
        }
    }

    /** Selects the optimal peer node in the mesh to execute an inference query */
    public getBestAvailableNode(): NodeCapacityAdvertisement | null {
        const now = Date.now();
        const validPeers: NodeCapacityAdvertisement[] = [];
        const myId = meshRouter.myIdentityHash || (typeof window !== 'undefined' ? localStorage.getItem('red_identity_hash') : '') || 'local_node';

        for (const [nodeId, ad] of this.knownNodeCapabilities.entries()) {
            if (nodeId === myId) continue;
            if (!this.isTrustedPeer(nodeId)) continue;
            if (ad.nodeRole === 'consumer') continue;
            if (now - ad.timestamp < 90_000 && ad.activeModel) {
                validPeers.push(ad);
            }
        }

        if (validPeers.length === 0) return null;

        // Puntuación normalizada multicriterio: Super-Nodo Base (+1000) > RAM + Batería
        validPeers.sort((a, b) => {
            const roleBonusA = a.nodeRole === 'super_node' ? 1000 : 0;
            const roleBonusB = b.nodeRole === 'super_node' ? 1000 : 0;
            const ramA = (typeof a.availableRamMb === 'number' && isFinite(a.availableRamMb) && a.availableRamMb > 0) ? a.availableRamMb : 512;
            const ramB = (typeof b.availableRamMb === 'number' && isFinite(b.availableRamMb) && b.availableRamMb > 0) ? b.availableRamMb : 512;
            const ramScoreA = Math.min(1, ramA / 8192);
            const ramScoreB = Math.min(1, ramB / 8192);

            const batA = (typeof a.batteryLevel === 'number' && isFinite(a.batteryLevel) && a.batteryLevel >= 0) ? a.batteryLevel : 100;
            const batB = (typeof b.batteryLevel === 'number' && isFinite(b.batteryLevel) && b.batteryLevel >= 0) ? b.batteryLevel : 100;
            const battScoreA = (batA / 100) * (batA < 20 ? 0.2 : 1.0) * (a.isCharging ? 1.2 : 1.0);
            const battScoreB = (batB / 100) * (batB < 20 ? 0.2 : 1.0) * (b.isCharging ? 1.2 : 1.0);

            const cpuScoreA = 1 - Math.min(100, Math.max(0, Number(a.cpuUsagePercent) || 0)) / 100;
            const cpuScoreB = 1 - Math.min(100, Math.max(0, Number(b.cpuUsagePercent) || 0)) / 100;

            const totalScoreA = roleBonusA + (ramScoreA * 0.4) + (battScoreA * 0.4) + (cpuScoreA * 0.2);
            const totalScoreB = roleBonusB + (ramScoreB * 0.4) + (battScoreB * 0.4) + (cpuScoreB * 0.2);

            return totalScoreB - totalScoreA;
        });

        return validPeers[0];
    }

    /** Delegates inference request to a remote mesh node */
    public async delegateInference(
        targetNode: NodeCapacityAdvertisement,
        prompt: string,
        onChunk?: (token: string) => void
    ): Promise<HiveInferenceResponse> {
        const start = performance.now();
        const randSuffix = typeof crypto !== 'undefined' && crypto.getRandomValues
            ? Array.from(crypto.getRandomValues(new Uint8Array(4))).map(b => b.toString(16).padStart(2, '0')).join('')
            : Date.now().toString(36);
        const requestId = `req_${Date.now()}_${randSuffix}`;
        let myId = meshRouter.myIdentityHash || (typeof window !== 'undefined' ? localStorage.getItem('red_identity_hash') : '') || 'local_node';

        const requestPayload: HiveInferenceRequest = {
            requestId,
            senderId: myId,
            targetNodeId: targetNode.nodeId,
            prompt,
            maxTokens: 512,
            temperature: 0.7,
            stream: !!onChunk,
            timestamp: Date.now(),
            ttlHops: 2,
            visitedNodes: [myId],
        };

        let fullAnswer = '';

        if (onChunk) {
            this.activeStreamListeners.set(requestId, (chunk) => {
                fullAnswer += chunk.token;
                onChunk(chunk.token);
            });
        }

        const encodedReq = new TextEncoder().encode(JSON.stringify({
            type: 'HIVE_INFERENCE_REQ',
            payload: requestPayload
        }));

        // CRÍTICO: registrar el resolver ANTES de enviar el paquete para evitar la
        // condición de carrera donde el peer responde antes de que el resolver esté en el mapa.
        return new Promise((resolve) => {
            const timeout = setTimeout(() => {
                this.activeStreamListeners.delete(requestId);
                this.activeRequestResolvers.delete(requestId);
                resolve({
                    requestId,
                    fullAnswer: fullAnswer || `[HiveMind] Timeout esperando respuesta de nodo ${targetNode.nodeId.slice(0, 8)}`,
                    executorNodeId: targetNode.nodeId,
                    modelUsed: targetNode.activeModel || 'Desconocido',
                    executionTimeMs: Math.round(performance.now() - start),
                    tokensPerSecond: 0
                });
            }, 35_000);

            this.activeRequestResolvers.set(requestId, (resp) => {
                clearTimeout(timeout);
                resolve(resp);
            });

            // Envío diferido al tick siguiente para garantizar que el resolver ya esté
            // registrado cuando el event loop procese cualquier respuesta inmediata.
            meshRouter.send(targetNode.nodeId, encodedReq).catch((err) => {
                clearTimeout(timeout);
                this.activeStreamListeners.delete(requestId);
                this.activeRequestResolvers.delete(requestId);
                resolve({
                    requestId,
                    fullAnswer: `[HiveMind] Error de transporte: ${err?.message || 'fallo de envío mesh'}`,
                    executorNodeId: targetNode.nodeId,
                    modelUsed: targetNode.activeModel || 'Desconocido',
                    executionTimeMs: Math.round(performance.now() - start),
                    tokensPerSecond: 0
                });
            });
        });
    }

    /** Returns all known capacities with automatic expiration pruning (> 90s) */
    public getKnownCapabilities(): NodeCapacityAdvertisement[] {
        const now = Date.now();
        for (const [nodeId, ad] of this.knownNodeCapabilities.entries()) {
            if (now - ad.timestamp > 180_000) {
                this.knownNodeCapabilities.delete(nodeId);
            }
        }
        return Array.from(this.knownNodeCapabilities.values());
    }

    public destroy(): void {
        if (this.broadcastIntervalId) {
            clearInterval(this.broadcastIntervalId);
            this.broadcastIntervalId = null;
        }
        if (this.meshUnsubscribe) {
            try { this.meshUnsubscribe(); } catch {}
            this.meshUnsubscribe = null;
        }
        this.activeStreamListeners.clear();
        this.activeRequestResolvers.clear();
        this.knownNodeCapabilities.clear();
    }
}

export const HiveMindEngine = new HiveMindEngineClass();

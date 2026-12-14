// RED AI Copilot, Guardian Moderation & Summarizer API

import { GuardianStatus, GuardianStats, CopilotResponse, ChannelSummaryResponse, TranslateResponse } from './types';
import { fetchWithFallback, getStored, setStored, STORAGE_KEYS } from './core';
import { RedAPI } from './client';
import { GuardianEngine, LocalAIEngine } from '../lib/ai';
import { ModelManager } from '../lib/ai/modelManager';
import { getCorporateAiSystemPrompt } from '../lib/miniapp/editionCatalog';

export interface CopilotQueryOptions {
    taskType?: string;
    systemPrompt?: string;
    structuredJson?: boolean;
    maxTokens?: number;
    allowHiveDelegation?: boolean;
    taskComplexity?: 'simple' | 'standard' | 'complex';
}

/** Estado actual del motor Guardian IA */
export async function getGuardianStatus(): Promise<GuardianStatus> {
    const stats = GuardianEngine.getStats();
    const identity = await RedAPI.getIdentity().catch(() => null);
    return {
        active: true,
        mode: 'strict',
        has_api_key: true,
        model: 'RED-Guardian-Local-S4 (Off-Grid Engine)',
        stats,
        authorities: [
            identity ? `did:red:${identity.short_id || identity.identity_hash.slice(0, 10)}` : 'did:red:local_node'
        ]
    };
}

/** Reportar contenido o incidente a los Guardianes de la Red */
export async function reportContent(report: {
    message_id?: string;
    target_did: string;
    reason: string;
    category: 'nsfw' | 'threat' | 'spam' | 'pii' | 'general';
    sample_text?: string;
    evidence_b64?: string;
}): Promise<{ ok: boolean; report_id: string }> {
    return fetchWithFallback('/api/guardian/report', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(report)
    }, () => {
        const reports = getStored<any[]>(STORAGE_KEYS.GUARDIAN_REPORTS, []);
        const reportId = `rep_${Date.now()}_${typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID().slice(0, 8) : Date.now().toString(36)}`;
        reports.unshift({ id: reportId, timestamp: Date.now(), ...report });
        setStored(STORAGE_KEYS.GUARDIAN_REPORTS, reports);
        return { ok: true, report_id: reportId };
    });
}

/** Consultar Copiloto IA de Emergencia y Diálogo (Jerarquía 4 Niveles: Gateway LAN -> GGUF RAM-Safe -> Mente Colmena -> RAG Offline) */
export async function queryAICopilot(
    prompt: string,
    categoryContext?: string,
    options?: CopilotQueryOptions
): Promise<CopilotResponse> {
    const startMs = Date.now();
    const effectiveSystem =
        options?.systemPrompt ||
        getCorporateAiSystemPrompt() ||
        'Eres el Copiloto IA soberano de RED. Responde en español claro, preciso y sin inventar datos.';

    // Nivel 1 / 2: Endpoint Soberano configurado (ej. Gateway LAN :7860/v1 con QR)
    const sovereign = ModelManager.getSovereignEndpoint();
    if (sovereign && sovereign.url) {
        try {
            const userContent = categoryContext ? `[Contexto: ${categoryContext}]\n${prompt}` : prompt;
            const sovReply = await LocalAIEngine.callSovereignLlm(
                [
                    { role: 'system', content: effectiveSystem },
                    { role: 'user', content: userContent },
                ],
                {
                    temperature: 0.2,
                    max_tokens: options?.maxTokens ?? 420,
                    timeoutMs: 25000,
                }
            );
            if (sovReply && sovReply.trim()) {
                return {
                    answer: sovReply.trim(),
                    topic_category: options?.taskType || categoryContext || 'Sovereign-Gateway',
                    source: `⚡ ${sovereign.modelName || 'Gateway LAN'} (${sovereign.label || 'LAN'})`,
                    execution_time_ms: Date.now() - startMs,
                };
            }
        } catch {}
    }

    const activeModel = ModelManager.getActiveModel();
    let isNative = false;
    if (typeof window !== 'undefined') {
        try {
            const { Capacitor } = await import('@capacitor/core');
            isNative = Capacitor.isNativePlatform();
        } catch {}
    }

    // Router cognitivo: para tareas complejas, priorizar Colmena/Super-Nodo antes que un modelo local < 1B
    const isTinyLocalModel = !!(activeModel && activeModel.isDownloaded && (activeModel.fileSizeMb || 0) < 900);
    if (options?.taskComplexity === 'complex' && isTinyLocalModel && options?.allowHiveDelegation !== false) {
        try {
            const { HiveMindEngine } = await import('../lib/network/hiveMindEngine');
            const bestPeer = HiveMindEngine.getBestAvailableNode();
            if (bestPeer) {
                const hiveResp = await HiveMindEngine.delegateInference(bestPeer, prompt);
                if (hiveResp && hiveResp.fullAnswer && hiveResp.modelUsed !== 'Error') {
                    return {
                        answer: hiveResp.fullAnswer,
                        topic_category: options?.taskType || categoryContext || 'Hive-SuperNode',
                        source: `🐝 Mente Colmena (${hiveResp.modelUsed})`,
                        execution_time_ms: hiveResp.executionTimeMs,
                    };
                }
            }
        } catch {}
    }

    // Nivel 2: Si hay modelo GGUF descargado y pasa la guarda de RAM, ejecutar inferencia nativa
    if (activeModel && activeModel.isDownloaded) {
        const ramCheck = await ModelManager.canLoadModelInRam(activeModel.fileSizeMb || 0);
        if (ramCheck.allowed) {
            try {
                const cleanLocalPath = activeModel.localPath ? activeModel.localPath.replace(/^file:\/\//, '') : undefined;
                const nativeResp = await fetchWithFallback<CopilotResponse>('/api/ai/copilot', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        prompt: prompt,
                        context: categoryContext,
                        model_id: activeModel.id,
                        model_path: cleanLocalPath,
                    }),
                    timeoutMs: 60000,
                    maxRetries: 1
                }, async () => {
                    return {
                        answer: '',
                        topic_category: categoryContext || 'General',
                        source: 'native-unavailable',
                        execution_time_ms: 0,
                    };
                });

                const isFailure = !nativeResp || !nativeResp.answer ||
                    nativeResp.answer.includes("No se detectó ningún archivo de modelo neural GGUF") ||
                    nativeResp.answer.startsWith("⚠️ [Error") ||
                    nativeResp.answer.startsWith("⚠️ [Advertencia");

                if (!isFailure) {
                    return nativeResp;
                }
            } catch (err) {
                console.warn('[queryAICopilot] Native inference fallback:', err);
            }
        } else {
            console.warn('[queryAICopilot] Guarda OOM activada:', ramCheck.reason);
        }
    }

    // Nivel 3: Mente Colmena P2P (solo si está permitida y no viene de una delegación entrante)
    if (options?.allowHiveDelegation !== false) {
        try {
            const { HiveMindEngine } = await import('../lib/network/hiveMindEngine');
            const bestPeer = HiveMindEngine.getBestAvailableNode();
            if (bestPeer) {
                const hiveResp = await HiveMindEngine.delegateInference(bestPeer, prompt);
                const hiveErr = !hiveResp || !hiveResp.fullAnswer ||
                    hiveResp.modelUsed === 'Error' ||
                    hiveResp.fullAnswer.startsWith('[HiveMind]') ||
                    hiveResp.fullAnswer.startsWith('⚠️ Error en inferencia');
                if (!hiveErr) {
                    return {
                        answer: hiveResp.fullAnswer,
                        topic_category: options?.taskType || categoryContext || 'Hive-Mesh',
                        source: `🐝 Mente Colmena (${hiveResp.modelUsed})`,
                        execution_time_ms: hiveResp.executionTimeMs,
                    };
                }
            }
        } catch {}
    }

    // Nivel 4: Fallback instantáneo determinista (<10 ms, RAG Offline + LocalAIEngine)
    const res = await LocalAIEngine.generateCopilotResponse(prompt, categoryContext, { skipSovereign: true, allowHiveDelegation: false });
    return {
        answer: res.answer,
        topic_category: res.topicCategory,
        source: res.modelInfo || '📋 Reglas Locales Offline (Sin LLM)',
        execution_time_ms: res.executionTimeMs,
        thoughtChain: res.thoughtChain,
        thought_chain: res.thoughtChain,
    };
}

/** Resumir Canal Mesh con IA (Híbrido: Daemon Nativo Rust / NLP Local) */
export async function summarizeChannelAI(channelId: string, messages: any[]): Promise<ChannelSummaryResponse> {
    const rawStringMessages = messages.map(m => typeof m === 'string' ? m : (m?.content || String(m)));
    const startMs = Date.now();
    const sov = ModelManager.getSovereignEndpoint();
    if (sov && sov.url && rawStringMessages.length > 0) {
        const joined = rawStringMessages.slice(-25).join('\n');
        const reply = await LocalAIEngine.callSovereignLlm(
            [
                { role: 'system', content: 'Resume los mensajes del canal en 3 a 5 viñetas claras y directas en español.' },
                { role: 'user', content: joined },
            ],
            { temperature: 0.2, max_tokens: 320, timeoutMs: 25000 }
        );
        if (reply) {
            const bullets = reply.split(/\r?\n/).map(s => s.replace(/^[-*•]\s*/, '').trim()).filter(Boolean);
            if (bullets.length > 0) {
                return {
                    channel_id: channelId,
                    summary_bullets: bullets,
                    total_messages_analyzed: rawStringMessages.length,
                    sentiment: 'operativo',
                    execution_time_ms: Date.now() - startMs,
                };
            }
        }
    }
    return fetchWithFallback<ChannelSummaryResponse>('/api/ai/summarize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            channel_id: channelId,
            messages: rawStringMessages,
        }),
    }, async () => {
        const res = await LocalAIEngine.summarizeChannel(rawStringMessages);
        return {
            channel_id: channelId,
            summary_bullets: res.summaryBullets,
            total_messages_analyzed: res.totalMessages,
            sentiment: res.sentiment,
            execution_time_ms: res.executionTimeMs,
        };
    });
}

/** Traducir texto P2P multilingüe con IA (Híbrido: Daemon Nativo Rust / Glosario Táctico) */
export async function translateTextAI(text: string, targetLang: string): Promise<TranslateResponse> {
    const startMs = Date.now();
    const sov = ModelManager.getSovereignEndpoint();
    if (sov && sov.url && text.trim()) {
        const reply = await LocalAIEngine.callSovereignLlm(
            [
                { role: 'system', content: `Traduce con precisión técnica al idioma "${targetLang}". Devuelve únicamente el texto traducido.` },
                { role: 'user', content: text },
            ],
            { temperature: 0.1, max_tokens: 280, timeoutMs: 25000 }
        );
        if (reply) {
            return {
                original_text: text,
                translated_text: reply,
                target_language: targetLang,
                execution_time_ms: Date.now() - startMs,
            };
        }
    }
    return fetchWithFallback<TranslateResponse>('/api/ai/translate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            text,
            target_language: targetLang,
        }),
    }, async () => {
        const res = await LocalAIEngine.translateText(text, targetLang);
        return {
            original_text: res.originalText,
            translated_text: res.translatedText,
            target_language: res.targetLang,
            execution_time_ms: res.executionTimeMs,
        };
    });
}

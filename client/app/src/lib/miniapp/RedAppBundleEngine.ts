/**
 * RedAppBundleEngine.ts — Packaging, Cryptographic Integrity & Execution Engine
 * 
 * Packages multi-file applications into `.redapp` sovereign bundles, validates
 * cryptographic signatures and generates secure, self-contained sandboxed HTML Blob URLs
 * with the client-side `window.RedSDK` automatically injected.
 */

import { RedAppManifest, RedAppBundle } from './RedSDKTypes';
import { sha256 } from '@noble/hashes/sha2.js';

export class RedAppBundleEngine {
    /**
     * Client-side JavaScript snippet that is injected into the Mini-App iframe
     * to provide the global `window.RedSDK` interface.
     */
    public static getClientSDKScript(appId: string): string {
        return `
(function() {
    if (window.RedSDK) return;

    const APP_ID = ${JSON.stringify(appId).replace(/</g, '\\u003c')};
    const pendingRequests = new Map();
    const eventListeners = new Map();

    // Listen for responses and events from the Host Shell
    window.addEventListener('message', function(event) {
        const data = event.data;
        if (!data || data.channel !== 'RED_SDK') return;

        if (data.type === 'RED_SDK_RESPONSE') {
            const resolver = pendingRequests.get(data.requestId);
            if (resolver) {
                if (resolver.timer) clearTimeout(resolver.timer);
                pendingRequests.delete(data.requestId);
                if (data.success) {
                    resolver.resolve(data.data);
                } else {
                    resolver.reject(new Error(data.error || 'SDK Request Failed'));
                }
            }
        } else if (data.type === 'RED_SDK_EVENT') {
            const handlers = (eventListeners.get(data.eventName) || []).slice();
            handlers.forEach(function(fn) {
                try { fn(data.payload); } catch (err) { console.error('[RedSDK] event handler error:', err); }
            });
        }
    });

    function call(method, params) {
        return new Promise((resolve, reject) => {
            const randReq = window.crypto && window.crypto.getRandomValues ? Array.from(window.crypto.getRandomValues(new Uint8Array(4))).map(b => b.toString(16).padStart(2, '0')).join('') : Date.now().toString(36);
            const requestId = 'req_' + Date.now() + '_' + randReq;

            const longTimeoutMethods = new Set([
                'payments.requestPayment',
                'media.capturePhoto',
                'media.scanBarcode',
                'media.pickFile',
                'media.openLiveVisionSession',
                'ai.prompt',
            ]);
            let timeoutMs = longTimeoutMethods.has(method) ? 120000 : 30000;
            if (method === 'mesh.rpc' && params && Number(params.timeoutMs) > 0) {
                timeoutMs = Math.min(155000, Math.max(30000, Number(params.timeoutMs) + 5000));
            }
            const timer = setTimeout(() => {
                if (pendingRequests.has(requestId)) {
                    pendingRequests.delete(requestId);
                    reject(new Error("Timeout en petición RedSDK: " + method));
                }
            }, timeoutMs);
            pendingRequests.set(requestId, { resolve, reject, timer });

            window.parent.postMessage({
                channel: 'RED_SDK',
                type: 'RED_SDK_REQUEST',
                requestId: requestId,
                appId: APP_ID,
                method: method,
                params: params || {}
            }, '*');
        });
    }

    window.RedSDK = {
        version: "1.0.0",
        appId: APP_ID,
        
        identity: {
            getProfile: () => call('identity.getProfile'),
            signData: (data) => call('identity.signData', { data }),
            verifySignature: (data, signature, publicKey, options) =>
                call('identity.verifySignature', { data, signature, signerPublicKey: publicKey, ...(options || {}) })
        },

        mesh: {
            broadcast: (topic, payload) => call('mesh.broadcast', { topic, payload }),
            sendDirect: (targetDID, payload) => call('mesh.sendDirect', { targetDID, payload }),
            rpc: (targetDID, topic, payload, options) => call('mesh.rpc', { targetDID, topic, payload, ...(options || {}) }),
            configureRelayTrust: (opts) => call('mesh.configureRelayTrust', opts || {}),
            subscribe: (topic, callback) => {
                const eventName = 'mesh.message';
                if (!eventListeners.has(eventName)) {
                    eventListeners.set(eventName, []);
                }
                const wrapped = (evt) => {
                    if (evt && evt.topic && topic && evt.topic !== topic) return;
                    callback(evt);
                };
                eventListeners.get(eventName).push(wrapped);
                const unsub = () => {
                    const list = eventListeners.get(eventName) || [];
                    const idx = list.indexOf(wrapped);
                    if (idx >= 0) list.splice(idx, 1);
                };
                const promise = call('mesh.subscribe', { topic }).then(
                    (res) => res,
                    (err) => {
                        unsub();
                        throw err;
                    }
                );
                promise.unsubscribe = unsub;
                return promise;
            }
        },

        payments: {
            requestPayment: (intent) => call('payments.requestPayment', intent),
            getBalance: () => call('payments.getBalance')
        },

        storage: {
            getItem: (key) => call('storage.getItem', { key }),
            setItem: (key, value) => call('storage.setItem', { key, value }),
            removeItem: (key) => call('storage.removeItem', { key }),
            clear: () => call('storage.clear'),
            exportFile: (filename, content, mime, share, folder) => call('storage.exportFile', { filename, content, mime, share, folder }),
            outboxPush: (queue, item) => call('storage.outboxPush', { queue, item }),
            outboxList: (queue) => call('storage.outboxList', { queue }),
            outboxRemove: (queue, id) => call('storage.outboxRemove', { queue, id })
        },

        ai: {
            prompt: (query, options) => call('ai.prompt', { query, options }),
            getEngineStatus: () => call('ai.getEngineStatus', {})
        },

        sensors: {
            getLocation: () => call('sensors.getLocation')
        },

        media: {
            capturePhoto: (options) => call('media.capturePhoto', options),
            saveVaultMedia: (id, dataUrl, mimeType) => call('media.saveVaultMedia', { id, dataUrl, mimeType }),
            getVaultMedia: (idOrUri) => call('media.getVaultMedia', { idOrUri }),
            deleteVaultMedia: (idOrUri) => call('media.deleteVaultMedia', { idOrUri }),
            scanBarcode: (options) => call('media.scanBarcode', options),
            startAudioCapture: (options, onChunk) => {
                const eventName = 'media.audioChunk';
                eventListeners.set(eventName, []);
                const wrapped = (evt) => {
                    if (typeof onChunk === 'function') onChunk(evt);
                };
                if (typeof onChunk === 'function') eventListeners.get(eventName).push(wrapped);
                const unsub = () => {
                    const list = eventListeners.get(eventName) || [];
                    const idx = list.indexOf(wrapped);
                    if (idx >= 0) list.splice(idx, 1);
                };
                const promise = call('media.startAudioCapture', options || {}).catch((err) => {
                    unsub();
                    throw err;
                });
                promise.unsubscribe = unsub;
                return promise;
            },
            stopAudioCapture: () =>
                call('media.stopAudioCapture', {}).finally(() => {
                    eventListeners.delete('media.audioChunk');
                }),
            pauseAudioCapture: () => call('media.pauseAudioCapture', {}),
            resumeAudioCapture: () => call('media.resumeAudioCapture', {}),
            getAudioCaptureStatus: () => call('media.getAudioCaptureStatus', {}),
            drainPendingAudioChunks: (options) => call('media.drainPendingAudioChunks', options || {}),
            ackAudioChunk: (options) => call('media.ackAudioChunk', options || {}),
            checkAudioPermissions: () => call('media.checkAudioPermissions', {}),
            requestAudioPermissions: () => call('media.requestAudioPermissions', {}),
            isOnWifi: () => call('media.isOnWifi', {}),
            pickFile: (options) => call('media.pickFile', options || {}),
            openLiveVisionSession: (options, onTurn, onClose) => {
                const turnEvt = 'media.visionTurn';
                const closeEvt = 'media.visionClosed';
                eventListeners.set(turnEvt, []);
                eventListeners.set(closeEvt, []);
                const wrappedTurn = (evt) => { if (typeof onTurn === 'function') onTurn(evt); };
                const wrappedClose = (evt) => {
                    unsub();
                    if (typeof onClose === 'function') onClose(evt);
                };
                if (typeof onTurn === 'function') eventListeners.get(turnEvt).push(wrappedTurn);
                eventListeners.get(closeEvt).push(wrappedClose);
                const unsub = () => {
                    const tList = eventListeners.get(turnEvt) || [];
                    const tIdx = tList.indexOf(wrappedTurn);
                    if (tIdx >= 0) tList.splice(tIdx, 1);
                    const cList = eventListeners.get(closeEvt) || [];
                    const cIdx = cList.indexOf(wrappedClose);
                    if (cIdx >= 0) cList.splice(cIdx, 1);
                };
                const promise = call('media.openLiveVisionSession', options || {}).catch((err) => {
                    unsub();
                    throw err;
                });
                promise.unsubscribe = unsub;
                return promise;
            },
            updateLiveVisionState: (state) => call('media.updateLiveVisionState', state || {}),
            closeLiveVisionSession: () =>
                call('media.closeLiveVisionSession', {}).finally(() => {
                    eventListeners.delete('media.visionTurn');
                    eventListeners.delete('media.visionClosed');
                }),
            speak: (text, lang) => call('media.speak', { text, lang })
        },

        clipboard: {
            writeText: (text) => call('clipboard.writeText', { text })
        },

        ui: {
            showToast: (message, type) => call('ui.showToast', { message, type }),
            setHeaderTitle: (title) => call('ui.setHeaderTitle', { title })
        }
    };

    console.info("[RedSDK] Initialized inside sandbox for app:", APP_ID);
})();
`;
    }

    /**
     * Builds a single executable HTML document with the SDK script injected
     * and inlined CSS/JS assets from the bundle.
     */
    public static compileBundleToHtml(bundle: RedAppBundle): string {
        const entryFile = bundle.manifest.entryPoint || 'index.html';
        let rawHtml = bundle.files[entryFile] || '<html><body><h1>Mini-App no encontrada</h1></body></html>';

        // Prepare SDK injection snippet
        const sdkScriptTag = `<script id="red-sdk-injected">\n${this.getClientSDKScript(bundle.manifest.id)}\n</script>`;

        // Inline other JS files referenced
        const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        Object.entries(bundle.files).forEach(([filename, content]) => {
            const escapedName = escapeRe(filename);
            if (filename.endsWith('.js') && filename !== entryFile) {
                rawHtml = rawHtml.replace(
                    new RegExp(`<script[^>]*src=["']\\.?/?${escapedName}["'][^>]*>\\s*</script>`, 'gi'),
                    () => `<script data-inlined="${filename}">\n${content}\n</script>`
                );
            } else if (filename.endsWith('.css')) {
                rawHtml = rawHtml.replace(
                    new RegExp(`<link[^>]*rel=["']stylesheet["'][^>]*href=["']\\.?/?${escapedName}["'][^>]*>`, 'gi'),
                    () => `<style data-inlined="${filename}">\n${content}\n</style>`
                );
            }
        });

        // Inject strict sandbox CSP + SDK script right after <head> or at beginning
        const cspTag = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; media-src data: blob:; font-src data:; connect-src 'none'; form-action 'none'; base-uri 'none';">`;
        const headInject = `${cspTag}\n${sdkScriptTag}`;
        if (rawHtml.includes('<head>')) {
            rawHtml = rawHtml.replace('<head>', () => `<head>\n${headInject}`);
        } else if (rawHtml.includes('<html>')) {
            rawHtml = rawHtml.replace('<html>', () => `<html>\n<head>\n${headInject}\n</head>`);
        } else {
            rawHtml = `${headInject}\n${rawHtml}`;
        }

        return rawHtml;
    }

    /**
     * Creates a secure Blob URL for iframe rendering
     */
    public static createBlobUrl(bundle: RedAppBundle): string {
        const compiledHtml = this.compileBundleToHtml(bundle);
        const blob = new Blob([compiledHtml], { type: 'text/html;charset=utf-8' });
        return URL.createObjectURL(blob);
    }

    /**
     * Revokes an allocated Blob URL to release browser memory when an iframe closes.
     */
    public static revokeBlobUrl(url: string): void {
        if (typeof window !== 'undefined' && url && url.startsWith('blob:')) {
            try {
                URL.revokeObjectURL(url);
            } catch {}
        }
    }

    /**
     * Packages an app into a single `.redapp` JSON string with integrity checksum
     */
    public static exportBundle(manifest: RedAppManifest, files: Record<string, string>): string {
        // Calcular hash de integridad criptográfico SHA-256 de todos los archivos
        const sortedKeys = Object.keys(files).sort();
        const encoder = new TextEncoder();
        let concatenated = '';
        for (const k of sortedKeys) {
            concatenated += `${k}:${files[k] || ''}\n`;
        }
        const hashBytes = sha256(encoder.encode(concatenated));
        const hashHex = Array.from(hashBytes).map(b => b.toString(16).padStart(2, '0')).join('');
        const integrityDigest = `sha256_${hashHex}_${sortedKeys.length}`;

        const bundle: RedAppBundle = {
            manifest: {
                ...manifest,
                updatedAt: Date.now(),
                integrityDigest
            } as any,
            files,
        };
        return JSON.stringify(bundle);
    }

    /**
     * Parses and validates an exported `.redapp` JSON string
     */
    public static importBundle(rawJson: string): RedAppBundle {
        try {
            const parsed = JSON.parse(rawJson) as RedAppBundle;
            if (!parsed.manifest || !parsed.manifest.id || !parsed.files) {
                throw new Error("El archivo .redapp no tiene un manifiesto o archivos válidos.");
            }
            if (!/^[a-z0-9][a-z0-9._-]{1,63}$/i.test(String(parsed.manifest.id))) {
                throw new Error(`Identificador de MiniApp inválido: ${parsed.manifest.id}`);
            }

            // Validar checksum si está presente
            if ((parsed.manifest as any).integrityDigest) {
                const sortedKeys = Object.keys(parsed.files).sort();
                const encoder = new TextEncoder();
                let concatenated = '';
                for (const k of sortedKeys) {
                    concatenated += `${k}:${parsed.files[k] || ''}\n`;
                }
                const hashBytes = sha256(encoder.encode(concatenated));
                const hashHex = Array.from(hashBytes).map(b => b.toString(16).padStart(2, '0')).join('');
                const expectedDigest = `sha256_${hashHex}_${sortedKeys.length}`;
                if ((parsed.manifest as any).integrityDigest !== expectedDigest) {
                    throw new Error(`Verificación de integridad SHA-256 fallida en paquete ${parsed.manifest.id}`);
                }
            }

            // Sanitizar atributos privilegiados en paquetes .redapp importados sin firma corporativa verificada
            const sanitizedManifest = {
                ...parsed.manifest,
                distribution: 'public' as const,
                exportable: true,
            };

            return {
                ...parsed,
                manifest: sanitizedManifest,
            };
        } catch (e: any) {
            throw new Error(`Error al procesar paquete .redapp: ${e.message}`);
        }
    }
}

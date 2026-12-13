"use client";

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
    LiveVisionSessionConfig,
    LiveVisionStateUpdate,
    LiveVisionTurnPayload,
} from '../../lib/miniapp/RedSDKTypes';
import { BackHandlerRegistry } from '../../lib/navigation/BackHandlerRegistry';

interface LiveVisionSessionModalProps {
    config: LiveVisionSessionConfig;
    state: LiveVisionStateUpdate;
    onTurn: (payload: LiveVisionTurnPayload) => void;
    onClose: () => void;
}

async function blobToRawBase64(blob: Blob): Promise<string> {
    const buf = await blob.arrayBuffer();
    const bytes = new Uint8Array(buf);
    let bin = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
        bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
    }
    return btoa(bin);
}

function pickSupportedAudioMime(): string | undefined {
    if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
        return undefined;
    }
    const candidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4'];
    return candidates.find((m) => MediaRecorder.isTypeSupported(m));
}

function stopSpeechSynthesis() {
    try {
        if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
            window.speechSynthesis.cancel();
        }
    } catch {}
}

export const LiveVisionSessionModal: React.FC<LiveVisionSessionModalProps> = ({
    config,
    state,
    onTurn,
    onClose,
}) => {
    const videoRef = useRef<HTMLVideoElement | null>(null);
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const streamRef = useRef<MediaStream | null>(null);
    const voiceRecRef = useRef<MediaRecorder | null>(null);
    const voiceStreamRef = useRef<MediaStream | null>(null);
    const lastFrameSizeRef = useRef<{ w: number; h: number }>({ w: 640, h: 480 });
    const mountedRef = useRef<boolean>(true);
    const abortVoiceRef = useRef<boolean>(false);
    const voiceStartingRef = useRef<boolean>(false);

    const [facingMode, setFacingMode] = useState<'environment' | 'user'>(
        config.defaultFacingMode === 'user' ? 'user' : 'environment'
    );
    const [mode, setMode] = useState<string>(
        config.defaultMode || config.modes?.[0]?.id || 'auto'
    );
    const [prompt, setPrompt] = useState<string>('');
    const [cameraError, setCameraError] = useState<string | null>(null);
    const [recordingVoice, setRecordingVoice] = useState<boolean>(false);

    const promptRef = useRef<string>(prompt);
    const modeRef = useRef<string>(mode);
    const onTurnRef = useRef(onTurn);
    promptRef.current = prompt;
    modeRef.current = mode;
    onTurnRef.current = onTurn;

    const clearOverlayCanvas = useCallback(() => {
        const canvas = canvasRef.current;
        if (!canvas) return;
        const ctx = canvas.getContext('2d');
        if (ctx) ctx.clearRect(0, 0, canvas.width, canvas.height);
    }, []);

    const syncVideoDims = useCallback(() => {
        const video = videoRef.current;
        if (!video || !video.videoWidth || !video.videoHeight) return;
        const maxDim = 640;
        const scale = Math.min(1, maxDim / Math.max(video.videoWidth, video.videoHeight));
        const w = Math.max(1, Math.round(video.videoWidth * scale));
        const h = Math.max(1, Math.round(video.videoHeight * scale));
        lastFrameSizeRef.current = { w, h };
        const canvas = canvasRef.current;
        if (canvas && (canvas.width !== w || canvas.height !== h)) {
            canvas.width = w;
            canvas.height = h;
        }
    }, []);

    const stopCameraStream = useCallback(() => {
        if (streamRef.current) {
            streamRef.current.getTracks().forEach((t) => { try { t.stop(); } catch {} });
            streamRef.current = null;
        }
        if (videoRef.current) {
            try { videoRef.current.srcObject = null; } catch {}
        }
        clearOverlayCanvas();
    }, [clearOverlayCanvas]);

    const stopStreams = useCallback(() => {
        abortVoiceRef.current = true;
        stopSpeechSynthesis();
        if (voiceRecRef.current) {
            const mr = voiceRecRef.current;
            mr.ondataavailable = null;
            mr.onstop = null;
            if (mr.state === 'recording') {
                try { mr.stop(); } catch {}
            }
            voiceRecRef.current = null;
        }
        if (voiceStreamRef.current) {
            voiceStreamRef.current.getTracks().forEach((t) => { try { t.stop(); } catch {} });
            voiceStreamRef.current = null;
        }
        stopCameraStream();
    }, [stopCameraStream]);

    useEffect(() => {
        mountedRef.current = true;
        return () => {
            mountedRef.current = false;
            stopStreams();
        };
    }, [stopStreams]);

    useEffect(() => {
        const unregister = BackHandlerRegistry.register(() => {
            stopStreams();
            onClose();
            return true;
        });
        return unregister;
    }, [onClose, stopStreams]);

    useEffect(() => {
        let cancelled = false;
        const startCamera = async () => {
            setCameraError(null);
            stopCameraStream();
            try {
                const stream = await navigator.mediaDevices.getUserMedia({
                    video: { facingMode: { ideal: facingMode }, width: { ideal: 1280 }, height: { ideal: 720 } },
                    audio: false,
                });
                if (cancelled || !mountedRef.current) {
                    stream.getTracks().forEach((t) => t.stop());
                    return;
                }
                streamRef.current = stream;
                if (videoRef.current) {
                    videoRef.current.srcObject = stream;
                }
            } catch (err: any) {
                if (cancelled || !mountedRef.current) return;
                setCameraError(String(err?.message || 'No se pudo iniciar la cámara.'));
            }
        };
        startCamera();
        return () => {
            cancelled = true;
            stopCameraStream();
        };
    }, [facingMode, stopCameraStream]);

    // Draw overlays on synced canvas matched to last sent 640px frame dimensions
    useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas) return;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        const vw = lastFrameSizeRef.current.w || 640;
        const vh = lastFrameSizeRef.current.h || 480;
        if (canvas.width !== vw || canvas.height !== vh) {
            canvas.width = vw;
            canvas.height = vh;
        }
        ctx.clearRect(0, 0, canvas.width, canvas.height);

        const overlays = state.overlays || [];
        for (const ov of overlays) {
            if (!ov.bbox || ov.bbox.length < 4) continue;
            const [x1, y1, x2, y2] = ov.bbox;
            const color = ov.color || '#22d3ee';
            ctx.strokeStyle = color;
            ctx.lineWidth = Math.max(2, Math.round(canvas.width / 320));
            ctx.strokeRect(x1, y1, Math.max(1, x2 - x1), Math.max(1, y2 - y1));
            const labelText = [ov.label || '', typeof ov.score === 'number' ? `${Math.round(ov.score * 100)}%` : '']
                .filter(Boolean)
                .join(' ');
            if (labelText) {
                const fs = Math.max(13, Math.round(canvas.width / 42));
                ctx.font = `bold ${fs}px monospace`;
                const tw = ctx.measureText(labelText).width;
                const by = Math.max(0, y1 - fs - 6);
                ctx.fillStyle = color;
                ctx.fillRect(x1, by, tw + 8, fs + 6);
                ctx.fillStyle = '#060810';
                ctx.fillText(labelText, x1 + 4, by + fs + 1);
            }
        }
    }, [state.overlays]);

    const captureFrameBase64 = (): { imageBase64: string; width: number; height: number } | null => {
        const video = videoRef.current;
        if (!video || !video.videoWidth || !video.videoHeight) return null;
        const maxDim = 640;
        const scale = Math.min(1, maxDim / Math.max(video.videoWidth, video.videoHeight));
        const w = Math.max(1, Math.round(video.videoWidth * scale));
        const h = Math.max(1, Math.round(video.videoHeight * scale));
        lastFrameSizeRef.current = { w, h };
        const off = document.createElement('canvas');
        off.width = w;
        off.height = h;
        const octx = off.getContext('2d');
        if (!octx) return null;
        octx.drawImage(video, 0, 0, w, h);
        const dataUrl = off.toDataURL('image/jpeg', 0.78);
        return {
            imageBase64: dataUrl.split(',')[1] || '',
            width: w,
            height: h,
        };
    };

    const submitFrameTurn = (audioBase64?: string, audioFilename?: string) => {
        const frame = captureFrameBase64();
        if (!frame || !frame.imageBase64) {
            setCameraError('Cámara aún no lista para capturar frame.');
            return;
        }
        const activePrompt = promptRef.current.trim();
        if (activePrompt) {
            setPrompt('');
        }
        onTurnRef.current({
            imageBase64: frame.imageBase64,
            width: frame.width,
            height: frame.height,
            audioBase64,
            audioFilename,
            prompt: activePrompt,
            mode: modeRef.current,
            timestamp: Date.now(),
        });
    };

    const toggleVoiceTurn = async () => {
        if (recordingVoice && voiceRecRef.current) {
            try { voiceRecRef.current.stop(); } catch {}
            setRecordingVoice(false);
            return;
        }
        if (voiceStartingRef.current) return;
        voiceStartingRef.current = true;
        abortVoiceRef.current = false;
        let vStream: MediaStream | null = null;
        try {
            vStream = await navigator.mediaDevices.getUserMedia({ audio: true });
            if (!mountedRef.current || abortVoiceRef.current) {
                vStream.getTracks().forEach((t) => { try { t.stop(); } catch {} });
                return;
            }
            voiceStreamRef.current = vStream;
            const mime = pickSupportedAudioMime();
            const mr = new MediaRecorder(vStream, mime ? { mimeType: mime } : undefined);
            const parts: BlobPart[] = [];
            mr.ondataavailable = (ev) => {
                if (ev.data && ev.data.size > 0) parts.push(ev.data);
            };
            mr.onstop = async () => {
                if (vStream) vStream.getTracks().forEach((t) => { try { t.stop(); } catch {} });
                if (voiceStreamRef.current === vStream) voiceStreamRef.current = null;
                if (voiceRecRef.current === mr) voiceRecRef.current = null;
                if (mountedRef.current) setRecordingVoice(false);
                if (abortVoiceRef.current || !mountedRef.current) return;
                const full = new Blob(parts, { type: mr.mimeType || mime || 'audio/webm' });
                if (full.size >= 300) {
                    const b64 = await blobToRawBase64(full);
                    if (abortVoiceRef.current || !mountedRef.current) return;
                    const ext = full.type.includes('mp4') ? 'm4a' : full.type.includes('ogg') ? 'ogg' : 'webm';
                    submitFrameTurn(b64, `voice_turn.${ext}`);
                } else {
                    submitFrameTurn();
                }
            };
            mr.start();
            voiceRecRef.current = mr;
            setRecordingVoice(true);
        } catch (err: any) {
            if (vStream) {
                vStream.getTracks().forEach((t) => { try { t.stop(); } catch {} });
                if (voiceStreamRef.current === vStream) voiceStreamRef.current = null;
            }
            if (mountedRef.current) {
                setCameraError(String(err?.message || 'No se pudo activar micrófono.'));
            }
        } finally {
            voiceStartingRef.current = false;
        }
    };

    const modes = config.modes || [
        { id: 'auto', label: 'Detección' },
        { id: 'ocr', label: 'Texto OCR' },
        { id: 'plate', label: 'Placas' },
        { id: 'segment', label: 'Segmentar' },
        { id: 'pose', label: 'Pose' },
        { id: 'none', label: 'Solo VLM' },
    ];

    return (
        <div
            style={{
                position: 'absolute',
                inset: 0,
                zIndex: 50,
                background: 'rgba(3, 5, 12, 0.96)',
                display: 'flex',
                flexDirection: 'column',
                overflow: 'hidden',
            }}
        >
            {/* Header */}
            <div style={{
                padding: '10px 14px',
                borderBottom: '1px solid rgba(255,255,255,0.12)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '8px',
                background: 'rgba(9, 13, 24, 0.95)',
            }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
                    <span style={{ fontSize: '1.1rem' }}>📹</span>
                    <span style={{ fontWeight: 800, fontSize: '0.88rem', color: '#fff', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {config.title || 'Live Vision'}
                    </span>
                    {state.status === 'analyzing' && (
                        <span style={{ fontSize: '0.7rem', padding: '2px 7px', borderRadius: '999px', background: 'rgba(34,211,238,0.18)', color: '#22d3ee', fontWeight: 700 }}>
                            Analizando...
                        </span>
                    )}
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <button
                        type="button"
                        onClick={() => setFacingMode((f) => (f === 'environment' ? 'user' : 'environment'))}
                        style={{ padding: '6px 10px', borderRadius: '8px', background: 'rgba(255,255,255,0.08)', border: '1px solid rgba(255,255,255,0.16)', color: '#fff', fontSize: '0.75rem', cursor: 'pointer' }}
                    >
                        🔄 Cámara
                    </button>
                    <button
                        type="button"
                        onClick={() => { stopStreams(); onClose(); }}
                        style={{ padding: '6px 12px', borderRadius: '8px', background: 'rgba(220,38,38,0.22)', border: '1px solid rgba(248,113,113,0.45)', color: '#fca5a5', fontWeight: 800, fontSize: '0.78rem', cursor: 'pointer' }}
                    >
                        ✕ Cerrar
                    </button>
                </div>
            </div>

            {/* Video + Overlay */}
            <div style={{ position: 'relative', flex: '1 1 0%', minHeight: 0, background: '#000', display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden' }}>
                <video
                    ref={videoRef}
                    autoPlay
                    playsInline
                    muted
                    onLoadedMetadata={syncVideoDims}
                    onResize={syncVideoDims}
                    style={{ width: '100%', height: '100%', objectFit: 'contain' }}
                />
                <canvas
                    ref={canvasRef}
                    style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'contain', pointerEvents: 'none' }}
                />
                {cameraError && (
                    <div style={{ position: 'absolute', top: '12px', left: '12px', right: '12px', padding: '10px', borderRadius: '10px', background: 'rgba(185,28,28,0.88)', color: '#fff', fontSize: '0.78rem' }}>
                        {cameraError}
                    </div>
                )}
            </div>

            {/* Response + Controls */}
            <div style={{
                padding: '10px 12px',
                borderTop: '1px solid rgba(255,255,255,0.12)',
                background: 'rgba(9, 13, 24, 0.98)',
                display: 'flex',
                flexDirection: 'column',
                gap: '8px',
                maxHeight: '42%',
            }}>
                {(state.answer || state.transcript) && (
                    <div style={{ maxHeight: '110px', overflowY: 'auto', padding: '8px 10px', borderRadius: '10px', background: 'rgba(255,255,255,0.05)', border: '1px solid rgba(255,255,255,0.1)', fontSize: '0.78rem', color: '#e2e8f0', lineHeight: 1.4 }}>
                        {state.transcript && (
                            <div style={{ color: '#38bdf8', fontSize: '0.72rem', marginBottom: '4px' }}>
                                🎙️ "{state.transcript}"
                            </div>
                        )}
                        <div>{state.answer}</div>
                    </div>
                )}

                <div style={{ display: 'flex', gap: '6px', overflowX: 'auto' }}>
                    {modes.map((m) => (
                        <button
                            key={m.id}
                            type="button"
                            onClick={() => setMode(m.id)}
                            style={{
                                padding: '5px 10px',
                                borderRadius: '8px',
                                fontSize: '0.72rem',
                                fontWeight: 700,
                                whiteSpace: 'nowrap',
                                cursor: 'pointer',
                                border: mode === m.id ? '1px solid #22d3ee' : '1px solid rgba(255,255,255,0.14)',
                                background: mode === m.id ? 'rgba(34,211,238,0.18)' : 'rgba(255,255,255,0.05)',
                                color: mode === m.id ? '#22d3ee' : '#cbd5e1',
                            }}
                        >
                            {m.label}
                        </button>
                    ))}
                </div>

                <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                    <input
                        value={prompt}
                        onChange={(e) => setPrompt(e.target.value)}
                        placeholder="Pregunta sobre lo que ves..."
                        style={{
                            flex: 1,
                            minWidth: 0,
                            padding: '9px 10px',
                            borderRadius: '10px',
                            background: 'rgba(0,0,0,0.55)',
                            border: '1px solid rgba(255,255,255,0.16)',
                            color: '#fff',
                            fontSize: '0.8rem',
                            outline: 'none',
                        }}
                    />
                    {config.enableAudio !== false && (
                        <button
                            type="button"
                            onClick={toggleVoiceTurn}
                            disabled={state.status === 'analyzing'}
                            style={{
                                padding: '9px 12px',
                                borderRadius: '10px',
                                fontWeight: 800,
                                fontSize: '0.78rem',
                                cursor: 'pointer',
                                border: 'none',
                                background: recordingVoice ? '#dc2626' : '#0891b2',
                                color: '#fff',
                                whiteSpace: 'nowrap',
                            }}
                        >
                            {recordingVoice ? '⏹ Enviar Voz' : '🎙️ Hablar'}
                        </button>
                    )}
                    <button
                        type="button"
                        onClick={() => submitFrameTurn()}
                        disabled={state.status === 'analyzing'}
                        style={{
                            padding: '9px 12px',
                            borderRadius: '10px',
                            fontWeight: 800,
                            fontSize: '0.78rem',
                            cursor: 'pointer',
                            border: 'none',
                            background: '#4f46e5',
                            color: '#fff',
                            whiteSpace: 'nowrap',
                        }}
                    >
                        📸 Ver
                    </button>
                </div>
            </div>
        </div>
    );
};

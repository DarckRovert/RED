"use client";

import React, { useState, useEffect, useRef, useCallback } from "react";
import { useRedStore } from "../store/useRedStore";
import { companionSyncEngine, CompanionSyncPayload, PairingSession } from "../lib/mesh/companionSyncEngine";
import { TacticalAudioEngine } from "../lib/audio/TacticalAudioEngine";
import { toast } from "./Toast";
import { useTranslation } from "../lib/i18n/i18nEngine";
import { getSecurePin } from "../lib/crypto/BiometricLockEngine";
import { BackHandlerRegistry } from "../lib/navigation/BackHandlerRegistry";
import { TacIcon } from "./ui/TacIcon";

interface WebCompanionLinkModalProps {
    onClose: () => void;
}

type ModalMode = "receive_qr" | "send_scan" | "manual" | "encrypting" | "receiving" | "success" | "error";

export const WebCompanionLinkModal: React.FC<WebCompanionLinkModalProps> = ({ onClose }) => {
    const { identity, contacts, conversations, fetchData, restoreCompanionVault } = useRedStore();
    const { t } = useTranslation();

    const [isNativeMobile, setIsNativeMobile] = useState(false);
    const [mode, setMode] = useState<ModalMode>("receive_qr");
    const [statusMessage, setStatusMessage] = useState<string>("Iniciando protocolo de sincronización P2P…");
    const [manualCode, setManualCode] = useState<string>("");
    const [airGapExportedToken, setAirGapExportedToken] = useState<string | null>(null);
    const [isExportingAirGap, setIsExportingAirGap] = useState(false);

    // QR Session state (for Web/PC receiver)
    const [pairingSession, setPairingSession] = useState<PairingSession | null>(null);
    const [qrDataUrl, setQrDataUrl] = useState<string | null>(null);
    const [isGeneratingQr, setIsGeneratingQr] = useState(false);
    const [countdown, setCountdown] = useState<number>(60);
    const [sessionKey, setSessionKey] = useState<number>(0);

    const isScanningRef = useRef(false);
    const shouldScanRef = useRef(false);

    // ── Control de Cámara para Escaneo en Móvil ──────────────────────────────
    const stopCamera = useCallback(async () => {
        shouldScanRef.current = false;
        if (typeof document !== "undefined") {
            document.documentElement.classList.remove("scanner-active");
            document.body.classList.remove("scanner-active");
        }
        isScanningRef.current = false;
        try {
            const { Capacitor } = await import("@capacitor/core");
            if (Capacitor.isNativePlatform()) {
                const { BarcodeScanner } = await import("@capacitor-community/barcode-scanner");
                await BarcodeScanner.showBackground().catch(() => {});
                await BarcodeScanner.stopScan().catch(() => {});
            }
        } catch {}
    }, []);

    // Detección inicial de plataforma (en móvil nativo NO auto-disparamos la cámara)
    useEffect(() => {
        let isMounted = true;
        import("@capacitor/core").then(({ Capacitor }) => {
            if (isMounted) {
                const native = Capacitor.isNativePlatform();
                setIsNativeMobile(native);
                if (native) {
                    setMode("manual");
                } else {
                    setMode("receive_qr");
                }
            }
        }).catch(() => {
            if (isMounted) {
                setIsNativeMobile(false);
                setMode("receive_qr");
            }
        });

        return () => {
            isMounted = false;
            stopCamera();
        };
    }, [stopCamera]);

    // ── Intercepción Jerárquica LIFO de navegación Atrás ───────────────────
    useEffect(() => {
        const unregister = BackHandlerRegistry.register(() => {
            TacticalAudioEngine.playTap();
            if (mode === "send_scan") {
                stopCamera();
                setMode("manual");
                return true;
            }
            if (mode === "manual" && !isNativeMobile) {
                setMode("receive_qr");
                return true;
            }
            stopCamera();
            if (pairingSession) pairingSession.cleanup();
            onClose();
            return true;
        });
        return unregister;
    }, [mode, isNativeMobile, pairingSession, onClose, stopCamera]);

    // ── Suspensión Higiénica ante Bloqueo / Segundo Plano ──────────────────
    useEffect(() => {
        const handleVisibilityChange = () => {
            if (document.hidden && mode === "send_scan") {
                stopCamera();
                setMode("manual");
            }
        };
        document.addEventListener("visibilitychange", handleVisibilityChange);

        let cancelled = false;
        let resolvedSub: { remove?: () => void } | null = null;
        import("@capacitor/core").then(({ Capacitor }) => {
            if (Capacitor.isNativePlatform()) {
                import("@capacitor/app").then(({ App }) => {
                    App.addListener("appStateChange", ({ isActive }) => {
                        if (!isActive && mode === "send_scan") {
                            stopCamera();
                            setMode("manual");
                        }
                    }).then((handle) => {
                        if (cancelled) {
                            handle.remove?.();
                        } else {
                            resolvedSub = handle;
                        }
                    }).catch(() => {});
                }).catch(() => {});
            }
        }).catch(() => {});

        return () => {
            cancelled = true;
            document.removeEventListener("visibilitychange", handleVisibilityChange);
            if (resolvedSub && resolvedSub.remove) {
                resolvedSub.remove();
            }
        };
    }, [mode, stopCamera]);

    // ── Iniciar sesión receptora (Generar QR en PC) ───────────────────────────
    useEffect(() => {
        let isMounted = true;
        let sessionCleanup: (() => void) | null = null;
        let timerInterval: ReturnType<typeof setInterval> | null = null;

        if (mode === "receive_qr") {
            setIsGeneratingQr(true);
            setCountdown(60);
            setStatusMessage("Generando canal E2E ECDH P-256...");

            companionSyncEngine.createWebPairingSession(
                async (payload: CompanionSyncPayload) => {
                    if (!isMounted) return;
                    setMode("receiving");
                    setStatusMessage("¡Bóveda recibida! Importando identidad y contactos...");
                    TacticalAudioEngine.playMessageSent();

                    try {
                        const ok = await restoreCompanionVault(payload);
                        if (ok) {
                            if (fetchData) await fetchData();
                            toast.success("🎉 ¡Bóveda sincronizada con éxito desde el móvil!");
                            setMode("success");
                            setStatusMessage("Sesión Web vinculada y activa.");

                            setTimeout(() => {
                                if (isMounted) {
                                    onClose();
                                }
                            }, 1500);
                        } else {
                            setMode("error");
                            setStatusMessage("Error al validar datos de la bóveda");
                        }
                    } catch (e: any) {
                        toast.error("Error al persistir bóveda en navegador");
                        setMode("error");
                    }
                },
                (err: string) => {
                    if (!isMounted) return;
                    console.warn("[WebCompanion] Pairing error:", err);
                    setStatusMessage(err);
                }
            ).then((session) => {
                if (!isMounted) {
                    session.cleanup();
                    return;
                }
                setPairingSession(session);
                sessionCleanup = session.cleanup;

                setCountdown(60);
                timerInterval = setInterval(() => {
                    if (!isMounted) return;
                    setCountdown((prev) => {
                        if (prev <= 1) {
                            if (timerInterval) clearInterval(timerInterval);
                            return 0;
                        }
                        return prev - 1;
                    });
                }, 1000);

                import("../lib/qr/OfflineQrEngine").then(({ OfflineQrEngine }) => {
                    OfflineQrEngine.generateDataUrl(session.qrPayload, {
                        width: 240,
                        margin: 1,
                        darkColor: "#00F0FF",
                        lightColor: "#04060A"
                    }).then((url) => {
                        if (isMounted) {
                            setQrDataUrl(url);
                            setIsGeneratingQr(false);
                            setStatusMessage("Escanea este código con la app RED en tu móvil");
                        }
                    }).catch(() => {
                        if (isMounted) setIsGeneratingQr(false);
                    });
                }).catch(() => {
                    if (isMounted) setIsGeneratingQr(false);
                });
            }).catch((err) => {
                if (isMounted) {
                    setIsGeneratingQr(false);
                    setStatusMessage("Relé ocupado o sin red. Puedes usar entrada manual.");
                }
            });
        }

        return () => {
            isMounted = false;
            if (timerInterval) clearInterval(timerInterval);
            if (sessionCleanup) sessionCleanup();
        };
    }, [mode, fetchData, onClose, sessionKey]);



    const startNativeScan = async () => {
        shouldScanRef.current = true;
        try {
            const { Capacitor } = await import("@capacitor/core");
            if (Capacitor.isNativePlatform()) {
                const { BarcodeScanner } = await import("@capacitor-community/barcode-scanner");
                const perm = await BarcodeScanner.checkPermission({ force: true });
                if (!shouldScanRef.current) {
                    await stopCamera();
                    return;
                }
                if (perm.denied || !perm.granted) {
                    toast.warning("Permiso de cámara no concedido. Puedes ingresar el código manualmente.");
                    setMode("manual");
                    return;
                }

                await BarcodeScanner.hideBackground();
                if (!shouldScanRef.current) {
                    await stopCamera();
                    return;
                }
                if (typeof document !== "undefined") {
                    document.documentElement.classList.add("scanner-active");
                }
                document.body.classList.add("scanner-active");
                isScanningRef.current = true;

                const result = await BarcodeScanner.startScan();
                if (!shouldScanRef.current) {
                    await stopCamera();
                    return;
                }
                if (result.hasContent) {
                    await stopCamera();
                    await handleSendVaultWithCode(result.content);
                } else {
                    await stopCamera();
                }
            } else {
                setMode("manual");
            }
        } catch (e: any) {
            console.warn("[WebCompanionLink] Camera init error:", e);
            const wasActive = shouldScanRef.current;
            await stopCamera();
            if (wasActive) {
                setMode("manual");
            }
        }
    };

    useEffect(() => {
        if (mode === "send_scan" && isNativeMobile) {
            startNativeScan();
        }
        return () => {
            stopCamera();
        };
    }, [mode, isNativeMobile]);

    // ── Transmitir Bóveda desde Móvil hacia PC ─────────────────────────────────
    const handleSendVaultWithCode = async (code: string) => {
        await stopCamera();
        const rawCode = code.trim();

        if (!rawCode.startsWith("RED_PAIR:1:") && !rawCode.startsWith("RED_PAIR:2:") && !rawCode.startsWith("RED_VAULT:1:")) {
            toast.error("El código no es un token de vinculación RED válido.");
            setMode("error");
            setStatusMessage("Código no reconocido");
            return;
        }

        // Si es una cápsula Air-Gap que se importa directamente
        if (rawCode.startsWith("RED_VAULT:1:")) {
            setMode("receiving");
            setStatusMessage("Descifrando cápsula soberana Air-Gap con AES-256-GCM...");
            try {
                const masterPin = await getSecurePin("master_pin");
                if (!masterPin) {
                    toast.error("Configura tu PIN maestro antes de restaurar la cápsula.");
                    setMode("error");
                    setStatusMessage("Se requiere PIN maestro");
                    return;
                }
                const payload = await companionSyncEngine.importAirGapVaultToken(rawCode, masterPin);
                const ok = await restoreCompanionVault(payload);
                if (ok) {
                    if (fetchData) await fetchData();
                    toast.success("✅ ¡Bóveda Air-Gap restaurada exitosamente!");
                    setMode("success");
                    setStatusMessage("Sesión vinculada por cápsula Air-Gap.");
                    TacticalAudioEngine.playMessageSent();
                    setTimeout(() => onClose(), 1500);
                    return;
                }
            } catch (airErr: any) {
                toast.error("Error al descifrar cápsula Air-Gap");
                setMode("error");
                setStatusMessage(airErr?.message || "Fallo en cápsula Air-Gap");
                return;
            }
        }

        setMode("encrypting");
        setStatusMessage("Derivando claves ECDH P-256 y empaquetando bóveda…");
        TacticalAudioEngine.playTap();

        try {
            const masterPin = (await getSecurePin("master_pin")) || undefined;

            const convsToSync = Array.isArray(conversations) ? conversations.slice(0, 20) : [];
            const contactsToSync = Array.isArray(contacts) ? contacts.slice(0, 50) : [];
            const isPartialSync = (contacts?.length || 0) > 50 || (conversations?.length || 0) > 20;

            const payload: CompanionSyncPayload = {
                version: 1,
                timestamp: Date.now(),
                identity: {
                    identity_hash: identity?.identity_hash || "",
                    short_id: identity?.short_id || "",
                    public_key: identity?.public_key || identity?.identity_hash || "",
                    nickname: identity?.nickname || "Operador RED"
                },
                masterPin,
                contacts: contactsToSync,
                conversations: convsToSync,
                preferences: { is_partial: isPartialSync, total_contacts: contacts?.length || 0 }
            };

            await companionSyncEngine.transmitMobileVaultToWeb(
                rawCode,
                payload,
                (msg) => setStatusMessage(msg)
            );

            setMode("success");
            setStatusMessage("¡Navegador Web vinculado exitosamente!");
            TacticalAudioEngine.playMessageSent();
            toast.success("✅ ¡Bóveda clonada en el navegador Web con éxito!");

            setTimeout(() => {
                onClose();
            }, 1800);
        } catch (e: any) {
            setMode("error");
            setStatusMessage(e?.message || "Error al transmitir bóveda");
            toast.error(e?.message || "Fallo en la vinculación");
        }
    };

    const fallbackCopy = (text: string, successMsg: string) => {
        try {
            const ta = document.createElement("textarea");
            ta.value = text;
            ta.style.position = "fixed";
            ta.style.opacity = "0";
            document.body.appendChild(ta);
            ta.focus();
            ta.select();
            document.execCommand("copy");
            document.body.removeChild(ta);
            TacticalAudioEngine.playMessageSent();
            toast.success(successMsg);
        } catch {
            TacticalAudioEngine.playWarning();
            toast.error("Error al copiar al portapapeles");
        }
    };

    const handleExportAirGapVault = async () => {
        TacticalAudioEngine.playTap();
        setIsExportingAirGap(true);
        setStatusMessage("Generando cápsula soberana Air-Gap...");
        try {
            const masterPin = await getSecurePin("master_pin");
            if (!masterPin) {
                TacticalAudioEngine.playWarning();
                toast.error("Configura tu PIN maestro antes de exportar la cápsula.");
                setIsExportingAirGap(false);
                setStatusMessage("PIN maestro no configurado");
                return;
            }

            const payload: CompanionSyncPayload = {
                version: 1,
                timestamp: Date.now(),
                identity: {
                    identity_hash: identity?.identity_hash || "",
                    short_id: identity?.short_id || "",
                    public_key: identity?.public_key || identity?.identity_hash || "",
                    nickname: identity?.nickname || "Operador RED"
                },
                masterPin,
                contacts: Array.isArray(contacts) ? contacts.slice(0, 50) : [],
                conversations: Array.isArray(conversations) ? conversations.slice(0, 20) : []
            };

            const token = await companionSyncEngine.exportAirGapVaultToken(payload, masterPin);
            setAirGapExportedToken(token);
            if (typeof navigator !== "undefined" && navigator.clipboard && navigator.clipboard.writeText) {
                navigator.clipboard.writeText(token)
                    .then(() => {
                        TacticalAudioEngine.playMessageSent();
                        toast.success("🛡️ Cápsula Air-Gap generada y copiada al portapapeles");
                    })
                    .catch(() => fallbackCopy(token, "🛡️ Cápsula Air-Gap copiada al portapapeles"));
            } else {
                fallbackCopy(token, "🛡️ Cápsula Air-Gap copiada al portapapeles");
            }
        } catch (e: any) {
            TacticalAudioEngine.playWarning();
            toast.error("Error al generar cápsula: " + (e?.message || ""));
        } finally {
            setIsExportingAirGap(false);
        }
    };

    const handleCopyCode = () => {
        TacticalAudioEngine.playTap();
        if (pairingSession?.qrPayload) {
            if (typeof navigator !== "undefined" && navigator.clipboard && navigator.clipboard.writeText) {
                navigator.clipboard.writeText(pairingSession.qrPayload)
                    .then(() => {
                        TacticalAudioEngine.playMessageSent();
                        toast.success("📋 Código copiado al portapapeles");
                    })
                    .catch(() => fallbackCopy(pairingSession.qrPayload, "📋 Código copiado al portapapeles"));
            } else {
                fallbackCopy(pairingSession.qrPayload, "📋 Código copiado al portapapeles");
            }
        }
    };

    const handleCancel = async () => {
        TacticalAudioEngine.playTap();
        await stopCamera();
        if (pairingSession) pairingSession.cleanup();
        onClose();
    };

    // ── VISTA DE CÁMARA TRANSPARENTE EN MÓVIL ─────────────────────────────────
    if (mode === "send_scan") {
        return (
            <div className="scanner-viewfinder-overlay" style={{ zIndex: 100000 }}>
                <div style={{
                    padding: "14px 20px",
                    borderRadius: "16px",
                    background: "rgba(8, 12, 28, 0.92)",
                    border: "1.5px solid var(--accent-cyan)",
                    color: "#FFFFFF",
                    textAlign: "center",
                    boxShadow: "0 4px 25px rgba(0,229,255,0.35)",
                    maxWidth: "340px",
                    width: "90%"
                }}>
                    <div style={{ fontSize: "0.95rem", fontWeight: 900, color: "var(--accent-cyan)", display: "flex", alignItems: "center", justifyContent: "center", gap: "6px" }}>
                        <span>💻</span> VINCULAR SESIÓN RED WEB (PC)
                    </div>
                    <div style={{ fontSize: "0.72rem", color: "rgba(255,255,255,0.75)", marginTop: "4px", lineHeight: 1.3 }}>
                        Apunta al código QR generado en la versión Web de tu PC
                    </div>
                </div>

                <div className="scanner-target-box" style={{ width: "260px", height: "260px", borderColor: "var(--accent-cyan)", boxShadow: "0 0 0 9999px rgba(0, 0, 0, 0.7), 0 0 24px rgba(0, 229, 255, 0.5)" }}>
                    <div className="scanner-laser-line" style={{ background: "linear-gradient(90deg, transparent, #00E5FF, #B388FF, transparent)", boxShadow: "0 0 12px #00E5FF" }} />
                </div>

                <div style={{ display: "flex", flexDirection: "column", gap: "10px", width: "90%", maxWidth: "340px", alignItems: "center" }}>
                    <button
                        onClick={() => {
                            stopCamera();
                            setMode("manual");
                        }}
                        className="btn-tactical-secondary"
                        style={{
                            width: "100%", padding: "12px",
                            fontSize: "0.85rem", background: "rgba(0,0,0,0.75)",
                            borderColor: "var(--accent-cyan)", color: "var(--accent-cyan)",
                            borderRadius: "var(--radius-md)"
                        }}
                    >
                        ⌨️ Ingresar código manualmente
                    </button>
                    <button
                        onClick={handleCancel}
                        className="btn-tactical-primary"
                        style={{ width: "100%", padding: "14px", fontSize: "0.92rem", borderRadius: "var(--radius-md)" }}
                    >
                        ✕ Cancelar y Salir
                    </button>
                </div>
            </div>
        );
    }

    // ── VISTA PRINCIPAL: MODAL TÁCTICO CON SELECTOR DE ROL ─────────────────────
    return (
        <div style={{
            position: "fixed", inset: 0, zIndex: 100000,
            background: "rgba(3, 7, 18, 0.92)", backdropFilter: "blur(16px)",
            display: "flex", alignItems: "center", justifyContent: "center",
            padding: "20px"
        }}>
            <div 
                className="modal-card-scrollable card-tactical-glass glow-border-cyan"
                style={{
                    maxWidth: "420px", width: "100%",
                    borderRadius: "24px",
                    padding: "26px",
                    display: "flex", flexDirection: "column", alignItems: "center", gap: "18px",
                    color: "#fff", position: "relative",
                    maxHeight: "calc(100dvh - 32px)", overflowY: "auto"
                }}
            >
                <button
                    onClick={handleCancel}
                    className="btn-icon"
                    style={{ position: "absolute", top: "16px", right: "16px", width: "32px", height: "32px", display: "flex", alignItems: "center", justifyContent: "center" }}
                >
                    <TacIcon name="x" size={16} color="var(--text-muted)" />
                </button>

                {/* Header */}
                <div style={{ textAlign: "center" }}>
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "center", marginBottom: "6px" }}>
                        <TacIcon 
                            name={mode === "success" ? "check" : mode === "encrypting" || mode === "receiving" ? "zap" : mode === "error" ? "x" : "terminal"} 
                            size={36} 
                            color={mode === "success" ? "#00E676" : mode === "error" ? "#FF3355" : "var(--accent-cyan)"} 
                        />
                    </div>
                    <h3 style={{ margin: 0, fontSize: "1.15rem", fontWeight: 800 }}>
                        {mode === "success" ? "¡Sesión Vinculada!" : "Web Companion Link"}
                    </h3>
                    <p style={{ margin: "4px 0 0 0", fontSize: "0.76rem", color: "var(--text-muted)", fontFamily: "JetBrains Mono, monospace" }}>
                        {statusMessage}
                    </p>
                </div>

                {/* Tabs de Rol (Recibir QR en PC / Enviar Bóveda) */}
                {(mode === "receive_qr" || mode === "manual") && (
                    <div style={{ display: "flex", width: "100%", gap: "6px", background: "rgba(0,0,0,0.3)", padding: "4px", borderRadius: "var(--radius-full)" }}>
                        <button
                            onClick={() => {
                                TacticalAudioEngine.playTap();
                                setMode("receive_qr");
                            }}
                            style={{
                                flex: 1, padding: "6px 10px", borderRadius: "var(--radius-full)",
                                background: mode === "receive_qr" ? "var(--accent-cyan)" : "transparent",
                                color: mode === "receive_qr" ? "#000" : "var(--text-secondary)",
                                border: "none", fontWeight: 800, fontSize: "0.72rem", cursor: "pointer",
                                display: "flex", alignItems: "center", justifyContent: "center", gap: "6px"
                            }}
                        >
                            <TacIcon name="download" size={13} color={mode === "receive_qr" ? "#000" : "var(--text-secondary)"} /> Recibir en esta PC
                        </button>
                        <button
                            onClick={() => {
                                TacticalAudioEngine.playTap();
                                if (isNativeMobile) {
                                    setMode("send_scan");
                                } else {
                                    setMode("manual");
                                }
                            }}
                            style={{
                                flex: 1, padding: "6px 10px", borderRadius: "var(--radius-full)",
                                background: mode === "manual" ? "var(--accent-cyan)" : "transparent",
                                color: mode === "manual" ? "#000" : "var(--text-secondary)",
                                border: "none", fontWeight: 800, fontSize: "0.72rem", cursor: "pointer",
                                display: "flex", alignItems: "center", justifyContent: "center", gap: "6px"
                            }}
                        >
                            <TacIcon name="upload" size={13} color={mode === "manual" ? "#000" : "var(--text-secondary)"} /> Transmitir Bóveda
                        </button>
                    </div>
                )}

                {/* ESTADO 1: GENERAR QR PARA VINCULAR PC */}
                {mode === "receive_qr" && (
                    <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: "14px", width: "100%" }}>
                        {/* Countdown y Barra de Rotación Efímera */}
                        <div style={{ width: "100%", display: "flex", flexDirection: "column", gap: "4px" }}>
                            <div style={{ display: "flex", justifyContent: "space-between", fontSize: "0.70rem", color: "var(--text-secondary)", fontFamily: "JetBrains Mono, monospace" }}>
                                <span>ROTACIÓN DE TOKEN EFÍMERO</span>
                                <span style={{
                                    color: countdown > 20 ? "var(--accent-cyan, #00F0FF)" : (countdown > 8 ? "#FFB300" : "#FF3355"),
                                    fontWeight: 900
                                }}>
                                    {countdown === 0 ? "EXPIRADO" : `${countdown}s`}
                                </span>
                            </div>
                            <div style={{ width: "100%", height: "4px", background: "rgba(255,255,255,0.08)", borderRadius: "2px", overflow: "hidden" }}>
                                <div style={{
                                    width: `${(countdown / 60) * 100}%`,
                                    height: "100%",
                                    background: countdown > 20 ? "var(--accent-cyan, #00F0FF)" : (countdown > 8 ? "#FFB300" : "#FF3355"),
                                    transition: "width 1s linear, background 0.3s ease"
                                }} />
                            </div>
                        </div>

                        <div style={{
                            position: "relative",
                            padding: "12px", borderRadius: "16px", background: "#04060A",
                            border: "1px solid rgba(0, 240, 255, 0.4)",
                            boxShadow: "0 0 24px rgba(0, 240, 255, 0.2)",
                            minWidth: "220px", minHeight: "220px",
                            display: "flex", alignItems: "center", justifyContent: "center"
                        }}>
                            {isGeneratingQr || !qrDataUrl ? (
                                <div style={{ fontSize: "0.8rem", color: "var(--accent-cyan)", fontFamily: "JetBrains Mono, monospace" }}>
                                    ⏳ Generando par de claves...
                                </div>
                            ) : (
                                <img src={qrDataUrl} alt="QR de Vinculación" style={{ width: "220px", height: "220px", borderRadius: "8px", filter: countdown === 0 ? "blur(4px) brightness(0.4)" : "none", transition: "filter 0.3s ease" }} />
                            )}

                            {countdown === 0 && (
                                <div style={{
                                    position: "absolute", inset: 0,
                                    borderRadius: "16px", background: "rgba(4, 6, 12, 0.85)",
                                    backdropFilter: "blur(6px)",
                                    display: "flex", flexDirection: "column",
                                    alignItems: "center", justifyContent: "center", gap: "8px",
                                    padding: "16px", textAlign: "center"
                                }}>
                                    <span style={{ fontSize: "1.8rem" }}>⏳</span>
                                    <div style={{ fontSize: "0.82rem", fontWeight: 900, color: "#FFFFFF" }}>
                                        Código Expirado
                                    </div>
                                    <div style={{ fontSize: "0.68rem", color: "var(--text-secondary)" }}>
                                        Los tokens efímeros rotan cada 60s por seguridad militar.
                                    </div>
                                    <button
                                        onClick={() => {
                                            TacticalAudioEngine.playRogerBeep();
                                            setSessionKey(k => k + 1);
                                        }}
                                        style={{
                                            marginTop: "4px", padding: "8px 16px",
                                            background: "linear-gradient(135deg, #00F0FF 0%, #0077B6 100%)",
                                            border: "none", borderRadius: "10px",
                                            color: "#000", fontWeight: 900, fontSize: "0.75rem",
                                            cursor: "pointer", boxShadow: "0 0 15px rgba(0,240,255,0.4)",
                                            display: "inline-flex", alignItems: "center", gap: "6px"
                                        }}
                                    >
                                        <TacIcon name="refresh" size={14} color="#000" /> RENOVAR TOKEN
                                    </button>
                                </div>
                            )}
                        </div>

                        {pairingSession && countdown > 0 && (
                            <button
                                onClick={handleCopyCode}
                                className="btn-tactical-secondary"
                                style={{ padding: "8px 14px", fontSize: "0.74rem", width: "100%", display: "flex", alignItems: "center", justifyContent: "center", gap: "6px" }}
                            >
                                <TacIcon name="clipboard" size={14} /> Copiar Código de Emparejamiento
                            </button>
                        )}

                        <div style={{ fontSize: "0.72rem", color: "var(--text-muted)", textAlign: "center", lineHeight: 1.4 }}>
                            Abre la app RED en tu móvil → Pulsa <strong>💻 Vincular</strong> en el encabezado → Escanea este código para clonar tu cuenta sin servidores intermedios.
                        </div>
                    </div>
                )}

                {/* ESTADO 2: ENTRADA MANUAL DE CÓDIGO Y AIR-GAP */}
                {mode === "manual" && (
                    <div style={{ width: "100%", display: "flex", flexDirection: "column", gap: "12px" }}>
                        {isNativeMobile && (
                            <button
                                onClick={() => {
                                    TacticalAudioEngine.playTap();
                                    setMode("send_scan");
                                }}
                                className="btn-tactical-primary"
                                style={{
                                    width: "100%", padding: "14px",
                                    fontSize: "0.88rem", fontWeight: 900,
                                    display: "flex", alignItems: "center", justifyContent: "center", gap: "8px",
                                    background: "linear-gradient(135deg, rgba(0, 229, 255, 0.25) 0%, rgba(179, 136, 255, 0.2) 100%)",
                                    border: "1.5px solid var(--accent-cyan)",
                                    borderRadius: "var(--radius-md)",
                                    boxShadow: "0 0 15px rgba(0, 229, 255, 0.3)"
                                }}
                            >
                                <TacIcon name="camera" size={18} color="var(--accent-cyan)" />
                                <span>📷 Escanear Código QR de la PC (Cámara)</span>
                            </button>
                        )}
                        <label style={{ fontSize: "0.74rem", color: "var(--text-muted)" }}>
                            Pega el token <code>RED_PAIR:1:...</code>, <code>RED_PAIR:2:...</code> o la cápsula <code>RED_VAULT:1:...</code>:
                        </label>
                        <textarea
                            placeholder="RED_PAIR:... o RED_VAULT:1:..."
                            value={manualCode}
                            onChange={(e) => setManualCode(e.target.value)}
                            rows={3}
                            style={{
                                width: "100%", padding: "10px", borderRadius: "10px",
                                background: "rgba(255,255,255,0.05)", border: "1px solid rgba(0,229,255,0.3)",
                                color: "#fff", fontSize: "11px", fontFamily: "JetBrains Mono, monospace",
                                resize: "none"
                            }}
                        />
                        <button
                            onClick={() => handleSendVaultWithCode(manualCode.trim())}
                            disabled={!manualCode.trim()}
                            className="btn-tactical-primary"
                            style={{ width: "100%", padding: "12px", fontWeight: 800, display: "flex", alignItems: "center", justifyContent: "center", gap: "6px" }}
                        >
                            <TacIcon name="zap" size={15} /> VINCULAR O IMPORTAR BÓVEDA
                        </button>

                        <div style={{ borderTop: "1px solid rgba(255,255,255,0.1)", paddingTop: "10px" }}>
                            <button
                                onClick={handleExportAirGapVault}
                                disabled={isExportingAirGap}
                                className="btn-tactical-secondary"
                                style={{ width: "100%", padding: "10px", fontSize: "0.75rem", display: "flex", alignItems: "center", justifyContent: "center", gap: "8px" }}
                            >
                                <TacIcon name="shield" size={14} color="var(--accent-cyan)" />
                                <span>{isExportingAirGap ? "Generando…" : "Generar Cápsula Air-Gap (Búnker / Sin Red)"}</span>
                            </button>

                            {airGapExportedToken && (
                                <div style={{ marginTop: "10px", padding: "10px", borderRadius: "10px", background: "rgba(0, 229, 255, 0.08)", border: "1px solid rgba(0, 229, 255, 0.3)" }}>
                                    <div style={{ fontSize: "0.7rem", color: "var(--accent-cyan)", fontWeight: 700, marginBottom: "4px" }}>
                                        Cápsula Air-Gap Copiada:
                                    </div>
                                    <div style={{ fontSize: "0.68rem", fontFamily: "monospace", wordBreak: "break-all", color: "#ccc", maxHeight: "60px", overflowY: "auto" }}>
                                        {airGapExportedToken}
                                    </div>
                                </div>
                            )}
                        </div>
                    </div>
                )}

                {/* ESTADO 3: CIFRANDO / RECIBIENDO */}
                {(mode === "encrypting" || mode === "receiving") && (
                    <div style={{ padding: "20px", display: "flex", flexDirection: "column", alignItems: "center", gap: "12px" }}>
                        <div style={{
                            width: "50px", height: "50px", borderRadius: "50%",
                            border: "3px solid rgba(0,229,255,0.2)", borderTopColor: "var(--accent-cyan)",
                            animation: "spin 1s linear infinite"
                        }} />
                        <span style={{ fontSize: "0.78rem", color: "var(--accent-cyan)", fontWeight: 800, fontFamily: "JetBrains Mono, monospace" }}>
                            AES-256-GCM E2E VAULT PACKET
                        </span>
                    </div>
                )}

                {/* ESTADO 4: ERROR CON REINTENTO */}
                {mode === "error" && (
                    <div style={{ width: "100%", display: "flex", flexDirection: "column", gap: "10px" }}>
                        <button
                            onClick={() => setMode("receive_qr")}
                            className="btn-tactical-primary"
                            style={{ width: "100%", padding: "10px" }}
                        >
                            🔄 Reintentar Generación
                        </button>
                        <button
                            onClick={() => setMode("manual")}
                            className="btn-tactical-secondary"
                            style={{ width: "100%", padding: "10px" }}
                        >
                            ⌨️ Usar Entrada Manual
                        </button>
                    </div>
                )}
            </div>
        </div>
    );
};

export default WebCompanionLinkModal;

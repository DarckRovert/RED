"use client";

import React, { useState, useEffect } from "react";
import { useRedStore } from "../store/useRedStore";
import { UpdateManager, UpdateInfo, DownloadProgress } from "../lib/updateManager";
import { ALLOW_PUBLIC_OTA } from "../lib/miniapp/editionCatalog";
import { RED_VERSION, RED_BUILD_CODE, RED_APK_NAME } from "../lib/version";
import { useTranslation } from "../lib/i18n/i18nEngine";
import { toast } from "./Toast";
import { SettingsManager } from "../lib/settingsManager";
import { BackHandlerRegistry } from "../lib/navigation/BackHandlerRegistry";
import { TacticalAudioEngine } from "../lib/audio/TacticalAudioEngine";
import { App } from "@capacitor/app";

interface UpdateModalProps {
    onClose?: () => void;
}

export const UpdateModal: React.FC<UpdateModalProps> = ({ onClose }) => {
    const { t } = useTranslation();
    const { goBack } = useRedStore();
    const handleClose = onClose || goBack;

    const [loading, setLoading] = useState(false);
    const [updateInfo, setUpdateInfo] = useState<UpdateInfo | null>(null);
    const [downloading, setDownloading] = useState(false);
    const [downloadProgress, setDownloadProgress] = useState<DownloadProgress | null>(null);
    const [permissionNeeded, setPermissionNeeded] = useState(false);
    const [cachedApk, setCachedApk] = useState<{ exists: boolean; filePath?: string; size?: number } | null>(null);

    // Registro LIFO de retroceso físico / Esc
    useEffect(() => {
        const unregister = BackHandlerRegistry.register(() => {
            TacticalAudioEngine.playTap();
            if (downloading) {
                toast.info("Descarga OTA continuando en segundo plano...");
            }
            handleClose();
            return true;
        });
        return unregister;
    }, [downloading, handleClose]);

    const refreshStatus = async () => {
        try {
            const granted = await UpdateManager.checkInstallPermission();
            setPermissionNeeded(!granted);
            const cached = await UpdateManager.getCachedApkInfo();
            setCachedApk(cached);
        } catch {}
    };

    useEffect(() => {
        refreshStatus();

        let appSub: any = null;
        try {
            appSub = App.addListener("appStateChange", async (state) => {
                if (state.isActive) {
                    await refreshStatus();
                    // Al volver de Ajustes, comprobar si el permiso fue otorgado para reanudar instalación
                    const granted = await UpdateManager.checkInstallPermission();
                    if (granted) {
                        setPermissionNeeded(false);
                        const res = await UpdateManager.resumePendingInstall();
                        if (res.resumed) {
                            TacticalAudioEngine.playRogerBeep();
                            toast.success("📦 Permiso concedido: abriendo instalador...");
                        }
                    }
                }
            });
        } catch {}

        const resumedSubPromise = UpdateManager.onApkInstallResumed((data) => {
            if (data.resumed) {
                TacticalAudioEngine.playRogerBeep();
                toast.success("📦 Permiso concedido. Abriendo diálogo de instalación...");
                refreshStatus();
            }
        });

        window.addEventListener("focus", refreshStatus);
        return () => {
            if (appSub) {
                appSub.then((h: any) => h.remove?.()).catch(() => {});
            }
            resumedSubPromise.then((h) => h.remove?.()).catch(() => {});
            window.removeEventListener("focus", refreshStatus);
        };
    }, []);

    const checkUpdates = async (force = true) => {
        TacticalAudioEngine.playTap();
        SettingsManager.triggerHaptic("light");
        setLoading(true);
        setPermissionNeeded(false);
        try {
            const info = await UpdateManager.checkForUpdates(force);
            setUpdateInfo(info);
            await refreshStatus();
            if (info.hasUpdate) {
                TacticalAudioEngine.playRogerBeep();
                toast.success(`🚀 ¡Nueva versión disponible: v${info.latestVersion}!`);
            } else if (!info.error) {
                toast.info("✅ Tu nodo RED está ejecutando la versión más reciente.");
            }
        } catch (e: any) {
            TacticalAudioEngine.playWarning();
            toast.error(`Error al verificar actualizaciones: ${e.message}`);
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        checkUpdates(false);
    }, []);

    const handleInstallCached = async () => {
        TacticalAudioEngine.playRogerBeep();
        SettingsManager.triggerHaptic("heavy");
        try {
            toast.info("📦 Abriendo instalador con APK descargado...");
            const res = await UpdateManager.installCachedApk(cachedApk?.filePath);
            if (res.promptedPermission) {
                setPermissionNeeded(true);
                toast.info("⚙️ Concede el permiso en Ajustes. La instalación continuará automáticamente.");
            }
        } catch (e: any) {
            TacticalAudioEngine.playWarning();
            toast.error(`Fallo al instalar paquete: ${e.message || e}`);
        }
    };

    const handleStartDownloadAndInstall = async (overrideUrl?: string) => {
        const targetUrl = overrideUrl || updateInfo?.apkUrl;
        if (!targetUrl) {
            TacticalAudioEngine.playWarning();
            toast.error("No se localizó URL de binario APK para descargar.");
            return;
        }
        TacticalAudioEngine.playTap();
        SettingsManager.triggerHaptic("medium");
        setDownloading(true);
        setDownloadProgress({
            progress: 0,
            receivedBytes: 0,
            totalBytes: updateInfo?.apkSize || 0,
            speedKbps: 0,
            done: false,
        });

        try {
            const success = await UpdateManager.downloadAndInstall(targetUrl, (prog) => {
                setDownloadProgress(prog);
                if (prog.error) {
                    TacticalAudioEngine.playWarning();
                    toast.error(`Fallo en la descarga: ${prog.error}`);
                    setDownloading(false);
                } else if (prog.done) {
                    TacticalAudioEngine.playRogerBeep();
                    SettingsManager.triggerHaptic("heavy");
                    setDownloading(false);
                    refreshStatus();
                }
            });

            if (!success) {
                setPermissionNeeded(true);
                toast.info("⚙️ Activa 'Permitir desde esta fuente' en Ajustes. La instalación se reanudará al volver.");
            } else {
                toast.success("📦 Descarga completada. Abriendo instalador...");
            }
        } catch (e: any) {
            console.error("Update failed", e);
            TacticalAudioEngine.playWarning();
            toast.error(`Error durante la actualización: ${e.message || e}`);
            setDownloading(false);
        }
    };

    const formatBytes = (bytes: number): string => {
        if (!bytes || bytes <= 0) return "0 MB";
        const mb = bytes / (1024 * 1024);
        return `${mb.toFixed(1)} MB`;
    };

    return (
        <div className="modal-screen-container" style={{ position: "fixed", inset: 0, zIndex: 9999, background: "var(--bg-void)", display: "flex", flexDirection: "column" }}>
            {/* Header Táctico Seguro */}
            <header className="safe-header" style={{
                height: "var(--header-h)",
                display: "flex", alignItems: "center", justifyContent: "space-between",
                padding: "0 16px", borderBottom: "1px solid var(--glass-border)",
                background: "var(--glass-bg)", backdropFilter: "var(--glass-blur)", flexShrink: 0
            }}>
                <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
                    <button
                        onClick={() => { TacticalAudioEngine.playTap(); handleClose(); }}
                        className="btn-icon"
                        style={{ width: 38, height: 38, fontSize: "1.1rem" }}
                        title="Volver"
                    >
                        ←
                    </button>
                    <div>
                        <div style={{ fontSize: "1.05rem", fontWeight: 900, color: "#fff", letterSpacing: "0.4px" }}>
                            Actualizador Soberano OTA
                        </div>
                        <div style={{ fontSize: "0.68rem", color: "var(--accent-cyan)", fontFamily: "JetBrains Mono, monospace", fontWeight: 700 }}>
                            IN-APP PACKAGE INSTALLER
                        </div>
                    </div>
                </div>

                {ALLOW_PUBLIC_OTA && (
                    <button
                        onClick={() => { TacticalAudioEngine.playTap(); checkUpdates(true); }}
                        disabled={loading || downloading}
                        className="btn-icon"
                        style={{ width: 38, height: 38, fontSize: "1.1rem" }}
                        title="Buscar actualizaciones"
                    >
                        <span style={{ display: "inline-block", transform: loading ? "rotate(360deg)" : "none", transition: "transform 1s linear" }}>
                            🔄
                        </span>
                    </button>
                )}
            </header>

            {/* Contenido Principal */}
            <div style={{ flex: 1, overflowY: "auto", padding: "20px 16px", maxWidth: "600px", margin: "0 auto", width: "100%", display: "flex", flexDirection: "column", gap: "16px" }}>

                {/* Banner de Estado de Versión */}
                <div className="card-tactical" style={{
                    padding: "20px",
                    background: updateInfo?.hasUpdate
                        ? "linear-gradient(135deg, rgba(232,33,58,0.15) 0%, rgba(14,16,28,0.85) 100%)"
                        : "linear-gradient(135deg, rgba(0,230,118,0.10) 0%, rgba(14,16,28,0.85) 100%)",
                    border: updateInfo?.hasUpdate
                        ? "1px solid var(--primary-bright)"
                        : "1px solid rgba(0,230,118,0.3)",
                    display: "flex", flexDirection: "column", gap: "14px"
                }}>
                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                        <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
                            <div style={{
                                width: 44, height: 44, borderRadius: "12px",
                                background: updateInfo?.hasUpdate ? "var(--primary-glow)" : "rgba(0,230,118,0.2)",
                                display: "flex", alignItems: "center", justifyContent: "center",
                                fontSize: "1.5rem"
                            }}>
                                {updateInfo?.hasUpdate ? "🚀" : "🛡️"}
                            </div>
                            <div>
                                <div style={{ fontSize: "1rem", fontWeight: 900, color: "#fff" }}>
                                    {updateInfo?.hasUpdate ? "¡Actualización Disponible!" : "Sistema Actualizado"}
                                </div>
                                <div style={{ fontSize: "0.72rem", color: "var(--text-muted)", fontFamily: "JetBrains Mono, monospace" }}>
                                    Build Code: {RED_BUILD_CODE}
                                </div>
                            </div>
                        </div>

                        <span className={`badge-tactical ${updateInfo?.hasUpdate ? "badge-tactical-crimson" : "badge-tactical-emerald"}`} style={{ padding: "4px 10px", fontSize: "0.72rem" }}>
                            {updateInfo?.hasUpdate ? "UPDATE DISPONIBLE" : "AL DÍA"}
                        </span>
                    </div>

                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "10px", background: "rgba(0,0,0,0.3)", padding: "12px", borderRadius: "var(--radius-md)" }}>
                        <div>
                            <div style={{ fontSize: "0.68rem", color: "var(--text-muted)", textTransform: "uppercase" }}>{t.nav?.update || "Versión Instalada"}</div>
                            <div style={{ fontSize: "1.05rem", fontWeight: 900, color: "#fff", fontFamily: "JetBrains Mono, monospace" }}>
                                v{RED_VERSION}
                            </div>
                        </div>
                        <div>
                            <div style={{ fontSize: "0.68rem", color: "var(--text-muted)", textTransform: "uppercase" }}>{t.nav?.update ? `${t.nav.update} (OTA)` : "Última Versión"}</div>
                            <div style={{ fontSize: "1.05rem", fontWeight: 900, color: updateInfo?.hasUpdate ? "var(--primary-bright)" : "var(--accent-emerald)", fontFamily: "JetBrains Mono, monospace" }}>
                                v{updateInfo?.latestVersion || RED_VERSION}
                            </div>
                        </div>
                    </div>

                    {!updateInfo?.hasUpdate && (
                        <div style={{ fontSize: "0.72rem", color: "var(--text-secondary)", background: "rgba(0,230,118,0.06)", border: "1px solid rgba(0,230,118,0.2)", borderRadius: "var(--radius-sm)", padding: "8px 12px", display: "flex", alignItems: "center", gap: "8px" }}>
                            <span>✓</span>
                            <span>
                                {ALLOW_PUBLIC_OTA
                                    ? "Tu nodo está sincronizado con la última versión canónica en GitHub. Puedes reinstalar limpiamente el binario oficial cuando desees."
                                    : "Edición interna controlada: la actualización OTA pública está deshabilitada. Instala nuevas versiones únicamente mediante paquete APK corporativo por USB."}
                            </span>
                        </div>
                    )}
                </div>

                {/* Advertencia de Permiso Android Unknown Sources */}
                {permissionNeeded && (
                    <div className="card-tactical" style={{ padding: "14px 16px", background: "rgba(255,179,0,0.10)", border: "1px solid rgba(255,179,0,0.4)", display: "flex", alignItems: "center", justifyContent: "space-between", gap: "12px" }}>
                        <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
                            <span style={{ fontSize: "1.4rem" }}>⚠️</span>
                            <div>
                                <div style={{ fontSize: "0.84rem", fontWeight: 800, color: "#fff" }}>Permiso de Instalación Requerido</div>
                                <div style={{ fontSize: "0.70rem", color: "var(--text-secondary)" }}>
                                    Autoriza a RED a instalar paquetes para actualizar sin salir de la app.
                                </div>
                            </div>
                        </div>
                        <button
                            onClick={() => { TacticalAudioEngine.playTap(); UpdateManager.openInstallSettings(); }}
                            className="btn-tactical-secondary"
                            style={{ padding: "6px 12px", fontSize: "0.72rem", flexShrink: 0 }}
                        >
                            Conceder
                        </button>
                    </div>
                )}

                {/* Changelog / Novedades de la Versión */}
                {updateInfo && (
                    <div className="card-tactical" style={{ padding: "16px", display: "flex", flexDirection: "column", gap: "10px" }}>
                        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                            <div style={{ fontSize: "0.85rem", fontWeight: 800, color: "#fff", display: "flex", alignItems: "center", gap: "6px" }}>
                                <span>📋</span> Novedades de la Versión {updateInfo.latestVersion}
                            </div>
                            {updateInfo.apkSize > 0 && (
                                <span style={{ fontSize: "0.70rem", color: "var(--accent-cyan)", fontFamily: "JetBrains Mono, monospace" }}>
                                    Tamaño: {formatBytes(updateInfo.apkSize)}
                                </span>
                            )}
                        </div>

                        <div style={{
                            background: "rgba(0,0,0,0.4)", border: "1px solid var(--glass-border)",
                            borderRadius: "var(--radius-md)", padding: "12px",
                            fontSize: "0.78rem", color: "var(--text-secondary)", lineHeight: 1.5,
                            maxHeight: "180px", overflowY: "auto", whiteSpace: "pre-wrap",
                            fontFamily: "Inter, sans-serif"
                        }}>
                            {updateInfo.releaseNotes}
                        </div>
                    </div>
                )}

                {/* Telemetría de Descarga en Vivo */}
                {downloading && downloadProgress && (
                    <div className="card-tactical" style={{ padding: "16px", display: "flex", flexDirection: "column", gap: "12px", border: "1px solid var(--accent-cyan)" }}>
                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                            <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                                <span className="pulsing-dot" style={{ width: 8, height: 8, borderRadius: "50%", background: "var(--accent-cyan)", display: "inline-block" }} />
                                <span style={{ fontSize: "0.84rem", fontWeight: 800, color: "#fff" }}>Descargando Paquete Binario...</span>
                            </div>
                            <span style={{ fontSize: "0.80rem", fontWeight: 900, color: "var(--accent-cyan)", fontFamily: "JetBrains Mono, monospace" }}>
                                {(downloadProgress.progress * 100).toFixed(0)}%
                            </span>
                        </div>

                        {/* Barra de Progreso */}
                        <div style={{ width: "100%", height: 8, background: "rgba(255,255,255,0.08)", borderRadius: "999px", overflow: "hidden" }}>
                            <div style={{
                                width: `${Math.min(100, Math.max(0, downloadProgress.progress * 100))}%`,
                                height: "100%",
                                background: "linear-gradient(90deg, var(--primary) 0%, var(--accent-cyan) 100%)",
                                transition: "width 0.2s ease-out"
                            }} />
                        </div>

                        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: "0.70rem", color: "var(--text-muted)", fontFamily: "JetBrains Mono, monospace" }}>
                            <span>{formatBytes(downloadProgress.receivedBytes)} / {formatBytes(downloadProgress.totalBytes)}</span>
                            <span>{downloadProgress.speedKbps > 0 ? `${downloadProgress.speedKbps.toFixed(0)} KB/s` : "Conectando..."}</span>
                        </div>
                    </div>
                )}

                {/* Acciones de Instalación */}
                <div style={{ display: "flex", flexDirection: "column", gap: "10px", marginTop: "auto", paddingTop: "12px" }}>
                    {cachedApk?.exists && (
                        <button
                            onClick={handleInstallCached}
                            disabled={downloading}
                            className="btn-tactical-primary"
                            style={{
                                width: "100%", padding: "14px 20px", fontSize: "0.95rem", fontWeight: 900,
                                display: "flex", alignItems: "center", justifyContent: "center", gap: "10px",
                                background: "linear-gradient(90deg, #00E676 0%, #00B0FF 100%)",
                                color: "#040711",
                                boxShadow: "0 6px 24px rgba(0,230,118,0.4)"
                            }}
                        >
                            <span>⚡</span>
                            Instalar APK Descargado ({formatBytes(cachedApk.size || 0)})
                        </button>
                    )}

                    {!ALLOW_PUBLIC_OTA ? (
                        <div style={{
                            padding: "12px 14px", borderRadius: "var(--radius-md)",
                            background: "rgba(0, 230, 118, 0.08)", border: "1px solid rgba(0, 230, 118, 0.3)",
                            color: "var(--text-secondary)", fontSize: "0.78rem", lineHeight: 1.45, textAlign: "center"
                        }}>
                            🔒 <strong>Edición Corporativa Interna</strong>: actualización exclusivamente mediante paquete APK corporativo USB verificado por SHA-256.
                        </div>
                    ) : updateInfo?.hasUpdate ? (
                        <button
                            onClick={() => handleStartDownloadAndInstall()}
                            disabled={downloading}
                            className="btn-tactical-primary"
                            style={{
                                width: "100%", padding: "14px 20px", fontSize: "0.95rem", fontWeight: 900,
                                display: "flex", alignItems: "center", justifyContent: "center", gap: "10px",
                                boxShadow: "0 6px 24px rgba(232,33,58,0.4)"
                            }}
                        >
                            <span>📥</span>
                            {downloading ? "Descargando Actualización..." : "Descargar e Instalar Ahora"}
                        </button>
                    ) : (
                        <div style={{ display: "flex", gap: "8px" }}>
                            <button
                                onClick={() => { TacticalAudioEngine.playTap(); checkUpdates(true); }}
                                disabled={loading || downloading}
                                className="btn-tactical-secondary"
                                style={{ flex: 1, padding: "12px", fontSize: "0.84rem", fontWeight: 800 }}
                            >
                                <span>🔄</span>
                                {loading ? "Buscando..." : "Comprobar"}
                            </button>

                            <button
                                onClick={() => handleStartDownloadAndInstall()}
                                disabled={downloading}
                                className="btn-tactical-secondary"
                                style={{
                                    flex: 1,
                                    padding: "12px",
                                    fontSize: "0.84rem",
                                    fontWeight: 800,
                                    border: "1px solid rgba(0, 229, 255, 0.4)",
                                    color: "#00E5FF",
                                    display: "flex",
                                    alignItems: "center",
                                    justifyContent: "center",
                                    gap: "6px"
                                }}
                                title="Descargar y reinstalar el paquete binario de la versión actual"
                            >
                                <span>📥</span>
                                {downloading ? "Descargando..." : `Reinstalar v${RED_VERSION}`}
                            </button>
                        </div>
                    )}

                    <div style={{ textAlign: "center", fontSize: "0.68rem", color: "var(--text-muted)", fontFamily: "JetBrains Mono, monospace" }}>
                        {ALLOW_PUBLIC_OTA
                            ? "Canal Oficial: GitHub Releases / P2P Swarm Gossip"
                            : "Canal Interno: Paquete APK Corporativo USB (SHA-256)"}
                    </div>
                </div>

            </div>
        </div>
    );
};

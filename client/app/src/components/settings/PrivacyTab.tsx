import React, { useState, useEffect } from "react";
import { useRedStore } from "../../store/useRedStore";
import {
    AutoDestructTimer,
    SettingsManager,
} from "../../lib/settingsManager";
import { BiometricLockEngine, BiometricTimeout } from "../../lib/crypto/BiometricLockEngine";
import { useTranslation } from "../../lib/i18n/i18nEngine";
import { toast } from "../Toast";
import { LegalComplianceModal } from "../legal/LegalComplianceModal";
import { HallOfFameModal } from "../legal/HallOfFameModal";
import { RED_VERSION } from "../../lib/version";

export const PrivacyTab: React.FC = () => {
    const { preferences, updatePreferences, navigate } = useRedStore();
    const { t } = useTranslation();
    const [, forceUpdate] = useState({});
    const [isLegalModalOpen, setIsLegalModalOpen] = useState(false);
    const [isHallOfFameOpen, setIsHallOfFameOpen] = useState(false);
    const [bioHardware, setBioHardware] = useState<{ isAvailable: boolean; biometryType: string }>({
        isAvailable: false,
        biometryType: "Verificando...",
    });

    useEffect(() => {
        BiometricLockEngine.checkAvailability().then((res) => {
            setBioHardware(res);
        });
    }, []);

    const bioStatus = BiometricLockEngine.getStatus();

    return (
        <div style={{ display: "flex", flexDirection: "column", gap: "16px" }}>
            <div>
                <h3 style={{ fontSize: "0.95rem", fontWeight: 800, color: "#fff", marginBottom: "4px" }}>
                    {t('settings.tab_privacy') || "Protocolos de Privacidad & Autoprotección"}
                </h3>
                <p style={{ fontSize: "0.75rem", color: "var(--text-muted)" }}>
                    {t('security_panel.subtitle') || "Control de fugas visuales, efimeridad de datos y llaves biométricas de hardware."}
                </p>
            </div>

            {/* Bloqueo Biométrico & Bóveda */}
            <div className="card-tactical" style={{ padding: "14px 16px", display: "flex", flexDirection: "column", gap: "12px" }}>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                    <div>
                        <div style={{ fontSize: "0.86rem", fontWeight: 800, color: "#fff", display: "flex", alignItems: "center", gap: "6px" }}>
                            <span>🛡️</span> Bloqueo Biométrico / Passkeys
                        </div>
                        <div style={{ fontSize: "0.72rem", color: "var(--accent-cyan)", marginTop: "2px", fontWeight: 700 }}>
                            Hardware: {bioHardware.biometryType}
                        </div>
                        <div style={{ fontSize: "0.70rem", color: "var(--text-muted)", marginTop: "1px" }}>
                            Desbloqueo rápido mediante huella dactilar, Face ID, iris o Windows Hello.
                        </div>
                    </div>
                    <input
                        type="checkbox"
                        checked={bioStatus.isEnabled}
                        disabled={!bioHardware.isAvailable}
                        onChange={(e) => {
                            SettingsManager.triggerHaptic("medium");
                            BiometricLockEngine.setEnabled(e.target.checked);
                            forceUpdate({});
                            toast.info(e.target.checked ? "🔒 Bloqueo biométrico activado" : "Bloqueo biométrico desactivado");
                        }}
                        style={{ width: 22, height: 22, accentColor: "var(--accent-cyan)" }}
                    />
                </div>

                {bioStatus.isEnabled && (
                    <div style={{ display: "flex", flexDirection: "column", gap: "10px", borderTop: "1px solid var(--glass-border)", paddingTop: "10px" }}>
                        {/* Auto-Prompt Toggle */}
                        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                            <div>
                                <div style={{ fontSize: "0.78rem", fontWeight: 700, color: "#fff" }}>
                                    Auto-disparar sensor al abrir la app
                                </div>
                                <div style={{ fontSize: "0.68rem", color: "var(--text-muted)" }}>
                                    Desactívalo si estás en una zona de riesgo para requerir PIN manual (Anti-Coacción).
                                </div>
                            </div>
                            <input
                                type="checkbox"
                                checked={bioStatus.autoPrompt}
                                onChange={(e) => {
                                    BiometricLockEngine.setAutoPrompt(e.target.checked);
                                    forceUpdate({});
                                    toast.info(e.target.checked ? "Auto-prompt activado" : "Auto-prompt desactivado (Solo PIN táctico)");
                                }}
                                style={{ width: 18, height: 18, accentColor: "var(--accent-cyan)" }}
                            />
                        </div>

                        {/* Inactivity Timeout Selector */}
                        <div style={{ fontSize: "0.72rem", color: "var(--text-muted)" }}>{t('settings.autolock_title') || "TIEMPO DE INACTIVIDAD PARA BLOQUEO"}:</div>
                        <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: "6px" }}>
                            {[
                                { id: "immediate", label: "Inmediato" },
                                { id: "1m", label: "1 Min" },
                                { id: "5m", label: "5 Min" },
                                { id: "15m", label: "15 Min" },
                            ].map((t) => (
                                <button
                                    key={t.id}
                                    onClick={() => {
                                        BiometricLockEngine.setTimeout(t.id as BiometricTimeout);
                                        SettingsManager.triggerHaptic("light");
                                        forceUpdate({});
                                    }}
                                    className={`btn-tactical-pill ${bioStatus.timeout === t.id ? "active" : ""}`}
                                    style={{ padding: "6px 2px", fontSize: "0.68rem" }}
                                >
                                    {t.label}
                                </button>
                            ))}
                        </div>
                    </div>
                )}
            </div>

            {/* Privacy Screen */}
            <div className="card-tactical" style={{ padding: "14px 16px", display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                <div>
                    <div style={{ fontSize: "0.86rem", fontWeight: 800, color: "#fff" }}>Pantalla Anti-Espía (Privacy Screen)</div>
                    <div style={{ fontSize: "0.72rem", color: "var(--text-muted)", marginTop: "2px" }}>
                        Bloquea capturas de pantalla y oculta la vista previa en el menú de aplicaciones recientes.
                    </div>
                </div>
                <input
                    type="checkbox"
                    checked={(process.env.NEXT_PUBLIC_RED_EDITION || "public").trim().toLowerCase() === "vs" ? true : preferences.privacyScreen}
                    disabled={(process.env.NEXT_PUBLIC_RED_EDITION || "public").trim().toLowerCase() === "vs"}
                    onChange={(e) => {
                        if ((process.env.NEXT_PUBLIC_RED_EDITION || "public").trim().toLowerCase() === "vs") return;
                        SettingsManager.triggerHaptic("medium");
                        updatePreferences({ privacyScreen: e.target.checked });
                        toast.info(e.target.checked ? "🛡️ Privacy Screen activado" : "Privacy Screen desactivado");
                    }}
                    style={{ width: 22, height: 22, accentColor: "var(--primary)" }}
                />
            </div>

            {/* Confirmaciones de Lectura (Doble Check Azul) */}
            <div className="card-tactical" style={{ padding: "14px 16px", display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                <div>
                    <div style={{ fontSize: "0.86rem", fontWeight: 800, color: "#fff", display: "flex", alignItems: "center", gap: "6px" }}>
                        <span>✓✓</span> Confirmaciones de Lectura
                    </div>
                    <div style={{ fontSize: "0.72rem", color: "var(--text-muted)", marginTop: "2px" }}>
                        Si se desactivan, no enviarás ni recibirás confirmaciones de lectura (dobles checks azules).
                    </div>
                </div>
                <input
                    type="checkbox"
                    checked={preferences.readReceiptsEnabled !== false}
                    onChange={(e) => {
                        SettingsManager.triggerHaptic("medium");
                        updatePreferences({ readReceiptsEnabled: e.target.checked });
                        toast.info(e.target.checked ? "Confirmaciones de lectura activadas" : "Confirmaciones de lectura desactivadas");
                    }}
                    style={{ width: 22, height: 22, accentColor: "#00A884" }}
                />
            </div>

            {/* Autodestrucción Predeterminada */}
            <div className="card-tactical" style={{ padding: "14px 16px", display: "flex", flexDirection: "column", gap: "10px" }}>
                <div>
                    <div style={{ fontSize: "0.86rem", fontWeight: 800, color: "#fff" }}>Temporizador de Autodestrucción Predeterminado</div>
                    <div style={{ fontSize: "0.72rem", color: "var(--text-muted)", marginTop: "2px" }}>
                        Tiempo de vida asignado automáticamente a los nuevos mensajes directos.
                    </div>
                </div>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(5, 1fr)", gap: "6px" }}>
                    {(["off", "5m", "1h", "24h", "7d"] as AutoDestructTimer[]).map((timer) => {
                        const isSelected = preferences.autoDestructDefault === timer;
                        return (
                            <button
                                key={timer}
                                onClick={() => {
                                    SettingsManager.triggerHaptic("light");
                                    updatePreferences({ autoDestructDefault: timer });
                                }}
                                className={`btn-tactical-pill ${isSelected ? "active" : ""}`}
                                style={{ padding: "8px 4px", fontSize: "0.72rem", textTransform: "uppercase" }}
                            >
                                {timer === "off" ? "Off" : timer}
                            </button>
                        );
                    })}
                </div>
            </div>

            {/* Enlaces de Seguridad Avanzada */}
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "10px" }}>
                <button
                    onClick={() => navigate("calculator")}
                    className="btn-tactical-secondary"
                    style={{ padding: "12px", display: "flex", alignItems: "center", justifyContent: "center", gap: "8px", fontSize: "0.78rem" }}
                >
                    <span>🧮</span> Calculadora Señuelo
                </button>
                <button
                    onClick={() => navigate("secReport")}
                    className="btn-tactical-secondary"
                    style={{ padding: "12px", display: "flex", alignItems: "center", justifyContent: "center", gap: "8px", fontSize: "0.78rem" }}
                >
                    <span>📑</span> Reporte de Seguridad
                </button>
            </div>

            {/* Certificación Legal & Transparencia de Datos */}
            <div className="card-tactical" style={{ padding: "14px 16px", display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                <div>
                    <div style={{ fontSize: "0.86rem", fontWeight: 800, color: "#fff", display: "flex", alignItems: "center", gap: "6px" }}>
                        <span>⚖️</span> {`Marco Legal & Privacidad v${RED_VERSION}`}
                    </div>
                    <div style={{ fontSize: "0.72rem", color: "var(--text-muted)", marginTop: "2px" }}>
                        Declaración de datos Google Play, Términos EULA, AGPL-3.0 y protocolo de privacidad.
                    </div>
                </div>
                <button
                    type="button"
                    onClick={() => {
                        SettingsManager.triggerHaptic("light");
                        setIsLegalModalOpen(true);
                    }}
                    className="btn-tactical-primary"
                    style={{ padding: "8px 14px", fontSize: "0.74rem", whiteSpace: "nowrap" }}
                >
                    Examinar
                </button>
            </div>

            <div className="card-tactical" style={{ padding: "14px 16px", display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                <div>
                    <div style={{ fontSize: "0.86rem", fontWeight: 800, color: "#fff", display: "flex", alignItems: "center", gap: "6px" }}>
                        <span>🎖️</span> Salón de la Fama & Atribución Open Source
                    </div>
                    <div style={{ fontSize: "0.72rem", color: "var(--text-muted)", marginTop: "2px" }}>
                        Honores al creador y pioneros de la criptografía, LoRa, neurocomputación y software libre.
                    </div>
                </div>
                <button
                    type="button"
                    onClick={() => {
                        SettingsManager.triggerHaptic("light");
                        setIsHallOfFameOpen(true);
                    }}
                    className="btn-tactical-secondary"
                    style={{ padding: "8px 14px", fontSize: "0.74rem", whiteSpace: "nowrap", border: "1px solid var(--accent-amber)", color: "var(--accent-amber)" }}
                >
                    Salón de la Fama
                </button>
            </div>

            {/* Modal de Cumplimiento Legal y Privacidad */}
            <LegalComplianceModal
                isOpen={isLegalModalOpen}
                onClose={() => setIsLegalModalOpen(false)}
            />

            {/* Modal de Salón de la Fama */}
            <HallOfFameModal
                isOpen={isHallOfFameOpen}
                onClose={() => setIsHallOfFameOpen(false)}
            />
        </div>
    );
};

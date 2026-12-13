"use client";

import React, { useState, useEffect } from "react";
import { TacticalAudioEngine } from "../../lib/audio/TacticalAudioEngine";
import { legalAgreementManager, CURRENT_LEGAL_VERSION, LEGAL_CONTRACT_SHA256 } from "../../lib/legal/LegalAgreementManager";
import { BackHandlerRegistry } from "../../lib/navigation/BackHandlerRegistry";
import { toast } from "../Toast";

interface DigitalContractGateModalProps {
    isOpen: boolean;
    onAccepted: () => void;
}

export const DigitalContractGateModal: React.FC<DigitalContractGateModalProps> = ({
    isOpen,
    onAccepted,
}) => {
    const [ackTerms, setAckTerms] = useState(false);
    const [ackEmergency, setAckEmergency] = useState(false);
    const [ackRadio, setAckRadio] = useState(false);
    const [ackCustody, setAckCustody] = useState(false);
    const [isSubmitting, setIsSubmitting] = useState(false);

    // Blindaje LIFO de botón de retroceso físico / Esc
    useEffect(() => {
        if (!isOpen) return;
        const unregister = BackHandlerRegistry.register(() => {
            TacticalAudioEngine.playWarning();
            toast.warning("Debe suscribir las cláusulas del contrato digital para acceder a RED OS.");
            return true;
        });
        return unregister;
    }, [isOpen]);

    if (!isOpen) return null;

    const canSubmit = ackTerms && ackEmergency && ackRadio && ackCustody;

    const handleAccept = () => {
        if (!canSubmit || isSubmitting) return;
        setIsSubmitting(true);
        TacticalAudioEngine.playRogerBeep();

        try {
            legalAgreementManager.recordAcceptance({
                termsEulaAck: ackTerms,
                emergencyDisclaimerAck: ackEmergency,
                radioSpectrumAck: ackRadio,
                medicalTcccAck: ackEmergency,
                cbrnRadiationAck: ackEmergency,
                mereConduitRelayAck: ackRadio,
                tokenomicsBarterAck: ackCustody,
                duressZeroizeAck: ackCustody,
            });
            onAccepted();
        } catch (e) {
            console.error("[DigitalContractGateModal] Error recording acceptance:", e);
            onAccepted();
        } finally {
            setIsSubmitting(false);
        }
    };

    return (
        <div
            className="scroll-container"
            style={{
                position: "fixed",
                inset: 0,
                zIndex: 999999,
                backgroundColor: "rgba(2, 4, 10, 0.96)",
                backdropFilter: "blur(16px)",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                padding: "calc(8px + var(--safe-top, 0px)) clamp(8px, 2vh, 16px) calc(10px + var(--safe-bottom, 0px))",
                overflowY: "auto",
                WebkitOverflowScrolling: "touch",
            }}
            role="dialog"
            aria-modal="true"
            aria-labelledby="legal-gate-title"
        >
            <div
                className="card-tactical animate-enter"
                style={{
                    width: "100%",
                    maxWidth: "840px",
                    height: "min(94dvh, 780px)",
                    maxHeight: "94dvh",
                    background: "linear-gradient(180deg, #090e1c 0%, #03050a 100%)",
                    border: "1px solid rgba(0, 230, 118, 0.5)",
                    borderRadius: "16px",
                    display: "flex",
                    flexDirection: "column",
                    overflow: "hidden",
                    boxShadow: "0 28px 70px rgba(0,0,0,0.95), 0 0 35px rgba(0,230,118,0.2)",
                    margin: "auto",
                }}
            >
                {/* Header */}
                <div
                    style={{
                        flexShrink: 0,
                        padding: "14px 18px",
                        borderBottom: "1px solid rgba(0, 230, 118, 0.25)",
                        background: "rgba(0, 0, 0, 0.5)",
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        flexWrap: "wrap",
                        gap: "10px",
                    }}
                >
                    <div style={{ display: "flex", alignItems: "center", gap: "10px", minWidth: 0, flex: "1 1 220px" }}>
                        <div
                            style={{
                                width: "42px",
                                height: "42px",
                                borderRadius: "10px",
                                background: "rgba(0, 230, 118, 0.12)",
                                border: "1px solid var(--accent-emerald)",
                                display: "flex",
                                alignItems: "center",
                                justifyContent: "center",
                                fontSize: "1.4rem",
                            }}
                        >
                            ⚖️
                        </div>
                        <div>
                            <h1
                                id="legal-gate-title"
                                style={{
                                    margin: 0,
                                    fontSize: "1.15rem",
                                    fontWeight: 900,
                                    color: "#FFFFFF",
                                    letterSpacing: "-0.3px",
                                }}
                            >
                                Contrato Digital Soberano & EULA
                            </h1>
                            <div
                                style={{
                                    fontSize: "0.72rem",
                                    color: "var(--accent-emerald)",
                                    fontFamily: "JetBrains Mono, monospace",
                                    fontWeight: 700,
                                    marginTop: "2px",
                                }}
                            >
                                RED v{CURRENT_LEGAL_VERSION} · Consentimiento Expreso Obligatorio
                            </div>
                        </div>
                    </div>

                    <div
                        style={{
                            padding: "4px 10px",
                            borderRadius: "6px",
                            background: "rgba(255, 23, 68, 0.12)",
                            border: "1px solid rgba(255, 23, 68, 0.4)",
                            color: "var(--accent-crimson)",
                            fontSize: "0.70rem",
                            fontFamily: "JetBrains Mono, monospace",
                            fontWeight: 800,
                            letterSpacing: "0.5px",
                        }}
                    >
                        ACCESO CONDICIONAL
                    </div>
                </div>

                {/* Subtitle Notice */}
                <div
                    style={{
                        flexShrink: 0,
                        padding: "10px 24px",
                        background: "rgba(255, 214, 0, 0.05)",
                        borderBottom: "1px solid rgba(255, 214, 0, 0.18)",
                        fontSize: "0.76rem",
                        color: "var(--accent-amber)",
                        display: "flex",
                        alignItems: "center",
                        gap: "8px",
                    }}
                >
                    <span>⚠️</span>
                    <span>
                        Para garantizar la seguridad jurídica de la red y el cumplimiento normativo internacional,
                        debe revisar y suscribir los descargos operativos antes de inicializar el sistema.
                    </span>
                </div>

                {/* Scrollable Terms Content */}
                <div
                    className="scroll-container"
                    style={{
                        flex: "1 1 0%",
                        minHeight: 0,
                        overflowY: "auto",
                        padding: "20px 24px",
                        display: "flex",
                        flexDirection: "column",
                        gap: "16px",
                        fontSize: "0.82rem",
                        lineHeight: 1.65,
                        color: "var(--text-secondary)",
                    }}
                >
                    {/* Cláusula 1 */}
                    <div style={{ background: "rgba(255,255,255,0.02)", padding: "14px", borderRadius: "10px", border: "1px solid rgba(255,255,255,0.06)" }}>
                        <h2 style={{ margin: "0 0 6px 0", fontSize: "0.92rem", color: "var(--accent-cyan)", fontWeight: 800 }}>
                            1. Provisión "Tal Cual" (AS-IS) y Licencia AGPL-3.0
                        </h2>
                        <p style={{ margin: 0 }}>
                            El software RED (Sovereign Tactical Mesh OS) y todos sus submódulos se entregan <strong>"TAL CUAL" ("AS IS")</strong>,
                            bajo licencia <strong>GNU Affero General Public License v3.0 (AGPL-3.0)</strong>, sin garantías de ningún tipo,
                            expresas o implícitas, incluyendo comerciabilidad o idoneidad para un fin específico. El autor, desarrolladores
                            y mantenedores no asumen responsabilidad civil, penal o económica por daños directos, indirectos, lucro cesante o
                            consecuencias derivadas de su uso, compilación o ejecución.
                        </p>
                    </div>

                    {/* Cláusula 2 */}
                    <div style={{ background: "rgba(255, 23, 68, 0.06)", padding: "14px", borderRadius: "10px", border: "1px solid rgba(255, 23, 68, 0.3)" }}>
                        <h2 style={{ margin: "0 0 6px 0", fontSize: "0.92rem", color: "var(--accent-crimson)", fontWeight: 800 }}>
                            2. No-Sustitución de Servicios Oficiales de Emergencia (911 / 112 / SAMU / INDECI)
                        </h2>
                        <p style={{ margin: 0 }}>
                            RED es una herramienta descentralizada de contingencia y resiliencia para comunicaciones fuera de línea (Off-Grid).
                            <strong>NO ES UN SERVICIO PÚBLICO REGULADO DE TELECOMUNICACIONES NI UN SISTEMA HOMOLOGADO DE BÚSQUEDA Y RESCATE (COSPAS-SARSAT / SOLAS).</strong>
                            Bajo ninguna circunstancia sustituye a los canales gubernamentales de auxilio (en Perú: Policía 105, Bomberos 116, SAMU 106, INDECI 115;
                            en el extranjero: 911 / 112). La entrega de paquetes en malla depende de la topografía, densidad de repetidores y enlace de radio;
                            no existe garantía matemática ni legal de recepción de paquetes de auxilio o balizas SOS.
                        </p>
                    </div>

                    {/* Cláusula 3 */}
                    <div style={{ background: "rgba(255,255,255,0.02)", padding: "14px", borderRadius: "10px", border: "1px solid rgba(255,255,255,0.06)" }}>
                        <h2 style={{ margin: "0 0 6px 0", fontSize: "0.92rem", color: "var(--accent-cyan)", fontWeight: 800 }}>
                            3. Operación del Espectro Radioeléctrico y Transceptores LoRa/ISM
                        </h2>
                        <p style={{ margin: 0 }}>
                            El usuario u operador de nodos de radiofrecuencia (LoRa Semtech SX1262/SX1276, ESP32, Bluetooth LE, Wi-Fi Direct) es el
                            <strong>único y exclusivo responsable</strong> de acatar la regulación del espectro en su territorio soberano
                            (MTC / PNAF en Perú, FCC Part 15 en EE.UU., ITU / CE RED en Europa). Esto incluye la selección estricta de la frecuencia
                            asignada a bandas ISM no licenciadas (433 MHz, 868 MHz, 915 MHz), límites de potencia de emisión efectiva (ERP/EIRP en dBm)
                            y porcentajes máximos de ciclo de trabajo (duty cycle).
                        </p>
                    </div>

                    {/* Cláusula 4 */}
                    <div style={{ background: "rgba(255,255,255,0.02)", padding: "14px", borderRadius: "10px", border: "1px solid rgba(255,255,255,0.06)" }}>
                        <h2 style={{ margin: "0 0 6px 0", fontSize: "0.92rem", color: "var(--accent-cyan)", fontWeight: 800 }}>
                            4. Descargo Clínico y Protocolo TCCC / MARCH Heurístico
                        </h2>
                        <p style={{ margin: 0 }}>
                            Los submódulos de triaje táctico (MARCH / PAWS), temporizadores de isquemia de torniquete y desaceleración vagal (Box Breathing)
                            constituyen <strong>algoritmos heurísticos de referencia educativa y simulación táctica</strong>.
                            <strong>NO CONSTITUYEN DISPOSITIVO MÉDICO NI ASESORAMIENTO CLÍNICO PROFESIONAL</strong> ni han sido evaluados por la FDA, EMA,
                            DIGEMID u organismos de salud. El operador asume total responsabilidad por cualquier intervención de primeros auxilios aplicada
                            en el terreno.
                        </p>
                    </div>

                    {/* Cláusula 5 */}
                    <div style={{ background: "rgba(255,255,255,0.02)", padding: "14px", borderRadius: "10px", border: "1px solid rgba(255,255,255,0.06)" }}>
                        <h2 style={{ margin: "0 0 6px 0", fontSize: "0.92rem", color: "var(--accent-cyan)", fontWeight: 800 }}>
                            5. Descargo Radiológico CBRN y Sensores Ópticos CMOS
                        </h2>
                        <p style={{ margin: 0 }}>
                            La detección de radiación ionizante mediante pixeles centelleantes del sensor CMOS de la cámara es una aproximación
                            fotónica experimental de contingencia. <strong>NO ES UN DOSÍMETRO CALIBRADO NI UN TUBO GEIGER-MÜLLER CERTIFICADO.</strong>
                            El usuario no debe ingresar a zonas con sospecha de peligro radiológico basándose en las lecturas de este software.
                        </p>
                    </div>

                    {/* Cláusula 6 */}
                    <div style={{ background: "rgba(255,255,255,0.02)", padding: "14px", borderRadius: "10px", border: "1px solid rgba(255,255,255,0.06)" }}>
                        <h2 style={{ margin: "0 0 6px 0", fontSize: "0.92rem", color: "var(--accent-cyan)", fontWeight: 800 }}>
                            6. Inmunidad de Mero Conducto (Mere Conduit) para Tráfico en Malla DTN
                        </h2>
                        <p style={{ margin: 0 }}>
                            Cada nodo RED opera de forma autónoma como repetidor de almacenamiento y reenvío (DTN Store-and-Forward) de paquetes cifrados
                            de extremo a extremo pertenecientes a terceros. Al amparo de la doctrina de <strong>Mero Conducto (*Mere Conduit*)</strong>
                            (DMCA 17 U.S.C. § 512(a), CDA 47 U.S.C. § 230, Directiva de Comercio Electrónico UE Art. 12 y Leyes de Servicios de la Sociedad
                            de la Información), los operadores de nodos no inician, no seleccionan, no modifican ni inspeccionan el contenido cifrado
                            en tránsito, quedando exentos de responsabilidad civil o penal por el tráfico en malla de terceros.
                        </p>
                    </div>

                    {/* Cláusula 7 */}
                    <div style={{ background: "rgba(255,255,255,0.02)", padding: "14px", borderRadius: "10px", border: "1px solid rgba(255,255,255,0.06)" }}>
                        <h2 style={{ margin: "0 0 6px 0", fontSize: "0.92rem", color: "var(--accent-cyan)", fontWeight: 800 }}>
                            7. Naturaleza No Financiera de Créditos y Vouchers P2P
                        </h2>
                        <p style={{ margin: 0 }}>
                            Los créditos RED, tokens de incentivo de retransmisión (Proof-of-Relay) y vales criptográficos fuera de línea (Offline Vouchers)
                            son unidades contables de trueque entre pares (P2P Barter). <strong>NO CONSTITUYEN MONEDA DE CURSO LEGAL, DEPÓSITOS BANCARIOS,
                            VALORES NEGOCIABLES NI DINERO ELECTRÓNICO REGULADO.</strong> El proyecto no opera ninguna pasarela de cambio ni custodia fondos fiduciarios.
                        </p>
                    </div>

                    {/* Cláusula 8 */}
                    <div style={{ background: "rgba(255,255,255,0.02)", padding: "14px", borderRadius: "10px", border: "1px solid rgba(255,255,255,0.06)" }}>
                        <h2 style={{ margin: "0 0 6px 0", fontSize: "0.92rem", color: "var(--accent-cyan)", fontWeight: 800 }}>
                            8. Protocolo de Coacción (Duress Wipe) y Cero Conocimiento
                        </h2>
                        <p style={{ margin: 0 }}>
                            RED opera bajo arquitectura <strong>Zero-Knowledge</strong>: no existen servidores centrales, telemetría ni puertas traseras.
                            El usuario es el único custodio de su semilla mnemónica y fragmentos Shamir. La activación voluntaria o accidental del
                            PIN de coacción (Duress Wipe) ejecuta una sobrescritura aleatoria destructiva e irreversible (DoD 5220.22-M Zeroize).
                            Es <strong>técnica y matemáticamente imposible recuperar claves o datos borrados</strong> tras este protocolo.
                        </p>
                    </div>

                    {/* Cláusula 9 */}
                    <div style={{ background: "rgba(255,255,255,0.02)", padding: "14px", borderRadius: "10px", border: "1px solid rgba(255,255,255,0.06)" }}>
                        <h2 style={{ margin: "0 0 6px 0", fontSize: "0.92rem", color: "var(--accent-cyan)", fontWeight: 800 }}>
                            9. Jurisdicción y Resolución de Controversias
                        </h2>
                        <p style={{ margin: 0 }}>
                            Este acuerdo se rige bajo los principios generales del derecho internacional de software de código abierto y, subsidiariamente,
                            por las leyes de la República del Perú. Cualquier discrepancia no resuelta de mutuo acuerdo será sometida a arbitraje de derecho
                            con renuncia expresa a cualquier otro fuero o acción judicial colectiva.
                        </p>
                    </div>

                    <div style={{ fontSize: "0.72rem", color: "var(--text-muted)", fontFamily: "JetBrains Mono, monospace" }}>
                        FINGERPRINT CANÓNICO SHA-256 DEL CONTRATO: {LEGAL_CONTRACT_SHA256}
                    </div>

                    {/* Affirmative Checkboxes Box dentro del scroll */}
                    <div
                        style={{
                            padding: "14px 16px",
                            background: "rgba(0, 230, 118, 0.05)",
                            border: "1px solid rgba(0, 230, 118, 0.3)",
                            borderRadius: "10px",
                            display: "flex",
                            flexDirection: "column",
                            gap: "10px",
                            marginTop: "8px",
                        }}
                    >
                        <label
                            style={{
                                display: "flex",
                                alignItems: "flex-start",
                                gap: "10px",
                                cursor: "pointer",
                                fontSize: "0.78rem",
                                color: ackTerms ? "#FFF" : "var(--text-secondary)",
                            }}
                        >
                            <input
                                type="checkbox"
                                checked={ackTerms}
                                onChange={(e) => {
                                    TacticalAudioEngine.playTap();
                                    setAckTerms(e.target.checked);
                                }}
                                style={{ marginTop: "2px", width: "16px", height: "16px", accentColor: "var(--accent-emerald)" }}
                            />
                            <span>
                                <strong>1. Términos & EULA AGPL-3.0:</strong> He leído, comprendo y acepto íntegramente las condiciones de la licencia libre AGPL-3.0, la cláusula AS-IS y la Política de Privacidad Zero-Data.
                            </span>
                        </label>

                        <label
                            style={{
                                display: "flex",
                                alignItems: "flex-start",
                                gap: "10px",
                                cursor: "pointer",
                                fontSize: "0.78rem",
                                color: ackEmergency ? "#FFF" : "var(--text-secondary)",
                            }}
                        >
                            <input
                                type="checkbox"
                                checked={ackEmergency}
                                onChange={(e) => {
                                    TacticalAudioEngine.playTap();
                                    setAckEmergency(e.target.checked);
                                }}
                                style={{ marginTop: "2px", width: "16px", height: "16px", accentColor: "var(--accent-emerald)" }}
                            />
                            <span>
                                <strong>2. Emergencia & Heurísticas Médicas/CBRN:</strong> Reconozco que RED NO sustituye al 911/112/SAMU y que los módulos TCCC de trauma y radiación son simulaciones heurísticas de contingencia no homologadas.
                            </span>
                        </label>

                        <label
                            style={{
                                display: "flex",
                                alignItems: "flex-start",
                                gap: "10px",
                                cursor: "pointer",
                                fontSize: "0.78rem",
                                color: ackRadio ? "#FFF" : "var(--text-secondary)",
                            }}
                        >
                            <input
                                type="checkbox"
                                checked={ackRadio}
                                onChange={(e) => {
                                    TacticalAudioEngine.playTap();
                                    setAckRadio(e.target.checked);
                                }}
                                style={{ marginTop: "2px", width: "16px", height: "16px", accentColor: "var(--accent-emerald)" }}
                            />
                            <span>
                                <strong>3. Espectro Radio & Mero Conducto:</strong> Asumo exclusiva responsabilidad por la frecuencia y potencia de transmisión LoRa/RF, y reconozco la inmunidad de mero conducto en el reenvío de paquetes en malla.
                            </span>
                        </label>

                        <label
                            style={{
                                display: "flex",
                                alignItems: "flex-start",
                                gap: "10px",
                                cursor: "pointer",
                                fontSize: "0.78rem",
                                color: ackCustody ? "#FFF" : "var(--text-secondary)",
                            }}
                        >
                            <input
                                type="checkbox"
                                checked={ackCustody}
                                onChange={(e) => {
                                    TacticalAudioEngine.playTap();
                                    setAckCustody(e.target.checked);
                                }}
                                style={{ marginTop: "2px", width: "16px", height: "16px", accentColor: "var(--accent-emerald)" }}
                            />
                            <span>
                                <strong>4. Soberanía & Vouchers P2P:</strong> Acepto la custodia exclusiva de mis claves, la irreversibilidad de la purga Zeroize y la naturaleza no bancaria/trueque de los créditos RED.
                            </span>
                        </label>
                    </div>
                </div>

                {/* Footer Actions */}
                <div
                    style={{
                        flexShrink: 0,
                        padding: "12px clamp(12px, 3vw, 20px)",
                        borderTop: "1px solid rgba(255,255,255,0.08)",
                        background: "rgba(0,0,0,0.85)",
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        flexWrap: "wrap",
                        gap: "12px",
                    }}
                >
                    <div style={{ display: "flex", gap: "14px", fontSize: "0.74rem" }}>
                        <a
                            href="https://darckrovert.github.io/RED/terms.html"
                            target="_blank"
                            rel="noopener noreferrer"
                            style={{ color: "var(--accent-cyan)", textDecoration: "underline" }}
                        >
                            🌐 Ver Términos Web
                        </a>
                        <a
                            href="https://darckrovert.github.io/RED/privacy.html"
                            target="_blank"
                            rel="noopener noreferrer"
                            style={{ color: "var(--accent-cyan)", textDecoration: "underline" }}
                        >
                            🌐 Ver Privacidad Web
                        </a>
                    </div>

                    <button
                        onClick={handleAccept}
                        disabled={!canSubmit || isSubmitting}
                        className={canSubmit ? "btn-tactical-primary" : "btn-tactical-disabled"}
                        style={{
                            padding: "12px clamp(16px, 4vw, 28px)",
                            fontSize: "clamp(0.76rem, 2.5vw, 0.85rem)",
                            fontWeight: 900,
                            letterSpacing: "0.5px",
                            cursor: canSubmit ? "pointer" : "not-allowed",
                            opacity: canSubmit ? 1 : 0.45,
                            border: canSubmit ? "1px solid var(--accent-emerald)" : "1px solid rgba(255,255,255,0.1)",
                            borderRadius: "10px",
                            background: canSubmit
                                ? "linear-gradient(135deg, #00E676 0%, #00B0FF 100%)"
                                : "rgba(255,255,255,0.05)",
                            color: canSubmit ? "#04060A" : "var(--text-muted)",
                            boxShadow: canSubmit ? "0 0 20px rgba(0, 230, 118, 0.4)" : "none",
                            transition: "all 0.2s ease",
                            maxWidth: "100%",
                            whiteSpace: "normal",
                            textAlign: "center",
                        }}
                    >
                        {isSubmitting ? "REGISTRANDO FIRMA..." : "FIRMAR DIGITALMENTE Y ENTRAR A RED OS →"}
                    </button>
                </div>
            </div>
        </div>
    );
};

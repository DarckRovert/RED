'use client';

import React, { useState, useMemo, useEffect } from "react";
import { useRedStore, ScreenView } from "../store/useRedStore";
import { toast } from "./Toast";
import { GlobalSearchModal } from "./GlobalSearchModal";
import StoriesBar from "./stories/StoriesBar";
import StoryCreator from "./stories/StoryCreator";
import StoryViewer from "./stories/StoryViewer";
import { RED_VERSION } from "../lib/version";
import { meshRouter } from "../lib/mesh/meshRouter";
import { globalShield } from "../lib/network/GlobalShieldEngine";
import { WebCompanionPairConfirmationModal } from "./WebCompanionPairConfirmationModal";
import { useTranslation } from "../lib/i18n/i18nEngine";
import { SidebarHeader, ChatFilterType } from "./sidebar/SidebarHeader";
import { ConversationList } from "./sidebar/ConversationList";
import { ContactList } from "./sidebar/ContactList";
import { NewChatModal } from "./chat/NewChatModal";
import { BackHandlerRegistry } from "../lib/navigation/BackHandlerRegistry";
import { TacIcon } from "./ui/TacIcon";
import { LegalComplianceModal } from "./legal/LegalComplianceModal";

interface TacticalHubItem {
    id: string;
    title: string;
    desc: string;
    icon: string;
    primaryAction: ScreenView;
    badge: string;
    badgeColor?: string;
    tools: Array<{ icon: string; label: string; action: ScreenView }>;
}

export default function Sidebar() {
    const { t } = useTranslation();
    const { 
        conversations: rawConvs, contacts: rawConts, groups: rawGrps, navigate,
        peerStories, addContact, pendingContactRequests: rawPending,
        preferences, updatePreferences, setActiveTab: setNavTab,
    } = useRedStore();

    const conversations = Array.isArray(rawConvs) ? rawConvs : [];
    const contacts = Array.isArray(rawConts) ? rawConts : [];
    const groups = Array.isArray(rawGrps) ? rawGrps : [];
    const pendingContactRequests = Array.isArray(rawPending) ? rawPending : [];
    const pendingCount = pendingContactRequests.length;

    const [shieldTelemetry, setShieldTelemetry] = useState(() => globalShield.getTelemetry());
    useEffect(() => {
        return globalShield.subscribe(setShieldTelemetry);
    }, []);

    const peerNameIndex = useMemo(() => {
        const map = new Map<string, string>();
        for (const g of groups) {
            if (g?.id) map.set(g.id.toLowerCase(), g.name || `Grupo ${g.id.substring(0, 6)}…`);
        }
        for (const c of contacts) {
            if (c?.identity_hash && c.display_name) {
                map.set(c.identity_hash.toLowerCase(), c.display_name);
                if (c.identity_hash.length >= 8) {
                    map.set(c.identity_hash.toLowerCase().substring(0, 8), c.display_name);
                }
            }
        }
        return map;
    }, [groups, contacts]);

    function resolvePeerName(peerHash: string): string {
        if (!peerHash) return "Contacto P2P";
        const clean = peerHash.toLowerCase();
        const cached = peerNameIndex.get(clean);
        if (cached) return cached;

        const canonical = (meshRouter.getCanonicalId(peerHash) || peerHash).toLowerCase();
        const canonCached = peerNameIndex.get(canonical) || peerNameIndex.get(canonical.substring(0, 8));
        if (canonCached) return canonCached;

        const meshPeer = meshRouter.getPeerByAnyId(peerHash) || (canonical ? meshRouter.getPeerByAnyId(canonical) : undefined);
        if (meshPeer?.name && !meshPeer.name.startsWith('RED-') && !meshPeer.name.startsWith('Operador ') && !meshPeer.name.startsWith('Dispositivo RED')) {
            return meshPeer.name;
        }
        return meshPeer?.name || `${peerHash.substring(0, 8)}…`;
    }

    const [activeTab, setActiveTab] = useState<"chats" | "contacts">("chats");
    const [chatFilter, setChatFilter] = useState<ChatFilterType>("all");
    const [searchQuery, setSearchQuery] = useState("");
    const [globalSearchOpen, setGlobalSearchOpen] = useState(false);
    const [addContactOpen, setAddContactOpen] = useState(false);
    const [newContactInput, setNewContactInput] = useState("");
    const [newContactAlias, setNewContactAlias] = useState("");
    const [isSubmittingContact, setIsSubmittingContact] = useState(false);
    const [menuOpen, setMenuOpen] = useState(false);
    const [webPairingCode, setWebPairingCode] = useState<string | null>(null);
    const [storyModal, setStoryModal] = useState<"creator" | { type: "contact"; hash: string } | { type: "live"; id: string } | null>(null);
    const [drawerSearch, setDrawerSearch] = useState("");
    const [isLegalModalOpen, setIsLegalModalOpen] = useState(false);

    const isFamiliar = (preferences?.uiMode ?? 'familiar') === 'familiar';

    React.useEffect(() => {
        const handler = () => setAddContactOpen(true);
        const pairHandler = (e: any) => {
            if (e?.detail && typeof e.detail === "string") {
                setWebPairingCode(e.detail);
            }
        };
        window.addEventListener("red:open_new_chat", handler);
        window.addEventListener("red:pair_web_companion" as any, pairHandler);
        return () => {
            window.removeEventListener("red:open_new_chat", handler);
            window.removeEventListener("red:pair_web_companion" as any, pairHandler);
        };
    }, []);

    // Register Back Interceptors for Sidebar Modals & Contacts View
    useEffect(() => {
        if (!addContactOpen) return;
        return BackHandlerRegistry.register(() => {
            setAddContactOpen(false);
            return true;
        });
    }, [addContactOpen]);

    useEffect(() => {
        if (!globalSearchOpen) return;
        return BackHandlerRegistry.register(() => {
            setGlobalSearchOpen(false);
            return true;
        });
    }, [globalSearchOpen]);

    useEffect(() => {
        if (!menuOpen) return;
        return BackHandlerRegistry.register(() => {
            setMenuOpen(false);
            return true;
        });
    }, [menuOpen]);

    useEffect(() => {
        if (!webPairingCode) return;
        return BackHandlerRegistry.register(() => {
            setWebPairingCode(null);
            return true;
        });
    }, [webPairingCode]);

    useEffect(() => {
        if (!storyModal) return;
        return BackHandlerRegistry.register(() => {
            setStoryModal(null);
            return true;
        });
    }, [storyModal]);

    useEffect(() => {
        if (activeTab !== "contacts") return;
        return BackHandlerRegistry.register(() => {
            setActiveTab("chats");
            return true;
        });
    }, [activeTab]);

    const unreadTotal = useMemo(() => {
        return conversations.reduce((acc: number, c: any) => acc + (c.unread_count || 0), 0);
    }, [conversations]);

    const filteredConvs = useMemo(() => {
        const seenCanonical = new Set<string>();
        const deduped: any[] = [];
        for (const c of conversations) {
            if (!c || (!c.peer && !c.id) || c.peer?.startsWith("00000000") || c.id?.startsWith("00000000") || c.peer === 'me' || c.peer === 'local') continue;
            const rawP = c.peer || c.id || '';
            const isGroup = Boolean(c.is_group) || rawP.startsWith('group_') || groups.some((g: any) => g.id === c.id || g.id === c.peer);
            const isChannel = Boolean(c.is_channel) || rawP.startsWith('chan_');

            let canonical = rawP;
            let dedupKey = rawP;

            if (isGroup || isChannel) {
                // Preservar ID exacto de escuadrones y canales sin truncamiento de prefijo
                dedupKey = (isGroup ? `grp_${c.id || c.peer}` : `chan_${c.id || c.peer}`).toLowerCase();
                if (seenCanonical.has(dedupKey)) continue;
                seenCanonical.add(dedupKey);
            } else {
                // Normalización canónica exclusiva para identidades P2P directas
                canonical = (meshRouter.getCanonicalId(rawP) || rawP).toLowerCase();
                const isHexIdentity = /^[0-9a-f]{16,64}$/i.test(canonical);
                const shortP = isHexIdentity ? canonical.slice(0, 16) : canonical;

                if (seenCanonical.has(canonical) || (isHexIdentity && seenCanonical.has(shortP))) continue;
                seenCanonical.add(canonical);
                if (isHexIdentity) seenCanonical.add(shortP);
            }

            if (resolvePeerName(c.peer || c.id || "").toLowerCase().includes(searchQuery.toLowerCase())) {
                deduped.push({
                    ...c,
                    id: isGroup || isChannel ? (c.id || rawP) : canonical,
                    peer: isGroup || isChannel ? (c.peer || rawP) : canonical,
                    is_group: isGroup,
                    is_channel: isChannel
                });
            }
        }

        let sorted = deduped.sort((a: any, b: any) => {
            const tsA = (typeof a.last_message === "object" && a.last_message?.timestamp) || (a as any).last_timestamp || 0;
            const tsB = (typeof b.last_message === "object" && b.last_message?.timestamp) || (b as any).last_timestamp || 0;
            const normA = tsA < 1e10 ? tsA : tsA / 1000;
            const normB = tsB < 1e10 ? tsB : tsB / 1000;
            return normB - normA;
        });

        if (chatFilter === "unread") {
            sorted = sorted.filter((c: any) => (c.unread_count || 0) > 0);
        } else if (chatFilter === "groups") {
            sorted = sorted.filter((c: any) => Boolean(c.is_group) || groups.some((g: any) => g.id === c.id || g.id === c.peer));
        } else if (chatFilter === "channels") {
            sorted = sorted.filter((c: any) => c.is_channel || c.id?.startsWith("chan_") || c.peer?.startsWith("chan_"));
        }

        return sorted;
    }, [conversations, searchQuery, groups, contacts, chatFilter]);

    const filteredContacts = useMemo(() => {
        const seen = new Set<string>();
        const deduped: any[] = [];
        for (const c of contacts) {
            if (!c || !c.identity_hash) continue;
            const canonical = meshRouter.getCanonicalId(c.identity_hash) || c.identity_hash.toLowerCase();
            if (seen.has(canonical)) continue;
            seen.add(canonical);
            if (
                (c.display_name || "").toLowerCase().includes(searchQuery.toLowerCase()) ||
                (c.identity_hash || "").toLowerCase().includes(searchQuery.toLowerCase()) ||
                canonical.toLowerCase().includes(searchQuery.toLowerCase())
            ) {
                deduped.push(c);
            }
        }
        return deduped;
    }, [contacts, searchQuery]);

    // 8 Hubs Tácticos Consolidados (Arquitectura Exhaustiva y Minimalista)
    const tacticalHubs: TacticalHubItem[] = useMemo(() => [
        {
            id: "comms",
            title: t('tactical_hubs.hub1_title'),
            desc: t('tactical_hubs.hub1_desc'),
            icon: "💬",
            primaryAction: "channels",
            badge: t('tactical_hubs.hub1_badge'),
            badgeColor: "#00E5FF",
            tools: [
                { icon: "📻", label: t('tactical_hubs.tool_channels'), action: "channels" },
                { icon: "👥", label: t('tactical_hubs.tool_groups'), action: "groups" },
                { icon: "🌍", label: t('tactical_hubs.tool_social_feed'), action: "socialFeed" },
                { icon: "🎨", label: t('tactical_hubs.tool_canvas'), action: "canvas" },
                { icon: "📺", label: t('tactical_hubs.tool_live_stream'), action: "liveStream" },
                { icon: "📢", label: t('tactical_hubs.tool_broadcast'), action: "broadcast" },
                { icon: "📻", label: t('tactical_hubs.tool_lora'), action: "loraTransceiver" },
            ]
        },
        {
            id: "radar",
            title: t('tactical_hubs.hub2_title'),
            desc: t('tactical_hubs.hub2_desc'),
            icon: "🧭",
            primaryAction: "radar",
            badge: t('tactical_hubs.hub2_badge'),
            badgeColor: "#00E676",
            tools: [
                { icon: "📡", label: t('tactical_hubs.tool_radar'), action: "radar" },
                { icon: "🗺️", label: t('tactical_hubs.tool_nodemap'), action: "nodemap" },
                { icon: "🧭", label: t('tactical_hubs.tool_offgrid_compass'), action: "offGridCompass" },
                { icon: "🎯", label: t('tactical_hubs.tool_p2p_compass'), action: "p2pCompass" },
                { icon: "✨", label: t('tactical_hubs.tool_celestial_pdr'), action: "celestialPdr" },
                { icon: "🦇", label: t('tactical_hubs.tool_sonar_seismic'), action: "sonarSeismic" },
                { icon: "🦊", label: t('tactical_hubs.tool_foxhunt'), action: "tacticalFoxhunt" },
                { icon: "👻", label: t('tactical_hubs.tool_ghost_gps') || "Ghost GPS Señuelo", action: "tacticalGhostGps" },
                { icon: "📳", label: t('tactical_hubs.tool_shake_pair'), action: "shakePair" },
                { icon: "🌊", label: t('tactical_hubs.tool_proximity_wave'), action: "proximityWave" },
                { icon: "📡", label: t('tactical_hubs.tool_nearby'), action: "nearby" },
            ]
        },
        {
            id: "voice",
            title: t('tactical_hubs.hub3_title'),
            desc: t('tactical_hubs.hub3_desc'),
            icon: "🎙️",
            primaryAction: "walkie",
            badge: t('tactical_hubs.hub3_badge'),
            badgeColor: "#FFB300",
            tools: [
                { icon: "🎙️", label: t('tactical_hubs.tool_walkie'), action: "walkie" },
                { icon: "📞", label: t('tactical_hubs.tool_call'), action: "call" },
                { icon: "🛡️", label: t('tactical_hubs.tool_rf_spectrum'), action: "rfSpectrum" },
                { icon: "🔊", label: t('tactical_hubs.tool_acoustic_warfare'), action: "acousticWarfare" },
            ]
        },
        {
            id: "ai",
            title: t('tactical_hubs.hub4_title'),
            desc: t('tactical_hubs.hub4_desc'),
            icon: "🧠",
            primaryAction: "aiCopilot",
            badge: t('tactical_hubs.hub4_badge'),
            badgeColor: "#00E5FF",
            tools: [
                { icon: "🤖", label: t('tactical_hubs.tool_copilot'), action: "aiCopilot" },
                { icon: "🧬", label: t('tactical_hubs.tool_connectome'), action: "maleCnsConnectome" },
                { icon: "🌌", label: t('tactical_modules.vivarium_title') || "Vivarium 3D", action: "vivarium" },
                { icon: "🪰", label: t('tactical_modules.habitat_title') || "Hábitat 3D", action: "habitat" },
                { icon: "👁️", label: t('tactical_hubs.tool_tactical_vision'), action: "tacticalVisionScan" },
                { icon: "⚡", label: t('tactical_hubs.tool_c4isr_drill'), action: "c4isrEmpDrill" },
                { icon: "🛡️", label: t('tactical_hubs.tool_guardian'), action: "guardian" },
            ]
        },
        {
            id: "vault",
            title: t('tactical_hubs.hub5_title'),
            desc: t('tactical_hubs.hub5_desc'),
            icon: "🪪",
            primaryAction: "idVault",
            badge: t('tactical_hubs.hub5_badge'),
            badgeColor: "#B388FF",
            tools: [
                { icon: "🪪", label: t('tactical_hubs.tool_id_vault'), action: "idVault" },
                { icon: "💳", label: t('tactical_hubs.tool_p2p_pay'), action: "p2pPay" },
                { icon: "⚖️", label: t('tactical_hubs.tool_sovereign_economy') || "Economía Soberana", action: "economyGuide" },
                { icon: "⚖️", label: t('tactical_hubs.tool_zk_barter'), action: "zkBarterSubsurface" },
                { icon: "⚡", label: t('tactical_hubs.tool_commercial_hub'), action: "commercialHub" },
                { icon: "🔐", label: t('tactical_hubs.tool_crypto'), action: "crypto" },
                { icon: "🦊", label: t('tactical_hubs.tool_web3_vault'), action: "web3Vault" },
                { icon: "⛓️", label: t('tactical_hubs.tool_explorer'), action: "explorer" },
                { icon: "🖼️", label: t('tactical_hubs.tool_stego_vault'), action: "stegoVault" },
                { icon: "📷", label: t('tactical_hubs.tool_airgap_stego'), action: "airGapStego" },
                { icon: "🔑", label: t('tactical_hubs.tool_shamir'), action: "shamirRecovery" },
                { icon: "💾", label: t('tactical_hubs.tool_backup'), action: "backup" },
                { icon: "💻", label: t('tactical_hubs.tool_web_companion'), action: "webCompanionLink" },
            ]
        },
        {
            id: "defense",
            title: t('tactical_hubs.hub6_title'),
            desc: t('tactical_hubs.hub6_desc'),
            icon: "🛡️",
            primaryAction: "globalShield",
            badge: `DEFCON ${shieldTelemetry.currentDefcon}`,
            badgeColor: shieldTelemetry.activeProfile?.color || (shieldTelemetry.currentDefcon === 1 ? 'var(--accent-crimson)' : shieldTelemetry.currentDefcon === 2 ? '#FF8008' : shieldTelemetry.currentDefcon === 3 ? '#FFB300' : shieldTelemetry.currentDefcon === 5 ? '#00E676' : '#00E5FF'),
            tools: [
                { icon: "🛡️", label: t('tactical_hubs.tool_sovereign_shield') || "Sovereign Shield", action: "sovereignShield" },
                { icon: "🛡️", label: t('tactical_hubs.tool_global_shield'), action: "globalShield" },
                { icon: "☢️", label: t('tactical_hubs.tool_cbrn'), action: "cbrnSatellite" },
                { icon: "⚡", label: t('tactical_hubs.tool_blackout'), action: "blackout" },
                { icon: "💀", label: t('tactical_hubs.tool_dms'), action: "dms" },
                { icon: "🛡️", label: t('tactical_hubs.tool_security_center'), action: "security" },
                { icon: "📑", label: t('tactical_hubs.tool_security_report'), action: "secReport" },
                { icon: "🧮", label: t('tactical_hubs.tool_decoy'), action: "calculator" },
                { icon: "🌐", label: t('tactical_hubs.tool_network'), action: "network" },
            ]
        },
        {
            id: "emergency",
            title: t('tactical_hubs.hub7_title'),
            desc: t('tactical_hubs.hub7_desc'),
            icon: "🚨",
            primaryAction: "vitalScan",
            badge: t('tactical_hubs.hub7_badge'),
            badgeColor: "#FF3355",
            tools: [
                { icon: "🫀", label: t('tactical_hubs.tool_vital_scan'), action: "vitalScan" },
                { icon: "🎯", label: t('tactical_hubs.tool_tccc'), action: "tcccBallistics" },
                { icon: "🚨", label: t('tactical_hubs.tool_sos_beacon'), action: "survivalBeacon" },
                { icon: "🟠", label: t('tactical_hubs.tool_amber'), action: "amber" },
                { icon: "🌤️", label: t('tactical_hubs.tool_weather'), action: "weather" },
                { icon: "💨", label: t('tactical_hubs.tool_atmospheric'), action: "atmosphericSafety" },
                { icon: "💧", label: t('tactical_hubs.tool_vital_resources'), action: "vitalResources" },
                { icon: "⚡", label: t('tactical_hubs.tool_extreme_survival'), action: "extremeSurvival" },
            ]
        },
        {
            id: "system",
            title: t('tactical_hubs.hub8_title'),
            desc: t('tactical_hubs.hub8_desc'),
            icon: "🏪",
            primaryAction: "appStore",
            badge: t('tactical_hubs.hub8_badge'),
            badgeColor: "#00E676",
            tools: [
                { icon: "🛒", label: t('tactical_hubs.tool_app_store'), action: "appStore" },
                { icon: "🌐", label: t('tactical_hubs.tool_hyper_browser'), action: "hyperBrowser" },
                { icon: "⚡", label: t('tactical_hubs.tool_cyber_tunnel') || "Túnel Zero-Rating", action: "cyberTunnel" },
                { icon: "⚡", label: t('tactical_hubs.tool_command_center') || "Centro de Mando C4ISR", action: "commandCenter" },
                { icon: "📊", label: t('tactical_hubs.tool_system_health'), action: "health" },
                { icon: "📋", label: t('tactical_hubs.tool_node_logs'), action: "nodeLogs" },
                { icon: "⚙️", label: t('tactical_hubs.tool_settings'), action: "settings" },
                { icon: "🚀", label: t('tactical_hubs.tool_updater'), action: "updater" },
                { icon: "🔋", label: t('tactical_hubs.tool_eco_mesh'), action: "ecoMesh" },
                { icon: "📶", label: t('tactical_hubs.tool_swarm_health'), action: "swarmHealthHUD" },
            ]
        },
    ], [t, shieldTelemetry]);

    const filteredHubs = useMemo(() => {
        if (!drawerSearch.trim()) return tacticalHubs;
        const q = drawerSearch.toLowerCase();
        return tacticalHubs.map(hub => {
            const matchesHub = hub.title.toLowerCase().includes(q) || hub.desc.toLowerCase().includes(q);
            const matchingTools = hub.tools.filter(t => t.label.toLowerCase().includes(q));
            if (matchesHub) return hub;
            if (matchingTools.length > 0) {
                return { ...hub, tools: matchingTools };
            }
            return null;
        }).filter(Boolean) as TacticalHubItem[];
    }, [drawerSearch]);

    const totalToolsCount = tacticalHubs.reduce((acc, h) => acc + h.tools.length, 0);

    return (
        <aside style={{ display: "flex", flexDirection: "column", height: "100%", width: "100%", background: isFamiliar ? "#111B21" : "var(--bg-void)", position: "relative", overflow: "hidden" }}>

            {/* Tactical Slide-Over Command Drawer: 8 Hubs Tácticos */}
            {menuOpen && (
                <div
                    style={{
                        position: "fixed", inset: 0, zIndex: 10000,
                        background: "rgba(2, 4, 12, 0.88)",
                        backdropFilter: "blur(25px)", WebkitBackdropFilter: "blur(25px)",
                        display: "flex", justifyContent: "flex-end",
                        animation: "fadeIn 0.2s ease"
                    }}
                    onClick={() => setMenuOpen(false)}
                >
                    <div
                        className="animate-enter"
                        style={{
                            width: "100%", maxWidth: "420px", height: "100%",
                            background: "linear-gradient(180deg, rgba(14, 18, 36, 0.98) 0%, rgba(6, 8, 20, 0.99) 100%)",
                            borderLeft: "1.5px solid rgba(0, 229, 255, 0.35)",
                            boxShadow: "-15px 0 50px rgba(0, 0, 0, 0.9), 0 0 30px rgba(0, 229, 255, 0.15)",
                            display: "flex", flexDirection: "column",
                            paddingTop: "var(--safe-top, 0px)",
                            paddingBottom: "var(--safe-bottom, 0px)",
                            overflow: "hidden"
                        }}
                        onClick={e => e.stopPropagation()}
                    >
                        {/* Drawer Header */}
                        <div style={{ padding: "16px 20px 14px 20px", borderBottom: "1px solid rgba(255, 255, 255, 0.1)", display: "flex", alignItems: "center", justifyContent: "space-between", flexShrink: 0 }}>
                            <div style={{ display: "flex", alignItems: "center", gap: "12px" }}>
                                <div style={{
                                    width: "40px", height: "40px", borderRadius: "12px",
                                    background: "rgba(0, 229, 255, 0.12)", border: "1px solid rgba(0, 229, 255, 0.3)",
                                    display: "flex", alignItems: "center", justifyContent: "center", fontSize: "1.3rem"
                                }}>
                                    🛡️
                                </div>
                                <div>
                                    <div style={{ fontSize: "0.95rem", fontWeight: 900, color: "#FFFFFF", letterSpacing: "0.6px", textTransform: "uppercase" }}>
                                        Centro de Comando Táctico
                                    </div>
                                    <div style={{ fontSize: "0.68rem", color: "var(--accent-cyan, #00E5FF)", fontFamily: "JetBrains Mono, monospace", fontWeight: 800 }}>
                                        8 HUBS CONSOLIDADOS · {totalToolsCount} MÓDULOS
                                    </div>
                                </div>
                            </div>
                            <button
                                onClick={() => setMenuOpen(false)}
                                style={{
                                    background: "rgba(255, 255, 255, 0.08)", border: "1px solid rgba(255, 255, 255, 0.15)", color: "#FFFFFF",
                                    width: "32px", height: "32px", borderRadius: "9px", cursor: "pointer",
                                    display: "flex", alignItems: "center", justifyContent: "center"
                                }}
                            >
                                <TacIcon name="x" size={16} />
                            </button>
                        </div>

                        {/* Drawer Search Filter */}
                        <div style={{ padding: "12px 18px 8px 18px", flexShrink: 0 }}>
                            <div style={{
                                display: "flex", alignItems: "center", gap: "10px",
                                background: "rgba(0, 0, 0, 0.5)", border: "1px solid rgba(0, 229, 255, 0.25)",
                                borderRadius: "12px", padding: "9px 14px"
                            }}>
                                <TacIcon name="search" size={16} color="#00E5FF" />
                                <input
                                    type="text"
                                    value={drawerSearch}
                                    onChange={e => setDrawerSearch(e.target.value)}
                                    placeholder="Buscar hub, protocolo o herramienta..."
                                    style={{
                                        flex: 1, background: "transparent", border: "none", outline: "none",
                                        color: "#FFFFFF", fontSize: "0.82rem", fontFamily: "JetBrains Mono, monospace"
                                    }}
                                />
                                {drawerSearch && (
                                    <button onClick={() => setDrawerSearch("")} style={{ background: "none", border: "none", color: "var(--text-muted)", cursor: "pointer", display: "flex", alignItems: "center" }}>
                                        <TacIcon name="x" size={12} color="var(--text-muted)" />
                                    </button>
                                )}
                            </div>
                        </div>

                        {/* Quick Action Highlights */}
                        <div style={{ padding: "0 18px 10px 18px", display: "grid", gridTemplateColumns: "1fr 1fr", gap: "8px", flexShrink: 0 }}>
                            <button
                                onClick={() => { setMenuOpen(false); navigate("updater"); }}
                                style={{
                                    padding: "10px 8px", display: "flex", flexDirection: "column", alignItems: "center", gap: "3px",
                                    background: "linear-gradient(135deg, rgba(0, 229, 255, 0.18) 0%, rgba(0, 150, 255, 0.08) 100%)",
                                    border: "1px solid rgba(0, 229, 255, 0.45)", borderRadius: "12px", textAlign: "center",
                                    cursor: "pointer", transition: "all 0.15s ease", boxShadow: "0 0 12px rgba(0, 229, 255, 0.15)"
                                }}
                            >
                                <span style={{ fontSize: "1.3rem" }}>🚀</span>
                                <span style={{ fontSize: "0.76rem", fontWeight: 900, color: "var(--accent-cyan, #00E5FF)" }}>{t('tactical_modules.updater_title') || 'Actualizador OTA'}</span>
                                <span style={{ fontSize: "0.60rem", color: "var(--text-muted)", fontFamily: "JetBrains Mono, monospace" }}>{t('tactical_modules.updater_badge') || 'P2P OTA'}</span>
                            </button>
                            <button
                                onClick={() => { setMenuOpen(false); setNavTab("settings"); }}
                                style={{
                                    padding: "10px 8px", display: "flex", flexDirection: "column", alignItems: "center", gap: "3px",
                                    background: "rgba(255, 255, 255, 0.06)",
                                    border: "1px solid rgba(255, 255, 255, 0.15)", borderRadius: "12px", textAlign: "center",
                                    cursor: "pointer", transition: "all 0.15s ease"
                                }}
                            >
                                <span style={{ fontSize: "1.3rem" }}>⚙️</span>
                                <span style={{ fontSize: "0.76rem", fontWeight: 900, color: "#FFFFFF" }}>{t('tactical_modules.settings_title') || t('sidebar.settings') || 'Ajustes'}</span>
                                <span style={{ fontSize: "0.60rem", color: "var(--text-muted)", fontFamily: "JetBrains Mono, monospace" }}>{t('tactical_modules.settings_badge') || 'CONFIG'}</span>
                            </button>
                            <button
                                onClick={() => { setMenuOpen(false); navigate("appStore"); }}
                                style={{
                                    padding: "10px 8px", display: "flex", flexDirection: "column", alignItems: "center", gap: "3px",
                                    background: "linear-gradient(135deg, rgba(0, 230, 118, 0.16) 0%, rgba(0, 229, 255, 0.08) 100%)",
                                    border: "1px solid rgba(0, 230, 118, 0.4)", borderRadius: "12px", textAlign: "center",
                                    cursor: "pointer", transition: "all 0.15s ease"
                                }}
                            >
                                <span style={{ fontSize: "1.3rem" }}>🛒</span>
                                <span style={{ fontSize: "0.76rem", fontWeight: 900, color: "var(--accent-emerald, #00E676)" }}>{t('tactical_modules.appStore_title') || 'App Store'}</span>
                                <span style={{ fontSize: "0.60rem", color: "var(--text-muted)", fontFamily: "JetBrains Mono, monospace" }}>{t('tactical_modules.appStore_badge') || 'MINI-APPS'}</span>
                            </button>
                            <button
                                onClick={() => { setMenuOpen(false); navigate("hyperBrowser"); }}
                                style={{
                                    padding: "10px 8px", display: "flex", flexDirection: "column", alignItems: "center", gap: "3px",
                                    background: "linear-gradient(135deg, rgba(0, 229, 255, 0.12) 0%, rgba(138, 43, 226, 0.08) 100%)",
                                    border: "1px solid rgba(0, 229, 255, 0.35)", borderRadius: "12px", textAlign: "center",
                                    cursor: "pointer", transition: "all 0.15s ease"
                                }}
                            >
                                <span style={{ fontSize: "1.3rem" }}>🌐</span>
                                <span style={{ fontSize: "0.76rem", fontWeight: 900, color: "var(--accent-cyan, #00E5FF)" }}>{t('tactical_modules.hyperBrowser_title') || 'Hyper-Browser'}</span>
                                <span style={{ fontSize: "0.60rem", color: "var(--text-muted)", fontFamily: "JetBrains Mono, monospace" }}>{t('tactical_modules.hyperBrowser_badge') || 'PROXY P2P'}</span>
                            </button>
                        </div>

                        {/* Operational Mode Quick Selector */}
                        <div style={{ padding: "0 18px 12px 18px", display: "flex", flexDirection: "column", gap: "6px", flexShrink: 0 }}>
                            <div style={{ fontSize: "0.68rem", color: "var(--text-secondary)", fontFamily: "JetBrains Mono, monospace", fontWeight: 800, textTransform: "uppercase" }}>
                                {t('common.operational_profile') || 'PERFIL OPERACIONAL MIL-STD'}
                            </div>
                            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(85px, 1fr))", gap: "5px" }}>
                                {[
                                    { id: 'stealth', icon: '🕶️', label: t('common.mode_stealth') || 'Sigilo' },
                                    { id: 'scotopic_red', icon: '🔴', label: t('settings.mode_red_light') || 'Luz Roja' },
                                    { id: 'solar', icon: '☀️', label: t('settings.mode_solar') || 'Solar' },
                                    { id: 'survival', icon: '⚡', label: t('settings.mode_blackout') || 'Apagón' },
                                    { id: 'offgrid', icon: '🛒', label: t('settings.mode_offgrid') || 'Off-Grid' }
                                ].map(m => {
                                    const isSel = (preferences.operationalMode || 'stealth') === m.id;
                                    return (
                                        <button
                                            key={m.id}
                                            type="button"
                                            onClick={() => updatePreferences({ operationalMode: m.id as any })}
                                            style={{
                                                padding: "7px 4px",
                                                borderRadius: "8px",
                                                border: isSel ? "1.5px solid var(--accent-cyan, #00E5FF)" : "1px solid rgba(255, 255, 255, 0.08)",
                                                background: isSel ? "rgba(0, 229, 255, 0.2)" : "rgba(255, 255, 255, 0.03)",
                                                color: isSel ? "#FFFFFF" : "var(--text-secondary)",
                                                fontSize: "0.68rem",
                                                fontWeight: 800,
                                                display: "flex",
                                                alignItems: "center",
                                                justifyContent: "center",
                                                gap: "4px",
                                                cursor: "pointer",
                                                fontFamily: "JetBrains Mono, monospace",
                                                boxShadow: isSel ? "0 0 10px rgba(0, 229, 255, 0.25)" : "none"
                                            }}
                                        >
                                            <span>{m.icon}</span>
                                            <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{m.label}</span>
                                        </button>
                                    );
                                })}
                            </div>
                        </div>

                        {/* 8 Tactical Hubs Scrollable List */}
                        <div className="scroll-container" style={{ flex: 1, minHeight: 0, overflowY: "auto", WebkitOverflowScrolling: "touch", padding: "8px 18px 36px 18px", display: "flex", flexDirection: "column", gap: "12px" }}>
                            {filteredHubs.map(hub => (
                                <div
                                    key={hub.id}
                                    style={{
                                        background: "linear-gradient(135deg, rgba(20, 26, 50, 0.8) 0%, rgba(10, 14, 30, 0.9) 100%)",
                                        border: "1px solid rgba(255, 255, 255, 0.1)",
                                        borderRadius: "14px",
                                        padding: "14px",
                                        display: "flex", flexDirection: "column", gap: "10px",
                                        boxShadow: "0 4px 15px rgba(0, 0, 0, 0.5)"
                                    }}
                                >
                                    <div
                                        onClick={() => { setMenuOpen(false); navigate(hub.primaryAction); }}
                                        style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", cursor: "pointer" }}
                                    >
                                        <div style={{ display: "flex", alignItems: "center", gap: "10px", minWidth: 0, flex: 1, marginRight: "8px" }}>
                                            <span style={{ fontSize: "1.4rem", flexShrink: 0 }}>{hub.icon}</span>
                                            <div style={{ minWidth: 0, flex: 1 }}>
                                                <div style={{ fontSize: "0.86rem", fontWeight: 900, color: "#FFFFFF", letterSpacing: "0.2px", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{hub.title}</div>
                                                <div style={{ fontSize: "0.68rem", color: "var(--text-secondary)", marginTop: "2px", lineHeight: 1.3 }}>{hub.desc}</div>
                                            </div>
                                        </div>
                                        <span style={{
                                            fontSize: "0.6rem", fontWeight: 900, padding: "2px 6px", borderRadius: "6px",
                                            background: `${hub.badgeColor || '#00E5FF'}20`,
                                            color: hub.badgeColor || '#00E5FF',
                                            border: `1px solid ${hub.badgeColor || '#00E5FF'}50`,
                                            flexShrink: 0,
                                            fontFamily: "JetBrains Mono, monospace"
                                        }}>
                                            {hub.badge}
                                        </span>
                                    </div>

                                    {/* Tool Chips */}
                                    <div style={{ display: "flex", flexWrap: "wrap", gap: "6px", paddingTop: "8px", borderTop: "1px solid rgba(255, 255, 255, 0.06)" }}>
                                        {hub.tools.map(tool => (
                                            <button
                                                key={tool.action}
                                                onClick={() => { setMenuOpen(false); navigate(tool.action); }}
                                                style={{
                                                    padding: "5px 9px", fontSize: "0.72rem", fontWeight: 700,
                                                    background: "rgba(255, 255, 255, 0.04)",
                                                    border: "1px solid rgba(255, 255, 255, 0.1)",
                                                    borderRadius: "8px", display: "flex", alignItems: "center", gap: "5px",
                                                    color: "#FFFFFF", cursor: "pointer", transition: "all 0.15s ease",
                                                    maxWidth: "100%"
                                                }}
                                            >
                                                <span style={{ flexShrink: 0 }}>{tool.icon}</span>
                                                <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{tool.label}</span>
                                            </button>
                                        ))}
                                    </div>
                                </div>
                            ))}
                        </div>

                        {/* Drawer Footer */}
                        <div style={{ padding: "12px 18px", borderTop: "1px solid rgba(255, 255, 255, 0.1)", background: "rgba(8, 10, 20, 0.95)", flexShrink: 0, display: "flex", flexDirection: "column", gap: "8px" }}>
                            <button
                                onClick={() => {
                                    setMenuOpen(false);
                                    setIsLegalModalOpen(true);
                                }}
                                style={{
                                    width: "100%", padding: "9px", borderRadius: "10px",
                                    background: "rgba(0, 230, 118, 0.08)", border: "1px solid rgba(0, 230, 118, 0.25)",
                                    color: "var(--accent-emerald, #00E676)", fontSize: "0.75rem", fontWeight: 800,
                                    cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", gap: "6px"
                                }}
                            >
                                <span style={{ fontSize: "0.85rem" }}>⚖️</span> Marco Legal, Privacidad & Licencia
                            </button>

                            <button
                                onClick={() => {
                                    setMenuOpen(false);
                                    if (typeof window !== "undefined") {
                                        window.dispatchEvent(new CustomEvent("red:open_landing"));
                                    }
                                }}
                                style={{
                                    width: "100%", padding: "9px", borderRadius: "10px",
                                    background: "rgba(0, 240, 255, 0.08)", border: "1px solid rgba(0, 240, 255, 0.25)",
                                    color: "var(--accent-cyan, #00E5FF)", fontSize: "0.75rem", fontWeight: 800,
                                    cursor: "pointer", display: "flex", alignItems: "center", justifyContent: "center", gap: "6px"
                                }}
                            >
                                <TacIcon name="globe" size={14} color="var(--accent-cyan, #00E5FF)" /> Portal Web Oficial & Descargas
                            </button>

                            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "0 4px" }}>
                                <span style={{ fontSize: "0.68rem", color: "var(--text-muted)", fontFamily: "JetBrains Mono, monospace" }}>v{RED_VERSION}</span>
                                <span style={{ fontSize: "0.65rem", color: "var(--accent-cyan, #00E5FF)", fontFamily: "JetBrains Mono, monospace", fontWeight: 800 }}>● SOVEREIGN MESH OS</span>
                            </div>
                        </div>
                    </div>
                </div>
            )}

            <SidebarHeader
                activeTab={activeTab}
                setActiveTab={setActiveTab}
                searchQuery={searchQuery}
                setSearchQuery={setSearchQuery}
                setStoryModal={setStoryModal}
                setAddContactOpen={setAddContactOpen}
                setGlobalSearchOpen={setGlobalSearchOpen}
                menuOpen={menuOpen}
                setMenuOpen={setMenuOpen}
                totalModules={8}
                filteredConvsCount={filteredConvs.length}
                filteredContactsCount={filteredContacts.length}
                pendingCount={pendingCount}
                chatFilter={chatFilter}
                setChatFilter={setChatFilter}
                unreadTotal={unreadTotal}
            />

            {/* Stories Bar (24h Ephemeral & Live Video Streams) */}
            <StoriesBar
                onMyStory={() => setStoryModal("creator")}
                onContactStory={hash => setStoryModal({ type: "contact", hash })}
                onLiveStream={id => setStoryModal({ type: "live", id })}
            />

            {/* Main Scrollable Content */}
            <div className="scroll-container" style={{ flex: 1, minHeight: 0, overflowY: "auto", WebkitOverflowScrolling: "touch", padding: isFamiliar ? "0px" : "8px 12px 28px 12px", display: "flex", flexDirection: "column", gap: isFamiliar ? "0px" : "6px" }}>
                {activeTab === "chats" ? (
                    <ConversationList
                        filteredConvs={filteredConvs}
                        resolvePeerName={resolvePeerName}
                    />
                ) : (
                    <ContactList
                        filteredContacts={filteredContacts}
                        pendingContactRequests={pendingContactRequests}
                        pendingCount={pendingCount}
                        setActiveTab={setActiveTab}
                        setAddContactOpen={setAddContactOpen}
                    />
                )}
            </div>

            {/* ── WhatsApp-Style Floating Action Button (New Chat / Add Contact) ── */}
            {!(activeTab === "chats" && filteredConvs.length === 0) && (
                <button
                    onClick={() => setAddContactOpen(true)}
                    style={{
                        position: "absolute",
                        bottom: "calc(18px + env(safe-area-inset-bottom, 0px))",
                        right: "18px",
                        width: "54px",
                        height: "54px",
                        borderRadius: isFamiliar ? "50%" : "16px",
                        background: isFamiliar ? "#00A884" : "linear-gradient(135deg, #00E676 0%, #00B368 100%)",
                        color: "#FFFFFF",
                        border: "none",
                        boxShadow: isFamiliar ? "0 4px 14px rgba(0, 0, 0, 0.4)" : "0 8px 24px rgba(0, 230, 118, 0.45), 0 0 12px rgba(0, 230, 118, 0.3)",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        cursor: "pointer",
                        zIndex: 30,
                        transition: "all 0.2s ease"
                    }}
                    onMouseEnter={e => {
                        if (isFamiliar) e.currentTarget.style.background = "#02906f";
                    }}
                    onMouseLeave={e => {
                        if (isFamiliar) e.currentTarget.style.background = "#00A884";
                    }}
                    title="Nuevo Chat / Agregar Contacto"
                >
                    <TacIcon name="chats" size={24} color="#FFFFFF" />
                </button>
            )}


            {/* Modal para Nuevo Chat / Contactos (Estilo WhatsApp) */}
            <NewChatModal isOpen={addContactOpen} onClose={() => setAddContactOpen(false)} />

            {/* Global Search Modal */}
            {globalSearchOpen && <GlobalSearchModal onClose={() => setGlobalSearchOpen(false)} />}

            {/* Modal de Confirmación de Vinculación Web Companion */}
            {webPairingCode && (
                <WebCompanionPairConfirmationModal
                    qrData={webPairingCode}
                    onClose={() => setWebPairingCode(null)}
                />
            )}

            {/* Story Modals */}
            {storyModal === "creator" && <StoryCreator onClose={() => setStoryModal(null)} />}
            {typeof storyModal === "object" && storyModal?.type === "contact" && (
                <StoryViewer
                    stories={peerStories?.[storyModal.hash] ?? []}
                    senderName={resolvePeerName(storyModal.hash)}
                    senderHash={storyModal.hash}
                    onClose={() => setStoryModal(null)}
                />
            )}

            {/* Modal de Marco Legal, Privacidad y Licencia */}
            <LegalComplianceModal
                isOpen={isLegalModalOpen}
                onClose={() => setIsLegalModalOpen(false)}
            />
        </aside>
    );
}

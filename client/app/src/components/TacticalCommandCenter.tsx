"use client";

import React, { useState, useMemo, useEffect } from 'react';
import { useRedStore, ScreenView } from '../store/useRedStore';
import { useTranslation } from '../lib/i18n/i18nEngine';
import { globalShield } from '../lib/network/GlobalShieldEngine';
import { MonetizationEngine } from '../lib/network/MonetizationEngine';
import { meshSosBeacon } from '../lib/emergency/MeshSosBeaconEngine';
import { rfSigintWatchdog, SigintTelemetry } from '../lib/sensors/RfSigintWatchdogEngine';
import { dynamicBearerGovernor, SwarmHealthTelemetry } from '../lib/mesh/DynamicBearerGovernor';
import { dtnStorage } from '../lib/mesh/dtnStorage';
import { SwarmHealthHUD } from './SwarmHealthHUD';
import { MaleCnsConnectomeHUD } from './MaleCnsConnectomeHUD';
import { GlobalSearchModal } from './GlobalSearchModal';
import { toast } from './Toast';
import { BackHandlerRegistry } from '../lib/navigation/BackHandlerRegistry';
import { TacticalAudioEngine } from '../lib/audio/TacticalAudioEngine';
import TacIcon, { TacIconName } from './ui/TacIcon';

const TAC_ICON_NAMES = new Set<string>([
    "chats", "status", "calls", "tools", "settings", "search",
    "shield", "lock", "qr", "radio", "compass", "wallet",
    "hazard", "satellite", "beacon", "terminal", "arrow-left",
    "check", "x", "plus", "trash", "refresh", "alert-triangle",
    "info", "copy", "download", "upload", "share", "power",
    "cpu", "hard-drive", "users", "user", "volume", "volume-x",
    "mic", "mic-off", "camera", "camera-off", "map-pin", "navigation",
    "crosshair", "sliders", "help-circle", "external-link", "layers",
    "zap", "database", "image", "clipboard", "chevron-left", "chevron-right",
    "chevron-up", "chevron-down", "sun", "moon", "play", "pause",
    "activity", "more-vertical", "eye", "clock", "smile", "paperclip",
    "send", "document", "phone", "wifi", "bluetooth", "ghost",
    "battery", "battery-charging"
]);

type CommandDomain = 'favs' | 'comms' | 'nav' | 'survival' | 'security' | 'economy';

interface ModuleCardItem {
    id: string;
    action: ScreenView;
    icon: string;
    title: string;
    subtitle: string;
    badge?: string;
    badgeColor?: string;
    accentGlow?: string;
}

export const TacticalCommandCenter: React.FC = () => {
    const { t } = useTranslation();
    const { navigate, identity, nodeOnline, currentScreen, goBack } = useRedStore();
    const [activeDomain, setActiveDomain] = useState<CommandDomain>('favs');
    const [searchQuery, setSearchQuery] = useState('');
    const [isSearchOpen, setIsSearchOpen] = useState(false);
    const [activeSosCount, setActiveSosCount] = useState<number>(0);
    const [sigintTelemetry, setSigintTelemetry] = useState<SigintTelemetry>(() => rfSigintWatchdog.getTelemetry());
    const [swarmTelemetry, setSwarmTelemetry] = useState<SwarmHealthTelemetry>(() => dynamicBearerGovernor.getTelemetry());
    const [shieldTelemetry, setShieldTelemetry] = useState(() => globalShield.getTelemetry());
    const [dtnPacketCount, setDtnPacketCount] = useState<number>(() => dtnStorage.count);
    const [showSwarmHUD, setShowSwarmHUD] = useState<boolean>(false);
    const [showConnectomeHUD, setShowConnectomeHUD] = useState<boolean>(false);

    // ── Intercepción Jerárquica LIFO de navegación Atrás ───────────────────
    useEffect(() => {
        const unregister = BackHandlerRegistry.register(() => {
            if (isSearchOpen) {
                TacticalAudioEngine.playTap();
                setIsSearchOpen(false);
                return true;
            }
            if (showConnectomeHUD) {
                TacticalAudioEngine.playTap();
                setShowConnectomeHUD(false);
                return true;
            }
            if (showSwarmHUD) {
                TacticalAudioEngine.playTap();
                setShowSwarmHUD(false);
                return true;
            }
            if (searchQuery.trim()) {
                TacticalAudioEngine.playTap();
                setSearchQuery('');
                return true;
            }
            // Si hay otra pantalla activa en el workspace (ej. en tablet o subpantalla mobile),
            // no consumir el botón atrás para filtros internos; permitir que el workspace navegue
            if (currentScreen !== 'sidebar' && currentScreen !== 'commandCenter') {
                return false;
            }
            if (activeDomain !== 'favs') {
                TacticalAudioEngine.playTap();
                setActiveDomain('favs');
                return true;
            }
            if (currentScreen === 'commandCenter') {
                TacticalAudioEngine.playTap();
                goBack();
                return true;
            }
            return false;
        });
        return unregister;
    }, [isSearchOpen, showSwarmHUD, showConnectomeHUD, searchQuery, activeDomain, currentScreen, goBack]);

    useEffect(() => {
        const unsub = globalShield.subscribe(setShieldTelemetry);
        const dtnTimer = setInterval(() => {
            setDtnPacketCount(dtnStorage.count);
        }, 2000);
        return () => {
            unsub();
            clearInterval(dtnTimer);
        };
    }, []);

    useEffect(() => {
        const updateSos = () => setActiveSosCount(meshSosBeacon.getActiveDistressCount());
        updateSos();
        const unsub = meshSosBeacon.subscribe(updateSos);
        return unsub;
    }, []);

    useEffect(() => {
        rfSigintWatchdog.startScanning();
        const unsub = rfSigintWatchdog.subscribe(setSigintTelemetry);
        return () => {
            unsub();
            rfSigintWatchdog.stopScanning();
        };
    }, []);

    useEffect(() => {
        const unsub = dynamicBearerGovernor.subscribe(setSwarmTelemetry);
        return unsub;
    }, []);

    const [favoriteModules, setFavoriteModules] = useState<string[]>(() => {
        if (typeof window !== "undefined") {
            try {
                const saved = localStorage.getItem("red_fav_modules");
                if (saved) return JSON.parse(saved);
            } catch {}
        }
        return ["appStore", "channels", "walkie", "offGridCompass", "vitalScan", "nearby", "idVault", "aiCopilot"];
    });

    const toggleFavorite = (e: React.MouseEvent, modId: string) => {
        e.stopPropagation();
        const isFav = favoriteModules.includes(modId);
        if (isFav) {
            TacticalAudioEngine.playTap();
        } else {
            TacticalAudioEngine.playRogerBeep();
        }
        const next = isFav
            ? favoriteModules.filter(id => id !== modId)
            : [...favoriteModules, modId];
        setFavoriteModules(next);
        try {
            localStorage.setItem("red_fav_modules", JSON.stringify(next));
        } catch {}
        toast.info(isFav ? "Módulo quitado de favoritos" : "⭐ Módulo fijado en favoritos");
    };

    const modulesByDomain: Record<Exclude<CommandDomain, 'favs'>, ModuleCardItem[]> = useMemo(() => ({
        comms: [
            {
                id: 'channels',
                action: 'channels',
                icon: 'radio',
                title: t('tactical_modules.channels_title'),
                subtitle: t('tactical_modules.channels_sub'),
                badge: t('tactical_modules.channels_badge'),
                badgeColor: '#00E5FF',
                accentGlow: 'rgba(0, 229, 255, 0.2)'
            },
            {
                id: 'walkie',
                action: 'walkie',
                icon: '🎙️',
                title: t('tactical_modules.walkie_title'),
                subtitle: t('tactical_modules.walkie_sub'),
                badge: t('tactical_modules.walkie_badge'),
                badgeColor: '#00E676',
                accentGlow: 'rgba(0, 230, 118, 0.2)'
            },
            {
                id: 'call',
                action: 'call',
                icon: 'phone',
                title: t('tactical_modules.call_title'),
                subtitle: t('tactical_modules.call_sub'),
                badge: t('tactical_modules.call_badge'),
                badgeColor: '#00E5FF',
                accentGlow: 'rgba(0, 229, 255, 0.2)'
            },
            {
                id: 'groups',
                action: 'groups',
                icon: 'users',
                title: t('tactical_modules.groups_title'),
                subtitle: t('tactical_modules.groups_sub'),
                badge: t('tactical_modules.groups_badge'),
                badgeColor: '#00E5FF',
                accentGlow: 'rgba(0, 229, 255, 0.2)'
            },
            {
                id: 'socialFeed',
                action: 'socialFeed',
                icon: '🌍',
                title: t('tactical_modules.socialFeed_title'),
                subtitle: t('tactical_modules.socialFeed_sub'),
                badge: t('tactical_modules.socialFeed_badge'),
                badgeColor: '#B388FF',
                accentGlow: 'rgba(179, 136, 255, 0.2)'
            },
            {
                id: 'liveStream',
                action: 'liveStream',
                icon: '📺',
                title: t('tactical_modules.liveStream_title'),
                subtitle: t('tactical_modules.liveStream_sub'),
                badge: t('tactical_modules.liveStream_badge'),
                badgeColor: '#FF3355',
                accentGlow: 'rgba(255, 51, 85, 0.2)'
            },
            {
                id: 'canvas',
                action: 'canvas',
                icon: '🎨',
                title: t('tactical_modules.canvas_title'),
                subtitle: t('tactical_modules.canvas_sub'),
                badge: t('tactical_modules.canvas_badge'),
                badgeColor: '#00E5FF',
                accentGlow: 'rgba(0, 229, 255, 0.2)'
            },
            {
                id: 'dtnStorage',
                action: 'network',
                icon: '📦',
                title: t('tactical_modules.dtnStorage_title'),
                subtitle: t('tactical_modules.dtnStorage_sub'),
                badge: `${dtnPacketCount} EN COLA`,
                badgeColor: dtnPacketCount > 0 ? '#FFB300' : '#00E676',
                accentGlow: dtnPacketCount > 0 ? 'rgba(255, 179, 0, 0.2)' : 'rgba(0, 230, 118, 0.2)'
            },
            {
                id: 'broadcast',
                action: 'broadcast',
                icon: 'volume',
                title: t('tactical_modules.broadcast_title'),
                subtitle: t('tactical_modules.broadcast_sub'),
                badge: t('tactical_modules.broadcast_badge'),
                badgeColor: '#FF3355',
                accentGlow: 'rgba(255, 51, 85, 0.2)'
            },
            {
                id: 'loraTransceiver',
                action: 'loraTransceiver',
                icon: 'radio',
                title: t('tactical_modules.loraTransceiver_title'),
                subtitle: t('tactical_modules.loraTransceiver_sub'),
                badge: t('tactical_modules.loraTransceiver_badge'),
                badgeColor: '#FFB300',
                accentGlow: 'rgba(255, 179, 0, 0.2)'
            },
            {
                id: 'acousticWarfare',
                action: 'acousticWarfare',
                icon: 'volume',
                title: t('tactical_modules.acousticWarfare_title'),
                subtitle: t('tactical_modules.acousticWarfare_sub'),
                badge: t('tactical_modules.acousticWarfare_badge'),
                badgeColor: '#00E676',
                accentGlow: 'rgba(0, 230, 118, 0.2)'
            },
            {
                id: 'cyberTunnel',
                action: 'cyberTunnel',
                icon: 'zap',
                title: t('tactical_modules.cyberTunnel_title'),
                subtitle: t('tactical_modules.cyberTunnel_sub'),
                badge: t('tactical_modules.cyberTunnel_badge'),
                badgeColor: '#00E5FF',
                accentGlow: 'rgba(0, 229, 255, 0.25)'
            }
        ],
        nav: [
            {
                id: 'maleCnsConnectome',
                action: 'maleCnsConnectome',
                icon: 'cpu',
                title: 'Conectoma 3D MaleCNS',
                subtitle: 'Topología bio-neuromórfica de Drosophila: Central Complex, Mushroom Body y Giant Fiber.',
                badge: '3D WEBGL',
                badgeColor: '#00E5FF',
                accentGlow: 'rgba(0, 229, 255, 0.25)'
            },
            {
                id: 'vivarium',
                action: 'vivarium',
                icon: '🌌',
                title: t('tactical_modules.vivarium_title'),
                subtitle: t('tactical_modules.vivarium_sub'),
                badge: t('tactical_modules.vivarium_badge'),
                badgeColor: '#00E5FF',
                accentGlow: 'rgba(0, 229, 255, 0.3)'
            },
            {
                id: 'habitat',
                action: 'habitat',
                icon: '🪰',
                title: t('tactical_modules.habitat_title') || 'Hábitat Biocibernético 3D',
                subtitle: t('tactical_modules.habitat_sub') || 'Difusión Fick, Visión Omatidial LC4 y Ecosistema Multi-Cerebro',
                badge: t('tactical_modules.habitat_badge') || 'IN-SILICO',
                badgeColor: '#00FF88',
                accentGlow: 'rgba(0, 255, 136, 0.3)'
            },
            {
                id: 'radar',
                action: 'radar',
                icon: '📡',
                title: t('tactical_modules.radar_title'),
                subtitle: t('tactical_modules.radar_sub'),
                badge: t('tactical_modules.radar_badge'),
                badgeColor: '#00E676',
                accentGlow: 'rgba(0, 230, 118, 0.2)'
            },
            {
                id: 'nearby',
                action: 'nearby',
                icon: '📡',
                title: t('tactical_modules.nearby_title'),
                subtitle: t('tactical_modules.nearby_sub'),
                badge: t('tactical_modules.nearby_badge'),
                badgeColor: '#00E5FF',
                accentGlow: 'rgba(0, 229, 255, 0.2)'
            },
            {
                id: 'nodemap',
                action: 'nodemap',
                icon: 'compass',
                title: t('tactical_modules.nodemap_title'),
                subtitle: t('tactical_modules.nodemap_sub'),
                badge: t('tactical_modules.nodemap_badge'),
                badgeColor: '#00E676',
                accentGlow: 'rgba(0, 230, 118, 0.2)'
            },
            {
                id: 'offGridCompass',
                action: 'offGridCompass',
                icon: '🧭',
                title: t('tactical_modules.offGridCompass_title'),
                subtitle: t('tactical_modules.offGridCompass_sub'),
                badge: t('tactical_modules.offGridCompass_badge'),
                badgeColor: '#FFB300',
                accentGlow: 'rgba(255, 179, 0, 0.2)'
            },
            {
                id: 'p2pCompass',
                action: 'p2pCompass',
                icon: '🎯',
                title: t('tactical_modules.p2pCompass_title'),
                subtitle: t('tactical_modules.p2pCompass_sub'),
                badge: t('tactical_modules.p2pCompass_badge'),
                badgeColor: '#00E5FF',
                accentGlow: 'rgba(0, 229, 255, 0.2)'
            },
            {
                id: 'celestialPdr',
                action: 'celestialPdr',
                icon: '✨',
                title: t('tactical_modules.celestialPdr_title'),
                subtitle: t('tactical_modules.celestialPdr_sub'),
                badge: t('tactical_modules.celestialPdr_badge'),
                badgeColor: '#B388FF',
                accentGlow: 'rgba(179, 136, 255, 0.2)'
            },
            {
                id: 'sonarSeismic',
                action: 'sonarSeismic',
                icon: '🦇',
                title: t('tactical_modules.sonarSeismic_title'),
                subtitle: t('tactical_modules.sonarSeismic_sub'),
                badge: t('tactical_modules.sonarSeismic_badge'),
                badgeColor: '#00E676',
                accentGlow: 'rgba(0, 230, 118, 0.2)'
            },
            {
                id: 'tacticalFoxhunt',
                action: 'tacticalFoxhunt',
                icon: '🦊',
                title: t('tactical_modules.tacticalFoxhunt_title'),
                subtitle: t('tactical_modules.tacticalFoxhunt_sub'),
                badge: t('tactical_modules.tacticalFoxhunt_badge'),
                badgeColor: '#FFB300',
                accentGlow: 'rgba(255, 179, 0, 0.2)'
            },
            {
                id: 'shakePair',
                action: 'shakePair',
                icon: '📳',
                title: t('tactical_modules.shakePair_title'),
                subtitle: t('tactical_modules.shakePair_sub'),
                badge: t('tactical_modules.shakePair_badge'),
                badgeColor: '#B388FF',
                accentGlow: 'rgba(179, 136, 255, 0.2)'
            },
            {
                id: 'proximityWave',
                action: 'proximityWave',
                icon: '🌊',
                title: t('tactical_modules.proximityWave_title'),
                subtitle: t('tactical_modules.proximityWave_sub'),
                badge: t('tactical_modules.proximityWave_badge'),
                badgeColor: '#00E676',
                accentGlow: 'rgba(0, 230, 118, 0.2)'
            },
            {
                id: 'rfSpectrum',
                action: 'rfSpectrum',
                icon: '🛡️',
                title: t('tactical_modules.rfSpectrum_title'),
                subtitle: t('tactical_modules.rfSpectrum_sub'),
                badge: t('tactical_modules.rfSpectrum_badge'),
                badgeColor: '#FFB300',
                accentGlow: 'rgba(255, 179, 0, 0.2)'
            },
            {
                id: 'tacticalGhostGps',
                action: 'tacticalGhostGps',
                icon: 'ghost',
                title: t('tactical_modules.ghostGps_title'),
                subtitle: t('tactical_modules.ghostGps_sub'),
                badge: t('tactical_modules.ghostGps_badge'),
                badgeColor: '#B388FF',
                accentGlow: 'rgba(179, 136, 255, 0.25)'
            }
        ],
        survival: [
            {
                id: 'extremeSurvival',
                action: 'extremeSurvival',
                icon: '⚡',
                title: t('tactical_modules.extremeSurvival_title'),
                subtitle: t('tactical_modules.extremeSurvival_sub'),
                badge: t('tactical_modules.extremeSurvival_badge'),
                badgeColor: '#FF1E40',
                accentGlow: 'rgba(255, 30, 64, 0.35)'
            },
            {
                id: 'vitalScan',
                action: 'vitalScan',
                icon: '🫀',
                title: t('tactical_modules.vitalScan_title'),
                subtitle: t('tactical_modules.vitalScan_sub'),
                badge: t('tactical_modules.vitalScan_badge'),
                badgeColor: '#FF3355',
                accentGlow: 'rgba(255, 51, 85, 0.25)'
            },
            {
                id: 'tcccBallistics',
                action: 'tcccBallistics',
                icon: '🎯',
                title: t('tactical_modules.tcccBallistics_title'),
                subtitle: t('tactical_modules.tcccBallistics_sub'),
                badge: t('tactical_modules.tcccBallistics_badge'),
                badgeColor: '#FF3355',
                accentGlow: 'rgba(255, 51, 85, 0.25)'
            },
            {
                id: 'survivalBeacon',
                action: 'survivalBeacon',
                icon: '🚨',
                title: t('tactical_modules.survivalBeacon_title'),
                subtitle: t('tactical_modules.survivalBeacon_sub'),
                badge: t('tactical_modules.survivalBeacon_badge'),
                badgeColor: '#FF3355',
                accentGlow: 'rgba(255, 51, 85, 0.25)'
            },
            {
                id: 'weather',
                action: 'weather',
                icon: '🌤️',
                title: t('tactical_modules.weather_title'),
                subtitle: t('tactical_modules.weather_sub'),
                badge: t('tactical_modules.weather_badge'),
                badgeColor: '#00E5FF',
                accentGlow: 'rgba(0, 229, 255, 0.2)'
            },
            {
                id: 'atmosphericSafety',
                action: 'atmosphericSafety',
                icon: '💨',
                title: t('tactical_modules.atmosphericSafety_title'),
                subtitle: t('tactical_modules.atmosphericSafety_sub'),
                badge: t('tactical_modules.atmosphericSafety_badge'),
                badgeColor: '#00E5FF',
                accentGlow: 'rgba(0, 229, 255, 0.2)'
            },
            {
                id: 'vitalResources',
                action: 'vitalResources',
                icon: '💧',
                title: t('tactical_modules.vitalResources_title'),
                subtitle: t('tactical_modules.vitalResources_sub'),
                badge: t('tactical_modules.vitalResources_badge'),
                badgeColor: '#00E676',
                accentGlow: 'rgba(0, 230, 118, 0.2)'
            },
            {
                id: 'cbrnSatellite',
                action: 'cbrnSatellite',
                icon: '☢️',
                title: t('tactical_modules.cbrnSatellite_title'),
                subtitle: t('tactical_modules.cbrnSatellite_sub'),
                badge: t('tactical_modules.cbrnSatellite_badge'),
                badgeColor: '#FF9100',
                accentGlow: 'rgba(255, 145, 0, 0.25)'
            },
            {
                id: 'amber',
                action: 'amber',
                icon: '🟠',
                title: t('tactical_modules.amber_title'),
                subtitle: t('tactical_modules.amber_sub'),
                badge: t('tactical_modules.amber_badge'),
                badgeColor: '#FF9100',
                accentGlow: 'rgba(255, 145, 0, 0.2)'
            },
            {
                id: 'zkBarterSubsurface',
                action: 'zkBarterSubsurface',
                icon: '⚖️',
                title: t('tactical_modules.zkBarterSubsurface_title'),
                subtitle: t('tactical_modules.zkBarterSubsurface_sub'),
                badge: t('tactical_modules.zkBarterSubsurface_badge'),
                badgeColor: '#00E676',
                accentGlow: 'rgba(0, 230, 118, 0.2)'
            }
        ],
        security: [
            {
                id: 'idVault',
                action: 'idVault',
                icon: '🪪',
                title: t('tactical_modules.idVault_title'),
                subtitle: t('tactical_modules.idVault_sub'),
                badge: t('tactical_modules.idVault_badge'),
                badgeColor: '#00E5FF',
                accentGlow: 'rgba(0, 229, 255, 0.2)'
            },
            {
                id: 'crypto',
                action: 'crypto',
                icon: '🔐',
                title: t('tactical_modules.crypto_title'),
                subtitle: t('tactical_modules.crypto_sub'),
                badge: t('tactical_modules.crypto_badge'),
                badgeColor: '#B388FF',
                accentGlow: 'rgba(179, 136, 255, 0.2)'
            },
            {
                id: 'globalShield',
                action: 'globalShield',
                icon: '🛡️',
                title: t('tactical_modules.globalShield_title'),
                subtitle: t('tactical_modules.globalShield_sub'),
                badge: `DEFCON ${shieldTelemetry.currentDefcon}`,
                badgeColor: shieldTelemetry.activeProfile?.color || (shieldTelemetry.currentDefcon === 1 ? 'var(--accent-crimson)' : shieldTelemetry.currentDefcon === 2 ? '#FF8008' : shieldTelemetry.currentDefcon === 3 ? '#FFB300' : shieldTelemetry.currentDefcon === 5 ? '#00E676' : '#00E5FF'),
                accentGlow: shieldTelemetry.currentDefcon === 1 ? 'rgba(255, 51, 85, 0.2)' : shieldTelemetry.currentDefcon === 2 ? 'rgba(255, 128, 8, 0.2)' : shieldTelemetry.currentDefcon === 5 ? 'rgba(0, 230, 118, 0.2)' : 'rgba(0, 229, 255, 0.2)'
            },
            {
                id: 'c4isrEmpDrill',
                action: 'c4isrEmpDrill',
                icon: '⚡',
                title: t('tactical_modules.c4isrEmpDrill_title'),
                subtitle: t('tactical_modules.c4isrEmpDrill_sub'),
                badge: t('tactical_modules.c4isrEmpDrill_badge'),
                badgeColor: '#FFB300',
                accentGlow: 'rgba(255, 179, 0, 0.2)'
            },
            {
                id: 'tacticalVisionScan',
                action: 'tacticalVisionScan',
                icon: '👁️',
                title: t('tactical_modules.tacticalVisionScan_title'),
                subtitle: t('tactical_modules.tacticalVisionScan_sub'),
                badge: t('tactical_modules.tacticalVisionScan_badge'),
                badgeColor: '#00E5FF',
                accentGlow: 'rgba(0, 229, 255, 0.2)'
            },
            {
                id: 'airGapStego',
                action: 'airGapStego',
                icon: '📷',
                title: t('tactical_modules.airGapStego_title'),
                subtitle: t('tactical_modules.airGapStego_sub'),
                badge: t('tactical_modules.airGapStego_badge'),
                badgeColor: '#00E676',
                accentGlow: 'rgba(0, 230, 118, 0.2)'
            },
            {
                id: 'stegoVault',
                action: 'stegoVault',
                icon: '🖼️',
                title: t('tactical_modules.stegoVault_title'),
                subtitle: t('tactical_modules.stegoVault_sub'),
                badge: t('tactical_modules.stegoVault_badge'),
                badgeColor: '#B388FF',
                accentGlow: 'rgba(179, 136, 255, 0.2)'
            },
            {
                id: 'shamirRecovery',
                action: 'shamirRecovery',
                icon: '🔑',
                title: t('tactical_modules.shamirRecovery_title'),
                subtitle: t('tactical_modules.shamirRecovery_sub'),
                badge: t('tactical_modules.shamirRecovery_badge'),
                badgeColor: '#B388FF',
                accentGlow: 'rgba(179, 136, 255, 0.2)'
            },
            {
                id: 'blackout',
                action: 'blackout',
                icon: '⚡',
                title: t('tactical_modules.blackout_title'),
                subtitle: t('tactical_modules.blackout_sub'),
                badge: t('tactical_modules.blackout_badge'),
                badgeColor: '#FFB300',
                accentGlow: 'rgba(255, 179, 0, 0.2)'
            },
            {
                id: 'dms',
                action: 'dms',
                icon: '💀',
                title: t('tactical_modules.dms_title'),
                subtitle: t('tactical_modules.dms_sub'),
                badge: t('tactical_modules.dms_badge'),
                badgeColor: '#FF3355',
                accentGlow: 'rgba(255, 51, 85, 0.2)'
            },
            {
                id: 'calculator',
                action: 'calculator',
                icon: '🧮',
                title: t('tactical_modules.calculator_title'),
                subtitle: t('tactical_modules.calculator_sub'),
                badge: t('tactical_modules.calculator_badge'),
                badgeColor: '#00E676',
                accentGlow: 'rgba(0, 230, 118, 0.2)'
            },
            {
                id: 'guardian',
                action: 'guardian',
                icon: '🛡️',
                title: t('tactical_modules.guardian_title'),
                subtitle: t('tactical_modules.guardian_sub'),
                badge: t('tactical_modules.guardian_badge'),
                badgeColor: '#00E5FF',
                accentGlow: 'rgba(0, 229, 255, 0.2)'
            },
            {
                id: 'security',
                action: 'security',
                icon: '🛡️',
                title: t('tactical_modules.security_title'),
                subtitle: t('tactical_modules.security_sub'),
                badge: t('tactical_modules.security_badge'),
                badgeColor: '#00E5FF',
                accentGlow: 'rgba(0, 229, 255, 0.2)'
            },
            {
                id: 'secReport',
                action: 'secReport',
                icon: '📑',
                title: t('tactical_modules.secReport_title'),
                subtitle: t('tactical_modules.secReport_sub'),
                badge: t('tactical_modules.secReport_badge'),
                badgeColor: '#00E676',
                accentGlow: 'rgba(0, 230, 118, 0.2)'
            },
            {
                id: 'backup',
                action: 'backup',
                icon: '💾',
                title: t('tactical_modules.backup_title'),
                subtitle: t('tactical_modules.backup_sub'),
                badge: t('tactical_modules.backup_badge'),
                badgeColor: '#B388FF',
                accentGlow: 'rgba(179, 136, 255, 0.2)'
            },
            {
                id: 'network',
                action: 'network',
                icon: '🌐',
                title: t('tactical_modules.network_title'),
                subtitle: t('tactical_modules.network_sub'),
                badge: t('tactical_modules.network_badge'),
                badgeColor: '#00E5FF',
                accentGlow: 'rgba(0, 229, 255, 0.2)'
            },
            {
                id: 'sovereignShield',
                action: 'sovereignShield',
                icon: 'shield',
                title: t('tactical_modules.sovereignShield_title'),
                subtitle: t('tactical_modules.sovereignShield_sub'),
                badge: t('tactical_modules.sovereignShield_badge'),
                badgeColor: '#00E676',
                accentGlow: 'rgba(0, 230, 118, 0.25)'
            }
        ],
        economy: [
            {
                id: 'commercialHub',
                action: 'commercialHub',
                icon: '⚡',
                title: t('tactical_modules.commercialHub_title'),
                subtitle: t('tactical_modules.commercialHub_sub'),
                badge: t('tactical_modules.commercialHub_badge'),
                badgeColor: '#00E676',
                accentGlow: 'rgba(0, 230, 118, 0.2)'
            },
            {
                id: 'p2pPay',
                action: 'p2pPay',
                icon: '💳',
                title: t('tactical_modules.p2pPay_title'),
                subtitle: t('tactical_modules.p2pPay_sub'),
                badge: t('tactical_modules.p2pPay_badge'),
                badgeColor: '#00E5FF',
                accentGlow: 'rgba(0, 229, 255, 0.2)'
            },
            {
                id: 'web3Vault',
                action: 'web3Vault',
                icon: '🦊',
                title: t('tactical_modules.web3Vault_title'),
                subtitle: t('tactical_modules.web3Vault_sub'),
                badge: t('tactical_modules.web3Vault_badge'),
                badgeColor: '#FFB300',
                accentGlow: 'rgba(255, 179, 0, 0.2)'
            },
            {
                id: 'explorer',
                action: 'explorer',
                icon: '⛓️',
                title: t('tactical_modules.explorer_title'),
                subtitle: t('tactical_modules.explorer_sub'),
                badge: t('tactical_modules.explorer_badge'),
                badgeColor: '#00E5FF',
                accentGlow: 'rgba(0, 229, 255, 0.2)'
            },
            {
                id: 'aiCopilot',
                action: 'aiCopilot',
                icon: '🧠',
                title: t('tactical_modules.aiCopilot_title'),
                subtitle: t('tactical_modules.aiCopilot_sub'),
                badge: t('tactical_modules.aiCopilot_badge'),
                badgeColor: '#00E5FF',
                accentGlow: 'rgba(0, 229, 255, 0.2)'
            },
            {
                id: 'appStore',
                action: 'appStore',
                icon: '🏪',
                title: t('tactical_modules.appStore_title'),
                subtitle: t('tactical_modules.appStore_sub'),
                badge: t('tactical_modules.appStore_badge'),
                badgeColor: '#B388FF',
                accentGlow: 'rgba(179, 136, 255, 0.2)'
            },
            {
                id: 'hyperBrowser',
                action: 'hyperBrowser',
                icon: '🌐',
                title: t('tactical_modules.hyperBrowser_title'),
                subtitle: t('tactical_modules.hyperBrowser_sub'),
                badge: t('tactical_modules.hyperBrowser_badge'),
                badgeColor: '#00E5FF',
                accentGlow: 'rgba(0, 229, 255, 0.2)'
            },
            {
                id: 'health',
                action: 'health',
                icon: '📊',
                title: t('tactical_modules.health_title'),
                subtitle: t('tactical_modules.health_sub'),
                badge: t('tactical_modules.health_badge'),
                badgeColor: '#00E676',
                accentGlow: 'rgba(0, 230, 118, 0.2)'
            },
            {
                id: 'nodeLogs',
                action: 'nodeLogs',
                icon: '📋',
                title: t('tactical_modules.nodeLogs_title'),
                subtitle: t('tactical_modules.nodeLogs_sub'),
                badge: t('tactical_modules.nodeLogs_badge'),
                badgeColor: '#00E5FF',
                accentGlow: 'rgba(0, 229, 255, 0.2)'
            },
            {
                id: 'webCompanionLink',
                action: 'webCompanionLink',
                icon: '💻',
                title: t('tactical_modules.webCompanionLink_title'),
                subtitle: t('tactical_modules.webCompanionLink_sub'),
                badge: t('tactical_modules.webCompanionLink_badge'),
                badgeColor: '#00E676',
                accentGlow: 'rgba(0, 230, 118, 0.2)'
            },
            {
                id: 'ecoMesh',
                action: 'ecoMesh',
                icon: 'battery',
                title: t('tactical_modules.ecoMesh_title'),
                subtitle: t('tactical_modules.ecoMesh_sub'),
                badge: t('tactical_modules.ecoMesh_badge'),
                badgeColor: '#00E676',
                accentGlow: 'rgba(0, 230, 118, 0.2)'
            },
            {
                id: 'swarmHealthHUD',
                action: 'swarmHealthHUD',
                icon: 'wifi',
                title: t('tactical_modules.swarmHealthHUD_title'),
                subtitle: t('tactical_modules.swarmHealthHUD_sub'),
                badge: t('tactical_modules.swarmHealthHUD_badge'),
                badgeColor: '#00E5FF',
                accentGlow: 'rgba(0, 229, 255, 0.2)'
            },
            {
                id: 'settings',
                action: 'settings',
                icon: 'settings',
                title: t('tactical_modules.settings_title'),
                subtitle: t('tactical_modules.settings_sub'),
                badge: t('tactical_modules.settings_badge'),
                badgeColor: '#94A3B8',
                accentGlow: 'rgba(148, 163, 184, 0.2)'
            },
            {
                id: 'updater',
                action: 'updater',
                icon: '🚀',
                title: t('tactical_modules.updater_title'),
                subtitle: t('tactical_modules.updater_sub'),
                badge: t('tactical_modules.updater_badge'),
                badgeColor: '#00E5FF',
                accentGlow: 'rgba(0, 229, 255, 0.2)'
            }
        ]
    }), [t]);

    const allFlatModules: ModuleCardItem[] = useMemo(() => {
        return Object.values(modulesByDomain).flat();
    }, [modulesByDomain]);

    const displayedModules = useMemo(() => {
        if (searchQuery.trim()) {
            const q = searchQuery.toLowerCase();
            return allFlatModules.filter(m =>
                m.title.toLowerCase().includes(q) ||
                m.subtitle.toLowerCase().includes(q) ||
                (m.badge && m.badge.toLowerCase().includes(q))
            );
        }

        if (activeDomain === 'favs') {
            return allFlatModules.filter(m => favoriteModules.includes(m.id));
        }

        return modulesByDomain[activeDomain] || [];
    }, [activeDomain, searchQuery, favoriteModules, allFlatModules, modulesByDomain]);

    const domainCategories: { id: CommandDomain; label: string; icon: TacIconName; count: number }[] = [
        { id: 'favs', label: t('tactical_modules.domain_favs') || 'Favoritos', icon: 'zap', count: favoriteModules.length },
        { id: 'comms', label: t('tactical_modules.domain_comms') || 'Comunicaciones', icon: 'radio', count: modulesByDomain.comms.length },
        { id: 'nav', label: t('tactical_modules.domain_nav') || 'Navegación & Sensores', icon: 'compass', count: modulesByDomain.nav.length },
        { id: 'survival', label: t('tactical_modules.domain_survival') || 'Supervivencia & Salud', icon: 'hazard', count: modulesByDomain.survival.length },
        { id: 'security', label: t('tactical_modules.domain_security') || 'Seguridad & Bóvedas', icon: 'shield', count: modulesByDomain.security.length },
        { id: 'economy', label: t('tactical_modules.domain_economy') || 'Economía & Sistema', icon: 'wallet', count: modulesByDomain.economy.length },
    ];

    return (
        <div style={{
            display: 'flex', flexDirection: 'column', height: '100%', width: '100%',
            background: 'linear-gradient(180deg, #050814 0%, #03050B 100%)',
            color: '#FFFFFF', fontFamily: 'JetBrains Mono, monospace', overflow: 'hidden'
        }}>
            {/* Header Táctico C4ISR */}
            <div style={{
                padding: 'calc(8px + var(--safe-top, 0px)) 16px 10px 16px',
                background: 'linear-gradient(180deg, rgba(14, 18, 38, 0.98) 0%, rgba(6, 8, 20, 0.99) 100%)',
                borderBottom: '1.5px solid rgba(0, 229, 255, 0.3)',
                boxShadow: '0 4px 25px rgba(0, 0, 0, 0.8)',
                display: 'flex', flexDirection: 'column', gap: '10px',
                flexShrink: 0, zIndex: 10
            }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px', minWidth: 0, flex: '1 1 auto' }}>
                        {currentScreen === 'commandCenter' && (
                            <button
                                onClick={() => { TacticalAudioEngine.playTap(); goBack(); }}
                                className="btn-icon"
                                style={{ width: '36px', height: '36px', color: '#00E5FF', flexShrink: 0 }}
                                title="Volver"
                            >
                                <TacIcon name="arrow-left" size={18} color="#00E5FF" />
                            </button>
                        )}
                        <div style={{
                            width: '36px', height: '36px', borderRadius: '10px', flexShrink: 0,
                            background: 'rgba(0, 229, 255, 0.15)', border: '1px solid rgba(0, 229, 255, 0.4)',
                            display: 'flex', alignItems: 'center', justifyContent: 'center',
                            boxShadow: '0 0 15px rgba(0, 229, 255, 0.2)'
                        }}>
                            <TacIcon name="tools" size={18} color="#00E5FF" />
                        </div>
                        <div style={{ minWidth: 0, overflow: 'hidden' }}>
                            <h1 style={{ margin: 0, fontSize: 'clamp(0.86rem, 3.6vw, 1.05rem)', fontWeight: 900, letterSpacing: '0.4px', color: '#FFFFFF', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                CENTRO DE COMANDO C4ISR
                            </h1>
                            <p style={{ margin: 0, fontSize: '0.66rem', color: 'var(--accent-cyan, #00E5FF)', fontWeight: 800, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                SOVEREIGN MESH OPERATIONAL MATRIX
                            </p>
                        </div>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexShrink: 0 }}>
                        <button
                            onClick={() => { TacticalAudioEngine.playTap(); setIsSearchOpen(true); }}
                            style={{
                                padding: '6px 12px', borderRadius: '10px',
                                background: 'rgba(0, 229, 255, 0.12)', border: '1px solid rgba(0, 229, 255, 0.35)',
                                color: 'var(--accent-cyan, #00E5FF)', fontSize: '0.75rem', fontWeight: 900,
                                cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '6px'
                            }}
                        >
                            <TacIcon name="search" size={14} color="currentColor" /> <span className="hidden sm:inline">BUSCAR</span>
                        </button>

                        <button
                            onClick={() => { TacticalAudioEngine.playTap(); setShowSwarmHUD(true); }}
                            style={{
                                padding: '6px 12px', borderRadius: '10px',
                                background: 'rgba(0, 230, 118, 0.12)', border: '1px solid rgba(0, 230, 118, 0.35)',
                                color: 'var(--accent-emerald, #00E676)', fontSize: '0.75rem', fontWeight: 900,
                                cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '6px'
                            }}
                        >
                            <TacIcon name="globe" size={14} color="currentColor" /> <span className="hidden sm:inline">ENJAMBRE</span>
                        </button>

                        <button
                            onClick={() => { TacticalAudioEngine.playTap(); setShowConnectomeHUD(true); }}
                            style={{
                                padding: '6px 12px', borderRadius: '10px',
                                background: 'rgba(0, 229, 255, 0.15)', border: '1px solid rgba(0, 229, 255, 0.4)',
                                color: 'var(--accent-cyan, #00E5FF)', fontSize: '0.75rem', fontWeight: 900,
                                cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '6px',
                                boxShadow: '0 0 12px rgba(0, 229, 255, 0.25)'
                            }}
                            title="Conectoma 3D MaleCNS v1.0"
                        >
                            <TacIcon name="cpu" size={14} color="currentColor" /> <span className="hidden sm:inline">CONECTOMA</span>
                        </button>
                    </div>
                </div>

                {/* Telemetry HUD Bar */}
                <div style={{
                    display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(125px, 1fr))', gap: '6px',
                    background: 'rgba(0, 0, 0, 0.5)', padding: '8px', borderRadius: '12px',
                    border: '1px solid rgba(255, 255, 255, 0.08)'
                }}>
                    <div style={{ textAlign: 'center', background: 'rgba(255, 255, 255, 0.03)', border: '1px solid rgba(255, 255, 255, 0.06)', borderRadius: '8px', padding: '6px 4px' }}>
                        <div style={{ fontSize: '0.6rem', color: '#94A3B8', fontWeight: 800 }}>SIGINT RF</div>
                        <div className="tabular-telemetry" style={{ fontSize: '0.85rem', fontWeight: 900, color: sigintTelemetry.activeEmittersCount > 0 ? '#FFB300' : '#00E676' }}>
                            {sigintTelemetry.activeEmittersCount} ACTIVAS
                        </div>
                    </div>
                    <div style={{ textAlign: 'center', background: 'rgba(255, 255, 255, 0.03)', border: '1px solid rgba(255, 255, 255, 0.06)', borderRadius: '8px', padding: '6px 4px' }}>
                        <div style={{ fontSize: '0.6rem', color: '#94A3B8', fontWeight: 800 }}>BALIZAS SOS</div>
                        <div className="tabular-telemetry" style={{ fontSize: '0.85rem', fontWeight: 900, color: activeSosCount > 0 ? '#FF3355' : '#00E676' }}>
                            {activeSosCount > 0 ? `🚨 ${activeSosCount}` : '0 ALERTAS'}
                        </div>
                    </div>
                    <div 
                        onClick={() => { TacticalAudioEngine.playTap(); navigate('globalShield'); }}
                        style={{ textAlign: 'center', background: 'rgba(255, 255, 255, 0.03)', border: '1px solid rgba(255, 255, 255, 0.06)', borderRadius: '8px', padding: '6px 4px', cursor: 'pointer' }}
                        title="Abrir Escudo Global DEFCON"
                    >
                        <div style={{ fontSize: '0.6rem', color: '#94A3B8', fontWeight: 800 }}>DEFCON</div>
                        <div className="tabular-telemetry" style={{ fontSize: '0.85rem', fontWeight: 900, color: shieldTelemetry.activeProfile?.color || (shieldTelemetry.currentDefcon === 5 ? '#00E676' : '#00E5FF') }}>
                            NIVEL {shieldTelemetry.currentDefcon || 5}
                        </div>
                    </div>
                    <div style={{ textAlign: 'center', background: 'rgba(255, 255, 255, 0.03)', border: '1px solid rgba(255, 255, 255, 0.06)', borderRadius: '8px', padding: '6px 4px' }}>
                        <div style={{ fontSize: '0.6rem', color: '#94A3B8', fontWeight: 800 }}>FAILOVERS</div>
                        <div className="tabular-telemetry" style={{ fontSize: '0.85rem', fontWeight: 900, color: '#00E676' }}>
                            {swarmTelemetry.totalFailoversExecuted} EJEC
                        </div>
                    </div>
                </div>

                {/* Categorías de Dominios */}
                <div style={{
                    display: 'flex', gap: '6px', overflowX: 'auto', paddingBottom: '4px',
                    WebkitOverflowScrolling: 'touch',
                    overscrollBehaviorX: 'contain',
                    scrollbarWidth: 'none', msOverflowStyle: 'none'
                }}>
                    {domainCategories.map(cat => {
                        const isSelected = activeDomain === cat.id && !searchQuery.trim();
                        return (
                            <button
                                key={cat.id}
                                onClick={() => { TacticalAudioEngine.playTap(); setSearchQuery(''); setActiveDomain(cat.id); }}
                                style={{
                                    padding: '7px 12px', borderRadius: '10px',
                                    background: isSelected ? 'linear-gradient(135deg, rgba(0, 229, 255, 0.22) 0%, rgba(10, 25, 45, 0.85) 100%)' : 'rgba(255, 255, 255, 0.03)',
                                    border: isSelected ? '1.5px solid var(--accent-cyan, #00E5FF)' : '1px solid rgba(255, 255, 255, 0.08)',
                                    color: isSelected ? '#00E5FF' : 'var(--text-secondary, #94A3B8)',
                                    fontSize: '0.74rem', fontWeight: isSelected ? 900 : 700,
                                    cursor: 'pointer', whiteSpace: 'nowrap', flexShrink: 0,
                                    display: 'flex', alignItems: 'center', gap: '6px',
                                    transition: 'all 0.15s ease',
                                    boxShadow: isSelected ? '0 0 15px rgba(0, 229, 255, 0.25)' : 'none'
                                }}
                            >
                                <TacIcon name={cat.icon} size={15} color={isSelected ? '#00E5FF' : 'var(--text-secondary, #94A3B8)'} />
                                <span>{cat.label}</span>
                                <span style={{
                                    fontSize: '0.6rem', padding: '1px 5px', borderRadius: '4px',
                                    background: isSelected ? 'rgba(0, 229, 255, 0.2)' : 'rgba(255, 255, 255, 0.08)',
                                    fontWeight: 900
                                }}>
                                    {cat.count}
                                </span>
                            </button>
                        );
                    })}
                </div>
            </div>

            {/* Grid de Módulos */}
            <div className="scroll-container" style={{
                flex: 1, minHeight: 0, padding: '14px 14px 80px 14px', overflowY: 'auto',
                WebkitOverflowScrolling: 'touch',
                overscrollBehaviorY: 'contain',
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fill, minmax(min(260px, 100%), 1fr))',
                gap: '12px', alignContent: 'start'
            }}>
                {activeDomain === 'favs' && !searchQuery.trim() && (
                    <div
                        onClick={() => {
                            TacticalAudioEngine.playTap();
                            navigate('appStore');
                        }}
                        style={{
                            gridColumn: '1 / -1',
                            background: 'linear-gradient(135deg, rgba(0, 230, 118, 0.16) 0%, rgba(0, 229, 255, 0.12) 100%)',
                            border: '1.5px solid rgba(0, 230, 118, 0.45)',
                            borderRadius: '14px',
                            padding: '14px 16px',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: '12px',
                            cursor: 'pointer',
                            boxShadow: '0 6px 20px rgba(0, 230, 118, 0.12)',
                        }}
                    >
                        <div style={{ display: 'flex', alignItems: 'center', gap: '12px', minWidth: 0 }}>
                            <span style={{ fontSize: '1.6rem', flexShrink: 0 }}>🏪</span>
                            <div style={{ minWidth: 0 }}>
                                <div style={{ fontSize: '0.92rem', fontWeight: 900, color: '#FFFFFF' }}>
                                    Abrir Mini-Apps de Campo
                                </div>
                                <div style={{ fontSize: '0.72rem', color: 'var(--accent-emerald, #00E676)', marginTop: '2px' }}>
                                    Acceso directo al catálogo y sandbox operativo
                                </div>
                            </div>
                        </div>
                        <span style={{ fontSize: '0.78rem', fontWeight: 900, color: '#000', background: 'linear-gradient(135deg, #00E676, #00E5FF)', padding: '7px 12px', borderRadius: '8px', flexShrink: 0 }}>
                            ABRIR →
                        </span>
                    </div>
                )}
                {displayedModules.map(mod => {
                    const isFav = favoriteModules.includes(mod.id);
                    return (
                        <div
                            key={mod.id}
                            onClick={() => {
                                TacticalAudioEngine.playTap();
                                if (mod.id === 'maleCnsConnectome') {
                                    setShowConnectomeHUD(true);
                                } else {
                                    navigate(mod.action);
                                }
                            }}
                            className="tactical-card-hud card-tactical-interactive"
                            style={{
                                background: 'linear-gradient(135deg, rgba(16, 22, 44, 0.85) 0%, rgba(8, 12, 28, 0.95) 100%)',
                                border: '1px solid rgba(255, 255, 255, 0.1)',
                                borderRadius: '14px',
                                padding: '16px',
                                display: 'flex', flexDirection: 'column', justifyContent: 'space-between',
                                gap: '12px', cursor: 'pointer',
                                transition: 'all 0.15s ease',
                                boxShadow: '0 6px 20px rgba(0, 0, 0, 0.6)',
                                position: 'relative'
                            }}
                        >
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                                    <div style={{
                                        width: '42px', height: '42px', borderRadius: '12px',
                                        background: 'rgba(255, 255, 255, 0.06)', border: '1px solid rgba(255, 255, 255, 0.12)',
                                        display: 'flex', alignItems: 'center', justifyContent: 'center'
                                    }}>
                                        {TAC_ICON_NAMES.has(mod.icon) ? (
                                            <TacIcon name={mod.icon as TacIconName} size={22} color={mod.badgeColor || "var(--accent-cyan, #00E5FF)"} />
                                        ) : (
                                            <span style={{ fontSize: '1.3rem' }}>{mod.icon}</span>
                                        )}
                                    </div>
                                    <div>
                                        <div style={{ fontSize: '0.9rem', fontWeight: 900, color: '#FFFFFF', letterSpacing: '0.3px' }}>
                                            {mod.title}
                                        </div>
                                        {mod.badge && (
                                            <span style={{
                                                fontSize: '0.58rem', fontWeight: 900, padding: '2px 6px', borderRadius: '4px',
                                                background: `${mod.badgeColor || '#00E5FF'}18`,
                                                color: mod.badgeColor || '#00E5FF',
                                                border: `1px solid ${mod.badgeColor || '#00E5FF'}40`,
                                                display: 'inline-block', marginTop: '3px'
                                            }}>
                                                {mod.badge}
                                            </span>
                                        )}
                                    </div>
                                </div>

                                <button
                                    onClick={(e) => toggleFavorite(e, mod.id)}
                                    style={{
                                        background: 'transparent', border: 'none',
                                        fontSize: '1.1rem', cursor: 'pointer', padding: '4px',
                                        color: isFav ? '#FFD600' : 'rgba(255, 255, 255, 0.2)',
                                        transition: 'all 0.15s ease'
                                    }}
                                    title={isFav ? "Quitar de favoritos" : "Fijar en favoritos"}
                                >
                                    ★
                                </button>
                            </div>

                            <p style={{ margin: 0, fontSize: '0.74rem', color: 'var(--text-secondary, #94A3B8)', lineHeight: 1.4 }}>
                                {mod.subtitle}
                            </p>

                            <div style={{
                                display: 'flex', justifyContent: 'flex-end', alignItems: 'center',
                                paddingTop: '8px', borderTop: '1px solid rgba(255, 255, 255, 0.06)'
                            }}>
                                <span style={{ fontSize: '0.72rem', fontWeight: 900, color: 'var(--accent-cyan, #00E5FF)', display: 'flex', alignItems: 'center', gap: '4px' }}>
                                    EJECUTAR MÓDULO →
                                </span>
                            </div>
                        </div>
                    );
                })}
            </div>

            {/* Modal de Búsqueda Global */}
            {isSearchOpen && <GlobalSearchModal onClose={() => setIsSearchOpen(false)} />}

            {/* Modal de Enjambre Multi-Bearer */}
            {showSwarmHUD && (
                <div
                    style={{
                        position: 'fixed', inset: 0, zIndex: 9999,
                        background: 'rgba(2, 4, 12, 0.88)', backdropFilter: 'blur(25px)',
                        display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '16px',
                        animation: 'fadeIn 0.2s ease'
                    }}
                    onClick={() => setShowSwarmHUD(false)}
                >
                    <div style={{ width: '100%', maxWidth: '520px' }} onClick={e => e.stopPropagation()}>
                        <SwarmHealthHUD onClose={() => setShowSwarmHUD(false)} />
                    </div>
                </div>
            )}

            {/* Modal de Conectoma 3D MaleCNS v1.0 */}
            {showConnectomeHUD && (
                <div
                    style={{
                        position: 'fixed', inset: 0, zIndex: 9999,
                        background: 'rgba(2, 4, 12, 0.90)', backdropFilter: 'blur(25px)',
                        display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '16px',
                        animation: 'fadeIn 0.2s ease'
                    }}
                    onClick={() => setShowConnectomeHUD(false)}
                >
                    <div style={{ width: '100%', maxWidth: '1180px', height: '92vh', display: 'flex' }} onClick={e => e.stopPropagation()}>
                        <MaleCnsConnectomeHUD onClose={() => setShowConnectomeHUD(false)} />
                    </div>
                </div>
            )}
        </div>
    );
};

"use client";

import React, { useState, useEffect, useMemo, useRef } from 'react';
import { useTranslation } from '../../lib/i18n/i18nEngine';
import { RED_VERSION } from '../../lib/version';
import { RedAppManifest, RedAppBundle, RedPermissionScope, RedAppCategory } from '../../lib/miniapp/RedSDKTypes';
import { redAppRegistry, InstalledAppEntry } from '../../lib/miniapp/RedAppRegistry';
import { getActiveEditionMeta } from '../../lib/miniapp/editionCatalog';
import { RedAppBundleEngine } from '../../lib/miniapp/RedAppBundleEngine';
import { meshRouter } from '../../lib/mesh/meshRouter';
import { encode, createPacket, BROADCAST_RECIPIENT } from '../../lib/mesh/meshProtocol';
import { BackHandlerRegistry } from '../../lib/navigation/BackHandlerRegistry';
import { TacticalAudioEngine } from '../../lib/audio/TacticalAudioEngine';
import { toast } from '../Toast';

interface SovereignAppStoreModalProps {
    userDid: string;
    onClose: () => void;
    onLaunchApp: (bundle: RedAppBundle) => void;
}

export interface MeshDiscoveredApp {
    appId: string;
    manifest: RedAppManifest;
    pkg?: string | null;
    authorDid: string;
    timestamp: number;
}

type StoreTab = 'catalog' | 'creator' | 'import' | 'mesh';

const TEMPLATES: Record<string, { name: string; id: string; cat: RedAppCategory; icon: string; desc: string; permissions: RedPermissionScope[]; html: string }> = {
    bazaar: {
        name: "Mi Tienda Trueque P2P",
        id: "org.redmesh.custombazaar",
        cat: "market",
        icon: "🛒",
        desc: "Tienda de suministros tácticos y trueque descentralizado con pasarela Multi-Rail integrada.",
        permissions: ['identity', 'payments', 'mesh_pubsub', 'storage'],
        html: `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Tienda Trueque P2P</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; }
    body { background: #06070B; color: #E2E8F0; padding: 16px; }
    .header { text-align: center; margin-bottom: 16px; border-bottom: 1px solid rgba(255,255,255,0.1); padding-bottom: 12px; }
    h1 { font-size: 1.2rem; color: #00E5FF; font-weight: 800; }
    .user-chip { font-size: 0.72rem; color: #94A3B8; font-family: monospace; margin-top: 4px; }
    .grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(140px, 1fr)); gap: 12px; }
    .card { background: rgba(18, 20, 36, 0.85); border: 1px solid rgba(0, 229, 255, 0.25); border-radius: 12px; padding: 12px; text-align: center; }
    .card-icon { font-size: 2rem; margin-bottom: 6px; }
    .card-title { font-size: 0.85rem; font-weight: 700; color: #FFF; }
    .card-price { font-size: 0.95rem; font-weight: 900; color: #00E676; margin: 6px 0; }
    button { width: 100%; background: linear-gradient(135deg, #00E676, #00B0FF); color: #000; border: none; padding: 8px; border-radius: 8px; font-weight: 800; font-size: 0.78rem; cursor: pointer; transition: opacity 0.2s; }
    button:hover { opacity: 0.9; }
  </style>
</head>
<body>
  <div class="header">
    <h1>🛒 Tienda Táctica P2P</h1>
    <div id="user" class="user-chip">Identificando nodo...</div>
  </div>
  <div class="grid">
    <div class="card">
      <div class="card-icon">📻</div>
      <div class="card-title">Radio LoRa 915MHz</div>
      <div class="card-price">$25.00</div>
      <button onclick="buy('Radio LoRa 915MHz', 25.00)">Comprar Multi-Rail</button>
    </div>
    <div class="card">
      <div class="card-icon">🔋</div>
      <div class="card-title">Batería Solar 20Ah</div>
      <div class="card-price">$45.00</div>
      <button onclick="buy('Batería Solar 20Ah', 45.00)">Comprar Multi-Rail</button>
    </div>
  </div>
  <script>
    let myDid = '';
    window.addEventListener('DOMContentLoaded', async () => {
      try {
        const profile = await window.RedSDK.identity.getProfile();
        myDid = profile.did;
        document.getElementById('user').textContent = 'Operador: ' + profile.nickname + ' (' + profile.did.slice(0, 10) + '...)';
      } catch(e) {
        document.getElementById('user').textContent = 'Modo Local Sandbox';
      }
    });

    async function buy(item, price) {
      try {
        const receipt = await window.RedSDK.payments.requestPayment({
          title: item,
          description: 'Suministro táctico adquirido vía Mini-App Sovereign',
          amount: price,
          currency: 'USD',
          merchant: { name: 'Comercio Malla RED', did: 'did:red:merchant_hq' },
          supportedRails: ['paypal', 'web3_usdt', 'lightning', 'offgrid_voucher']
        });
        window.RedSDK.ui.showToast('¡Pago exitoso! Tx: ' + receipt.transactionId.slice(0, 12), 'success');
      } catch(e) {
        window.RedSDK.ui.showToast('Pago no completado: ' + e.message, 'error');
      }
    }
  </script>
</body>
</html>`
    },
    game: {
        name: "Batalla Naval Malla P2P",
        id: "org.redmesh.customgame",
        cat: "games",
        icon: "🚢",
        desc: "Juego multijugador descentralizado sobre canales PubSub de radio.",
        permissions: ['identity', 'mesh_pubsub', 'storage'],
        html: `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Batalla Naval Mesh</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; font-family: monospace; }
    body { background: #020204; color: #00E5FF; padding: 16px; text-align: center; }
    h1 { font-size: 1.1rem; color: #E8213A; margin-bottom: 8px; }
    .grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 6px; max-width: 240px; margin: 12px auto; }
    .cell { aspect-ratio: 1; background: #0e1222; border: 1px solid #00E5FF44; border-radius: 6px; display: flex; align-items: center; justify-content: center; font-size: 1.2rem; cursor: pointer; }
    .cell:hover { background: #00E5FF22; }
    .hit { background: #E8213A !important; color: #FFF; }
    .water { background: #00E5FF33 !important; }
    .log { font-size: 0.75rem; color: #94A3B8; margin-top: 10px; min-height: 24px; }
  </style>
</head>
<body>
  <h1>🚢 Radar Táctico de Batalla</h1>
  <div class="log" id="status">Dispara a las coordenadas de la cuadrícula</div>
  <div class="grid" id="board"></div>
  <script>
    const board = document.getElementById('board');
    const status = document.getElementById('status');
    const ships = [2, 7, 11];

    for (let i = 0; i < 16; i++) {
      const cell = document.createElement('div');
      cell.className = 'cell';
      cell.onclick = () => shoot(i, cell);
      board.appendChild(cell);
    }

    async function shoot(idx, el) {
      if (el.classList.contains('hit') || el.classList.contains('water')) return;
      if (ships.includes(idx)) {
        el.classList.add('hit');
        el.textContent = '💥';
        status.textContent = '¡IMPACTO DIRECTO en sector [' + idx + ']!';
        await window.RedSDK.mesh.broadcast('battleship', { action: 'HIT', sector: idx });
      } else {
        el.classList.add('water');
        el.textContent = '🌊';
        status.textContent = 'Agua en sector [' + idx + ']';
        await window.RedSDK.mesh.broadcast('battleship', { action: 'MISS', sector: idx });
      }
    }
  </script>
</body>
</html>`
    },
    notes: {
        name: "Bloc Criptográfico Táctico",
        id: "org.redmesh.customnotes",
        cat: "utility",
        icon: "🔒",
        desc: "Cuaderno de notas cifradas y firmadas digitalmente con tu clave de identidad Ed25519.",
        permissions: ['identity', 'storage', 'clipboard'],
        html: `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Bloc Criptográfico</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; font-family: monospace; }
    body { background: #06070B; color: #FFF; padding: 16px; }
    h1 { font-size: 1rem; color: #00E676; margin-bottom: 8px; }
    textarea { width: 100%; height: 120px; background: #0c0e18; border: 1px solid rgba(0,230,118,0.3); border-radius: 8px; color: #00E676; padding: 10px; font-size: 0.8rem; margin-bottom: 8px; outline: none; }
    .btns { display: flex; gap: 8px; }
    button { flex: 1; background: #121626; border: 1px solid rgba(255,255,255,0.2); color: #FFF; padding: 8px; border-radius: 6px; font-weight: bold; font-size: 0.75rem; cursor: pointer; }
    button.primary { background: #00E676; color: #000; border: none; }
    .meta { font-size: 0.7rem; color: #94A3B8; margin-top: 8px; word-break: break-all; }
  </style>
</head>
<body>
  <h1>🔒 Bloc Criptográfico Seguro</h1>
  <textarea id="txt" placeholder="Escribe tus coordenadas o reporte confidencial..."></textarea>
  <div class="btns">
    <button class="primary" onclick="save()">💾 Guardar</button>
    <button onclick="sign()">✍️ Firmar Ed25519</button>
  </div>
  <div class="meta" id="out"></div>
  <script>
    window.addEventListener('DOMContentLoaded', async () => {
      const saved = await window.RedSDK.storage.getItem('quick_note');
      if (saved) document.getElementById('txt').value = saved;
    });

    async function save() {
      const val = document.getElementById('txt').value;
      await window.RedSDK.storage.setItem('quick_note', val);
      window.RedSDK.ui.showToast('Nota guardada en almacenamiento aislado', 'success');
    }

    async function sign() {
      const val = document.getElementById('txt').value;
      if (!val) return;
      const res = await window.RedSDK.identity.signData(val);
      document.getElementById('out').textContent = 'Firma: ' + res.signature;
      window.RedSDK.ui.showToast('Nota firmada con clave Ed25519', 'success');
    }
  </script>
</body>
</html>`
    }
};

export const SovereignAppStoreModal: React.FC<SovereignAppStoreModalProps> = ({
    userDid,
    onClose,
    onLaunchApp,
}) => {
    const { t } = useTranslation();
    const [activeTab, setActiveTab] = useState<StoreTab>('catalog');
    const [appsList, setAppsList] = useState<InstalledAppEntry[]>([]);
    const [selectedCategory, setSelectedCategory] = useState<string>('all');
    const [searchQuery, setSearchQuery] = useState<string>('');
    const [meshDiscoveredApps, setMeshDiscoveredApps] = useState<MeshDiscoveredApp[]>([]);
    const [rawImportText, setRawImportText] = useState<string>('');
    const [isMobile, setIsMobile] = useState<boolean>(() => typeof window !== 'undefined' ? window.innerWidth < 640 : false);
    const [creatorMobileView, setCreatorMobileView] = useState<'editor' | 'preview'>('editor');

    useEffect(() => {
        const onResize = () => setIsMobile(window.innerWidth < 640);
        onResize();
        window.addEventListener('resize', onResize);
        return () => window.removeEventListener('resize', onResize);
    }, []);

    // Creator State
    const [selectedTemplateKey, setSelectedTemplateKey] = useState<string>('bazaar');
    const [createName, setCreateName] = useState(TEMPLATES.bazaar.name);
    const [createId, setCreateId] = useState(TEMPLATES.bazaar.id);
    const [createDesc, setCreateDesc] = useState(TEMPLATES.bazaar.desc);
    const [createCategory, setCreateCategory] = useState<RedAppCategory>(TEMPLATES.bazaar.cat);
    const [createIcon, setCreateIcon] = useState(TEMPLATES.bazaar.icon);
    const [createPermissions, setCreatePermissions] = useState<RedPermissionScope[]>(TEMPLATES.bazaar.permissions);
    const [createHtml, setCreateHtml] = useState(TEMPLATES.bazaar.html);

    // Live Preview State
    const [previewBlobUrl, setPreviewBlobUrl] = useState<string>('');

    const reloadList = () => {
        setAppsList(redAppRegistry.getAllApps());
    };

    useEffect(() => {
        reloadList();
    }, []);

    // Telemetry Counts
    const builtinCount = useMemo(() => appsList.filter(a => a.isBuiltin).length, [appsList]);
    const sovereignCount = useMemo(() => appsList.filter(a => !a.isBuiltin).length, [appsList]);

    // ─── BackHandlerRegistry LIFO & Keyboard Interception ──────────────────────
    useEffect(() => {
        const unregister = BackHandlerRegistry.register(() => {
            if (activeTab !== 'catalog') {
                TacticalAudioEngine.playTap();
                setActiveTab('catalog');
                return true;
            }
            TacticalAudioEngine.playTap();
            onClose();
            return true;
        });

        return unregister;
    }, [activeTab, onClose]);

    // ─── Real-time P2P Mesh App Reception ─────────────────────────────────────
    useEffect(() => {
        const unsubscribe = meshRouter.onLocalDelivery((packet) => {
            try {
                const rawStr = new TextDecoder().decode(packet.payload);
                if (!rawStr.startsWith('{')) return;
                const data = JSON.parse(rawStr);
                if ((data.type === 'MINIAPP_PACKAGE_BROADCAST' || data.type === 'MINIAPP_MANIFEST') && data.manifest && data.appId) {
                    setMeshDiscoveredApps(prev => {
                        const existingIdx = prev.findIndex(a => a.appId === data.appId);
                        const newEntry: MeshDiscoveredApp = {
                            appId: data.appId,
                            manifest: data.manifest,
                            pkg: data.pkg || (existingIdx >= 0 ? prev[existingIdx].pkg : null),
                            authorDid: data.authorDid || packet.sender,
                            timestamp: data.timestamp || Date.now()
                        };
                        TacticalAudioEngine.playMessageReceived();
                        toast.info(`📡 dApp recibida por radio/malla: ${data.manifest.name}`);
                        if (existingIdx >= 0) {
                            const updated = [...prev];
                            updated[existingIdx] = newEntry;
                            return updated;
                        }
                        return [newEntry, ...prev];
                    });
                }
            } catch {}
        });
        return () => {
            unsubscribe();
        };
    }, []);

    // ─── Resilient Copy to Clipboard ──────────────────────────────────────────
    const copyToClipboard = async (text: string, label: string = 'Texto') => {
        TacticalAudioEngine.playTap();
        if (typeof window !== 'undefined' && navigator?.clipboard?.writeText) {
            try {
                await navigator.clipboard.writeText(text);
                toast.info(`📋 ${label} copiado al portapapeles.`);
                return;
            } catch {}
        }
        try {
            const textarea = document.createElement('textarea');
            textarea.value = text;
            textarea.style.position = 'fixed';
            textarea.style.opacity = '0';
            textarea.style.pointerEvents = 'none';
            document.body.appendChild(textarea);
            textarea.select();
            document.execCommand('copy');
            document.body.removeChild(textarea);
            toast.info(`📋 ${label} copiado al portapapeles.`);
        } catch {
            toast.error(`No se pudo copiar ${label.toLowerCase()}.`);
        }
    };

    // Live preview update
    useEffect(() => {
        if (activeTab === 'creator') {
            const bundle: RedAppBundle = {
                manifest: {
                    id: createId || 'preview.app',
                    name: createName || 'Vista Previa',
                    version: '1.0.0',
                    description: createDesc || '',
                    author: { name: 'Operador Local', did: userDid },
                    icon: createIcon || '⚡',
                    category: createCategory,
                    permissions: createPermissions,
                    entryPoint: 'index.html',
                    createdAt: Date.now(),
                    updatedAt: Date.now()
                },
                files: {
                    'index.html': createHtml
                }
            };
            const url = RedAppBundleEngine.createBlobUrl(bundle);
            setPreviewBlobUrl(url);
            return () => {
                if (url) URL.revokeObjectURL(url);
            };
        }
    }, [activeTab, createHtml, createId, createName, createCategory, createPermissions, createIcon, userDid]);

    const handleSelectTemplate = (key: string) => {
        TacticalAudioEngine.playTap();
        const tpl = TEMPLATES[key];
        if (!tpl) return;
        setSelectedTemplateKey(key);
        setCreateName(tpl.name);
        setCreateId(tpl.id);
        setCreateDesc(tpl.desc);
        setCreateCategory(tpl.cat);
        setCreateIcon(tpl.icon);
        setCreatePermissions(tpl.permissions);
        setCreateHtml(tpl.html);
    };

    const togglePermission = (scope: RedPermissionScope) => {
        TacticalAudioEngine.playTap();
        if (createPermissions.includes(scope)) {
            setCreatePermissions(createPermissions.filter(p => p !== scope));
        } else {
            setCreatePermissions([...createPermissions, scope]);
        }
    };

    const handleCreateApp = (e: React.FormEvent) => {
        e.preventDefault();
        TacticalAudioEngine.playTap();
        if (!createName.trim() || !createId.trim()) {
            TacticalAudioEngine.playWarning();
            toast.error("El nombre y el App ID son obligatorios.");
            return;
        }

        const manifest: RedAppManifest = {
            id: createId.trim().toLowerCase(),
            name: createName.trim(),
            version: '1.0.0',
            description: createDesc.trim(),
            author: {
                name: 'Operador Soberano',
                did: userDid,
            },
            icon: createIcon.trim() || '📱',
            category: createCategory,
            permissions: createPermissions,
            entryPoint: 'index.html',
            createdAt: Date.now(),
            updatedAt: Date.now(),
        };

        const bundle: RedAppBundle = {
            manifest,
            files: {
                'index.html': createHtml,
            }
        };

        // Install locally
        redAppRegistry.installApp(bundle);

        // Broadcast bundle manifest and signed package to the P2P mesh
        try {
            const pkg = redAppRegistry.exportAppPackage(bundle.manifest.id);
            const manifestEnvelope = { 
                type: 'MINIAPP_PACKAGE_BROADCAST', 
                appId: manifest.id, 
                manifest, 
                pkg,
                authorDid: userDid,
                timestamp: Date.now() 
            };
            const manifestBytes = new TextEncoder().encode(JSON.stringify(manifestEnvelope));
            const senderHash = (meshRouter.myIdentityHash && meshRouter.myIdentityHash.length === 64)
                ? meshRouter.myIdentityHash
                : userDid;
            void meshRouter.broadcast(encode(createPacket(senderHash, BROADCAST_RECIPIENT, manifestBytes)));
        } catch {}

        TacticalAudioEngine.playMessageSent();
        toast.success(`🚀 Mini-App '${manifest.name}' instalada y transmitida a la malla.`);
        reloadList();
        setActiveTab('catalog');
        onLaunchApp(bundle);
    };

    const handleExportApp = (bundle: RedAppBundle) => {
        if (bundle.manifest.exportable === false) {
            toast.info(`🔒 ${bundle.manifest.name} es una Mini-App corporativa de uso interno (no exportable).`);
            return;
        }
        TacticalAudioEngine.playTap();
        const pkg = redAppRegistry.exportAppPackage(bundle.manifest.id);
        const content = pkg || JSON.stringify(bundle, null, 2);
        const blob = new Blob([content], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${bundle.manifest.id}.redapp`;
        a.click();
        URL.revokeObjectURL(url);
        TacticalAudioEngine.playMessageSent();
        toast.info(`📦 Paquete firmado ${bundle.manifest.name} exportado.`);
    };

    const handleBroadcastApp = (bundle: RedAppBundle) => {
        if (bundle.manifest.exportable === false) {
            toast.info(`🔒 ${bundle.manifest.name} es una Mini-App corporativa de uso interno (no retransmitible).`);
            return;
        }
        TacticalAudioEngine.playTap();
        try {
            const pkg = redAppRegistry.exportAppPackage(bundle.manifest.id);
            const manifestEnvelope = { 
                type: 'MINIAPP_PACKAGE_BROADCAST', 
                appId: bundle.manifest.id, 
                manifest: bundle.manifest, 
                pkg,
                authorDid: userDid,
                timestamp: Date.now() 
            };
            const manifestBytes = new TextEncoder().encode(JSON.stringify(manifestEnvelope));
            const senderHash = (meshRouter.myIdentityHash && meshRouter.myIdentityHash.length === 64)
                ? meshRouter.myIdentityHash
                : userDid;
            void meshRouter.broadcast(encode(createPacket(senderHash, BROADCAST_RECIPIENT, manifestBytes)));
            TacticalAudioEngine.playMessageSent();
            toast.success(`📡 Mini-App '${bundle.manifest.name}' transmitida por radio/mesh.`);
        } catch (e: any) {
            TacticalAudioEngine.playWarning();
            toast.error(`Error al transmitir: ${e.message}`);
        }
    };

    const handleDeleteApp = (appId: string) => {
        TacticalAudioEngine.playTap();
        const success = redAppRegistry.uninstallApp(appId);
        if (success) {
            toast.info("Mini-App desinstalada.");
            reloadList();
        } else {
            TacticalAudioEngine.playWarning();
            toast.error("No se pueden desinstalar aplicaciones nativas del sistema.");
        }
    };

    const handleInstallPackageText = (text: string) => {
        TacticalAudioEngine.playTap();
        const clean = text.trim();
        if (!clean) {
            TacticalAudioEngine.playWarning();
            toast.error("El paquete o texto está vacío.");
            return;
        }

        try {
            // Try signed .redapp package import first
            if (clean.startsWith('RED_APP_V1:') || clean.includes('"format":"RED_APP_PACKAGE_V1"')) {
                const res = redAppRegistry.importAppPackage(clean);
                if (res.isValid && res.bundle) {
                    redAppRegistry.installApp(res.bundle);
                    reloadList();
                    TacticalAudioEngine.playMessageSent();
                    toast.success(`¡Mini-App '${res.bundle.manifest.name}' instalada exitosamente!`);
                    setRawImportText('');
                    setActiveTab('catalog');
                    return;
                } else if (res.error) {
                    throw new Error(res.error);
                }
            }

            // Fallback to raw JSON bundle engine
            const bundle = RedAppBundleEngine.importBundle(clean);
            redAppRegistry.installApp(bundle);
            reloadList();
            TacticalAudioEngine.playMessageSent();
            toast.success(`¡Mini-App '${bundle.manifest.name}' instalada exitosamente!`);
            setRawImportText('');
            setActiveTab('catalog');
        } catch (err: any) {
            TacticalAudioEngine.playWarning();
            toast.error(`Error al importar: ${err.message || 'Formato no reconocido'}`);
        }
    };

    const handleImportJson = (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file) return;

        const reader = new FileReader();
        reader.onload = (event) => {
            const text = event.target?.result as string;
            if (text) {
                handleInstallPackageText(text);
            }
        };
        reader.readAsText(file);
    };

    const handleInstallDiscoveredApp = (item: MeshDiscoveredApp) => {
        TacticalAudioEngine.playTap();
        if (item.pkg) {
            const res = redAppRegistry.importAppPackage(item.pkg);
            if (res.isValid && res.bundle) {
                redAppRegistry.installApp(res.bundle);
                reloadList();
                TacticalAudioEngine.playMessageSent();
                toast.success(`🚀 Mini-App '${res.bundle.manifest.name}' instalada desde la malla.`);
                onLaunchApp(res.bundle);
                return;
            }
        }
        TacticalAudioEngine.playWarning();
        toast.error("El paquete recibido no contiene un bundle ejecutable válido.");
    };

    const filteredApps = useMemo(() => {
        const list = appsList.filter(entry => {
            const matchesCategory = selectedCategory === 'all' || entry.manifest.category === selectedCategory;
            const matchesSearch = entry.manifest.name.toLowerCase().includes(searchQuery.toLowerCase()) || 
                                  entry.manifest.description.toLowerCase().includes(searchQuery.toLowerCase()) ||
                                  entry.manifest.id.toLowerCase().includes(searchQuery.toLowerCase());
            return matchesCategory && matchesSearch;
        });
        return [...list].sort((a, b) => {
            const aCorp = a.manifest.distribution === 'corporate-vs' ? 0 : 1;
            const bCorp = b.manifest.distribution === 'corporate-vs' ? 0 : 1;
            return aCorp - bCorp;
        });
    }, [appsList, selectedCategory, searchQuery]);

    return (
        <div 
            style={{
                position: "fixed",
                inset: 0,
                zIndex: 9999,
                background: "rgba(2, 4, 10, 0.94)",
                backdropFilter: "blur(24px)",
                WebkitBackdropFilter: "blur(24px)",
                display: "flex",
                alignItems: isMobile ? "stretch" : "center",
                justifyContent: "center",
                padding: isMobile ? "0" : "12px",
                userSelect: "none"
            }}
        >
            <div 
                style={{
                    width: "100%",
                    maxWidth: isMobile ? "100vw" : "1040px",
                    height: isMobile ? "100dvh" : "92dvh",
                    maxHeight: isMobile ? "100dvh" : "880px",
                    borderRadius: isMobile ? "0" : "20px",
                    boxShadow: isMobile ? "none" : "0 16px 50px rgba(0,0,0,0.85), 0 0 30px rgba(0, 230, 118, 0.15)",
                    display: "flex",
                    flexDirection: "column",
                    overflow: "hidden",
                    border: isMobile ? "none" : "1.5px solid rgba(0, 230, 118, 0.35)",
                    background: "linear-gradient(180deg, rgba(14,18,34,0.98) 0%, rgba(6,8,16,0.99) 100%)",
                    paddingTop: isMobile ? "var(--safe-top, 0px)" : "0",
                    paddingBottom: isMobile ? "var(--safe-bottom, 0px)" : "0",
                }}
            >
                {/* ── HEADER TÁCTICO DE ALTO IMPACTO ── */}
                <div style={{ padding: isMobile ? "10px 12px" : "12px 16px", background: "rgba(6, 8, 16, 0.95)", borderBottom: "1px solid rgba(255, 255, 255, 0.12)", display: "flex", flexWrap: "nowrap", gap: "8px", justifyContent: "space-between", alignItems: "center" }}>
                    <div style={{ display: "flex", alignItems: "center", gap: isMobile ? "8px" : "12px", minWidth: 0, flex: "1 1 auto" }}>
                        <div style={{ width: isMobile ? "34px" : "40px", height: isMobile ? "34px" : "40px", borderRadius: "10px", background: "linear-gradient(135deg, rgba(0,230,118,0.2) 0%, rgba(0,229,255,0.2) 100%)", border: "1px solid rgba(0,230,118,0.4)", display: "flex", alignItems: "center", justifyContent: "center", fontSize: isMobile ? "1.15rem" : "1.4rem", boxShadow: "0 0 15px rgba(0,230,118,0.2)", flexShrink: 0 }}>
                            🏬
                        </div>
                        <div style={{ minWidth: 0, overflow: "hidden" }}>
                            <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                                <h2 style={{ fontSize: isMobile ? "0.92rem" : "1rem", fontWeight: 900, color: "#FFFFFF", letterSpacing: "0.3px", margin: 0, display: "flex", alignItems: "center", gap: "6px", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                                    <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>{t('sovereign_store_modal.title')}</span>
                                    <span style={{ fontSize: "0.62rem", padding: "1px 5px", background: "rgba(0, 230, 118, 0.15)", border: "1px solid rgba(0, 230, 118, 0.5)", color: "var(--accent-emerald)", borderRadius: "4px", fontFamily: "JetBrains Mono, monospace", fontWeight: 800, flexShrink: 0 }}>
                                        {`v${RED_VERSION}`}
                                    </span>
                                </h2>
                            </div>
                            <div style={{ display: "flex", alignItems: "center", gap: "6px", fontSize: "0.68rem", color: "var(--text-muted)", fontFamily: "JetBrains Mono, monospace", marginTop: "2px" }}>
                                <span style={{ width: "6px", height: "6px", borderRadius: "50%", background: "var(--accent-emerald)", display: "inline-block", flexShrink: 0 }}></span>
                                {!isMobile && (
                                    <>
                                        <span style={{ maxWidth: "160px", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{userDid}</span>
                                        <span>•</span>
                                    </>
                                )}
                                <span style={{ color: "var(--accent-cyan)", fontWeight: 700 }}>{appsList.length} Mini-Apps</span>
                            </div>
                        </div>
                    </div>

                    {/* Header Action Buttons */}
                    <div style={{ display: "flex", alignItems: "center", gap: "6px", flexShrink: 0 }}>
                        {!isMobile && (
                            <button
                                type="button"
                                onClick={() => {
                                    TacticalAudioEngine.playTap();
                                    setActiveTab(activeTab === 'creator' ? 'catalog' : 'creator');
                                }}
                                style={{
                                    padding: "6px 14px",
                                    borderRadius: "10px",
                                    fontSize: "0.78rem",
                                    fontWeight: 900,
                                    cursor: "pointer",
                                    border: "none",
                                    background: activeTab === 'creator' ? "var(--accent-emerald)" : "linear-gradient(135deg, #00E676 0%, #00E5FF 100%)",
                                    color: "#000000",
                                    boxShadow: "0 0 12px rgba(0, 230, 118, 0.3)"
                                }}
                            >
                                <span>{activeTab === 'creator' ? '📦 Ver Catálogo' : '➕ Crear Mini-App'}</span>
                            </button>
                        )}
                        <button
                            type="button"
                            onClick={() => {
                                TacticalAudioEngine.playTap();
                                onClose();
                            }}
                            style={{
                                background: "rgba(255, 255, 255, 0.1)",
                                border: "1px solid rgba(255, 255, 255, 0.18)",
                                color: "#FFFFFF",
                                width: isMobile ? "38px" : "32px",
                                height: isMobile ? "38px" : "32px",
                                borderRadius: "10px",
                                cursor: "pointer",
                                fontSize: "0.95rem",
                                fontWeight: 900
                            }}
                            title="Cerrar tienda"
                        >
                            ✕
                        </button>
                    </div>
                </div>

                {/* ── HUD DE TELEMETRÍA TÁCTICA SUPERIOR ── */}
                {getActiveEditionMeta() && (
                    <div style={{
                        padding: isMobile ? "5px 12px" : "7px 16px",
                        background: "rgba(234, 179, 8, 0.12)",
                        borderBottom: "1px solid rgba(234, 179, 8, 0.35)",
                        color: "#FDE047",
                        fontSize: "0.70rem",
                        fontFamily: "JetBrains Mono, monospace",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: "8px",
                        flexWrap: "wrap"
                    }}>
                        {isMobile ? (
                            <span style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                                🏢 <strong>Edición Corporativa:</strong> {getActiveEditionMeta()?.companyName}
                            </span>
                        ) : (
                            <>
                                <span>🏢 <strong>Edición Corporativa:</strong> {getActiveEditionMeta()?.companyName} (RUC {getActiveEditionMeta()?.ruc})</span>
                                <span style={{ opacity: 0.9 }}>{getActiveEditionMeta()?.licenseNotice}</span>
                            </>
                        )}
                    </div>
                )}
                {!isMobile && (
                    <div style={{
                        padding: "6px 16px",
                        background: "rgba(3, 7, 18, 0.92)",
                        borderBottom: "1px solid rgba(255, 255, 255, 0.08)",
                        display: "flex",
                        flexWrap: "wrap",
                        alignItems: "center",
                        justifyContent: "space-between",
                        gap: "10px",
                        fontSize: "0.72rem",
                        fontFamily: "JetBrains Mono, monospace"
                    }}>
                        <div style={{ display: "flex", alignItems: "center", gap: "12px", flexWrap: "wrap" }}>
                            <span style={{ color: "#E2E8F0", display: "flex", alignItems: "center", gap: "4px" }}>
                                📦 <strong style={{ color: "var(--accent-emerald)" }}>{appsList.length}</strong> Total
                            </span>
                            <span style={{ color: "#94A3B8" }}>|</span>
                            <span style={{ color: "#94A3B8", display: "flex", alignItems: "center", gap: "4px" }}>
                                🛡️ <strong style={{ color: "var(--accent-cyan)" }}>{builtinCount}</strong> Oficiales
                            </span>
                            <span style={{ color: "#94A3B8" }}>|</span>
                            <span style={{ color: "#94A3B8", display: "flex", alignItems: "center", gap: "4px" }}>
                                ⚡ <strong style={{ color: "#FFD700" }}>{sovereignCount}</strong> Soberanas
                            </span>
                            {meshDiscoveredApps.length > 0 && (
                                <>
                                    <span style={{ color: "#94A3B8" }}>|</span>
                                    <span style={{ color: "var(--accent-cyan)", display: "flex", alignItems: "center", gap: "4px", background: "rgba(0, 229, 255, 0.1)", padding: "1px 6px", borderRadius: "4px", border: "1px solid rgba(0, 229, 255, 0.3)" }}>
                                        📡 <strong>{meshDiscoveredApps.length}</strong> en Malla
                                    </span>
                                </>
                            )}
                        </div>
                        <div style={{ display: "flex", alignItems: "center", gap: "12px", color: "var(--text-muted)" }}>
                            <span style={{ display: "flex", alignItems: "center", gap: "5px" }}>
                                <span style={{ width: "6px", height: "6px", borderRadius: "50%", background: "#00E676" }}></span>
                                <span>Malla P2P Activa</span>
                            </span>
                            <span style={{ display: "flex", alignItems: "center", gap: "5px" }}>
                                <span>🔒 Sandbox Iframe Aislado</span>
                            </span>
                        </div>
                    </div>
                )}

                {/* ── BARRA DE PESTAÑAS & NAVEGACIÓN TÁCTICA ── */}
                <div style={{ padding: isMobile ? "8px 12px" : "8px 16px", background: "rgba(6, 8, 16, 0.6)", borderBottom: "1px solid rgba(255, 255, 255, 0.08)", display: "flex", flexDirection: isMobile ? "column" : "row", flexWrap: isMobile ? "nowrap" : "wrap", gap: "8px", alignItems: isMobile ? "stretch" : "center", justifyContent: "space-between", flexShrink: 0 }}>
                    <div style={{ display: "flex", gap: "6px", overflowX: "auto", scrollbarWidth: "none", WebkitOverflowScrolling: "touch" }}>
                        {[
                            { id: 'catalog', label: isMobile ? '📦 Catálogo' : '📦 Catálogo Soberano', count: appsList.length },
                            { id: 'creator', label: isMobile ? '🛠️ Creador' : '🛠️ Creador & Live Preview', count: null },
                            { id: 'import', label: isMobile ? '📥 Importar' : '📥 Importar Paquete', count: null },
                            { id: 'mesh', label: isMobile ? '📡 Malla' : '📡 Malla P2P', count: meshDiscoveredApps.length > 0 ? meshDiscoveredApps.length : null },
                        ].map(t => (
                            <button
                                key={t.id}
                                type="button"
                                onClick={() => {
                                    TacticalAudioEngine.playTap();
                                    setActiveTab(t.id as StoreTab);
                                }}
                                style={{
                                    padding: isMobile ? "7px 11px" : "6px 12px",
                                    borderRadius: "8px",
                                    fontSize: "0.76rem",
                                    fontWeight: 800,
                                    cursor: "pointer",
                                    whiteSpace: "nowrap",
                                    flexShrink: 0,
                                    border: activeTab === t.id ? "1px solid var(--accent-emerald)" : "1px solid transparent",
                                    background: activeTab === t.id ? "rgba(0, 230, 118, 0.15)" : "rgba(255, 255, 255, 0.03)",
                                    color: activeTab === t.id ? "var(--accent-emerald)" : "var(--text-secondary)",
                                    display: "flex",
                                    alignItems: "center"
                                }}
                            >
                                <span>{t.label}</span>
                                {t.count !== null && (
                                    <span style={{ fontSize: "0.66rem", padding: "1px 6px", background: "rgba(255,255,255,0.1)", borderRadius: "10px", marginLeft: "6px", fontFamily: "JetBrains Mono, monospace" }}>
                                        {t.count}
                                    </span>
                                )}
                            </button>
                        ))}
                    </div>

                    {activeTab === 'catalog' && (
                        <div style={{ width: isMobile ? "100%" : "240px" }}>
                            <input
                                type="text"
                                placeholder="🔍 Buscar Mini-Apps..."
                                value={searchQuery}
                                onChange={(e) => setSearchQuery(e.target.value)}
                                className="tactical-input"
                                style={{ width: "100%", padding: isMobile ? "8px 12px" : "6px 10px", fontSize: isMobile ? "0.85rem" : "0.78rem" }}
                            />
                        </div>
                    )}
                </div>

                {/* ── VISTA 1: CATÁLOGO DE MINI-APPS ── */}
                {activeTab === 'catalog' && (
                    <div style={{ flex: 1, display: "flex", flexDirection: "column", overflow: "hidden" }}>
                        {/* Categorías Filter */}
                        <div style={{ padding: isMobile ? "8px 12px" : "8px 16px", borderBottom: "1px solid rgba(255, 255, 255, 0.08)", display: "flex", gap: "6px", overflowX: "auto", scrollbarWidth: "none", flexShrink: 0 }}>
                            {[
                                { id: 'all', label: 'Todas' },
                                { id: 'market', label: '🛒 Mercado' },
                                { id: 'utility', label: '🔧 Utilidades' },
                                { id: 'emergency', label: '🩹 Emergencia' },
                                { id: 'games', label: '🎮 Juegos' },
                            ].map(cat => (
                                <button
                                    key={cat.id}
                                    type="button"
                                    onClick={() => {
                                        TacticalAudioEngine.playTap();
                                        setSelectedCategory(cat.id);
                                    }}
                                    style={{
                                        padding: isMobile ? "6px 11px" : "4px 10px",
                                        borderRadius: "8px",
                                        fontSize: "0.75rem",
                                        fontWeight: 800,
                                        cursor: "pointer",
                                        flexShrink: 0,
                                        border: selectedCategory === cat.id ? "1px solid var(--accent-cyan)" : "1px solid rgba(255, 255, 255, 0.08)",
                                        background: selectedCategory === cat.id ? "rgba(0, 229, 255, 0.15)" : "rgba(255, 255, 255, 0.03)",
                                        color: selectedCategory === cat.id ? "var(--accent-cyan)" : "var(--text-secondary)",
                                        whiteSpace: "nowrap"
                                    }}
                                >
                                    {cat.label}
                                </button>
                            ))}
                        </div>

                        {/* Grid de Aplicaciones */}
                        <div style={{ flex: 1, minHeight: 0, overflowY: "auto", WebkitOverflowScrolling: "touch", padding: isMobile ? "12px 12px 28px" : "16px", display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(min(280px, 100%), 1fr))", gap: "12px", alignContent: "start" }}>
                            {filteredApps.map(entry => (
                                <div
                                    key={entry.manifest.id}
                                    style={{
                                        background: "linear-gradient(180deg, rgba(16, 22, 44, 0.8) 0%, rgba(8, 12, 26, 0.9) 100%)",
                                        border: entry.manifest.distribution === 'corporate-vs' ? "1.5px solid rgba(234, 179, 8, 0.5)" : "1px solid rgba(255, 255, 255, 0.12)",
                                        borderRadius: "16px",
                                        padding: "14px",
                                        display: "flex",
                                        flexDirection: "column",
                                        justifyContent: "space-between",
                                        boxShadow: "0 4px 16px rgba(0, 0, 0, 0.5)"
                                    }}
                                >
                                    <div>
                                        <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: "10px", marginBottom: "10px" }}>
                                            <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
                                                <div style={{ width: "44px", height: "44px", borderRadius: "12px", background: "rgba(0, 0, 0, 0.6)", border: "1px solid rgba(255, 255, 255, 0.15)", display: "flex", alignItems: "center", justifyContent: "center", fontSize: "1.5rem" }}>
                                                    {entry.manifest.icon || '📱'}
                                                </div>
                                                <div>
                                                    <h3 style={{ fontSize: "0.88rem", fontWeight: 900, color: "#FFFFFF", margin: 0 }}>
                                                        {entry.manifest.name}
                                                    </h3>
                                                    <div style={{ display: "flex", alignItems: "center", gap: "6px", fontSize: "0.68rem", color: "var(--text-muted)", fontFamily: "JetBrains Mono, monospace", marginTop: "2px" }}>
                                                        <span>v{entry.manifest.version}</span>
                                                        <span>•</span>
                                                        <span style={{ textTransform: "uppercase", color: "var(--accent-emerald)", fontWeight: 800 }}>{entry.manifest.category}</span>
                                                    </div>
                                                </div>
                                            </div>
                                            {entry.manifest.distribution === 'corporate-vs' ? (
                                                <span style={{ fontSize: "0.62rem", padding: "2px 6px", background: "rgba(234, 179, 8, 0.16)", border: "1px solid rgba(234, 179, 8, 0.55)", color: "#FACC15", borderRadius: "6px", fontWeight: 900, textTransform: "uppercase" }}>
                                                    Corporativa V&amp;S
                                                </span>
                                            ) : entry.isBuiltin ? (
                                                <span style={{ fontSize: "0.62rem", padding: "2px 6px", background: "rgba(0, 230, 118, 0.15)", border: "1px solid rgba(0, 230, 118, 0.5)", color: "var(--accent-emerald)", borderRadius: "6px", fontWeight: 900, textTransform: "uppercase" }}>
                                                    Oficial
                                                </span>
                                            ) : (
                                                <span style={{ fontSize: "0.62rem", padding: "2px 6px", background: "rgba(0, 229, 255, 0.15)", border: "1px solid rgba(0, 229, 255, 0.5)", color: "var(--accent-cyan)", borderRadius: "6px", fontWeight: 900, textTransform: "uppercase" }}>
                                                    Soberana
                                                </span>
                                            )}
                                        </div>

                                        <p style={{ fontSize: "0.78rem", color: "var(--text-secondary)", margin: "0 0 10px 0", lineHeight: 1.4 }}>
                                            {entry.manifest.description}
                                        </p>

                                        {/* Permissions Badges */}
                                        <div style={{ display: "flex", flexWrap: "wrap", gap: "4px", marginBottom: "12px" }}>
                                            {entry.manifest.permissions.map(p => (
                                                <span key={p} style={{ fontSize: "0.64rem", padding: "2px 6px", background: "rgba(0, 0, 0, 0.5)", border: "1px solid rgba(255, 255, 255, 0.08)", color: "var(--text-secondary)", borderRadius: "4px", fontFamily: "JetBrains Mono, monospace" }}>
                                                    🔒 {p}
                                                </span>
                                            ))}
                                        </div>
                                    </div>

                                    {/* Action Footbar */}
                                    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", paddingTop: "10px", borderTop: "1px solid rgba(255, 255, 255, 0.08)", marginTop: "auto" }}>
                                        <div style={{ display: "flex", alignItems: "center", gap: "6px" }}>
                                            {entry.manifest.exportable !== false && (
                                                <>
                                                    <button
                                                        type="button"
                                                        onClick={() => handleBroadcastApp(entry.bundle)}
                                                        style={{ padding: "6px 8px", background: "rgba(255, 255, 255, 0.06)", border: "1px solid rgba(255, 255, 255, 0.12)", color: "#FFFFFF", borderRadius: "8px", fontSize: "0.75rem", cursor: "pointer" }}
                                                        title="Transmitir paquete por radio/malla"
                                                    >
                                                        📡
                                                    </button>
                                                    <button
                                                        type="button"
                                                        onClick={() => handleExportApp(entry.bundle)}
                                                        style={{ padding: "6px 8px", background: "rgba(255, 255, 255, 0.06)", border: "1px solid rgba(255, 255, 255, 0.12)", color: "#FFFFFF", borderRadius: "8px", fontSize: "0.75rem", cursor: "pointer" }}
                                                        title="Exportar archivo .redapp"
                                                    >
                                                        💾
                                                    </button>
                                                </>
                                            )}
                                            <button
                                                type="button"
                                                onClick={() => copyToClipboard(entry.manifest.id, 'App ID')}
                                                style={{ padding: "6px 8px", background: "rgba(255, 255, 255, 0.06)", border: "1px solid rgba(255, 255, 255, 0.12)", color: "#FFFFFF", borderRadius: "8px", fontSize: "0.75rem", cursor: "pointer" }}
                                                title="Copiar App ID"
                                            >
                                                📋
                                            </button>
                                            {!entry.isBuiltin && (
                                                <button
                                                    type="button"
                                                    onClick={() => handleDeleteApp(entry.manifest.id)}
                                                    style={{ padding: "6px 8px", background: "rgba(232, 33, 58, 0.15)", border: "1px solid rgba(232, 33, 58, 0.4)", color: "var(--accent-crimson)", borderRadius: "8px", fontSize: "0.75rem", cursor: "pointer" }}
                                                    title="Eliminar Mini-App local"
                                                >
                                                    🗑️
                                                </button>
                                            )}
                                        </div>

                                        <button
                                            type="button"
                                            onClick={() => {
                                                TacticalAudioEngine.playTap();
                                                onLaunchApp(entry.bundle);
                                            }}
                                            style={{
                                                padding: isMobile ? "9px 16px" : "6px 14px",
                                                minHeight: "40px",
                                                background: "linear-gradient(135deg, #00E676 0%, #00E5FF 100%)",
                                                color: "#000000",
                                                fontWeight: 900,
                                                borderRadius: "10px",
                                                fontSize: "0.78rem",
                                                border: "none",
                                                cursor: "pointer",
                                                boxShadow: "0 0 10px rgba(0, 230, 118, 0.3)",
                                                display: "flex",
                                                alignItems: "center",
                                                gap: "6px"
                                            }}
                                        >
                                            <span>EJECUTAR</span>
                                            <span>➔</span>
                                        </button>
                                    </div>
                                </div>
                            ))}
                        </div>
                    </div>
                )}

                {/* ── VISTA 2: CREADOR & LIVE PREVIEW INTEGRADO ── */}
                {activeTab === 'creator' && (
                    <div style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column", overflow: "hidden" }}>
                        {isMobile && (
                            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "6px", padding: "8px 12px", borderBottom: "1px solid rgba(255,255,255,0.08)", background: "rgba(0,0,0,0.45)", flexShrink: 0 }}>
                                <button
                                    type="button"
                                    onClick={() => { TacticalAudioEngine.playTap(); setCreatorMobileView('editor'); }}
                                    style={{
                                        padding: "8px", borderRadius: "8px", fontSize: "0.76rem", fontWeight: 800, cursor: "pointer",
                                        border: creatorMobileView === 'editor' ? "1px solid var(--accent-emerald)" : "1px solid rgba(255,255,255,0.1)",
                                        background: creatorMobileView === 'editor' ? "rgba(0,230,118,0.15)" : "transparent",
                                        color: creatorMobileView === 'editor' ? "var(--accent-emerald)" : "var(--text-secondary)"
                                    }}
                                >
                                    📝 Editor Código
                                </button>
                                <button
                                    type="button"
                                    onClick={() => { TacticalAudioEngine.playTap(); setCreatorMobileView('preview'); }}
                                    style={{
                                        padding: "8px", borderRadius: "8px", fontSize: "0.76rem", fontWeight: 800, cursor: "pointer",
                                        border: creatorMobileView === 'preview' ? "1px solid var(--accent-cyan)" : "1px solid rgba(255,255,255,0.1)",
                                        background: creatorMobileView === 'preview' ? "rgba(0,229,255,0.15)" : "transparent",
                                        color: creatorMobileView === 'preview' ? "var(--accent-cyan)" : "var(--text-secondary)"
                                    }}
                                >
                                    👁️ Vista Previa
                                </button>
                            </div>
                        )}
                        <div style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: isMobile ? "column" : "row", overflow: "hidden" }}>
                            {/* Editor Pane (Left) */}
                            <div style={{ flex: 1, minHeight: 0, padding: isMobile ? "12px" : "16px", overflowY: "auto", borderRight: isMobile ? "none" : "1px solid rgba(255, 255, 255, 0.1)", display: (isMobile && creatorMobileView !== 'editor') ? "none" : "flex", flexDirection: "column", gap: "12px", fontSize: "0.78rem" }}>
                                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: "8px" }}>
                                    <h3 style={{ fontSize: "0.88rem", fontWeight: 900, color: "#FFFFFF", margin: 0, display: "flex", alignItems: "center", gap: "6px" }}>
                                        <span>🛠️ Creador & Editor de dApps</span>
                                    </h3>
                                    <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                                        <span style={{ color: "var(--text-muted)" }}>Plantilla:</span>
                                        <select
                                            value={selectedTemplateKey}
                                            onChange={(e) => handleSelectTemplate(e.target.value)}
                                            style={{ padding: "4px 8px", background: "rgba(0,0,0,0.6)", border: "1px solid rgba(0, 230, 118, 0.4)", color: "var(--accent-emerald)", borderRadius: "8px", fontWeight: 800, fontFamily: "JetBrains Mono, monospace", outline: "none" }}
                                        >
                                            <option value="bazaar">🛒 Tienda / Trueque P2P</option>
                                            <option value="game">🎮 Batalla Naval Malla</option>
                                            <option value="notes">🔒 Bloc Criptográfico</option>
                                        </select>
                                    </div>
                                </div>

                                <form onSubmit={handleCreateApp} style={{ display: "flex", flexDirection: "column", gap: "10px" }}>
                                    <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr" : "1fr 1fr", gap: "10px" }}>
                                    <div>
                                        <label style={{ display: "block", color: "var(--text-secondary)", fontWeight: 700, marginBottom: "4px" }}>Nombre de la Aplicación</label>
                                        <input
                                            type="text"
                                            required
                                            value={createName}
                                            onChange={e => setCreateName(e.target.value)}
                                            placeholder="Mi Calculadora Solar"
                                            className="tactical-input"
                                            style={{ width: "100%" }}
                                        />
                                    </div>
                                    <div>
                                        <label style={{ display: "block", color: "var(--text-secondary)", fontWeight: 700, marginBottom: "4px" }}>App ID Único (Reverse DNS)</label>
                                        <input
                                            type="text"
                                            required
                                            value={createId}
                                            onChange={e => setCreateId(e.target.value)}
                                            placeholder="com.usuario.solar"
                                            className="tactical-input"
                                            style={{ width: "100%", fontFamily: "JetBrains Mono, monospace" }}
                                        />
                                    </div>
                                </div>

                                <div style={{ display: "grid", gridTemplateColumns: isMobile ? "1fr" : "1fr 1fr", gap: "10px" }}>
                                    <div>
                                        <label style={{ display: "block", color: "var(--text-secondary)", fontWeight: 700, marginBottom: "4px" }}>Categoría</label>
                                        <select
                                            value={createCategory}
                                            onChange={(e: any) => setCreateCategory(e.target.value)}
                                            className="tactical-input"
                                            style={{ width: "100%" }}
                                        >
                                            <option value="utility">Utilidad</option>
                                            <option value="market">Mercado</option>
                                            <option value="emergency">Emergencia</option>
                                            <option value="games">Juegos</option>
                                        </select>
                                    </div>
                                    <div>
                                        <label style={{ display: "block", color: "var(--text-secondary)", fontWeight: 700, marginBottom: "4px" }}>Emoji / Icono</label>
                                        <input
                                            type="text"
                                            value={createIcon}
                                            onChange={e => setCreateIcon(e.target.value)}
                                            className="tactical-input"
                                            style={{ width: "100%", textAlign: "center", fontSize: "1.2rem" }}
                                        />
                                    </div>
                                </div>

                                <div>
                                    <label style={{ display: "block", color: "var(--text-secondary)", fontWeight: 700, marginBottom: "4px" }}>Descripción</label>
                                    <input
                                        type="text"
                                        value={createDesc}
                                        onChange={e => setCreateDesc(e.target.value)}
                                        placeholder="Descripción breve de la utilidad..."
                                        className="tactical-input"
                                        style={{ width: "100%" }}
                                    />
                                </div>

                                <div>
                                    <label style={{ display: "block", color: "var(--text-secondary)", fontWeight: 700, marginBottom: "4px" }}>Permisos Solicitados</label>
                                    <div style={{ display: "flex", flexWrap: "wrap", gap: "6px" }}>
                                        {(['identity', 'mesh_pubsub', 'payments', 'storage', 'ai', 'sensors'] as RedPermissionScope[]).map(scope => {
                                            const active = createPermissions.includes(scope);
                                            return (
                                                <button
                                                    key={scope}
                                                    type="button"
                                                    onClick={() => togglePermission(scope)}
                                                    style={{
                                                        padding: "4px 8px",
                                                        borderRadius: "6px",
                                                        fontSize: "0.68rem",
                                                        fontFamily: "JetBrains Mono, monospace",
                                                        fontWeight: 800,
                                                        cursor: "pointer",
                                                        border: active ? "1px solid var(--accent-emerald)" : "1px solid rgba(255,255,255,0.1)",
                                                        background: active ? "rgba(0, 230, 118, 0.2)" : "rgba(0,0,0,0.4)",
                                                        color: active ? "var(--accent-emerald)" : "var(--text-muted)"
                                                    }}
                                                >
                                                    {active ? '✓ ' : '+ '} {scope}
                                                </button>
                                            );
                                        })}
                                    </div>
                                </div>

                                <div>
                                    <label style={{ display: "block", color: "var(--text-secondary)", fontWeight: 700, marginBottom: "4px" }}>Código Fuente Sandboxed (`index.html`)</label>
                                    <textarea
                                        rows={10}
                                        value={createHtml}
                                        onChange={e => setCreateHtml(e.target.value)}
                                        className="tactical-input"
                                        style={{ width: "100%", color: "var(--accent-emerald)", fontFamily: "JetBrains Mono, monospace", fontSize: "0.72rem", lineHeight: 1.4 }}
                                        spellCheck={false}
                                    />
                                </div>

                                <button
                                    type="submit"
                                    style={{
                                        width: "100%",
                                        padding: "10px",
                                        background: "linear-gradient(135deg, #00E676 0%, #00E5FF 100%)",
                                        color: "#000000",
                                        fontWeight: 900,
                                        borderRadius: "12px",
                                        fontSize: "0.82rem",
                                        border: "none",
                                        cursor: "pointer",
                                        boxShadow: "0 0 16px rgba(0, 230, 118, 0.35)"
                                    }}
                                >
                                    🚀 INSTALAR & EMITIR PAQUETE A LA MALLA
                                </button>
                            </form>
                        </div>

                        {/* Live Preview Pane (Right) */}
                        <div style={{ flex: 1, minHeight: 0, background: "rgba(0, 0, 0, 0.8)", padding: isMobile ? "10px" : "16px", display: (isMobile && creatorMobileView !== 'preview') ? "none" : "flex", flexDirection: "column" }}>
                            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", paddingBottom: "8px", marginBottom: "8px", borderBottom: "1px solid rgba(255, 255, 255, 0.1)" }}>
                                <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                                    <span style={{ width: "8px", height: "8px", borderRadius: "50%", background: "var(--accent-emerald)" }}></span>
                                    <span style={{ fontSize: "0.78rem", fontWeight: 800, color: "#FFFFFF" }}>VISTA PREVIA EN VIVO (SANDBOX)</span>
                                </div>
                                <span style={{ fontSize: "0.68rem", color: "var(--accent-cyan)", fontFamily: "JetBrains Mono, monospace" }}>window.RedSDK Activo</span>
                            </div>
                            <div style={{ flex: 1, background: "#020306", borderRadius: "14px", overflow: "hidden", border: "1px solid rgba(255, 255, 255, 0.12)", position: "relative" }}>
                                {previewBlobUrl ? (
                                    <iframe
                                        src={previewBlobUrl}
                                        title="Live Preview"
                                        sandbox="allow-scripts allow-forms"
                                        style={{ width: "100%", height: "100%", border: "none", background: "#020306" }}
                                    />
                                ) : (
                                    <div style={{ display: "flex", alignItems: "center", justifyContent: "center", height: "100%", color: "var(--text-muted)", fontSize: "0.75rem" }}>
                                        Generando sandbox...
                                    </div>
                                )}
                            </div>
                        </div>
                        </div>
                    </div>
                )}

                {/* ── VISTA 3: IMPORTAR PAQUETES SOBERANOS (.REDAPP / JSON) ── */}
                {activeTab === 'import' && (
                    <div style={{ flex: 1, minHeight: 0, overflowY: "auto", padding: isMobile ? "12px" : "20px", display: "flex", flexDirection: "column", gap: "14px" }}>
                        <div style={{ background: "rgba(10, 14, 28, 0.7)", border: "1px solid rgba(255, 255, 255, 0.12)", borderRadius: "16px", padding: isMobile ? "14px" : "20px" }}>
                            <h3 style={{ fontSize: "0.95rem", fontWeight: 900, color: "#FFFFFF", margin: "0 0 8px 0", display: "flex", alignItems: "center", gap: "8px" }}>
                                📁 <span>Cargar Archivo de Aplicación</span>
                            </h3>
                            <p style={{ fontSize: "0.78rem", color: "var(--text-secondary)", margin: "0 0 16px 0", lineHeight: 1.4 }}>
                                Selecciona un archivo <code>.redapp</code> firmado digitalmente o un manifiesto <code>.json</code> exportado previamente.
                            </p>
                            <label style={{ display: "inline-flex", alignItems: "center", gap: "8px", padding: "10px 18px", background: "linear-gradient(135deg, rgba(0,230,118,0.2) 0%, rgba(0,229,255,0.2) 100%)", border: "1px solid rgba(0, 230, 118, 0.4)", borderRadius: "10px", color: "var(--accent-emerald)", fontWeight: 900, fontSize: "0.82rem", cursor: "pointer" }}>
                                <span>📥 Seleccionar Archivo (.redapp / .json)</span>
                                <input type="file" accept=".json,.redapp" onChange={handleImportJson} style={{ display: "none" }} />
                            </label>
                        </div>

                        <div style={{ background: "rgba(10, 14, 28, 0.7)", border: "1px solid rgba(255, 255, 255, 0.12)", borderRadius: "16px", padding: isMobile ? "14px" : "20px", display: "flex", flexDirection: "column", gap: "12px" }}>
                            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: "6px" }}>
                                <h3 style={{ fontSize: "0.95rem", fontWeight: 900, color: "#FFFFFF", margin: 0, display: "flex", alignItems: "center", gap: "8px" }}>
                                    📋 <span>Pegar Paquete Codificado (Air-Gap / Portapapeles)</span>
                                </h3>
                                <span style={{ fontSize: "0.68rem", color: "var(--accent-cyan)", fontFamily: "JetBrains Mono, monospace" }}>Formatos: RED_APP_V1:* o JSON Raw</span>
                            </div>
                            <p style={{ fontSize: "0.78rem", color: "var(--text-secondary)", margin: 0, lineHeight: 1.4 }}>
                                Para dispositivos tácticos aislados sin acceso al explorador de archivos del sistema, pega la cadena Base64 o el contenido del paquete directamente:
                            </p>
                            <textarea
                                rows={6}
                                value={rawImportText}
                                onChange={e => setRawImportText(e.target.value)}
                                placeholder="Pega aquí el paquete RED_APP_V1:... o JSON de la Mini-App..."
                                className="tactical-input"
                                style={{ width: "100%", fontFamily: "JetBrains Mono, monospace", fontSize: "0.75rem", color: "var(--accent-emerald)" }}
                            />
                            <div style={{ display: "flex", gap: "10px", justifyContent: "flex-end" }}>
                                {rawImportText && (
                                    <button
                                        type="button"
                                        onClick={() => {
                                            TacticalAudioEngine.playTap();
                                            setRawImportText('');
                                        }}
                                        style={{ padding: "8px 14px", background: "rgba(255, 255, 255, 0.06)", border: "1px solid rgba(255, 255, 255, 0.14)", borderRadius: "8px", color: "#FFFFFF", fontSize: "0.78rem", fontWeight: 700, cursor: "pointer" }}
                                    >
                                        Limpiar
                                    </button>
                                )}
                                <button
                                    type="button"
                                    onClick={() => handleInstallPackageText(rawImportText)}
                                    disabled={!rawImportText.trim()}
                                    style={{
                                        padding: "8px 18px",
                                        background: rawImportText.trim() ? "linear-gradient(135deg, #00E676 0%, #00E5FF 100%)" : "rgba(255, 255, 255, 0.1)",
                                        border: "none",
                                        borderRadius: "8px",
                                        color: rawImportText.trim() ? "#000000" : "var(--text-muted)",
                                        fontSize: "0.78rem",
                                        fontWeight: 900,
                                        cursor: rawImportText.trim() ? "pointer" : "not-allowed"
                                    }}
                                >
                                    ⚡ Instalar Paquete
                                </button>
                            </div>
                        </div>
                    </div>
                )}

                {/* ── VISTA 4: MALLA P2P EN VIVO (APPS DESCUBIERTAS POR RADIO) ── */}
                {activeTab === 'mesh' && (
                    <div style={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column", overflow: "hidden", padding: isMobile ? "12px" : "16px" }}>
                        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: "8px", marginBottom: "12px" }}>
                            <div>
                                <h3 style={{ fontSize: "0.95rem", fontWeight: 900, color: "#FFFFFF", margin: 0, display: "flex", alignItems: "center", gap: "8px" }}>
                                    📡 <span>Micro-Aplicaciones en la Malla P2P</span>
                                    <span style={{ fontSize: "0.68rem", padding: "2px 8px", background: "rgba(0, 230, 118, 0.15)", border: "1px solid rgba(0, 230, 118, 0.4)", color: "var(--accent-emerald)", borderRadius: "10px", fontFamily: "JetBrains Mono, monospace" }}>
                                        {meshDiscoveredApps.length} Detectadas
                                    </span>
                                </h3>
                                <p style={{ fontSize: "0.75rem", color: "var(--text-secondary)", margin: "4px 0 0 0" }}>
                                    Paquetes y manifiestos de aplicaciones recibidos en vivo a través de canales de radio LoRa, Bluetooth LE y WiFi-Direct.
                                </p>
                            </div>

                            {meshDiscoveredApps.length > 0 && (
                                <button
                                    type="button"
                                    onClick={() => {
                                        TacticalAudioEngine.playTap();
                                        setMeshDiscoveredApps([]);
                                        toast.info("Historial de paquetes de malla limpiado.");
                                    }}
                                    style={{ padding: "6px 12px", background: "rgba(255, 255, 255, 0.06)", border: "1px solid rgba(255, 255, 255, 0.12)", color: "#FFFFFF", borderRadius: "8px", fontSize: "0.72rem", cursor: "pointer" }}
                                >
                                    Limpiar Registro
                                </button>
                            )}
                        </div>

                        {meshDiscoveredApps.length === 0 ? (
                            <div style={{ flex: 1, border: "1px dashed rgba(255, 255, 255, 0.15)", borderRadius: "16px", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: "10px", color: "var(--text-muted)", textAlign: "center", padding: "24px" }}>
                                <div style={{ fontSize: "2.5rem" }}>📡</div>
                                <div style={{ fontSize: "0.9rem", fontWeight: 800, color: "#E2E8F0" }}>Transceptor a la Escucha en Canales de Radio</div>
                                <p style={{ fontSize: "0.75rem", maxWidth: "420px", margin: 0, lineHeight: 1.5 }}>
                                    Cuando los nodos de tu escuadrón o base transmitan aplicaciones soberanas mediante la red de malla descentralizada, aparecerán aquí automáticamente para su instalación con un clic.
                                </p>
                            </div>
                        ) : (
                            <div style={{ flex: 1, overflowY: "auto", display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(min(300px, 100%), 1fr))", gap: "12px" }}>
                                {meshDiscoveredApps.map(item => (
                                    <div
                                        key={item.appId}
                                        style={{
                                            background: "linear-gradient(180deg, rgba(16, 22, 44, 0.8) 0%, rgba(8, 12, 26, 0.9) 100%)",
                                            border: "1px solid rgba(0, 229, 255, 0.25)",
                                            borderRadius: "14px",
                                            padding: "14px",
                                            display: "flex",
                                            flexDirection: "column",
                                            justifyContent: "space-between",
                                            boxShadow: "0 4px 16px rgba(0, 0, 0, 0.5)"
                                        }}
                                    >
                                        <div>
                                            <div style={{ display: "flex", alignItems: "center", gap: "10px", marginBottom: "8px" }}>
                                                <div style={{ width: "40px", height: "40px", borderRadius: "10px", background: "rgba(0, 229, 255, 0.1)", border: "1px solid rgba(0, 229, 255, 0.3)", display: "flex", alignItems: "center", justifyContent: "center", fontSize: "1.3rem" }}>
                                                    {item.manifest.icon || '📱'}
                                                </div>
                                                <div>
                                                    <h4 style={{ fontSize: "0.85rem", fontWeight: 900, color: "#FFFFFF", margin: 0 }}>
                                                        {item.manifest.name}
                                                    </h4>
                                                    <div style={{ fontSize: "0.68rem", color: "var(--accent-cyan)", fontFamily: "JetBrains Mono, monospace" }}>
                                                        v{item.manifest.version} • {item.manifest.category}
                                                    </div>
                                                </div>
                                            </div>
                                            <p style={{ fontSize: "0.75rem", color: "var(--text-secondary)", margin: "0 0 8px 0", lineHeight: 1.3 }}>
                                                {item.manifest.description}
                                            </p>
                                            <div style={{ fontSize: "0.65rem", color: "var(--text-muted)", fontFamily: "JetBrains Mono, monospace", marginBottom: "10px" }}>
                                                <div>Autor: {item.authorDid?.slice(0, 16)}...</div>
                                                <div>Recibido: {new Date(item.timestamp).toLocaleTimeString()}</div>
                                            </div>
                                        </div>

                                        <div style={{ display: "flex", gap: "8px", paddingTop: "10px", borderTop: "1px solid rgba(255, 255, 255, 0.08)" }}>
                                            {item.pkg && (
                                                <button
                                                    type="button"
                                                    onClick={() => copyToClipboard(item.pkg!, 'Paquete Malla')}
                                                    style={{ padding: "6px 10px", background: "rgba(255, 255, 255, 0.06)", border: "1px solid rgba(255, 255, 255, 0.12)", color: "#FFFFFF", borderRadius: "8px", fontSize: "0.72rem", cursor: "pointer" }}
                                                    title="Copiar paquete firmado base64"
                                                >
                                                    📋 Copiar
                                                </button>
                                            )}
                                            <button
                                                type="button"
                                                onClick={() => handleInstallDiscoveredApp(item)}
                                                style={{
                                                    flex: 1,
                                                    padding: "6px 12px",
                                                    background: "linear-gradient(135deg, #00E676 0%, #00E5FF 100%)",
                                                    border: "none",
                                                    color: "#000000",
                                                    fontWeight: 900,
                                                    borderRadius: "8px",
                                                    fontSize: "0.75rem",
                                                    cursor: "pointer"
                                                }}
                                            >
                                                ⚡ Instalar e Iniciar
                                            </button>
                                        </div>
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>
                )}
            </div>
        </div>
    );
};

/**
 * vsSgafFieldApp.ts — Mini-App Corporativa SGAF Campo (Vega y Sánchez Consultores S.A.C.)
 *
 * Opera dentro del sandbox de RED aprovechando almacenamiento aislado, identidad criptográfica,
 * sensores GPS, portapapeles, IA local y sincronización P2P multi-brigada sobre la malla RED
 * (`vs_sgaf_conteos_v1`) con exportación JSON/CSV 100% compatible con `sgaf_core/parsers/book_parser.py`.
 */

import { RedAppBundle } from '../RedSDKTypes';

export const vsSgafFieldAppBundle: RedAppBundle = {
    manifest: {
        id: 'com.vegaysanchez.sgaf-campo',
        name: 'SGAF Campo — Vega y Sánchez',
        version: '1.0.0',
        description:
            'Colector móvil corporativo de Activos Fijos (NIC 16) y Existencias (NIC 2) con sincronización P2P multi-brigada sobre malla RED y exportación compatible con VS-SGAF.',
        author: {
            name: 'Vega y Sánchez Consultores S.A.C.',
            did: 'did:red:vegaysanchez-sgaf-v1',
            website: 'https://vegaysanchez.github.io/',
        },
        icon: '📋',
        category: 'utility',
        permissions: ['identity', 'storage', 'mesh_pubsub', 'mesh_direct', 'sensors', 'clipboard', 'ai'],
        entryPoint: 'index.html',
        createdAt: 1797000000000,
        updatedAt: 1797000000000,
    },
    files: {
        'index.html': `<!DOCTYPE html>
<html lang="es">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0, interactive-widget=resizes-content">
    <title>SGAF Campo — Vega y Sánchez</title>
    <link rel="stylesheet" href="style.css">
</head>
<body>
    <header class="vs-header">
        <div class="vs-brand">
            <span class="vs-badge">V&amp;S</span>
            <div>
                <h1>SGAF Campo — Vega y Sánchez</h1>
                <p id="brigade-meta" class="vs-sub">Brigadista: conectando identidad...</p>
            </div>
        </div>
        <div class="vs-header-actions">
            <button type="button" id="btn-solar" class="btn-outline">Modo Solar</button>
            <button type="button" id="btn-sync-mesh" class="btn-gold">Sincronizar Malla</button>
        </div>
    </header>

    <section class="vs-stats">
        <div class="stat-box">
            <span class="stat-label">Activos Fijos</span>
            <strong id="stat-af">0</strong>
        </div>
        <div class="stat-box">
            <span class="stat-label">Existencias</span>
            <strong id="stat-ex">0</strong>
        </div>
        <div class="stat-box">
            <span class="stat-label">Malla Sync</span>
            <strong id="stat-sync">0</strong>
        </div>
        <div class="stat-box">
            <span class="stat-label">Pendientes</span>
            <strong id="stat-pending">0</strong>
        </div>
    </section>

    <section class="vs-card">
        <div class="project-bar">
            <label for="inp-project">Proyecto / Almacén:</label>
            <input type="text" id="inp-project" placeholder="Ej. INV-2026-ALMACEN-CENTRAL">
        </div>
        <div class="mode-tabs">
            <button type="button" id="tab-af" class="mode-btn active">Activo Fijo (NIC 16)</button>
            <button type="button" id="tab-ex" class="mode-btn">Existencias (NIC 2)</button>
        </div>

        <form id="capture-form">
            <div class="grid-2">
                <div class="field">
                    <label id="lbl-code" for="inp-code">Código / Marbete *</label>
                    <input type="text" id="inp-code" required placeholder="AF-1001">
                </div>
                <div class="field inline-check">
                    <label for="chk-keep-code">
                        <input type="checkbox" id="chk-keep-code">
                        Mantener código original / SBN
                    </label>
                    <small id="edit-badge" class="edit-pill hidden">Editando registro</small>
                </div>
            </div>

            <div class="field">
                <label for="inp-desc">Descripción *</label>
                <input type="text" id="inp-desc" required placeholder="Ej. Laptop Dell Latitude 5440 / Bomba centrífuga">
            </div>

            <div id="af-fields">
                <div class="grid-3">
                    <div class="field">
                        <label for="inp-brand">Marca</label>
                        <input type="text" id="inp-brand" placeholder="Dell / Caterpillar">
                    </div>
                    <div class="field">
                        <label for="inp-model">Modelo</label>
                        <input type="text" id="inp-model" placeholder="Latitude 5440">
                    </div>
                    <div class="field">
                        <label for="inp-serial">Serie / VIN</label>
                        <input type="text" id="inp-serial" placeholder="S/N de fábrica">
                    </div>
                </div>
                <div class="grid-2">
                    <div class="field">
                        <label for="sel-af-state">Estado Físico (Ross-Heidecke)</label>
                        <select id="sel-af-state">
                            <option value="OPTIMO">1 — Óptimo / Nuevo</option>
                            <option value="BUENO" selected>2 — Bueno (Operativo)</option>
                            <option value="REGULAR">3 — Regular</option>
                            <option value="MALO">4 — Malo</option>
                            <option value="CHATARRA">5 — Chatarra / RAEE</option>
                        </select>
                    </div>
                    <div class="field">
                        <label for="inp-owner">Responsable / Área</label>
                        <input type="text" id="inp-owner" placeholder="Usuario o jefatura">
                    </div>
                </div>
            </div>

            <div id="ex-fields" class="hidden">
                <div class="grid-3">
                    <div class="field">
                        <label for="inp-qty">Cantidad Contada *</label>
                        <input type="number" id="inp-qty" step="0.01" min="0" value="1">
                    </div>
                    <div class="field">
                        <label for="sel-unit">Unidad</label>
                        <select id="sel-unit">
                            <option value="UND">UND</option>
                            <option value="KG">KG</option>
                            <option value="CJ">CJ</option>
                            <option value="LT">LT</option>
                            <option value="MT">MT</option>
                        </select>
                    </div>
                    <div class="field">
                        <label for="sel-ex-cond">Condición NIC 2</label>
                        <select id="sel-ex-cond">
                            <option value="OK">OK — Conforme</option>
                            <option value="MERMA">MERMA</option>
                            <option value="DESMEDRO">DESMEDRO</option>
                            <option value="VENCIDO">VENCIDO</option>
                        </select>
                    </div>
                </div>
                <div class="grid-2">
                    <div class="field">
                        <label for="inp-lot">Lote</label>
                        <input type="text" id="inp-lot" placeholder="Lote de fabricación">
                    </div>
                    <div class="field">
                        <label for="inp-exp">Vencimiento FEFO</label>
                        <input type="date" id="inp-exp">
                    </div>
                </div>
            </div>

            <div class="grid-2">
                <div class="field">
                    <label for="inp-loc">Ubicación / Almacén *</label>
                    <input type="text" id="inp-loc" required placeholder="Almacén Principal / Pasillo A">
                </div>
                <div class="field">
                    <label for="inp-gps">Coordenadas GPS</label>
                    <div class="gps-row">
                        <input type="text" id="inp-gps" readonly placeholder="Sin capturar">
                        <button type="button" id="btn-gps" class="btn-outline">GPS</button>
                    </div>
                </div>
            </div>

            <div class="field">
                <label for="inp-obs">Observaciones</label>
                <input type="text" id="inp-obs" placeholder="Detalle físico, etiqueta deteriorada, etc.">
            </div>

            <div class="form-actions">
                <button type="submit" id="btn-save" class="btn-primary">Guardar y Firmar Registro</button>
                <button type="button" id="btn-cancel-edit" class="btn-outline hidden">Cancelar Edición</button>
            </div>
        </form>
    </section>

    <section class="vs-card">
        <div class="export-bar">
            <button type="button" id="btn-export-json" class="btn-outline">Exportar JSON SGAF</button>
            <button type="button" id="btn-export-csv" class="btn-outline">Exportar CSV</button>
            <button type="button" id="btn-share-csv" class="btn-outline">Compartir CSV</button>
            <button type="button" id="btn-copy-summary" class="btn-outline">Copiar Resumen</button>
            <button type="button" id="btn-ai-help" class="btn-outline">Criterio Técnico IA</button>
        </div>
        <div id="ai-box" class="ai-box hidden"></div>
        <div class="search-bar">
            <input type="text" id="inp-search" placeholder="Filtrar por código, descripción, serie o ubicación...">
        </div>
        <div id="records-list" class="records-list"></div>
    </section>

    <script src="app.js"></script>
</body>
</html>`,
        'style.css': `:root {
    --vs-navy: #003366;
    --vs-navy-dark: #061326;
    --vs-gold: #b48a1e;
    --vs-gold-light: #fcd34d;
    --bg: #07101f;
    --card: #0e1a30;
    --border: rgba(252, 211, 77, 0.25);
    --text: #f1f5f9;
    --muted: #94a3b8;
    --input-bg: #162542;
}
body.solar {
    --bg: #f8fafc;
    --card: #ffffff;
    --border: #003366;
    --text: #0f172a;
    --muted: #334155;
    --input-bg: #f1f5f9;
}
* { box-sizing: border-box; margin: 0; padding: 0; font-family: "Calibri", "Segoe UI", system-ui, sans-serif; }
body { background: var(--bg); color: var(--text); padding: 12px 12px 96px; max-width: 960px; margin: 0 auto; }
input, select, textarea, button { scroll-margin-bottom: 120px; }
.hidden { display: none !important; }
.vs-header { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 10px; background: var(--vs-navy); color: #fff; padding: 12px 14px; border-radius: 12px; border-bottom: 3px solid var(--vs-gold); margin-bottom: 12px; }
.vs-brand { display: flex; align-items: center; gap: 10px; }
.vs-badge { background: var(--vs-gold); color: #0b1322; font-weight: 900; padding: 6px 9px; border-radius: 8px; font-size: 13px; }
.vs-header h1 { font-size: 16px; font-weight: 800; }
.vs-sub { font-size: 11px; color: #e2e8f0; }
.vs-header-actions { display: flex; gap: 8px; flex-wrap: wrap; }
.vs-stats { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; margin-bottom: 12px; }
@media (max-width: 600px) { .vs-stats { grid-template-columns: repeat(2, 1fr); } }
.stat-box { background: var(--card); border: 1px solid var(--border); border-radius: 10px; padding: 8px 10px; text-align: center; }
.stat-label { display: block; font-size: 11px; color: var(--muted); }
.stat-box strong { font-size: 18px; color: var(--vs-gold-light); }
body.solar .stat-box strong { color: var(--vs-navy); }
.vs-card { background: var(--card); border: 1px solid var(--border); border-radius: 12px; padding: 12px; margin-bottom: 12px; }
.project-bar { display: flex; gap: 8px; align-items: center; margin-bottom: 10px; flex-wrap: wrap; }
.project-bar label { font-size: 12px; font-weight: 700; color: var(--vs-gold-light); }
body.solar .project-bar label { color: var(--vs-navy); }
.project-bar input { flex: 1 1 220px; }
.mode-tabs { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-bottom: 12px; }
.mode-btn { padding: 9px; border-radius: 8px; border: 1px solid var(--border); background: var(--input-bg); color: var(--text); font-weight: 700; cursor: pointer; font-size: 13px; }
.mode-btn.active { background: var(--vs-navy); color: var(--vs-gold-light); border-color: var(--vs-gold); }
.grid-2 { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
.grid-3 { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 10px; }
@media (max-width: 640px) { .grid-2, .grid-3 { grid-template-columns: 1fr; } }
.field { display: flex; flex-direction: column; gap: 4px; margin-bottom: 9px; }
.field label { font-size: 12px; font-weight: 700; color: var(--muted); }
.inline-check { justify-content: flex-end; }
.inline-check label { display: flex; align-items: center; gap: 6px; color: var(--text); cursor: pointer; }
input[type="text"], input[type="number"], input[type="date"], select { width: 100%; padding: 8px 10px; border-radius: 8px; border: 1px solid var(--border); background: var(--input-bg); color: var(--text); font-size: 13px; }
.gps-row { display: flex; gap: 6px; }
.gps-row input { flex: 1; }
button { cursor: pointer; border-radius: 8px; font-size: 12px; font-weight: 700; padding: 8px 12px; border: 1px solid transparent; }
.btn-primary { background: var(--vs-navy); color: #fff; border-color: var(--vs-gold); flex: 1; padding: 10px 14px; font-size: 13px; }
.btn-gold { background: var(--vs-gold); color: #09111f; }
.btn-outline { background: transparent; color: var(--text); border: 1px solid var(--border); }
.form-actions { display: flex; gap: 8px; margin-top: 6px; }
.edit-pill { background: var(--vs-gold); color: #09111f; padding: 2px 6px; border-radius: 6px; font-size: 11px; width: fit-content; }
.export-bar { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 10px; }
.search-bar { margin-bottom: 10px; }
.ai-box { background: rgba(0, 51, 102, 0.35); border: 1px solid var(--vs-gold); border-radius: 8px; padding: 10px; margin-bottom: 10px; font-size: 12px; white-space: pre-wrap; }
.records-list { display: flex; flex-direction: column; gap: 8px; }
.rec-item { border: 1px solid var(--border); border-radius: 10px; padding: 10px; background: var(--input-bg); display: flex; justify-content: space-between; gap: 10px; align-items: flex-start; }
.rec-main { flex: 1; min-width: 0; }
.rec-title { font-size: 13px; font-weight: 800; color: var(--vs-gold-light); }
body.solar .rec-title { color: var(--vs-navy); }
.rec-sub { font-size: 11px; color: var(--muted); margin-top: 2px; word-break: break-word; }
.rec-actions { display: flex; gap: 6px; flex-shrink: 0; }`,
        'app.js': `(function () {
    const MESH_TOPIC = 'vs_sgaf_conteos_v1';
    const KEY_RECORDS = 'records_v1';
    const KEY_TOMBSTONES = 'tombstones_v1';
    const KEY_PROJECT = 'project_meta_v1';

    let currentMode = 'AF';
    let editingId = null;
    let profile = { did: 'did:red:local-brigade', nickname: 'Brigadista' };
    let records = {};
    let tombstones = {};

    function el(id) {
        return document.getElementById(id);
    }

    function notify(msg, type) {
        if (window.RedSDK && window.RedSDK.ui) {
            window.RedSDK.ui.showToast(msg, type || 'info').catch(function () {});
        }
    }

    function nextCode(prevCode) {
        const m = String(prevCode || '').match(/^(.*?)(\\d+)$/);
        if (!m) return currentMode === 'EX' ? 'SKU-0001' : 'AF-1001';
        const num = String(parseInt(m[2], 10) + 1).padStart(m[2].length, '0');
        return m[1] + num;
    }

    function setMode(mode) {
        currentMode = mode === 'EX' ? 'EX' : 'AF';
        el('tab-af').classList.toggle('active', currentMode === 'AF');
        el('tab-ex').classList.toggle('active', currentMode === 'EX');
        el('af-fields').classList.toggle('hidden', currentMode !== 'AF');
        el('ex-fields').classList.toggle('hidden', currentMode !== 'EX');
        el('lbl-code').textContent = currentMode === 'AF' ? 'Código / Marbete *' : 'SKU / Código Existencia *';
        const curCode = el('inp-code').value.trim();
        if (!editingId && (!curCode || curCode === 'AF-1001' || curCode === 'SKU-0001')) {
            el('inp-code').value = currentMode === 'AF' ? 'AF-1001' : 'SKU-0001';
        }
    }

    async function persistState() {
        if (!window.RedSDK || !window.RedSDK.storage) return;
        await window.RedSDK.storage.setItem(KEY_RECORDS, records);
        await window.RedSDK.storage.setItem(KEY_TOMBSTONES, tombstones);
        await window.RedSDK.storage.setItem(KEY_PROJECT, {
            project: el('inp-project').value.trim() || 'INV-VS-2026',
            lastCode: el('inp-code').value.trim(),
        });
    }

    function activeRecordsList() {
        return Object.values(records)
            .filter(function (r) {
                const tb = tombstones[r.id];
                return !tb || tb.timestamp < r.updatedAt;
            })
            .sort(function (a, b) { return b.updatedAt - a.updatedAt; });
    }

    function updateStats() {
        const list = activeRecordsList();
        let af = 0;
        let ex = 0;
        let synced = 0;
        let pending = 0;
        list.forEach(function (r) {
            if (r.mode === 'EX') ex++;
            else af++;
            if (r.synced) synced++;
            else pending++;
        });
        el('stat-af').textContent = String(af);
        el('stat-ex').textContent = String(ex);
        el('stat-sync').textContent = String(synced);
        el('stat-pending').textContent = String(pending);
    }

    function renderRecords() {
        const q = (el('inp-search').value || '').trim().toLowerCase();
        const list = activeRecordsList().filter(function (r) {
            if (!q) return true;
            const hay = [r.code, r.description, r.brand, r.model, r.serial, r.location, r.lot]
                .join(' ')
                .toLowerCase();
            return hay.includes(q);
        });

        const box = el('records-list');
        box.innerHTML = '';
        if (list.length === 0) {
            box.innerHTML = '<div class="rec-sub">Sin registros en este almacén aún.</div>';
            updateStats();
            return;
        }

        list.forEach(function (r) {
            const item = document.createElement('div');
            item.className = 'rec-item';

            const main = document.createElement('div');
            main.className = 'rec-main';

            const title = document.createElement('div');
            title.className = 'rec-title';
            title.textContent = '[' + r.mode + '] ' + r.code + ' — ' + r.description;

            const sub = document.createElement('div');
            sub.className = 'rec-sub';
            const detail = r.mode === 'AF'
                ? ('Marca: ' + (r.brand || '-') + ' | Serie: ' + (r.serial || '-') + ' | Est: ' + r.state)
                : ('Cant: ' + r.qty + ' ' + r.unit + ' | Lote: ' + (r.lot || '-') + ' | Cond: ' + r.condition);
            sub.textContent = detail + ' | Ubic: ' + r.location + ' | ' + (r.synced ? 'Mesh OK' : 'Local');

            main.appendChild(title);
            main.appendChild(sub);

            const actions = document.createElement('div');
            actions.className = 'rec-actions';

            const btnEdit = document.createElement('button');
            btnEdit.type = 'button';
            btnEdit.className = 'btn-outline';
            btnEdit.textContent = 'Editar';
            btnEdit.onclick = function () { startEdit(r.id); };

            const btnDel = document.createElement('button');
            btnDel.type = 'button';
            btnDel.className = 'btn-outline';
            btnDel.textContent = 'Anular';
            btnDel.onclick = function () { deleteRecord(r.id); };

            actions.appendChild(btnEdit);
            actions.appendChild(btnDel);

            item.appendChild(main);
            item.appendChild(actions);
            box.appendChild(item);
        });
        updateStats();
    }

    function startEdit(id) {
        const r = records[id];
        if (!r) return;
        editingId = id;
        setMode(r.mode);
        el('inp-code').value = r.code || '';
        el('inp-desc').value = r.description || '';
        el('inp-brand').value = r.brand || '';
        el('inp-model').value = r.model || '';
        el('inp-serial').value = r.serial || '';
        const legacyStateMap = { B: 'BUENO', R: 'REGULAR', M: 'MALO', C: 'CHATARRA' };
        el('sel-af-state').value = legacyStateMap[r.state] || r.state || 'BUENO';
        el('inp-owner').value = r.owner || '';
        el('inp-qty').value = String(r.qty != null ? r.qty : 1);
        el('sel-unit').value = r.unit || 'UND';
        el('sel-ex-cond').value = r.condition || 'OK';
        el('inp-lot').value = r.lot || '';
        el('inp-exp').value = r.expiry || '';
        el('inp-loc').value = r.location || '';
        el('inp-gps').value = r.gps || '';
        el('inp-obs').value = r.obs || '';
        el('edit-badge').classList.remove('hidden');
        el('btn-cancel-edit').classList.remove('hidden');
        el('btn-save').textContent = 'Actualizar y Re-firmar';
    }

    function cancelEdit() {
        editingId = null;
        el('edit-badge').classList.add('hidden');
        el('btn-cancel-edit').classList.add('hidden');
        el('btn-save').textContent = 'Guardar y Firmar Registro';
    }

    function mergeRemoteRecord(remote) {
        if (!remote || !remote.id) return false;
        const local = records[remote.id];
        if (
            !local ||
            remote.updatedAt > local.updatedAt ||
            (remote.updatedAt === local.updatedAt && String(remote.authorDid) > String(local.authorDid))
        ) {
            records[remote.id] = Object.assign({}, remote, { synced: true });
            return true;
        }
        return false;
    }

    function mergeRemoteTombstone(tb) {
        if (!tb || !tb.id) return false;
        const localTb = tombstones[tb.id];
        if (!localTb || tb.timestamp > localTb.timestamp) {
            tombstones[tb.id] = tb;
            return true;
        }
        return false;
    }

    async function broadcastMesh(payload) {
        if (!window.RedSDK || !window.RedSDK.mesh) return false;
        try {
            await window.RedSDK.mesh.broadcast(MESH_TOPIC, payload);
            return true;
        } catch {
            return false;
        }
    }

    async function deleteRecord(id) {
        const tb = { id: id, timestamp: Date.now(), authorDid: profile.did };
        tombstones[id] = tb;
        await persistState();
        await broadcastMesh({ kind: 'TOMBSTONE', tombstone: tb });
        renderRecords();
        notify('Registro anulado en el lote local y malla.', 'warning');
    }

    async function handleSave(ev) {
        ev.preventDefault();
        const code = el('inp-code').value.trim();
        const desc = el('inp-desc').value.trim();
        const loc = el('inp-loc').value.trim();
        if (!code || !desc || !loc) {
            notify('Código, descripción y ubicación son obligatorios.', 'error');
            return;
        }

        const now = Date.now();
        const id = editingId || (code + '_' + now.toString(36) + '_' + Math.random().toString(16).slice(2, 6));
        const rawQty = parseFloat(el('inp-qty').value);
        const safeQty = Number.isFinite(rawQty) && rawQty >= 0 ? rawQty : 1;
        const isAf = currentMode === 'AF';
        const rec = {
            id: id,
            project: el('inp-project').value.trim() || 'INV-VS-2026',
            mode: currentMode,
            code: code,
            description: desc,
            brand: isAf ? el('inp-brand').value.trim() : '',
            model: isAf ? el('inp-model').value.trim() : '',
            serial: isAf ? el('inp-serial').value.trim() : '',
            state: isAf ? el('sel-af-state').value : '',
            owner: isAf ? el('inp-owner').value.trim() : '',
            qty: isAf ? 1 : safeQty,
            unit: isAf ? 'UND' : el('sel-unit').value,
            condition: isAf ? '' : el('sel-ex-cond').value,
            lot: isAf ? '' : el('inp-lot').value.trim(),
            expiry: isAf ? '' : el('inp-exp').value,
            location: loc,
            gps: el('inp-gps').value.trim(),
            obs: el('inp-obs').value.trim(),
            authorDid: profile.did,
            brigadista: profile.nickname,
            updatedAt: now,
            signature: '',
            synced: false,
        };

        if (window.RedSDK && window.RedSDK.identity) {
            try {
                const signed = await window.RedSDK.identity.signData(
                    JSON.stringify({ id: rec.id, code: rec.code, mode: rec.mode, qty: rec.qty, updatedAt: rec.updatedAt })
                );
                rec.signature = signed.signature || '';
            } catch {}
        }

        const sent = await broadcastMesh({ kind: 'UPSERT', record: rec });
        rec.synced = sent;
        records[id] = rec;
        await persistState();

        const keepCode = el('chk-keep-code').checked;
        const wasEdit = Boolean(editingId);
        cancelEdit();
        el('inp-desc').value = '';
        el('inp-obs').value = '';
        if (isAf) {
            el('inp-serial').value = '';
        } else {
            el('inp-lot').value = '';
            el('inp-exp').value = '';
        }
        if (!wasEdit && !keepCode) {
            el('inp-code').value = nextCode(code);
        }
        renderRecords();
        notify(wasEdit ? 'Registro actualizado.' : 'Registro guardado y firmado.', 'success');
    }

    async function downloadFile(filename, mime, content, share) {
        if (window.RedSDK && window.RedSDK.storage && typeof window.RedSDK.storage.exportFile === 'function') {
            try {
                return await window.RedSDK.storage.exportFile(filename, content, mime, Boolean(share));
            } catch {}
        }
        const blob = new Blob([content], { type: mime });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
        return { saved: true, native: false, path: filename, shared: false };
    }

    async function exportJson() {
        const proj = (el('inp-project').value.trim() || 'INV-VS-2026').replace(/[^a-zA-Z0-9_-]+/g, '_');
        const dateTag = new Date().toISOString().slice(0, 10);
        const batch = {
            format: 'SGAF-RED-BATCH-V1',
            company: 'Vega y Sánchez Consultores S.A.C.',
            ruc: '20536779320',
            project: proj,
            exportedAt: new Date().toISOString(),
            brigade: profile,
            records: activeRecordsList(),
        };
        const res = await downloadFile('sgaf_red_lote_' + proj + '_' + dateTag + '.json', 'application/json;charset=utf-8', JSON.stringify(batch, null, 2), false);
        notify(res && res.native ? ('Lote JSON guardado en ' + res.path) : 'Lote JSON SGAF exportado.', 'success');
    }

    function csvCell(v) {
        const s = String(v == null ? '' : v).replace(/"/g, '""');
        return '"' + s + '"';
    }

    async function exportCsv(share) {
        const modeList = activeRecordsList().filter(function (r) { return r.mode === currentMode; });
        if (modeList.length === 0) {
            notify('No hay registros de ' + (currentMode === 'AF' ? 'Activos Fijos' : 'Existencias') + ' para exportar.', 'warning');
            return;
        }
        const proj = (el('inp-project').value.trim() || 'INV-VS-2026').replace(/[^a-zA-Z0-9_-]+/g, '_');
        const dateTag = new Date().toISOString().slice(0, 10);
        const headers = [
            'CODIGO', 'DESCRIPCION', 'MARCA', 'MODELO', 'SERIE', 'UBICACION', 'ESTADO',
            'CANTIDAD_FISICA', 'UNIDAD', 'LOTE', 'VENCIMIENTO', 'OBSERVACIONES', 'MODO', 'RESPONSABLE', 'GPS', 'BRIGADISTA', 'TIMESTAMP', 'FIRMA'
        ];
        const rows = [headers.join(',')];
        modeList.forEach(function (r) {
            rows.push([
                r.code, r.description, r.brand, r.model, r.serial, r.location,
                r.mode === 'AF' ? r.state : r.condition, r.qty, r.unit, r.lot, r.expiry, r.obs,
                r.mode, r.owner, r.gps, r.brigadista, new Date(r.updatedAt).toISOString(), r.signature
            ].map(csvCell).join(','));
        });
        const res = await downloadFile('sgaf_red_' + currentMode + '_' + proj + '_' + dateTag + '.csv', 'text/csv;charset=utf-8', '\\uFEFF' + rows.join('\\n'), Boolean(share));
        notify(res && res.native ? ('CSV ' + currentMode + ' (' + modeList.length + ' reg.) guardado en ' + res.path) : ('CSV ' + currentMode + ' compatible con SGAF exportado.'), 'success');
    }

    async function copySummary() {
        const list = activeRecordsList();
        const text = JSON.stringify({
            format: 'SGAF-RED-BATCH-V1',
            project: el('inp-project').value.trim() || 'INV-VS-2026',
            total: list.length,
            records: list,
        }, null, 2);
        if (window.RedSDK && window.RedSDK.clipboard) {
            await window.RedSDK.clipboard.writeText(text);
            notify('Resumen JSON copiado al portapapeles.', 'success');
        }
    }

    async function askAiCriteria() {
        const box = el('ai-box');
        box.classList.remove('hidden');
        box.textContent = 'Consultando criterio técnico local...';
        if (!window.RedSDK || !window.RedSDK.ai) {
            box.textContent = 'IA local no disponible en este contexto.';
            return;
        }
        try {
            const prompt = currentMode === 'AF'
                ? 'Resume en 4 puntos los criterios B, R, M y C para calificación física de activos fijos en almacén según Ross-Heidecke / RNT Perú.'
                : 'Resume en 4 puntos cómo clasificar existencias OK, Merma y Desmedro/Vencido bajo NIC 2 en conteo de almacén.';
            const res = await window.RedSDK.ai.prompt(prompt);
            box.textContent = res && res.response ? res.response : 'Sin respuesta.';
        } catch (err) {
            box.textContent = 'Error consultando IA: ' + (err && err.message ? err.message : 'desconocido');
        }
    }

    async function init() {
        el('tab-af').onclick = function () { setMode('AF'); };
        el('tab-ex').onclick = function () { setMode('EX'); };
        el('btn-solar').onclick = function () { document.body.classList.toggle('solar'); };
        el('capture-form').onsubmit = handleSave;
        el('btn-cancel-edit').onclick = cancelEdit;
        el('inp-search').oninput = renderRecords;
        el('btn-export-json').onclick = function () { exportJson(); };
        el('btn-export-csv').onclick = function () { exportCsv(false); };
        el('btn-share-csv').onclick = function () { exportCsv(true); };
        el('btn-copy-summary').onclick = copySummary;
        el('btn-ai-help').onclick = askAiCriteria;

        el('btn-gps').onclick = async function () {
            if (!window.RedSDK || !window.RedSDK.sensors) return;
            try {
                const loc = await window.RedSDK.sensors.getLocation();
                if (loc && loc.latitude != null && loc.longitude != null) {
                    el('inp-gps').value = Number(loc.latitude).toFixed(5) + ', ' + Number(loc.longitude).toFixed(5);
                } else {
                    notify('GPS sin señal disponible.', 'warning');
                }
            } catch {
                notify('Permiso de sensores requerido para GPS.', 'warning');
            }
        };

        el('btn-sync-mesh').onclick = async function () {
            const list = activeRecordsList();
            const ok = await broadcastMesh({
                kind: 'SYNC_BATCH',
                records: list,
                tombstones: Object.values(tombstones),
            });
            if (ok) {
                list.forEach(function (r) { records[r.id].synced = true; });
                await persistState();
                renderRecords();
                notify('Lote difundido a brigadas por malla RED (' + list.length + ' registros).', 'success');
            } else {
                notify('Sin pares en malla o permiso mesh_pubsub denegado.', 'warning');
            }
        };

        if (window.RedSDK) {
            try {
                if (window.RedSDK.identity) {
                    const p = await window.RedSDK.identity.getProfile();
                    if (p && p.did) profile = p;
                }
            } catch {}
            el('brigade-meta').textContent = 'Brigadista: ' + (profile.nickname || 'Operador') + ' (' + String(profile.did || '').slice(0, 18) + ')';

            try {
                if (window.RedSDK.storage) {
                    const savedRecs = await window.RedSDK.storage.getItem(KEY_RECORDS);
                    if (savedRecs && typeof savedRecs === 'object') records = savedRecs;
                    const savedTbs = await window.RedSDK.storage.getItem(KEY_TOMBSTONES);
                    if (savedTbs && typeof savedTbs === 'object') tombstones = savedTbs;
                    const savedMeta = await window.RedSDK.storage.getItem(KEY_PROJECT);
                    if (savedMeta && savedMeta.project) el('inp-project').value = savedMeta.project;
                }
            } catch {}

            try {
                if (window.RedSDK.mesh) {
                    await window.RedSDK.mesh.subscribe(MESH_TOPIC, async function (evt) {
                        const data = evt && evt.payload ? evt.payload : evt;
                        if (!data || !data.kind) return;
                        let changed = false;
                        if (data.kind === 'UPSERT' && data.record) {
                            changed = mergeRemoteRecord(data.record);
                        } else if (data.kind === 'TOMBSTONE' && data.tombstone) {
                            changed = mergeRemoteTombstone(data.tombstone);
                        } else if (data.kind === 'SYNC_BATCH') {
                            (data.records || []).forEach(function (r) { if (mergeRemoteRecord(r)) changed = true; });
                            (data.tombstones || []).forEach(function (t) { if (mergeRemoteTombstone(t)) changed = true; });
                        } else if (data.kind === 'SYNC_REQ') {
                            await broadcastMesh({
                                kind: 'SYNC_BATCH',
                                records: activeRecordsList(),
                                tombstones: Object.values(tombstones),
                            });
                        }
                        if (changed) {
                            await persistState();
                            renderRecords();
                        }
                    });
                }
            } catch {}
        }

        if (!el('inp-project').value.trim()) {
            el('inp-project').value = 'INV-VS-2026';
        }
        setMode('AF');
        renderRecords();
    }

    window.addEventListener('DOMContentLoaded', init);
})();`,
    },
};

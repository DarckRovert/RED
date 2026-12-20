import { AmberAlert, AmberAlertCreate, AmberSighting, SosBeacon, TriageReport, TriageReportRecord, EmergencyBeaconRecord } from './types';
import { fetchWithFallback, getStored, setStored, hashStringSha256, sha256Hex, stripExifCanvas, STORAGE_KEYS, getApiHost } from './core';

export async function getAmberAlerts(includeResolved = false): Promise<AmberAlert[]> {
    const url = includeResolved ? '/api/amber/alerts?all=true' : '/api/amber/alerts';
    const res = await fetchWithFallback<any>(url, undefined, () => {
        const alerts = getStored<AmberAlert[]>(STORAGE_KEYS.AMBER_ALERTS, []);
        const nowSecs = Math.floor(Date.now() / 1000);
        if (includeResolved) {
            return alerts;
        }
        return alerts.filter(a => a.status === 'Active' && (!a.expires_at || a.expires_at > nowSecs));
    });
    if (Array.isArray(res)) return res;
    if (res && typeof res === 'object') {
        if (Array.isArray(res.alerts)) return res.alerts;
        if (Array.isArray(res.value)) return res.value;
    }
    return [];
}

/** Obtener alerta específica por ID (incluye foto) */
export async function getAmberAlert(id: string): Promise<AmberAlert> {
    return fetchWithFallback(`/api/amber/alerts/${id}`, undefined, () => {
        const alerts = getStored<AmberAlert[]>(STORAGE_KEYS.AMBER_ALERTS, []);
        const found = alerts.find(a => a.id === id);
        if (found) return found;
        throw new Error(`AMBER alert ${id} no encontrada`);
    });
}

/** Firmar payload AMBER canónico con la clave Ed25519 del nodo local */
export async function signAmberPayload(payload: string): Promise<{ authority_node_id: string; authority_signature: string }> {
    return await fetchWithFallback<{ authority_node_id: string; authority_signature: string }>('/api/amber/sign', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ payload }),
    });
}

/** Crear nueva alerta AMBER (requiere autoridad) */
export async function createAmberAlert(payload: AmberAlertCreate): Promise<{ ok: boolean; alert: AmberAlert }> {
    const res = await fetchWithFallback<{ ok: boolean; alert: AmberAlert }>('/api/amber/alert', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
    }, async () => {
        const identity = await getApiHost().getIdentity();
        if (!identity || !identity.identity_hash) {
            throw new Error('Identidad de nodo requerida para emitir alerta AMBER');
        }
        const now = Date.now();
        const idHash = await hashStringSha256(`amber_${now}_${payload.name}`);

        const isNullIsland = (typeof payload.last_seen_lat === 'number' && typeof payload.last_seen_lon === 'number')
            && (Math.abs(payload.last_seen_lat) < 0.0001 && Math.abs(payload.last_seen_lon) < 0.0001);

        const safeLat = (!isNullIsland && typeof payload.last_seen_lat === 'number' && isFinite(payload.last_seen_lat))
            ? payload.last_seen_lat : undefined;
        const safeLon = (!isNullIsland && typeof payload.last_seen_lon === 'number' && isFinite(payload.last_seen_lon))
            ? payload.last_seen_lon : undefined;

        const alert: AmberAlert = {
            id: `amber_${now}_${idHash.slice(0, 8)}`,
            name: payload.name,
            age: payload.age,
            description: payload.description,
            photo_b64: payload.photo_b64,
            last_seen_lat: safeLat,
            last_seen_lon: safeLon,
            last_seen_location: payload.last_seen_location,
            issued_at: Math.floor(now / 1000),
            expires_at: Math.floor(now / 1000) + (payload.ttl_secs || 86400),
            authority_node_id: payload.authority_node_id || `did:red:${identity.identity_hash.slice(0, 12)}`,
            authority_signature: payload.authority_signature || identity.public_key || identity.identity_hash,
            status: 'Active',
            sighting_count: 0,
        };
        return { ok: true, alert };
    });

    const createdAlert = res.alert;
    if (createdAlert) {
        // 1. Sincronizar en almacenamiento local siempre
        const alerts = getStored<AmberAlert[]>(STORAGE_KEYS.AMBER_ALERTS, []);
        const idx = alerts.findIndex(a => a.id === createdAlert.id);
        if (idx >= 0) {
            alerts[idx] = createdAlert;
        } else {
            alerts.unshift(createdAlert);
        }
        if (alerts.length > 200) alerts.length = 200;
        setStored(STORAGE_KEYS.AMBER_ALERTS, alerts);

        // 2. Difundir inmediatamente en la malla táctica P2P
        try {
            const { meshRouter } = await import('../lib/mesh/meshRouter');
            const payloadBytes = new TextEncoder().encode(JSON.stringify({
                id: createdAlert.id,
                msg_type: 'amber_alert',
                alert: createdAlert,
                timestamp: createdAlert.issued_at
            }));
            await meshRouter.send('ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff', payloadBytes);
        } catch (e) {
            console.warn('[RED:AMBER] Error al difundir alerta AMBER en malla:', e);
        }

        // 3. Notificar a toda la interfaz reactiva
        if (typeof window !== 'undefined') {
            window.dispatchEvent(new CustomEvent('red_amber_updated'));
        }
    }

    return res;
}

/** Resolver alerta (persona encontrada) */
export async function resolveAmberAlert(
    id: string,
    payload: { authority_node_id: string; authority_signature: string; resolution_notes?: string }
): Promise<{ ok: boolean; alert: AmberAlert }> {
    const res = await fetchWithFallback<{ ok: boolean; alert: AmberAlert }>(`/api/amber/alerts/${id}/resolve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
    }, async () => {
        const alerts = getStored<AmberAlert[]>(STORAGE_KEYS.AMBER_ALERTS, []);
        const target = alerts.find(a => a.id === id);
        if (!target) throw new Error(`Alerta AMBER ${id} no existe`);
        target.status = 'Resolved';
        target.resolution_notes = payload.resolution_notes;
        return { ok: true, alert: target };
    });

    // 1. Actualizar estado en almacenamiento local incondicionalmente
    const alerts = getStored<AmberAlert[]>(STORAGE_KEYS.AMBER_ALERTS, []);
    const target = alerts.find(a => a.id === id);
    if (target) {
        target.status = 'Resolved';
        target.resolution_notes = payload.resolution_notes;
        setStored(STORAGE_KEYS.AMBER_ALERTS, alerts);
    }

    // 2. Difundir paquete de resolución en la malla táctica P2P
    try {
        const { meshRouter } = await import('../lib/mesh/meshRouter');
        const payloadBytes = new TextEncoder().encode(JSON.stringify({
            id: `resolve_${id}`,
            msg_type: 'amber_resolved',
            alert_id: id,
            resolution_notes: payload.resolution_notes,
            timestamp: Math.floor(Date.now() / 1000)
        }));
        await meshRouter.send('ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff', payloadBytes);
    } catch (e) {
        console.warn('[RED:AMBER] Error al difundir resolución AMBER en malla:', e);
    }

    // 3. Notificación reactiva local inmediata para cerrar banners
    if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('red_amber_updated'));
    }

    return res;
}

/** Reportar avistamiento con propagación dual (Backend + Malla P2P) */
export async function reportSighting(
    alertId: string,
    payload: { lat?: number; lon?: number; notes?: string }
): Promise<{ ok: boolean }> {
    // 1. Actualizar contador de avistamientos localmente incondicionalmente
    const alerts = getStored<AmberAlert[]>(STORAGE_KEYS.AMBER_ALERTS, []);
    const target = alerts.find(a => a.id === alertId);
    if (target) {
        target.sighting_count = (target.sighting_count || 0) + 1;
        setStored(STORAGE_KEYS.AMBER_ALERTS, alerts);
    }

    // 2. Difundir avistamiento incondicionalmente a la malla táctica P2P
    try {
        const { meshRouter } = await import('../lib/mesh/meshRouter');
        const payloadBytes = new TextEncoder().encode(JSON.stringify({
            id: `sighting_${alertId}_${Date.now()}`,
            msg_type: 'amber_sighting',
            alert_id: alertId,
            lat: payload.lat,
            lon: payload.lon,
            notes: payload.notes,
            timestamp: Math.floor(Date.now() / 1000)
        }));
        await meshRouter.send('ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff', payloadBytes);
    } catch (e) {
        console.warn('[RED:AMBER] Error al difundir avistamiento en malla:', e);
    }

    // 3. Notificación reactiva local
    if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('red_amber_updated'));
    }

    // 4. Envío al backend
    return fetchWithFallback(`/api/amber/alerts/${alertId}/sighting`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
    }, async () => {
        return { ok: true };
    });
}

// ─── v19.0: Funciones API Guardian ───────────────────────────────────────────


export async function emitSos(payload: {
    sender_name: string;
    lat?: number;
    lon?: number;
    altitude?: number;
    battery_level: number;
    note: string;
}): Promise<{ ok: boolean; sos: SosBeacon }> {
    return fetchWithFallback('/api/sos/broadcast', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
    }, async () => {
        const identity = await getApiHost().getIdentity();
        if (!identity || !identity.identity_hash) {
            throw new Error('Identidad de nodo no inicializada para emitir baliza SOS');
        }
        const now = Date.now();
        const sender_did = `did:red:${identity.identity_hash.slice(0, 12)}`;
        
        let battLevel = payload.battery_level;
        if (!battLevel && typeof navigator !== 'undefined' && 'getBattery' in navigator) {
            try {
                const b: any = await (navigator as any).getBattery();
                battLevel = Math.round((b.level || 1) * 100);
            } catch {}
        }

        const isNullIsland = (typeof payload.lat === 'number' && typeof payload.lon === 'number')
            && (Math.abs(payload.lat) < 0.0001 && Math.abs(payload.lon) < 0.0001);

        const safeLat = (!isNullIsland && typeof payload.lat === 'number' && isFinite(payload.lat))
            ? payload.lat : undefined;
        const safeLon = (!isNullIsland && typeof payload.lon === 'number' && isFinite(payload.lon))
            ? payload.lon : undefined;
        const safeAlt = (typeof payload.altitude === 'number' && isFinite(payload.altitude))
            ? payload.altitude : undefined;

        const idHash = await sha256Hex(`sos_${now}_${sender_did}`);
        const sosId = `sos_${now}_${idHash.slice(0, 8)}`;
        const sos: SosBeacon = {
            id: sosId,
            beacon_id: sosId,
            sender_did,
            sender_name: payload.sender_name || identity.nickname || 'Operador',
            lat: safeLat,
            lon: safeLon,
            altitude: safeAlt,
            timestamp: now,
            battery_level: battLevel || 100,
            note: payload.note || 'ALERTA SOS SOLICITANDO AUXILIO',
            is_active: true,
            signature: await sha256Hex(`sos_${now}_${safeLat ?? 'none'}_${safeLon ?? 'none'}`),
        };
        const beacons = getStored<SosBeacon[]>(STORAGE_KEYS.SOS_BEACONS, []);
        beacons.unshift(sos);
        if (beacons.length > 200) beacons.length = 200;
        setStored(STORAGE_KEYS.SOS_BEACONS, beacons);

        // Sincronizar en STORAGE_KEYS.EMERGENCY_BEACONS
        const emergList = getStored<EmergencyBeaconRecord[]>(STORAGE_KEYS.EMERGENCY_BEACONS, []);
        emergList.unshift({
            id: sos.id,
            beacon_id: sos.id,
            beacon_type: 'general_sos',
            distress_type: 'SOS_GENERAL',
            lat: sos.lat || 0,
            latitude: sos.lat,
            lon: sos.lon || 0,
            longitude: sos.lon,
            altitude: sos.altitude,
            message: sos.note,
            custom_note: sos.note,
            battery_pct: sos.battery_level,
            sender_did: sos.sender_did,
            timestamp: sos.timestamp,
            is_active: true,
            active: true
        });
        if (emergList.length > 200) emergList.length = 200;
        setStored(STORAGE_KEYS.EMERGENCY_BEACONS, emergList);

        // Sincronizar reactivamente en Zustand
        try {
            const { useRedStore } = await import('../store/useRedStore');
            useRedStore.getState().addSosBeacon(sos);
        } catch {}

        // Broadcast SOS packet across P2P Mesh
        try {
            const { meshRouter } = await import('../lib/mesh/meshRouter');
            const payloadBytes = new TextEncoder().encode(JSON.stringify({
                id: sos.id,
                beacon_id: sos.id,
                sos_id: sos.id,
                msg_type: 'sos_beacon',
                beacon: sos,
                sender: sos.sender_did,
                timestamp: sos.timestamp
            }));
            await meshRouter.send('ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff', payloadBytes);
        } catch {}

        // Sincronizar e iniciar latidos periódicos automáticos en MeshSosBeaconEngine con ID canónico
        try {
            const { meshSosBeacon } = await import('../lib/emergency/MeshSosBeaconEngine');
            await meshSosBeacon.activateSosBeacon({
                id: sos.id,
                coords: { lat: safeLat, lon: safeLon, alt: safeAlt },
                distressType: 'GENERAL_DISTRESS',
                triageColor: 'RED',
                note: sos.note,
                batteryLevel: battLevel || 100
            }, sender_did, sos.sender_name);
        } catch {}

        return { ok: true, sos };
    });
}

/** Desactivar baliza SOS */
export async function resolveSos(sosId: string): Promise<{ ok: boolean; resolved: boolean }> {
    return fetchWithFallback(`/api/sos/resolve/${sosId}`, { method: 'POST' }, async () => {
        const beacons = getStored<SosBeacon[]>(STORAGE_KEYS.SOS_BEACONS, []);
        const target = beacons.find(b => b.id === sosId || b.beacon_id === sosId);
        if (target) {
            target.is_active = false;
            setStored(STORAGE_KEYS.SOS_BEACONS, beacons);
        }

        // Sincronizar en STORAGE_KEYS.EMERGENCY_BEACONS
        const emergList = getStored<EmergencyBeaconRecord[]>(STORAGE_KEYS.EMERGENCY_BEACONS, []);
        const updatedEmerg = emergList.map(b => (b.beacon_id === sosId || b.id === sosId) ? { ...b, active: false } : b);
        setStored(STORAGE_KEYS.EMERGENCY_BEACONS, updatedEmerg);

        // Resolver en el almacén reactivo Zustand
        try {
            const { useRedStore } = await import('../store/useRedStore');
            useRedStore.getState().resolveSosBeacon(sosId);
        } catch {}

        // Broadcast resolution packet across P2P Mesh
        try {
            const { meshRouter } = await import('../lib/mesh/meshRouter');
            const payloadBytes = new TextEncoder().encode(JSON.stringify({
                id: `resolve_${sosId}`,
                msg_type: 'sos_resolve',
                sos_id: sosId,
                beacon_id: sosId,
                sender_did: target?.sender_did,
                timestamp: Date.now()
            }));
            await meshRouter.send('ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff', payloadBytes);
        } catch {}

        // Desactivar motor de latidos periódicos local
        try {
            const { meshSosBeacon } = await import('../lib/emergency/MeshSosBeaconEngine');
            await meshSosBeacon.deactivateSosBeacon(sosId);
        } catch {}

        return { ok: true, resolved: true };
    });
}

export async function getActiveSos(): Promise<SosBeacon[]> {
    const res = await fetchWithFallback<any>('/api/sos/active', undefined, () => {
        const beacons = getStored<SosBeacon[]>(STORAGE_KEYS.SOS_BEACONS, []);
        return beacons.filter(b => b.is_active);
    });
    if (Array.isArray(res)) return res;
    if (res && typeof res === 'object') {
        if (Array.isArray(res.active_beacons)) return res.active_beacons;
        if (Array.isArray(res.beacons)) return res.beacons;
        if (Array.isArray(res.value)) return res.value;
    }
    return [];
}

/** Obtener mensajes de canal público local */

export async function getEmergencyBeacons(): Promise<EmergencyBeaconRecord[]> {
    return fetchWithFallback('/api/emergency/beacons', undefined, () => {
        return getStored<EmergencyBeaconRecord[]>(STORAGE_KEYS.EMERGENCY_BEACONS, []);
    });
}

export async function broadcastEmergencyBeacon(beacon: EmergencyBeaconRecord): Promise<EmergencyBeaconRecord> {
    return fetchWithFallback('/api/emergency/beacons', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(beacon)
    }, async () => {
        const list = getStored<EmergencyBeaconRecord[]>(STORAGE_KEYS.EMERGENCY_BEACONS, []);
        const id = beacon.beacon_id || `sos_${Date.now()}`;
        const record: EmergencyBeaconRecord = { ...beacon, beacon_id: id, timestamp: beacon.timestamp || Date.now(), active: true };
        list.unshift(record);
        setStored(STORAGE_KEYS.EMERGENCY_BEACONS, list);

        // Sincronizar en STORAGE_KEYS.SOS_BEACONS
        const sosList = getStored<SosBeacon[]>(STORAGE_KEYS.SOS_BEACONS, []);
        const validId = record.beacon_id || id;
        const sosItem: SosBeacon = {
            id: validId,
            beacon_id: validId,
            sender_did: beacon.sender_did || 'did:red:local',
            sender_name: 'Operador en Peligro',
            lat: beacon.latitude,
            lon: beacon.longitude,
            altitude: beacon.altitude,
            battery_level: beacon.battery_pct ?? 100,
            note: beacon.custom_note || 'ALERTA SOS SOLICITANDO AUXILIO',
            is_active: true,
            distress_type: beacon.distress_type || 'SOS_GENERAL',
            timestamp: record.timestamp
        };
        sosList.unshift(sosItem);
        setStored(STORAGE_KEYS.SOS_BEACONS, sosList);

        // Sincronizar en el almacén reactivo Zustand
        try {
            const { useRedStore } = await import('../store/useRedStore');
            useRedStore.getState().addSosBeacon(sosItem);
        } catch {}

        // Broadcast SOS packet across P2P Mesh
        try {
            const { meshRouter } = await import('../lib/mesh/meshRouter');
            const payloadBytes = new TextEncoder().encode(JSON.stringify({
                id: record.beacon_id,
                beacon_id: record.beacon_id,
                sos_id: record.beacon_id,
                msg_type: 'emergency_beacon',
                beacon: record,
                sender: beacon.sender_did || 'did:red:sos',
                timestamp: record.timestamp
            }));
            await meshRouter.send('ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff', payloadBytes);
        } catch (e) {}

        return record;
    });
}

export async function cancelEmergencyBeacon(id: string): Promise<{ ok: boolean; cancelled: string }> {
    return fetchWithFallback('/api/emergency/beacons/' + id + '/cancel', { method: 'POST' }, async () => {
        const list = getStored<EmergencyBeaconRecord[]>(STORAGE_KEYS.EMERGENCY_BEACONS, []);
        const updated = list.map(b => (b.beacon_id === id || b.id === id) ? { ...b, active: false } : b);
        setStored(STORAGE_KEYS.EMERGENCY_BEACONS, updated);

        // Sincronizar en STORAGE_KEYS.SOS_BEACONS
        const sosList = getStored<SosBeacon[]>(STORAGE_KEYS.SOS_BEACONS, []);
        const updatedSos = sosList.map(b => (b.id === id || b.beacon_id === id) ? { ...b, is_active: false } : b);
        setStored(STORAGE_KEYS.SOS_BEACONS, updatedSos);

        // Resolver en el store reactivo de inmediato
        try {
            const { useRedStore } = await import('../store/useRedStore');
            useRedStore.getState().resolveSosBeacon(id);
        } catch {}

        // Desactivar motor de latidos local
        try {
            const { meshSosBeacon } = await import('../lib/emergency/MeshSosBeaconEngine');
            await meshSosBeacon.deactivateSosBeacon(id);
        } catch {}

        try {
            const { meshRouter } = await import('../lib/mesh/meshRouter');
            const payloadBytes = new TextEncoder().encode(JSON.stringify({
                id: `cancel_${id}`,
                sos_id: id,
                beacon_id: id,
                msg_type: 'emergency_beacon_cancel',
                timestamp: Date.now()
            }));
            await meshRouter.send('ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff', payloadBytes);
        } catch (e) {}

        return { ok: true, cancelled: id };
    });
}

// --- Triage Reports Engine ---
export async function getTriageReports(): Promise<TriageReportRecord[]> {
    return fetchWithFallback('/api/triage/reports', undefined, () => {
        return getStored<TriageReportRecord[]>(STORAGE_KEYS.TRIAGE_REPORTS, []);
    });
}

export async function saveTriageReport(report: TriageReportRecord): Promise<TriageReportRecord> {
    return fetchWithFallback('/api/triage/reports', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(report)
    }, async () => {
        const list = getStored<TriageReportRecord[]>(STORAGE_KEYS.TRIAGE_REPORTS, []);
        const id = report.id || report.report_id || `triage_${Date.now()}`;
        const record: TriageReportRecord = { ...report, id, report_id: id, timestamp: report.timestamp || Date.now() };
        list.unshift(record);
        setStored(STORAGE_KEYS.TRIAGE_REPORTS, list);

        // Broadcast triage report across mesh
        try {
            const { meshRouter } = await import('../lib/mesh/meshRouter');
            const payloadBytes = new TextEncoder().encode(JSON.stringify({
                id: record.id,
                msg_type: 'triage_report',
                report: record,
                timestamp: record.timestamp
            }));
            await meshRouter.send('ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff', payloadBytes);
        } catch (e) {}

        return record;
    });
}

export async function deleteTriageReport(id: string): Promise<{ ok: boolean; deleted: string }> {
    return fetchWithFallback('/api/triage/reports/' + id, { method: 'DELETE' }, () => {
        const list = getStored<TriageReportRecord[]>(STORAGE_KEYS.TRIAGE_REPORTS, []);
        setStored(STORAGE_KEYS.TRIAGE_REPORTS, list.filter(r => r.id !== id && r.report_id !== id));
        return { ok: true, deleted: id };
    });
}

// --- Decentralized Social Posts ---

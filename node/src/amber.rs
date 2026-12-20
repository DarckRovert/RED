//! Sistema Alerta AMBER-RED
//!
//! Difunde alertas de personas desaparecidas sobre la red P2P de RED
//! usando el topic GossipSub "amber-red-v1". Las alertas están firmadas
//! con Ed25519 y solo pueden ser emitidas por nodos con autoridad AMBER.
//!
//! Flujo:
//!   Autoridad AMBER → POST /api/amber/alert
//!     → Validar firma
//!     → Persistir en sled DB
//!     → Difundir vía GossipSub
//!     → Notificar vía SSE a todos los clientes conectados

use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};

use ed25519_dalek::{Signature, Verifier, VerifyingKey};
use serde::{Deserialize, Serialize};
use tokio::sync::{broadcast, Mutex};
use tracing::{error, info, warn};
use uuid::Uuid;

use crate::amber_authority::is_authorized_authority;

pub use red_core::protocol::tactical::{
    AlertStatus, AmberAlert, AmberSighting, CreateAmberAlertRequest, ReportSightingRequest,
    ResolveAmberAlertRequest, AMBER_GOSSIP_TOPIC, DEFAULT_ALERT_TTL_SECS,
};

// ─── AmberStore ────────────────────────────────────────────────────────────────

/// Almacén persistente de alertas AMBER sobre sled DB.
/// Bucket: "amber_alerts" → key: alert_id, value: bincode(AmberAlert)
pub struct AmberStore {
    db: sled::Db,
    /// Canal de broadcast para notificar nuevas alertas a clientes SSE
    pub alert_tx: broadcast::Sender<AmberAlert>,
}

impl AmberStore {
    /// Abre o crea el store en la ruta dada
    pub fn open(data_dir: &std::path::Path) -> Result<Self, sled::Error> {
        let db_path = data_dir.join("amber_alerts.sled");
        let db = sled::open(&db_path)?;
        let (alert_tx, _) = broadcast::channel(1024);
        info!("AmberStore abierto en: {:?}", db_path);
        Ok(AmberStore { db, alert_tx })
    }

    /// Crea una nueva alerta validando la autoridad
    pub fn create_alert(&self, req: CreateAmberAlertRequest) -> Result<AmberAlert, AmberError> {
        // Validar autoridad
        if !is_authorized_authority(&req.authority_node_id) {
            return Err(AmberError::Unauthorized(
                "El nodo no tiene autoridad AMBER para emitir alertas".to_string(),
            ));
        }

        // Validar campos mínimos
        if req.name.trim().is_empty() {
            return Err(AmberError::InvalidData("name es requerido".to_string()));
        }
        if req.description.trim().is_empty() {
            return Err(AmberError::InvalidData(
                "description es requerido".to_string(),
            ));
        }
        if req.age > 150 {
            return Err(AmberError::InvalidData("age inválido".to_string()));
        }

        // Verificar firma Ed25519 obligatoria de la autoridad
        let create_payload = format!(
            "AMBER_CREATE:{}:{}:{}:{}",
            req.authority_node_id.trim(),
            req.name.trim(),
            req.age,
            req.description.trim()
        );
        verify_authority_signature(
            &req.authority_node_id,
            &req.authority_signature,
            create_payload.as_bytes(),
        )?;

        // Validar tamaño de foto si se incluye
        if let Some(ref photo) = req.photo_b64 {
            // ~512KB en base64 ≈ 699KB de texto. Limitamos a 700_000 chars
            if photo.len() > 700_000 {
                return Err(AmberError::InvalidData(
                    "La foto excede el límite de 512KB".to_string(),
                ));
            }
        }

        let now = unix_now();
        let ttl = req.ttl_secs.unwrap_or(DEFAULT_ALERT_TTL_SECS);

        let alert = AmberAlert {
            id: Uuid::new_v4().to_string(),
            name: req.name.trim().to_string(),
            age: req.age,
            description: req.description.trim().to_string(),
            photo_b64: req.photo_b64,
            last_seen_lat: req.last_seen_lat,
            last_seen_lon: req.last_seen_lon,
            last_seen_location: req.last_seen_location,
            issued_at: now,
            expires_at: now + ttl,
            authority_node_id: req.authority_node_id,
            authority_signature: req.authority_signature,
            status: AlertStatus::Active,
            resolution_notes: None,
            sighting_count: 0,
        };

        // Persistir en sled
        self.persist_alert(&alert)?;

        // Notificar a SSE subscribers
        let _ = self.alert_tx.send(alert.clone());

        info!(
            "Alerta AMBER creada: id={} nombre='{}' edad={}",
            alert.id, alert.name, alert.age
        );

        Ok(alert)
    }

    /// Lista alertas activas (filtra expiradas)
    pub fn list_active_alerts(&self) -> Vec<AmberAlert> {
        self.db
            .iter()
            .filter_map(|item| {
                let (_, v) = item.ok()?;
                bincode::deserialize::<AmberAlert>(&v).ok()
            })
            .filter(|a| a.is_active())
            .collect()
    }

    /// Lista todas las alertas (incluye resueltas/expiradas)
    pub fn list_all_alerts(&self) -> Vec<AmberAlert> {
        self.db
            .iter()
            .filter_map(|item| {
                let (_, v) = item.ok()?;
                bincode::deserialize::<AmberAlert>(&v).ok()
            })
            .collect()
    }

    /// Obtiene una alerta por ID
    pub fn get_alert(&self, id: &str) -> Option<AmberAlert> {
        let bytes = self.db.get(id.as_bytes()).ok()??;
        bincode::deserialize::<AmberAlert>(&bytes).ok()
    }

    /// Resuelve una alerta (persona encontrada) verificando firma Ed25519 de autoridad
    pub fn resolve_alert(
        &self,
        alert_id: &str,
        authority_node_id: &str,
        authority_signature: &str,
        resolution_notes: Option<String>,
    ) -> Result<AmberAlert, AmberError> {
        if !is_authorized_authority(authority_node_id) {
            return Err(AmberError::Unauthorized(
                "El nodo no tiene autoridad para resolver alertas".to_string(),
            ));
        }

        let resolve_payload = format!(
            "AMBER_RESOLVE:{}:{}",
            alert_id.trim(),
            authority_node_id.trim()
        );
        verify_authority_signature(
            authority_node_id,
            authority_signature,
            resolve_payload.as_bytes(),
        )?;

        let mut alert = self
            .get_alert(alert_id)
            .ok_or_else(|| AmberError::NotFound(alert_id.to_string()))?;

        alert.status = AlertStatus::Resolved;
        alert.resolution_notes = resolution_notes;

        self.persist_alert(&alert)?;

        info!(
            "Alerta AMBER resuelta: id={} nombre='{}'",
            alert.id, alert.name
        );

        // Notificar resolución a todos los clientes SSE
        let _ = self.alert_tx.send(alert.clone());

        Ok(alert)
    }

    /// Registra un avistamiento
    pub fn report_sighting(
        &self,
        alert_id: &str,
        reporter_node_id: &str,
        lat: Option<f64>,
        lon: Option<f64>,
        notes: Option<String>,
    ) -> Result<AmberSighting, AmberError> {
        let mut alert = self
            .get_alert(alert_id)
            .ok_or_else(|| AmberError::NotFound(alert_id.to_string()))?;

        if !alert.is_active() {
            return Err(AmberError::AlertNotActive(alert_id.to_string()));
        }

        alert.sighting_count += 1;
        self.persist_alert(&alert)?;

        let sighting = AmberSighting {
            alert_id: alert_id.to_string(),
            reporter_node_id: reporter_node_id.to_string(),
            reported_at: unix_now(),
            lat,
            lon,
            notes,
        };

        // Persistir avistamiento en sub-tree
        let sighting_key = format!("sighting:{}:{}", alert_id, sighting.reported_at);
        let encoded =
            bincode::serialize(&sighting).map_err(|e| AmberError::StorageError(e.to_string()))?;
        self.db
            .insert(sighting_key.as_bytes(), encoded)
            .map_err(|e| AmberError::StorageError(e.to_string()))?;

        info!(
            "Avistamiento reportado: alerta={} reporter={}",
            alert_id, reporter_node_id
        );

        Ok(sighting)
    }

    /// Serializa la alerta a bytes para broadcast GossipSub
    pub fn alert_to_gossip_bytes(alert: &AmberAlert) -> Result<Vec<u8>, AmberError> {
        // Para GossipSub enviamos versión sin foto (para reducir payload)
        let mut gossip_alert = alert.clone();
        // La foto la omitimos del gossip — los nodos que la necesiten la solicitan via /api/amber/alerts/:id
        gossip_alert.photo_b64 = if alert.photo_b64.is_some() {
            Some("[PHOTO_AVAILABLE]".to_string())
        } else {
            None
        };

        bincode::serialize(&gossip_alert).map_err(|e| AmberError::StorageError(e.to_string()))
    }

    /// Ingresa una alerta recibida via GossipSub (de otro nodo) validando autoridad y firma Ed25519
    pub fn ingest_gossip_alert(&self, bytes: &[u8]) -> Result<(), AmberError> {
        let alert: AmberAlert = bincode::deserialize(bytes)
            .map_err(|e| AmberError::StorageError(format!("Deserialización fallida: {}", e)))?;

        if !is_authorized_authority(&alert.authority_node_id) {
            return Err(AmberError::Unauthorized(
                "Alerta gossip de autoridad no autorizada".to_string(),
            ));
        }
        let create_payload = format!(
            "AMBER_CREATE:{}:{}:{}:{}",
            alert.authority_node_id.trim(),
            alert.name.trim(),
            alert.age,
            alert.description.trim()
        );
        verify_authority_signature(
            &alert.authority_node_id,
            &alert.authority_signature,
            create_payload.as_bytes(),
        )?;

        // No persistir si ya existe o si está expirada
        if self.get_alert(&alert.id).is_some() {
            return Ok(()); // Ya la tenemos
        }
        if !alert.is_active() {
            return Ok(()); // Expirada — descartar
        }

        self.persist_alert(&alert)?;
        let _ = self.alert_tx.send(alert.clone());
        info!("Alerta AMBER recibida via mesh: id={}", alert.id);
        Ok(())
    }

    // ─── Private ──────────────────────────────────────────────────────────────

    fn persist_alert(&self, alert: &AmberAlert) -> Result<(), AmberError> {
        let encoded =
            bincode::serialize(alert).map_err(|e| AmberError::StorageError(e.to_string()))?;
        self.db
            .insert(alert.id.as_bytes(), encoded)
            .map_err(|e| AmberError::StorageError(e.to_string()))?;
        self.db
            .flush()
            .map_err(|e| AmberError::StorageError(e.to_string()))?;
        Ok(())
    }
}

// ─── Errores ──────────────────────────────────────────────────────────────────

#[derive(Debug, thiserror::Error)]
pub enum AmberError {
    #[error("No autorizado: {0}")]
    Unauthorized(String),
    #[error("Datos inválidos: {0}")]
    InvalidData(String),
    #[error("Alerta no encontrada: {0}")]
    NotFound(String),
    #[error("Alerta no activa: {0}")]
    AlertNotActive(String),
    #[error("Error de almacenamiento: {0}")]
    StorageError(String),
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

fn verify_authority_signature(
    authority_node_id: &str,
    signature_hex: &str,
    message: &[u8],
) -> Result<(), AmberError> {
    let pk_bytes = hex::decode(authority_node_id.trim()).map_err(|_| {
        AmberError::Unauthorized(
            "authority_node_id no es una clave pública Ed25519 hex válida".to_string(),
        )
    })?;
    let pk_arr: [u8; 32] = pk_bytes.try_into().map_err(|_| {
        AmberError::Unauthorized("authority_node_id debe ser de 32 bytes (64 hex)".to_string())
    })?;
    let verifying_key = VerifyingKey::from_bytes(&pk_arr)
        .map_err(|_| AmberError::Unauthorized("Clave pública Ed25519 inválida".to_string()))?;
    let sig_bytes = hex::decode(signature_hex.trim())
        .map_err(|_| AmberError::Unauthorized("authority_signature no es hex válido".to_string()))?;
    let sig_arr: [u8; 64] = sig_bytes.try_into().map_err(|_| {
        AmberError::Unauthorized("authority_signature debe ser de 64 bytes (128 hex)".to_string())
    })?;
    let sig = Signature::from_bytes(&sig_arr);
    verifying_key.verify(message, &sig).map_err(|_| {
        AmberError::Unauthorized("Firma Ed25519 de autoridad AMBER inválida".to_string())
    })
}

fn unix_now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}

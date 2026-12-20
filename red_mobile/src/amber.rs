//! Sistema Alerta AMBER-RED — Mobile Edition (Ed25519 verificado, fail-closed)

use std::collections::HashMap;
use std::sync::{Arc, RwLock};
use std::time::{SystemTime, UNIX_EPOCH};

use ed25519_dalek::{Signature, Verifier, VerifyingKey};

use crate::amber_authority::is_authorized_authority;

pub use red_core::protocol::tactical::{
    AlertStatus, AmberAlert, AmberSighting, CreateAmberAlertRequest, ReportSightingRequest,
    ResolveAmberAlertRequest, AMBER_GOSSIP_TOPIC, DEFAULT_ALERT_TTL_SECS,
};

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
}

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

/// In-memory amber store — thread-safe for Android
#[derive(Clone)]
pub struct AmberStore {
    alerts: Arc<RwLock<HashMap<String, AmberAlert>>>,
    sightings: Arc<RwLock<Vec<AmberSighting>>>,
}

impl Default for AmberStore {
    fn default() -> Self {
        Self::new()
    }
}

impl AmberStore {
    pub fn new() -> Self {
        Self {
            alerts: Arc::new(RwLock::new(HashMap::new())),
            sightings: Arc::new(RwLock::new(Vec::new())),
        }
    }

    pub fn create_alert(&self, req: CreateAmberAlertRequest) -> Result<AmberAlert, AmberError> {
        if !is_authorized_authority(&req.authority_node_id) {
            return Err(AmberError::Unauthorized(
                "El nodo no tiene autoridad AMBER para emitir alertas".to_string(),
            ));
        }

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
        if let Some(ref photo) = req.photo_b64 {
            if photo.len() > 700_000 {
                return Err(AmberError::InvalidData(
                    "La foto excede el límite de 512KB".to_string(),
                ));
            }
        }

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

        let now = unix_now();
        let ttl = req.ttl_secs.unwrap_or(DEFAULT_ALERT_TTL_SECS);
        let id = format!("amber_{}", now);

        let alert = AmberAlert {
            id: id.clone(),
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

        self.alerts
            .write()
            .unwrap_or_else(|e| e.into_inner())
            .insert(id, alert.clone());
        Ok(alert)
    }

    pub fn list_active_alerts(&self) -> Vec<AmberAlert> {
        self.alerts
            .read()
            .unwrap_or_else(|e| e.into_inner())
            .values()
            .filter(|a| a.is_active())
            .cloned()
            .collect()
    }

    pub fn list_all_alerts(&self) -> Vec<AmberAlert> {
        self.alerts
            .read()
            .unwrap_or_else(|e| e.into_inner())
            .values()
            .cloned()
            .collect()
    }

    pub fn get_alert(&self, id: &str) -> Option<AmberAlert> {
        self.alerts
            .read()
            .unwrap_or_else(|e| e.into_inner())
            .get(id)
            .cloned()
    }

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

        let resolve_payload = format!("AMBER_RESOLVE:{}:{}", alert_id.trim(), authority_node_id.trim());
        verify_authority_signature(
            authority_node_id,
            authority_signature,
            resolve_payload.as_bytes(),
        )?;

        let mut alerts = self.alerts.write().unwrap_or_else(|e| e.into_inner());
        let alert = alerts
            .get_mut(alert_id)
            .ok_or_else(|| AmberError::NotFound(alert_id.to_string()))?;

        alert.status = AlertStatus::Resolved;
        alert.resolution_notes = resolution_notes;
        Ok(alert.clone())
    }

    pub fn report_sighting(
        &self,
        alert_id: &str,
        reporter_node_id: &str,
        lat: Option<f64>,
        lon: Option<f64>,
        notes: Option<String>,
    ) -> Result<AmberSighting, AmberError> {
        let mut alerts = self.alerts.write().unwrap_or_else(|e| e.into_inner());
        let alert = alerts
            .get_mut(alert_id)
            .ok_or_else(|| AmberError::NotFound(alert_id.to_string()))?;
        if !alert.is_active() {
            return Err(AmberError::AlertNotActive(alert_id.to_string()));
        }

        let sighting = AmberSighting {
            alert_id: alert_id.to_string(),
            reporter_node_id: reporter_node_id.to_string(),
            lat,
            lon,
            notes,
            reported_at: unix_now(),
        };

        alert.sighting_count += 1;
        drop(alerts);

        self.sightings
            .write()
            .unwrap_or_else(|e| e.into_inner())
            .push(sighting.clone());
        Ok(sighting)
    }

    pub fn get_sightings(&self, alert_id: &str) -> Vec<AmberSighting> {
        self.sightings
            .read()
            .unwrap_or_else(|e| e.into_inner())
            .iter()
            .filter(|s| s.alert_id == alert_id)
            .cloned()
            .collect()
    }
}

fn unix_now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}

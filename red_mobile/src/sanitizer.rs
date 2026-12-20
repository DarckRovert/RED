pub use red_core::protocol::tactical::{CleanImageRequest, CleanImageResponse};

pub struct ImageSanitizer;

impl ImageSanitizer {
    /// Strips EXIF / GPS / IPTC / XMP / COM metadata from JPEG, PNG and WebP images.
    pub fn sanitize_image(req: CleanImageRequest) -> Result<CleanImageResponse, String> {
        let raw_bytes =
            base64::Engine::decode(&base64::engine::general_purpose::STANDARD, &req.image_b64)
                .map_err(|e| format!("Base64 decode error: {}", e))?;

        let orig_len = raw_bytes.len();
        let mut cleaned = Vec::with_capacity(orig_len);
        let mut removed: Vec<String> = Vec::new();

        if raw_bytes.starts_with(&[0xFF, 0xD8]) {
            cleaned.extend_from_slice(&[0xFF, 0xD8]);
            let mut idx = 2;
            let mut in_entropy = false;
            while idx < raw_bytes.len() {
                if !in_entropy && idx + 1 < raw_bytes.len() && raw_bytes[idx] == 0xFF {
                    while idx + 1 < raw_bytes.len() && raw_bytes[idx + 1] == 0xFF {
                        idx += 1;
                    }
                    if idx + 1 >= raw_bytes.len() {
                        break;
                    }
                    let marker = raw_bytes[idx + 1];
                    if marker == 0xDA {
                        // Start of Scan: copy remainder untouched
                        cleaned.extend_from_slice(&raw_bytes[idx..]);
                        in_entropy = true;
                        break;
                    }
                    if marker == 0xD9 {
                        cleaned.extend_from_slice(&raw_bytes[idx..idx + 2]);
                        idx += 2;
                        continue;
                    }
                    if marker == 0x00 || marker == 0x01 || (0xD0..=0xD7).contains(&marker) {
                        cleaned.extend_from_slice(&raw_bytes[idx..idx + 2]);
                        idx += 2;
                        continue;
                    }
                    if idx + 3 < raw_bytes.len() {
                        let seg_len = ((raw_bytes[idx + 2] as usize) << 8)
                            | (raw_bytes[idx + 3] as usize);
                        let end = idx.saturating_add(2).saturating_add(seg_len);
                        if seg_len >= 2 && end <= raw_bytes.len() {
                            if (0xE1..=0xEF).contains(&marker) || marker == 0xFE {
                                let label = if marker == 0xFE {
                                    "JPEG Comment (COM)"
                                } else if marker == 0xE1 {
                                    "EXIF/XMP (APP1)"
                                } else if marker == 0xED {
                                    "IPTC (APP13)"
                                } else {
                                    "JPEG APP Metadata"
                                };
                                if !removed.iter().any(|r| r == label) {
                                    removed.push(label.to_string());
                                }
                                idx = end;
                                continue;
                            }
                            cleaned.extend_from_slice(&raw_bytes[idx..end]);
                            idx = end;
                            continue;
                        }
                    }
                }
                cleaned.push(raw_bytes[idx]);
                idx += 1;
            }
            let _ = in_entropy;
        } else if raw_bytes.starts_with(&[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A]) {
            cleaned.extend_from_slice(&raw_bytes[..8]);
            let mut idx = 8;
            while idx + 12 <= raw_bytes.len() {
                let len = u32::from_be_bytes([
                    raw_bytes[idx],
                    raw_bytes[idx + 1],
                    raw_bytes[idx + 2],
                    raw_bytes[idx + 3],
                ]) as usize;
                let chunk_end = idx.saturating_add(12).saturating_add(len);
                if chunk_end > raw_bytes.len() {
                    cleaned.extend_from_slice(&raw_bytes[idx..]);
                    break;
                }
                let ctype = &raw_bytes[idx + 4..idx + 8];
                if matches!(ctype, b"tEXt" | b"iTXt" | b"zTXt" | b"eXIf" | b"tIME") {
                    let lbl = format!("PNG {}", String::from_utf8_lossy(ctype));
                    if !removed.iter().any(|r| r == &lbl) {
                        removed.push(lbl);
                    }
                } else {
                    cleaned.extend_from_slice(&raw_bytes[idx..chunk_end]);
                }
                idx = chunk_end;
                if ctype == b"IEND" {
                    break;
                }
            }
        } else if raw_bytes.len() >= 12
            && &raw_bytes[0..4] == b"RIFF"
            && &raw_bytes[8..12] == b"WEBP"
        {
            cleaned.extend_from_slice(&raw_bytes[..12]);
            let mut idx = 12;
            let mut removed_exif = false;
            let mut removed_xmp = false;
            while idx + 8 <= raw_bytes.len() {
                let fourcc = &raw_bytes[idx..idx + 4];
                let payload_len = u32::from_le_bytes([
                    raw_bytes[idx + 4],
                    raw_bytes[idx + 5],
                    raw_bytes[idx + 6],
                    raw_bytes[idx + 7],
                ]) as usize;
                let padded = payload_len.saturating_add(payload_len % 2);
                let chunk_end = idx.saturating_add(8).saturating_add(padded);
                if chunk_end > raw_bytes.len() {
                    cleaned.extend_from_slice(&raw_bytes[idx..]);
                    break;
                }
                if fourcc == b"EXIF" || fourcc == b"XMP " {
                    if fourcc == b"EXIF" {
                        removed_exif = true;
                    } else {
                        removed_xmp = true;
                    }
                    let lbl = format!("WebP {}", String::from_utf8_lossy(fourcc).trim());
                    if !removed.iter().any(|r| r == &lbl) {
                        removed.push(lbl);
                    }
                } else {
                    cleaned.extend_from_slice(&raw_bytes[idx..chunk_end]);
                }
                idx = chunk_end;
            }
            if (removed_exif || removed_xmp) && cleaned.len() >= 22 && &cleaned[12..16] == b"VP8X" {
                let vp8x_len = u32::from_le_bytes([cleaned[16], cleaned[17], cleaned[18], cleaned[19]]);
                if vp8x_len >= 10 {
                    if removed_exif {
                        cleaned[20] &= !0x08;
                    }
                    if removed_xmp {
                        cleaned[20] &= !0x04;
                    }
                }
            }
            if cleaned.len() >= 12 {
                let riff_size = (cleaned.len() - 8) as u32;
                cleaned[4..8].copy_from_slice(&riff_size.to_le_bytes());
            }
        } else {
            return Err("Formato de imagen no soportado para sanitización (JPEG/PNG/WebP)".to_string());
        }

        let bytes_stripped = orig_len.saturating_sub(cleaned.len());
        let cleaned_b64 =
            base64::Engine::encode(&base64::engine::general_purpose::STANDARD, &cleaned);

        Ok(CleanImageResponse {
            ok: true,
            cleaned_b64,
            bytes_stripped,
            metadata_removed: removed,
        })
    }
}

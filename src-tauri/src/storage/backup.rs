//! Encrypted backup export/import (.gsw) using Gzip + PBKDF2-HMAC-SHA256 + ChaCha20-Poly1305.

use anyhow::{Context, Result};
use base64::{engine::general_purpose::STANDARD as B64, Engine};
use chacha20poly1305::{
    aead::{Aead, KeyInit},
    ChaCha20Poly1305, Nonce,
};
use flate2::{read::GzDecoder, write::GzEncoder, Compression};
use pbkdf2::pbkdf2_hmac;
use rand::RngCore;
use serde::{Deserialize, Serialize};
use sha2::Sha256;
use std::collections::BTreeMap;
use std::fs;
use std::io::{Read, Write};
use std::path::Path;

use crate::storage::{get_app_data_dir, load_store, save_store};
use crate::types::AccountsStore;

const MAGIC_HEADER: &str = "GSW_BACKUP_V1";
const PBKDF2_ITERATIONS: u32 = 100_000;

#[derive(Serialize, Deserialize)]
struct BackupBundle {
    store: AccountsStore,
    /// Map of relative path under `~/.gamer-switcher/profiles/` -> base64 file bytes
    profile_files: BTreeMap<String, String>,
}

#[derive(Serialize, Deserialize)]
struct EncryptedEnvelope {
    magic: String,
    salt_b64: String,
    nonce_b64: String,
    ciphertext_b64: String,
}

fn derive_key(password: &str, salt: &[u8]) -> [u8; 32] {
    let mut key = [0u8; 32];
    pbkdf2_hmac::<Sha256>(password.as_bytes(), salt, PBKDF2_ITERATIONS, &mut key);
    key
}

fn collect_profile_files(profiles_root: &Path) -> Result<BTreeMap<String, String>> {
    let mut map = BTreeMap::new();
    if !profiles_root.exists() {
        return Ok(map);
    }
    collect_recursive(profiles_root, profiles_root, &mut map)?;
    Ok(map)
}

fn collect_recursive(
    root: &Path,
    current: &Path,
    out: &mut BTreeMap<String, String>,
) -> Result<()> {
    for entry in fs::read_dir(current)? {
        let entry = entry?;
        let path = entry.path();
        if path.is_dir() {
            collect_recursive(root, &path, out)?;
        } else if path.is_file() {
            let rel = path
                .strip_prefix(root)?
                .to_string_lossy()
                .replace('\\', "/");
            let bytes = fs::read(&path)?;
            out.insert(rel, B64.encode(bytes));
        }
    }
    Ok(())
}

pub fn export_encrypted_backup(dest_path: &Path, password: &str) -> Result<usize> {
    if password.trim().len() < 4 {
        anyhow::bail!("Backup password must be at least 4 characters.");
    }

    let store = load_store()?;
    let profiles_root = get_app_data_dir()?.join("profiles");
    let profile_files = collect_profile_files(&profiles_root)?;
    let account_count = store.accounts.len();

    let bundle = BackupBundle {
        store,
        profile_files,
    };
    let json_bytes = serde_json::to_vec(&bundle)?;

    let mut gz = GzEncoder::new(Vec::new(), Compression::default());
    gz.write_all(&json_bytes)?;
    let compressed = gz.finish()?;

    let mut salt = [0u8; 16];
    let mut nonce_bytes = [0u8; 12];
    rand::rng().fill_bytes(&mut salt);
    rand::rng().fill_bytes(&mut nonce_bytes);

    let key = derive_key(password, &salt);
    let cipher = ChaCha20Poly1305::new_from_slice(&key)
        .map_err(|e| anyhow::anyhow!("Cipher init error: {e}"))?;
    let ciphertext = cipher
        .encrypt(Nonce::from_slice(&nonce_bytes), compressed.as_slice())
        .map_err(|e| anyhow::anyhow!("Encryption failed: {e}"))?;

    let envelope = EncryptedEnvelope {
        magic: MAGIC_HEADER.to_string(),
        salt_b64: B64.encode(salt),
        nonce_b64: B64.encode(nonce_bytes),
        ciphertext_b64: B64.encode(ciphertext),
    };

    let out_json = serde_json::to_string_pretty(&envelope)?;
    fs::write(dest_path, out_json)
        .with_context(|| format!("Failed to write backup to {}", dest_path.display()))?;

    Ok(account_count)
}

pub fn import_encrypted_backup(src_path: &Path, password: &str) -> Result<usize> {
    let raw = fs::read_to_string(src_path)
        .with_context(|| format!("Failed to read backup {}", src_path.display()))?;
    let envelope: EncryptedEnvelope =
        serde_json::from_str(&raw).context("Invalid backup file format")?;
    if envelope.magic != MAGIC_HEADER {
        anyhow::bail!("Unsupported backup version: {}", envelope.magic);
    }

    let salt = B64.decode(&envelope.salt_b64)?;
    let nonce_bytes = B64.decode(&envelope.nonce_b64)?;
    let ciphertext = B64.decode(&envelope.ciphertext_b64)?;

    let key = derive_key(password, &salt);
    let cipher = ChaCha20Poly1305::new_from_slice(&key)
        .map_err(|e| anyhow::anyhow!("Cipher init error: {e}"))?;
    let compressed = cipher
        .decrypt(Nonce::from_slice(&nonce_bytes), ciphertext.as_slice())
        .map_err(|_| anyhow::anyhow!("Wrong password or corrupted backup file"))?;

    let mut decoder = GzDecoder::new(compressed.as_slice());
    let mut json_bytes = Vec::new();
    decoder.read_to_end(&mut json_bytes)?;
    let mut bundle: BackupBundle = serde_json::from_slice(&json_bytes)?;

    let profiles_root = get_app_data_dir()?.join("profiles");
    for (rel, b64_data) in &bundle.profile_files {
        // Prevent path traversal
        if rel.contains("..") || rel.starts_with('/') {
            continue;
        }
        let target = profiles_root.join(rel);
        if let Some(parent) = target.parent() {
            fs::create_dir_all(parent)?;
        }
        let bytes = B64.decode(b64_data)?;
        fs::write(&target, bytes)?;
    }

    // Re-point snapshot_dir to current machine's app data directory
    for acc in &mut bundle.store.accounts {
        if acc.snapshot_dir.is_some() {
            let new_dir = profiles_root.join(acc.launcher.dir_name()).join(&acc.id);
            acc.snapshot_dir = Some(new_dir.to_string_lossy().to_string());
        }
    }

    let imported_count = bundle.store.accounts.len();
    save_store(&bundle.store)?;
    Ok(imported_count)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn roundtrip_crypto_bundle() {
        let salt = [7u8; 16];
        let nonce = [3u8; 12];
        let key = derive_key("secret-pass", &salt);
        let cipher = ChaCha20Poly1305::new_from_slice(&key).unwrap();
        let payload = b"hello gamer switcher";
        let ct = cipher.encrypt(Nonce::from_slice(&nonce), payload.as_slice()).unwrap();
        let pt = cipher.decrypt(Nonce::from_slice(&nonce), ct.as_slice()).unwrap();
        assert_eq!(pt, payload);
    }
}

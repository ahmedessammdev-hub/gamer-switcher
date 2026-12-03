pub mod backup;
pub mod diagnostics;
pub mod drives;
pub mod importer;

use anyhow::{Context, Result};
use base64::{engine::general_purpose::STANDARD as B64, Engine};
use chacha20poly1305::{
    aead::{Aead, KeyInit},
    ChaCha20Poly1305, Nonce,
};
use pbkdf2::pbkdf2_hmac;
use rand::RngCore;
use sha2::Sha256;
use std::fs;
use std::path::PathBuf;

use crate::types::{AccountsStore, LauncherId};

const ENC_PREFIX: &str = "enc:v1:";
const PIN_PREFIX: &str = "pin:v1:";
const PIN_PBKDF2_ITERS: u32 = 100_000;

pub fn get_app_data_dir() -> Result<PathBuf> {
    let home = dirs::home_dir().context("Could not find home directory")?;
    Ok(home.join(".gamer-switcher"))
}

pub fn get_store_file() -> Result<PathBuf> {
    Ok(get_app_data_dir()?.join("accounts.json"))
}

fn get_local_key_file() -> Result<PathBuf> {
    Ok(get_app_data_dir()?.join(".vault.key"))
}

fn load_or_create_vault_key() -> Result<[u8; 32]> {
    let dir = get_app_data_dir()?;
    fs::create_dir_all(&dir)?;
    let key_path = get_local_key_file()?;
    if key_path.exists() {
        let raw = fs::read_to_string(&key_path)?;
        if let Ok(bytes) = B64.decode(raw.trim()) {
            if bytes.len() == 32 {
                let mut key = [0u8; 32];
                key.copy_from_slice(&bytes);
                return Ok(key);
            }
        }
    }
    let mut key = [0u8; 32];
    rand::rng().fill_bytes(&mut key);
    fs::write(&key_path, B64.encode(key))?;
    Ok(key)
}

pub fn encrypt_local_secret(plaintext: &str) -> Result<String> {
    if plaintext.starts_with(ENC_PREFIX) {
        return Ok(plaintext.to_string());
    }
    let key = load_or_create_vault_key()?;
    let cipher = ChaCha20Poly1305::new_from_slice(&key)
        .map_err(|e| anyhow::anyhow!("Vault cipher error: {e}"))?;
    let mut nonce = [0u8; 12];
    rand::rng().fill_bytes(&mut nonce);
    let ct = cipher
        .encrypt(Nonce::from_slice(&nonce), plaintext.as_bytes())
        .map_err(|e| anyhow::anyhow!("Vault encrypt error: {e}"))?;
    Ok(format!("{}{}:{}", ENC_PREFIX, B64.encode(nonce), B64.encode(ct)))
}

pub fn decrypt_local_secret(stored: &str) -> Result<String> {
    let Some(rest) = stored.strip_prefix(ENC_PREFIX) else {
        return Ok(stored.to_string());
    };
    let Some((nonce_b64, ct_b64)) = rest.split_once(':') else {
        anyhow::bail!("Malformed encrypted secret");
    };
    let nonce = B64.decode(nonce_b64)?;
    let ct = B64.decode(ct_b64)?;
    let key = load_or_create_vault_key()?;
    let cipher = ChaCha20Poly1305::new_from_slice(&key)
        .map_err(|e| anyhow::anyhow!("Vault cipher error: {e}"))?;
    let pt = cipher
        .decrypt(Nonce::from_slice(&nonce), ct.as_slice())
        .map_err(|_| anyhow::anyhow!("Failed to decrypt local secret"))?;
    Ok(String::from_utf8(pt)?)
}

pub fn get_profile_snapshot_dir(launcher: LauncherId, account_id: &str) -> Result<PathBuf> {
    Ok(get_app_data_dir()?
        .join("profiles")
        .join(launcher.dir_name())
        .join(account_id))
}

/// Load `AccountsStore` from disk, transparently decrypting `totp_secret` and `password` in memory.
pub fn load_store() -> Result<AccountsStore> {
    let path = get_store_file()?;
    if !path.exists() {
        return Ok(AccountsStore::default());
    }
    let content = fs::read_to_string(&path)
        .with_context(|| format!("Failed to read store {}", path.display()))?;
    let mut store: AccountsStore = serde_json::from_str(&content)
        .with_context(|| format!("Failed to parse store {}", path.display()))?;

    for acc in &mut store.accounts {
        if let Some(ref enc) = acc.totp_secret {
            if let Ok(dec) = decrypt_local_secret(enc) {
                acc.totp_secret = Some(dec);
            }
        }
        if let Some(ref enc_pw) = acc.password {
            if let Ok(dec_pw) = decrypt_local_secret(enc_pw) {
                let has_pw = !dec_pw.is_empty();
                acc.password = if has_pw { Some(dec_pw) } else { None };
                acc.has_password = has_pw;
            } else {
                acc.has_password = !enc_pw.trim().is_empty();
            }
        } else {
            acc.has_password = false;
        }
    }
    store.settings.has_vault_pin = store
        .settings
        .vault_pin_hash
        .as_deref()
        .map(|h| !h.is_empty())
        .unwrap_or(false);
    Ok(store)
}

/// Save `AccountsStore` to disk, encrypting `totp_secret` and `password` at rest so `accounts.json` holds no raw secrets.
pub fn save_store(store: &AccountsStore) -> Result<()> {
    let dir = get_app_data_dir()?;
    fs::create_dir_all(&dir)?;
    let mut disk_copy = store.clone();
    for acc in &mut disk_copy.accounts {
        if let Some(ref plain) = acc.totp_secret {
            if !plain.trim().is_empty() {
                acc.totp_secret = Some(encrypt_local_secret(plain.trim())?);
            } else {
                acc.totp_secret = None;
            }
        }
        if let Some(ref plain_pw) = acc.password {
            if !plain_pw.is_empty() {
                acc.has_password = true;
                acc.password = Some(encrypt_local_secret(plain_pw)?);
            } else {
                acc.has_password = false;
                acc.password = None;
            }
        } else {
            acc.has_password = false;
        }
    }
    let path = get_store_file()?;
    let json = serde_json::to_string_pretty(&disk_copy)?;
    fs::write(&path, json).with_context(|| format!("Failed to write store {}", path.display()))?;
    Ok(())
}

pub fn hash_vault_pin(pin: &str) -> Result<String> {
    let trimmed = pin.trim();
    if trimmed.len() < 4 {
        anyhow::bail!("Vault PIN must be at least 4 characters");
    }
    let mut salt = [0u8; 16];
    rand::rng().fill_bytes(&mut salt);
    let mut derived = [0u8; 32];
    pbkdf2_hmac::<Sha256>(trimmed.as_bytes(), &salt, PIN_PBKDF2_ITERS, &mut derived);
    Ok(format!(
        "{}{}:{}",
        PIN_PREFIX,
        B64.encode(salt),
        B64.encode(derived)
    ))
}

pub fn verify_vault_pin_hash(pin: &str, stored: &str) -> bool {
    let Some(rest) = stored.strip_prefix(PIN_PREFIX) else {
        return false;
    };
    let Some((salt_b64, expected_b64)) = rest.split_once(':') else {
        return false;
    };
    let (Ok(salt), Ok(expected)) = (B64.decode(salt_b64), B64.decode(expected_b64)) else {
        return false;
    };
    if expected.len() != 32 {
        return false;
    }
    let mut actual = [0u8; 32];
    pbkdf2_hmac::<Sha256>(pin.trim().as_bytes(), &salt, PIN_PBKDF2_ITERS, &mut actual);
    let mut diff = 0u8;
    for (a, b) in actual.iter().zip(expected.iter()) {
        diff |= a ^ b;
    }
    diff == 0
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn vault_pin_hash_roundtrip() {
        let hashed = hash_vault_pin("4829").unwrap();
        assert!(hashed.starts_with("pin:v1:"));
        assert!(verify_vault_pin_hash("4829", &hashed));
        assert!(!verify_vault_pin_hash("0000", &hashed));
    }
}

//! 2FA TOTP generator supporting:
//! - Standard 6-digit RFC 6238 (Base32)
//! - Steam Guard 5-character alphanumeric codes (Base64 `shared_secret`)
//! - Steam Desktop Authenticator (`.maFile`) JSON importer

use anyhow::{Context, Result};
use base64::{
    engine::general_purpose::{STANDARD as B64, STANDARD_NO_PAD as B64_NOPAD},
    Engine,
};
use hmac::{Hmac, Mac};
use serde_json::Value;
use sha1::Sha1;
use std::time::{SystemTime, UNIX_EPOCH};

use crate::types::TotpCodeResult;

const STEAM_ALPHABET: &[u8] = b"23456789BCDFGHJKMNPQRTVWXY";

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParsedMaFile {
    pub shared_secret: String,
    pub account_name: Option<String>,
    pub steam_id64: Option<String>,
}

/// Parse a Steam Desktop Authenticator (`.maFile`) JSON payload.
pub fn parse_sda_mafile(raw_json: &str) -> Result<ParsedMaFile> {
    let v: Value =
        serde_json::from_str(raw_json.trim()).context("Invalid .maFile JSON format")?;

    let shared_secret = v
        .get("shared_secret")
        .and_then(|s| s.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .context("Missing 'shared_secret' field in .maFile")?
        .to_string();

    // Validate that shared_secret decodes cleanly
    let _ = generate_totp_at(&shared_secret, true, 1_700_000_000)?;

    let account_name = v
        .get("account_name")
        .and_then(|s| s.as_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);

    let steam_id64 = v
        .get("Session")
        .and_then(|sess| sess.get("SteamID"))
        .and_then(|id| {
            id.as_u64()
                .map(|n| n.to_string())
                .or_else(|| id.as_str().map(str::to_string))
        })
        .or_else(|| {
            v.get("steamid").and_then(|id| {
                id.as_u64()
                    .map(|n| n.to_string())
                    .or_else(|| id.as_str().map(str::to_string))
            })
        })
        .filter(|s| !s.trim().is_empty() && s != "0");

    Ok(ParsedMaFile {
        shared_secret,
        account_name,
        steam_id64,
    })
}

fn decode_base32(input: &str) -> Result<Vec<u8>> {
    let cleaned: String = input
        .chars()
        .filter(|c| !c.is_whitespace() && *c != '=' && *c != '-')
        .map(|c| c.to_ascii_uppercase())
        .collect();
    let mut out = Vec::new();
    let mut buffer: u32 = 0;
    let mut bits_left: u8 = 0;

    for ch in cleaned.chars() {
        let val = match ch {
            'A'..='Z' => (ch as u8 - b'A') as u32,
            '2'..='7' => (ch as u8 - b'2' + 26) as u32,
            _ => anyhow::bail!("Invalid Base32 character: '{ch}'"),
        };
        buffer = (buffer << 5) | val;
        bits_left += 5;
        if bits_left >= 8 {
            bits_left -= 8;
            out.push(((buffer >> bits_left) & 0xff) as u8);
        }
    }
    Ok(out)
}

pub fn generate_totp_at(secret: &str, is_steam: bool, unix_secs: u64) -> Result<TotpCodeResult> {
    let trimmed = secret.trim();
    if trimmed.is_empty() {
        anyhow::bail!("TOTP secret is empty");
    }

    let key = if is_steam {
        B64.decode(trimmed)
            .or_else(|_| B64_NOPAD.decode(trimmed.trim_end_matches('=')))
            .or_else(|_| decode_base32(trimmed))
            .context("Invalid Steam shared_secret (expected Base64 or Base32)")?
    } else {
        decode_base32(trimmed).context("Invalid Base32 TOTP secret")?
    };

    let step = unix_secs / 30;
    let remaining_seconds = 30 - (unix_secs % 30);

    let mut mac = Hmac::<Sha1>::new_from_slice(&key).context("Invalid HMAC key")?;
    mac.update(&step.to_be_bytes());
    let digest = mac.finalize().into_bytes();

    let offset = (digest[19] & 0x0f) as usize;
    let mut full_code = (((digest[offset] & 0x7f) as u32) << 24)
        | ((digest[offset + 1] as u32) << 16)
        | ((digest[offset + 2] as u32) << 8)
        | (digest[offset + 3] as u32);

    let code = if is_steam {
        let mut s = String::with_capacity(5);
        for _ in 0..5 {
            let idx = (full_code as usize) % STEAM_ALPHABET.len();
            s.push(STEAM_ALPHABET[idx] as char);
            full_code /= STEAM_ALPHABET.len() as u32;
        }
        s
    } else {
        format!("{:06}", full_code % 1_000_000)
    };

    Ok(TotpCodeResult {
        code,
        remaining_seconds,
    })
}

pub fn generate_totp_now(secret: &str, is_steam: bool) -> Result<TotpCodeResult> {
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .context("System clock error")?
        .as_secs();
    generate_totp_at(secret, is_steam, now)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rfc6238_sha1_test_vector() {
        let secret = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";
        let res = generate_totp_at(secret, false, 59).unwrap();
        assert_eq!(res.code, "287082");
        assert_eq!(res.remaining_seconds, 1);
    }

    #[test]
    fn steam_guard_generates_5_char_code() {
        let secret = B64.encode(b"01234567890123456789");
        let res = generate_totp_at(&secret, true, 1_700_000_000).unwrap();
        assert_eq!(res.code.len(), 5);
        assert!(res.code.chars().all(|c| STEAM_ALPHABET.contains(&(c as u8))));
    }

    #[test]
    fn parses_sda_mafile_payload() {
        let secret = B64.encode(b"01234567890123456789");
        let sample = format!(
            r#"{{
                "shared_secret": "{secret}",
                "account_name": "cs2_smurf_01",
                "Session": {{
                    "SteamID": 76561198012345678
                }}
            }}"#
        );
        let parsed = parse_sda_mafile(&sample).unwrap();
        assert_eq!(parsed.shared_secret, secret);
        assert_eq!(parsed.account_name.as_deref(), Some("cs2_smurf_01"));
        assert_eq!(parsed.steam_id64.as_deref(), Some("76561198012345678"));
    }
}

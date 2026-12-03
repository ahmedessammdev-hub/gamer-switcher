use anyhow::{Context, Result};
use chrono::Utc;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};

use crate::types::{
    AccountRecord, ImportPreviewError, ImportedAccountCandidate, LauncherId,
};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportFileDefaults {
    #[serde(default)]
    pub launcher: Option<LauncherId>,
    #[serde(default)]
    pub offline_mode: Option<bool>,
    #[serde(default)]
    pub silent: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportJsonDocument {
    #[serde(rename = "$schema")]
    pub schema: String,
    #[serde(default = "default_version")]
    pub version: u32,
    #[serde(default)]
    pub exported_at: Option<String>,
    #[serde(default)]
    pub source: Option<String>,
    #[serde(default)]
    pub defaults: Option<ImportFileDefaults>,
    pub accounts: Vec<ImportJsonAccountRow>,
}

fn default_version() -> u32 {
    1
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportJsonAccountRow {
    #[serde(default)]
    pub index: Option<usize>,
    #[serde(default)]
    pub launcher: Option<LauncherId>,
    pub username: String,
    #[serde(default)]
    pub password: Option<String>,
    #[serde(default)]
    pub display_name: Option<String>,
    #[serde(default)]
    pub alias: Option<String>,
    #[serde(default)]
    pub group_tag: Option<String>,
    #[serde(default)]
    pub games: Vec<String>,
    #[serde(default)]
    pub totp_secret: Option<String>,
    #[serde(default)]
    pub totp_is_steam: Option<bool>,
    #[serde(default)]
    pub offline_mode: Option<bool>,
    #[serde(default)]
    pub notes: Option<String>,
    #[serde(default)]
    pub verified: Option<bool>,
}

#[derive(Debug, Clone)]
pub struct ParsedImportBatch {
    pub detected_format: String,
    pub candidates: Vec<ImportedAccountCandidate>,
    pub errors: Vec<ImportPreviewError>,
}

pub fn normalize_launcher_token(raw: &str, fallback: LauncherId) -> LauncherId {
    let lower = raw.trim().to_ascii_lowercase();
    if lower.contains("steam") {
        LauncherId::Steam
    } else if lower.contains("epic") {
        LauncherId::Epic
    } else if lower.contains("battle") || lower == "bnet" {
        LauncherId::BattleNet
    } else if lower.contains("riot") || lower.contains("valorant") {
        LauncherId::Riot
    } else if lower.contains("ubisoft") || lower.contains("uplay") {
        LauncherId::Ubisoft
    } else if lower == "ea" || lower.contains("origin") || lower.contains("ea app") {
        LauncherId::Ea
    } else {
        fallback
    }
}

pub fn parse_import_text(raw: &str, default_launcher: LauncherId) -> Result<ParsedImportBatch> {
    let trimmed = raw.trim_start_matches('\u{feff}').trim();
    if trimmed.is_empty() {
        anyhow::bail!("Import content is empty");
    }

    if trimmed.starts_with('{') || trimmed.starts_with('[') {
        return parse_json_import(trimmed, default_launcher);
    }

    // Check if content looks like structured numbered TXT blocks ("Username:" / "Password:")
    let lower_sample = trimmed
        .lines()
        .take(20)
        .collect::<Vec<_>>()
        .join("\n")
        .to_ascii_lowercase();
    if lower_sample.contains("username:") || lower_sample.contains("password:") {
        return Ok(parse_structured_txt(trimmed, default_launcher));
    }

    // Check CSV (contains commas on first non-empty line, or CSV header)
    let first_line = trimmed.lines().find(|l| !l.trim().is_empty()).unwrap_or("");
    if first_line.contains(',') && !first_line.contains(':') && !first_line.contains('|') {
        return Ok(parse_csv_import(trimmed, default_launcher));
    }

    Ok(parse_delimited_lines(trimmed, default_launcher))
}

fn parse_json_import(trimmed: &str, default_launcher: LauncherId) -> Result<ParsedImportBatch> {
    let (detected_format, file_defaults, rows): (
        String,
        Option<ImportFileDefaults>,
        Vec<ImportJsonAccountRow>,
    ) = if trimmed.starts_with('[') {
        let arr: Vec<ImportJsonAccountRow> =
            serde_json::from_str(trimmed).context("Invalid JSON array format")?;
        ("json-array".to_string(), None, arr)
    } else {
        let doc: ImportJsonDocument =
            serde_json::from_str(trimmed).context("Invalid gamer-switcher JSON format")?;
        let fmt = if doc.schema.is_empty() {
            "json-v1".to_string()
        } else {
            doc.schema
        };
        (fmt, doc.defaults, doc.accounts)
    };

    let doc_launcher = file_defaults
        .as_ref()
        .and_then(|d| d.launcher)
        .unwrap_or(default_launcher);
    let doc_offline = file_defaults.as_ref().and_then(|d| d.offline_mode);

    let mut candidates = Vec::new();
    let mut errors = Vec::new();

    for (idx, row) in rows.into_iter().enumerate() {
        let username = row.username.trim().to_string();
        if username.is_empty() {
            errors.push(ImportPreviewError {
                line: row.index.unwrap_or(idx + 1),
                reason: "Missing username".to_string(),
            });
            continue;
        }
        let launcher = row.launcher.unwrap_or(doc_launcher);
        let password = row
            .password
            .map(|p| p.trim().to_string())
            .filter(|p| !p.is_empty());
        let display_name = row
            .display_name
            .map(|d| d.trim().to_string())
            .filter(|d| !d.is_empty())
            .or_else(|| Some(username.clone()));

        candidates.push(ImportedAccountCandidate {
            index: row.index.unwrap_or(idx + 1),
            launcher,
            username,
            password,
            display_name,
            alias: row.alias.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()),
            group_tag: row
                .group_tag
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty()),
            games: row.games,
            totp_secret: row
                .totp_secret
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty()),
            totp_is_steam: row.totp_is_steam.or(Some(launcher == LauncherId::Steam)),
            offline_mode: row.offline_mode.or(doc_offline),
            notes: row.notes.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()),
            verified: row.verified,
        });
    }

    Ok(ParsedImportBatch {
        detected_format,
        candidates,
        errors,
    })
}

fn parse_structured_txt(raw: &str, default_launcher: LauncherId) -> ParsedImportBatch {
    #[derive(Default)]
    struct Block {
        index: Option<usize>,
        start_line: usize,
        username: Option<String>,
        password: Option<String>,
        platform: Option<String>,
        alias: Option<String>,
        totp_secret: Option<String>,
        notes: Option<String>,
    }

    let mut blocks: Vec<Block> = Vec::new();
    let mut current: Option<Block> = None;

    let flush = |curr: &mut Option<Block>, out: &mut Vec<Block>| {
        if let Some(b) = curr.take() {
            if b.username.is_some() || b.password.is_some() || b.platform.is_some() {
                out.push(b);
            }
        }
    };

    for (line_idx, raw_line) in raw.lines().enumerate() {
        let line_no = line_idx + 1;
        let line = raw_line.trim();
        if line.is_empty() {
            flush(&mut current, &mut blocks);
            continue;
        }
        if line.chars().all(|c| c.is_ascii_digit()) && line.len() <= 6 {
            flush(&mut current, &mut blocks);
            current = Some(Block {
                index: line.parse::<usize>().ok(),
                start_line: line_no,
                ..Default::default()
            });
            continue;
        }

        let b = current.get_or_insert_with(|| Block {
            start_line: line_no,
            ..Default::default()
        });

        let lower = line.to_ascii_lowercase();
        if lower.starts_with("username:") || lower.starts_with("user:") {
            if let Some((_, v)) = line.split_once(':') {
                b.username = Some(v.trim().to_string());
            }
        } else if lower.starts_with("password:") || lower.starts_with("pass:") {
            if let Some((_, v)) = line.split_once(':') {
                b.password = Some(v.trim().to_string());
            }
        } else if lower.starts_with("platform:") || lower.starts_with("launcher:") {
            if let Some((_, v)) = line.split_once(':') {
                b.platform = Some(v.trim().to_string());
                b.notes = Some(line.to_string());
            }
        } else if lower.starts_with("alias:") || lower.starts_with("game:") {
            if let Some((_, v)) = line.split_once(':') {
                let cleaned = v.trim().to_string();
                if !cleaned.is_empty() {
                    b.alias = Some(cleaned);
                }
            }
        } else if lower.starts_with("totp:") || lower.starts_with("2fa:") {
            if let Some((_, v)) = line.split_once(':') {
                let cleaned = v.trim().to_string();
                if !cleaned.is_empty() {
                    b.totp_secret = Some(cleaned);
                }
            }
        }
    }
    flush(&mut current, &mut blocks);

    let mut candidates = Vec::new();
    let mut errors = Vec::new();

    for (idx, b) in blocks.into_iter().enumerate() {
        let username = b.username.unwrap_or_default().trim().to_string();
        if username.is_empty() {
            errors.push(ImportPreviewError {
                line: b.start_line,
                reason: "Block is missing Username".to_string(),
            });
            continue;
        }
        let launcher = b
            .platform
            .as_deref()
            .map(|p| normalize_launcher_token(p, default_launcher))
            .unwrap_or(default_launcher);

        candidates.push(ImportedAccountCandidate {
            index: b.index.unwrap_or(idx + 1),
            launcher,
            username: username.clone(),
            password: b.password.filter(|p| !p.is_empty()),
            display_name: Some(username),
            alias: b.alias,
            group_tag: None,
            games: Vec::new(),
            totp_secret: b.totp_secret,
            totp_is_steam: Some(launcher == LauncherId::Steam),
            offline_mode: None,
            notes: b.notes,
            verified: Some(false),
        });
    }

    ParsedImportBatch {
        detected_format: "txt-blocks".to_string(),
        candidates,
        errors,
    }
}

fn parse_delimited_lines(raw: &str, default_launcher: LauncherId) -> ParsedImportBatch {
    let mut candidates = Vec::new();
    let mut errors = Vec::new();

    for (idx, raw_line) in raw.lines().enumerate() {
        let line_no = idx + 1;
        let line = raw_line.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let sep = if line.contains('|') { '|' } else { ':' };
        let parts: Vec<&str> = line.split(sep).map(|s| s.trim()).collect();
        if parts.len() < 2 || parts[0].is_empty() {
            errors.push(ImportPreviewError {
                line: line_no,
                reason: "Expected user:pass or user|pass format".to_string(),
            });
            continue;
        }
        let username = parts[0].to_string();
        let password = Some(parts[1].to_string()).filter(|p| !p.is_empty());
        let third = parts.get(2).copied().unwrap_or("").trim();
        let (alias, totp_secret) = if sep == '|' && !third.is_empty() {
            (Some(third.to_string()), None)
        } else if !third.is_empty() {
            (None, Some(third.to_string()))
        } else {
            (None, None)
        };

        candidates.push(ImportedAccountCandidate {
            index: candidates.len() + 1,
            launcher: default_launcher,
            username: username.clone(),
            password,
            display_name: Some(username),
            alias,
            group_tag: None,
            games: Vec::new(),
            totp_secret,
            totp_is_steam: Some(default_launcher == LauncherId::Steam),
            offline_mode: None,
            notes: None,
            verified: Some(false),
        });
    }

    ParsedImportBatch {
        detected_format: "txt-lines".to_string(),
        candidates,
        errors,
    }
}

fn parse_csv_import(raw: &str, default_launcher: LauncherId) -> ParsedImportBatch {
    let mut candidates = Vec::new();
    let mut errors = Vec::new();
    let mut header_checked = false;

    for (idx, raw_line) in raw.lines().enumerate() {
        let line_no = idx + 1;
        let line = raw_line.trim();
        if line.is_empty() {
            continue;
        }
        let cols: Vec<String> = split_csv_line(line);
        if !header_checked {
            header_checked = true;
            let joined = cols.join(",").to_ascii_lowercase();
            if joined.contains("username") && (joined.contains("password") || joined.contains("launcher")) {
                continue;
            }
        }

        // Support either: launcher,username,password,alias,totp_secret  OR  username,password,alias,totp_secret
        let (launcher, username, password, alias, totp_secret) = if cols.len() >= 2
            && is_known_launcher_word(&cols[0])
        {
            let l = normalize_launcher_token(&cols[0], default_launcher);
            let u = cols.get(1).cloned().unwrap_or_default();
            let p = cols.get(2).cloned().filter(|s| !s.is_empty());
            let a = cols.get(3).cloned().filter(|s| !s.is_empty());
            let t = cols.get(4).cloned().filter(|s| !s.is_empty());
            (l, u, p, a, t)
        } else {
            let u = cols.first().cloned().unwrap_or_default();
            let p = cols.get(1).cloned().filter(|s| !s.is_empty());
            let a = cols.get(2).cloned().filter(|s| !s.is_empty());
            let t = cols.get(3).cloned().filter(|s| !s.is_empty());
            (default_launcher, u, p, a, t)
        };

        let username = username.trim().to_string();
        if username.is_empty() {
            errors.push(ImportPreviewError {
                line: line_no,
                reason: "CSV row is missing username".to_string(),
            });
            continue;
        }

        candidates.push(ImportedAccountCandidate {
            index: candidates.len() + 1,
            launcher,
            username: username.clone(),
            password,
            display_name: Some(username),
            alias,
            group_tag: None,
            games: Vec::new(),
            totp_secret,
            totp_is_steam: Some(launcher == LauncherId::Steam),
            offline_mode: None,
            notes: None,
            verified: Some(false),
        });
    }

    ParsedImportBatch {
        detected_format: "csv".to_string(),
        candidates,
        errors,
    }
}

fn is_known_launcher_word(s: &str) -> bool {
    let lower = s.trim().to_ascii_lowercase();
    matches!(
        lower.as_str(),
        "steam" | "epic" | "battlenet" | "battle.net" | "bnet" | "riot" | "ubisoft" | "uplay" | "ea"
    )
}

fn split_csv_line(line: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut current = String::new();
    let mut in_quotes = false;
    let mut chars = line.chars().peekable();
    while let Some(c) = chars.next() {
        match c {
            '"' => {
                if in_quotes && chars.peek() == Some(&'"') {
                    chars.next();
                    current.push('"');
                } else {
                    in_quotes = !in_quotes;
                }
            }
            ',' if !in_quotes => {
                out.push(current.trim().to_string());
                current.clear();
            }
            _ => current.push(c),
        }
    }
    out.push(current.trim().to_string());
    out
}

pub fn build_duplicate_keys(accounts: &[AccountRecord]) -> HashSet<(LauncherId, String)> {
    accounts
        .iter()
        .map(|a| (a.launcher, a.username.trim().to_ascii_lowercase()))
        .collect()
}

pub fn count_launchers(candidates: &[ImportedAccountCandidate]) -> HashMap<String, usize> {
    let mut counts = HashMap::new();
    for c in candidates {
        let key = c.launcher.dir_name().to_string();
        *counts.entry(key).or_insert(0) += 1;
    }
    counts
}

pub fn export_store_to_import_json(
    accounts: &[AccountRecord],
    include_passwords: bool,
) -> Result<String> {
    let rows: Vec<ImportJsonAccountRow> = accounts
        .iter()
        .enumerate()
        .map(|(i, acc)| ImportJsonAccountRow {
            index: Some(i + 1),
            launcher: Some(acc.launcher),
            username: acc.username.clone(),
            password: if include_passwords {
                acc.password.clone()
            } else {
                None
            },
            display_name: Some(acc.display_name.clone()),
            alias: acc.alias.clone(),
            group_tag: acc.group_tag.clone(),
            games: acc.pinned_game_ids.clone(),
            totp_secret: if include_passwords {
                acc.totp_secret.clone()
            } else {
                None
            },
            totp_is_steam: Some(acc.totp_is_steam),
            offline_mode: Some(acc.launch_options.offline_mode),
            notes: acc.notes.clone(),
            verified: Some(acc.session_ready),
        })
        .collect();

    let doc = ImportJsonDocument {
        schema: "gamer-switcher/import-v1".to_string(),
        version: 1,
        exported_at: Some(Utc::now().to_rfc3339()),
        source: Some("gamer-switcher-desktop".to_string()),
        defaults: Some(ImportFileDefaults {
            launcher: Some(LauncherId::Steam),
            offline_mode: Some(false),
            silent: Some(false),
        }),
        accounts: rows,
    };

    serde_json::to_string_pretty(&doc).context("Failed to serialize import-v1 export JSON")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::storage::{decrypt_local_secret, encrypt_local_secret};

    #[test]
    fn parses_import_v1_json() {
        let json = r#"{
          "$schema": "gamer-switcher/import-v1",
          "version": 1,
          "defaults": { "launcher": "steam", "offlineMode": true },
          "accounts": [
            { "index": 1, "username": "alice_gs", "password": "pw1", "groupTag": "Pack115" },
            { "index": 2, "launcher": "epic", "username": "bob_epic", "password": "pw2", "alias": "Fortnite" }
          ]
        }"#;
        let parsed = parse_import_text(json, LauncherId::Steam).unwrap();
        assert_eq!(parsed.detected_format, "gamer-switcher/import-v1");
        assert_eq!(parsed.candidates.len(), 2);
        assert_eq!(parsed.candidates[0].launcher, LauncherId::Steam);
        assert_eq!(parsed.candidates[0].offline_mode, Some(true));
        assert_eq!(parsed.candidates[1].launcher, LauncherId::Epic);
        assert_eq!(parsed.candidates[1].alias.as_deref(), Some("Fortnite"));
    }

    #[test]
    fn parses_structured_txt_blocks() {
        let txt = "001\r\nUsername: testuser1\r\nPassword: secret1\r\nPlatform: Steam (likely, unverified)\r\n\r\n002\r\nUsername: testuser2\r\nPassword: secret2\r\nPlatform: Epic\r\n";
        let parsed = parse_import_text(txt, LauncherId::Steam).unwrap();
        assert_eq!(parsed.detected_format, "txt-blocks");
        assert_eq!(parsed.candidates.len(), 2);
        assert_eq!(parsed.candidates[0].username, "testuser1");
        assert_eq!(parsed.candidates[0].password.as_deref(), Some("secret1"));
        assert_eq!(parsed.candidates[0].launcher, LauncherId::Steam);
        assert_eq!(parsed.candidates[1].launcher, LauncherId::Epic);
    }

    #[test]
    fn parses_delimited_and_csv_lines() {
        let lines = "alpha:passA:JBSWY3DPEHPK3PXP\nbeta|passB|CS2\n";
        let parsed = parse_import_text(lines, LauncherId::Steam).unwrap();
        assert_eq!(parsed.detected_format, "txt-lines");
        assert_eq!(parsed.candidates.len(), 2);
        assert_eq!(
            parsed.candidates[0].totp_secret.as_deref(),
            Some("JBSWY3DPEHPK3PXP")
        );
        assert_eq!(parsed.candidates[1].alias.as_deref(), Some("CS2"));

        let csv = "launcher,username,password,alias,totp_secret\nsteam,gamma,passG,Dota 2,\n";
        let csv_parsed = parse_import_text(csv, LauncherId::Steam).unwrap();
        assert_eq!(csv_parsed.detected_format, "csv");
        assert_eq!(csv_parsed.candidates.len(), 1);
        assert_eq!(csv_parsed.candidates[0].username, "gamma");
        assert_eq!(csv_parsed.candidates[0].alias.as_deref(), Some("Dota 2"));
    }

    #[test]
    fn encrypts_and_decrypts_password_secret() {
        let enc = encrypt_local_secret("p@ssw0rd!2026").unwrap();
        assert!(enc.starts_with("enc:v1:"));
        assert_ne!(enc, "p@ssw0rd!2026");
        let dec = decrypt_local_secret(&enc).unwrap();
        assert_eq!(dec, "p@ssw0rd!2026");
    }
}

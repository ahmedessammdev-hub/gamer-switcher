//! Deep Steam integration (v0.3.0):
//! - Registry `AutoLoginUser` & `loginusers.vdf`
//! - `%LOCALAPPDATA%\Steam\local.vdf` (`ConnectCache`) token vault & restoration
//! - Local avatars (`config/avatarcache/<steamId64>.png`) & game icons (`appcache/librarycache`)
//! - Owned/played games via `localconfig.vdf`, `sharedconfig.vdf`, Zero-Key Public XML, & Steam Web API
//! - Account Online Status + VAC / Trade Ban inspection via Steam XML profile
//! - Per-account game config sync (`userdata/<id32>/<appId>`) with `.bak` safety backup

use anyhow::{Context, Result};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};

use crate::launchers::process::{is_any_process_running, kill_processes, spawn_launcher};
use crate::launchers::vdf::{parse_vdf, serialize_vdf, VdfMapExt, VdfValue};
use crate::storage::diagnostics::{log_info, log_warn};
use crate::types::{GameInfo, LaunchOptions, LauncherId, SteamGameDetails};

#[derive(Debug, Clone)]
pub struct SteamUserEntry {
    pub steam_id64: String,
    pub account_name: String,
    pub persona_name: String,
    pub most_recent: bool,
    pub wants_offline_mode: bool,
    pub timestamp: i64,
    pub avatar_path: Option<String>,
    pub detected_game_ids: Vec<String>,
    pub game_playtimes: HashMap<String, u64>,
}

#[derive(Debug, Clone, Default)]
pub struct SteamArtwork {
    pub header_url: Option<String>,
    pub logo_url: Option<String>,
    pub icon_url: Option<String>,
}

#[derive(Debug, Clone, Default)]
pub struct LocalAppStats {
    pub last_played: Option<i64>,
    pub playtime_minutes: Option<u64>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SteamProfileStatus {
    pub online_state: Option<String>,
    pub vac_banned: bool,
    pub trade_banned: bool,
}

pub fn steam_processes() -> &'static [&'static str] {
    &["steam.exe", "steamwebhelper.exe", "GameOverlayUI.exe"]
}

pub fn is_steam_running() -> bool {
    is_any_process_running(&["steam.exe"])
}

pub fn get_steam_local_vdf_path() -> Option<PathBuf> {
    dirs::data_local_dir().map(|d| d.join("Steam").join("local.vdf"))
}

/// Extract `ConnectCache` map from `local.vdf` text.
pub fn extract_connect_cache_vdf(vdf_text: &str) -> BTreeMap<String, String> {
    let mut out = BTreeMap::new();
    let Ok(parsed) = parse_vdf(vdf_text) else {
        return out;
    };
    let cache = parsed
        .get_ci("MachineUserConfigStore")
        .and_then(|v| v.get_ci("Software"))
        .and_then(|v| v.get_ci("Valve"))
        .and_then(|v| v.get_ci("Steam"))
        .and_then(|v| v.get_ci("ConnectCache"))
        .and_then(|v| v.as_obj());

    if let Some(map) = cache {
        for (k, v) in map {
            if let Some(val_str) = v.as_str() {
                if !val_str.is_empty() {
                    out.insert(k.clone(), val_str.to_string());
                }
            }
        }
    }
    out
}

/// Merge saved `ConnectCache` entries back into `local.vdf` text without clobbering sibling keys.
pub fn inject_connect_cache_vdf(
    existing_vdf_text: &str,
    entries: &BTreeMap<String, String>,
) -> Result<String> {
    let mut root = if existing_vdf_text.trim().is_empty() {
        BTreeMap::new()
    } else {
        parse_vdf(existing_vdf_text).map_err(|e| anyhow::anyhow!("local.vdf parse error: {e}"))?
    };

    let store = ensure_vdf_child_obj(&mut root, "MachineUserConfigStore");
    let software = ensure_vdf_child_obj(store, "Software");
    let valve = ensure_vdf_child_obj(software, "Valve");
    let steam = ensure_vdf_child_obj(valve, "Steam");
    let cache = ensure_vdf_child_obj(steam, "ConnectCache");

    for (k, v) in entries {
        cache.insert(k.clone(), VdfValue::String(v.clone()));
    }

    Ok(serialize_vdf(&root))
}

fn ensure_vdf_child_obj<'a>(
    map: &'a mut BTreeMap<String, VdfValue>,
    target_key: &str,
) -> &'a mut BTreeMap<String, VdfValue> {
    let actual_key = map
        .keys()
        .find(|k| k.eq_ignore_ascii_case(target_key))
        .cloned()
        .unwrap_or_else(|| target_key.to_string());

    if !matches!(map.get(&actual_key), Some(VdfValue::Object(_))) {
        map.insert(actual_key.clone(), VdfValue::Object(BTreeMap::new()));
    }
    match map.get_mut(&actual_key) {
        Some(VdfValue::Object(obj)) => obj,
        _ => unreachable!(),
    }
}

/// Save current `%LOCALAPPDATA%\Steam\local.vdf` `ConnectCache` entries into an account's vault dir.
pub fn backup_active_steam_connect_cache(account_vault_dir: &Path) {
    let Some(local_vdf) = get_steam_local_vdf_path() else {
        return;
    };
    let Ok(raw) = fs::read_to_string(&local_vdf) else {
        return;
    };
    let entries = extract_connect_cache_vdf(&raw);
    if entries.is_empty() {
        return;
    }
    if fs::create_dir_all(account_vault_dir).is_ok() {
        if let Ok(json) = serde_json::to_string_pretty(&entries) {
            let _ = fs::write(account_vault_dir.join("connect_cache.json"), json);
            log_info(
                "steam-vault",
                format!(
                    "Saved {} ConnectCache token(s) to {}",
                    entries.len(),
                    account_vault_dir.display()
                ),
            );
        }
    }
}

/// Restore saved `ConnectCache` entries into `%LOCALAPPDATA%\Steam\local.vdf` before launching Steam.
pub fn restore_steam_connect_cache(account_vault_dir: &Path) {
    let vault_file = account_vault_dir.join("connect_cache.json");
    let Ok(json_str) = fs::read_to_string(&vault_file) else {
        return;
    };
    let Ok(entries) = serde_json::from_str::<BTreeMap<String, String>>(&json_str) else {
        return;
    };
    if entries.is_empty() {
        return;
    }
    let Some(local_vdf) = get_steam_local_vdf_path() else {
        return;
    };
    let existing = fs::read_to_string(&local_vdf).unwrap_or_default();
    if let Ok(merged) = inject_connect_cache_vdf(&existing, &entries) {
        if let Some(parent) = local_vdf.parent() {
            let _ = fs::create_dir_all(parent);
        }
        if fs::write(&local_vdf, merged).is_ok() {
            log_info(
                "steam-vault",
                format!("Restored {} ConnectCache token(s) into local.vdf", entries.len()),
            );
        }
    }
}

pub fn detect_steam_dir(custom_path: Option<&str>) -> Option<PathBuf> {
    if let Some(custom) = custom_path {
        let p = PathBuf::from(custom);
        if p.is_file() {
            if let Some(parent) = p.parent() {
                return Some(parent.to_path_buf());
            }
        } else if p.is_dir() && p.join("steam.exe").exists() {
            return Some(p);
        }
    }

    #[cfg(target_os = "windows")]
    {
        use winreg::enums::*;
        use winreg::RegKey;

        let hkcu = RegKey::predef(HKEY_CURRENT_USER);
        if let Ok(steam_key) = hkcu.open_subkey("Software\\Valve\\Steam") {
            if let Ok(path) = steam_key.get_value::<String, _>("SteamPath") {
                let p = PathBuf::from(path.replace('/', "\\"));
                if p.exists() {
                    return Some(p);
                }
            }
        }

        let hklm = RegKey::predef(HKEY_LOCAL_MACHINE);
        for sub in [
            "SOFTWARE\\WOW6432Node\\Valve\\Steam",
            "SOFTWARE\\Valve\\Steam",
        ] {
            if let Ok(steam_key) = hklm.open_subkey(sub) {
                if let Ok(path) = steam_key.get_value::<String, _>("InstallPath") {
                    let p = PathBuf::from(path);
                    if p.exists() {
                        return Some(p);
                    }
                }
            }
        }
    }

    let default_dir = PathBuf::from(r"C:\Program Files (x86)\Steam");
    if default_dir.exists() {
        Some(default_dir)
    } else {
        None
    }
}

pub fn get_active_autologin_user() -> Option<String> {
    #[cfg(target_os = "windows")]
    {
        use winreg::enums::*;
        use winreg::RegKey;

        let hkcu = RegKey::predef(HKEY_CURRENT_USER);
        if let Ok(steam_key) = hkcu.open_subkey("Software\\Valve\\Steam") {
            if let Ok(user) = steam_key.get_value::<String, _>("AutoLoginUser") {
                let trimmed = user.trim().to_string();
                if !trimmed.is_empty() {
                    return Some(trimmed);
                }
            }
        }
    }
    None
}

fn set_autologin_user(account_name: &str) -> Result<()> {
    #[cfg(target_os = "windows")]
    {
        use winreg::enums::*;
        use winreg::RegKey;

        let hkcu = RegKey::predef(HKEY_CURRENT_USER);
        let (steam_key, _) = hkcu
            .create_subkey("Software\\Valve\\Steam")
            .context("Failed to open HKCU\\Software\\Valve\\Steam")?;
        steam_key
            .set_value("AutoLoginUser", &account_name)
            .context("Failed to set AutoLoginUser in Registry")?;
        steam_key
            .set_value("RememberPassword", &1u32)
            .context("Failed to set RememberPassword in Registry")?;
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = account_name;
    }
    Ok(())
}

/// Return local path to `<SteamDir>/config/avatarcache/<steamId64>.png` (or `.jpg`) for zero-copy `asset://`.
pub fn find_steam_avatar_path(steam_dir: &Path, steam_id64: &str) -> Option<String> {
    let cache_dir = steam_dir.join("config").join("avatarcache");
    for ext in ["png", "jpg"] {
        let p = cache_dir.join(format!("{steam_id64}.{ext}"));
        if p.is_file() {
            return Some(p.to_string_lossy().to_string());
        }
    }
    None
}

fn is_hex_icon_file(fname: &str) -> bool {
    let stem = fname
        .strip_suffix(".jpg")
        .or_else(|| fname.strip_suffix(".png"));
    match stem {
        Some(s) => s.len() == 40 && s.bytes().all(|b| b.is_ascii_hexdigit()),
        None => false,
    }
}

fn scan_dir_for_artwork(dir: &Path, depth: u8, art: &mut SteamArtwork, has_preferred_header: &mut bool) {
    if depth > 2 || !dir.is_dir() {
        return;
    }
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            if depth < 2 {
                scan_dir_for_artwork(&path, depth + 1, art, has_preferred_header);
            }
            continue;
        }
        let fname = entry.file_name().to_string_lossy().to_lowercase();
        let is_primary_header = fname == "header.jpg" || fname == "library_header.jpg";
        let is_secondary_header =
            fname == "library_capsule.jpg" || fname == "library_600x900.jpg" || fname == "library_hero.jpg";

        if is_primary_header && !*has_preferred_header {
            art.header_url = Some(path.to_string_lossy().to_string());
            *has_preferred_header = true;
        } else if is_secondary_header && art.header_url.is_none() {
            art.header_url = Some(path.to_string_lossy().to_string());
        } else if art.logo_url.is_none() && (fname == "logo.png" || fname.ends_with("_logo.png")) {
            art.logo_url = Some(path.to_string_lossy().to_string());
        } else if art.icon_url.is_none()
            && (fname == "icon.jpg"
                || fname.ends_with("_icon.jpg")
                || (depth == 0 && is_hex_icon_file(&fname)))
        {
            art.icon_url = Some(path.to_string_lossy().to_string());
        }
        if *has_preferred_header && art.logo_url.is_some() && art.icon_url.is_some() {
            return;
        }
    }
}

/// Resolve local Steam librarycache artwork (supporting modern `<appId>/<hash>/` subfolders)
/// with `icon_hash` support and Steam CDN / header fallback for missing assets.
pub fn resolve_steam_artwork_with_icon(
    steam_dir: Option<&Path>,
    app_id: &str,
    icon_hash: Option<&str>,
) -> SteamArtwork {
    let mut art = SteamArtwork::default();
    if let Some(dir) = steam_dir {
        let lib_cache = dir.join("appcache").join("librarycache");
        // 1. Modern nested `<appId>/<hash>/` folder + `<appId>/<iconHash>.jpg`
        let app_dir = lib_cache.join(app_id);
        if app_dir.is_dir() {
            if let Some(hash) = icon_hash.filter(|h| !h.trim().is_empty()) {
                for ext in ["jpg", "png"] {
                    let exact = app_dir.join(format!("{hash}.{ext}"));
                    if exact.is_file() {
                        art.icon_url = Some(exact.to_string_lossy().to_string());
                        break;
                    }
                }
            }
            let mut has_preferred_header = false;
            scan_dir_for_artwork(&app_dir, 0, &mut art, &mut has_preferred_header);
        }
        // 2. Legacy flat `<appId>_header.jpg` / `<appId>_logo.png` / `<appId>_icon.jpg`
        if art.header_url.is_none() {
            for name in [
                format!("{app_id}_header.jpg"),
                format!("{app_id}_library_600x900.jpg"),
            ] {
                let p = lib_cache.join(name);
                if p.is_file() {
                    art.header_url = Some(p.to_string_lossy().to_string());
                    break;
                }
            }
        }
        if art.logo_url.is_none() {
            let p = lib_cache.join(format!("{app_id}_logo.png"));
            if p.is_file() {
                art.logo_url = Some(p.to_string_lossy().to_string());
            }
        }
        if art.icon_url.is_none() {
            let p = lib_cache.join(format!("{app_id}_icon.jpg"));
            if p.is_file() {
                art.icon_url = Some(p.to_string_lossy().to_string());
            }
        }
    }

    // 3. Official Steam Store / Community CDN fallbacks
    if art.header_url.is_none() {
        art.header_url = Some(format!(
            "https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/{app_id}/header.jpg"
        ));
    }
    if art.logo_url.is_none() {
        art.logo_url = Some(format!(
            "https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/{app_id}/logo.png"
        ));
    }
    if art.icon_url.is_none() {
        if let Some(hash) = icon_hash.filter(|h| !h.trim().is_empty()) {
            art.icon_url = Some(format!(
                "https://cdn.cloudflare.steamstatic.com/steamcommunity/public/images/apps/{app_id}/{hash}.jpg"
            ));
        } else {
            // Avoid broken capsule_231x87 paths on newer Steam Store CDN; reuse valid header artwork.
            art.icon_url = art.header_url.clone();
        }
    }
    art
}

pub fn resolve_steam_artwork(steam_dir: Option<&Path>, app_id: &str) -> SteamArtwork {
    resolve_steam_artwork_with_icon(steam_dir, app_id, None)
}

#[derive(Debug, Clone, Default)]
pub struct SteamAppMeta {
    pub name: String,
    pub app_type: Option<String>,
    pub icon_hash: Option<String>,
    pub download_bytes: Option<u64>,
    pub disk_bytes: Option<u64>,
}

fn read_u32_le(buf: &[u8], cur: &mut usize) -> Option<u32> {
    if *cur + 4 > buf.len() {
        return None;
    }
    let v = u32::from_le_bytes(buf[*cur..*cur + 4].try_into().ok()?);
    *cur += 4;
    Some(v)
}

fn read_cstr(buf: &[u8], cur: &mut usize) -> Option<String> {
    let start = *cur;
    let rel_end = buf[start..].iter().position(|&b| b == 0)?;
    *cur = start + rel_end + 1;
    Some(String::from_utf8_lossy(&buf[start..start + rel_end]).into_owned())
}

fn read_vdf_key<'a>(buf: &'a [u8], end: usize, cur: &mut usize, strings: Option<&[&'a str]>) -> Option<&'a str> {
    if let Some(table) = strings {
        let idx = read_u32_le(buf, cur)? as usize;
        table.get(idx).copied()
    } else {
        let start = *cur;
        let rel_end = buf[start..end.min(buf.len())].iter().position(|&b| b == 0)?;
        *cur = start + rel_end + 1;
        Some(std::str::from_utf8(&buf[start..start + rel_end]).unwrap_or(""))
    }
}

fn skip_vdf_scalar(buf: &[u8], end: usize, cur: &mut usize, tag: u8) -> Option<()> {
    match tag {
        0x01 => {
            let _ = read_cstr(buf, cur)?;
        }
        0x02 | 0x03 | 0x04 | 0x06 => {
            if *cur + 4 > end {
                return None;
            }
            *cur += 4;
        }
        0x05 => {
            while *cur + 2 <= end {
                let ch = u16::from_le_bytes([buf[*cur], buf[*cur + 1]]);
                *cur += 2;
                if ch == 0 {
                    break;
                }
            }
        }
        0x07 | 0x0A => {
            if *cur + 8 > end {
                return None;
            }
            *cur += 8;
        }
        _ => return None,
    }
    Some(())
}

fn read_vdf_u64_scalar(buf: &[u8], end: usize, cur: &mut usize, tag: u8) -> Option<u64> {
    match tag {
        0x01 => {
            let s = read_cstr(buf, cur)?;
            Some(s.trim().parse::<u64>().unwrap_or(0))
        }
        0x02 => {
            let v = read_u32_le(buf, cur)?;
            Some(v as u64)
        }
        0x07 => {
            if *cur + 8 > end {
                return None;
            }
            let v = u64::from_le_bytes(buf[*cur..*cur + 8].try_into().ok()?);
            *cur += 8;
            Some(v)
        }
        _ => {
            skip_vdf_scalar(buf, end, cur, tag)?;
            Some(0)
        }
    }
}

#[derive(Default)]
struct DepotAccum {
    oslist: Option<String>,
    language: Option<String>,
    skip: bool,
    maxsize: u64,
    pub_size: u64,
    pub_download: u64,
}

#[derive(Clone, Copy)]
enum DepotSubPath {
    DepotRoot,
    Config,
    Manifests,
    PublicManifest,
    Ignored,
}

fn walk_depot_item(
    buf: &[u8],
    end: usize,
    cur: &mut usize,
    strings: Option<&[&str]>,
    path: DepotSubPath,
    acc: &mut DepotAccum,
) -> Option<()> {
    while *cur < end && *cur < buf.len() {
        let tag = buf[*cur];
        *cur += 1;
        if tag == 0x08 {
            return Some(());
        }
        let key_str = read_vdf_key(buf, end, cur, strings)?;
        match tag {
            0x00 => {
                let next_path = match path {
                    DepotSubPath::DepotRoot if key_str.eq_ignore_ascii_case("config") => {
                        DepotSubPath::Config
                    }
                    DepotSubPath::DepotRoot if key_str.eq_ignore_ascii_case("manifests") => {
                        DepotSubPath::Manifests
                    }
                    DepotSubPath::Manifests if key_str.eq_ignore_ascii_case("public") => {
                        DepotSubPath::PublicManifest
                    }
                    _ => DepotSubPath::Ignored,
                };
                walk_depot_item(buf, end, cur, strings, next_path, acc)?;
            }
            _ => match path {
                DepotSubPath::DepotRoot => {
                    if key_str.eq_ignore_ascii_case("dlcappid")
                        || key_str.eq_ignore_ascii_case("depotfromapp")
                        || key_str.eq_ignore_ascii_case("sharedinstall")
                    {
                        let n = read_vdf_u64_scalar(buf, end, cur, tag)?;
                        if n > 0 || tag == 0x01 {
                            acc.skip = true;
                        }
                    } else if key_str.eq_ignore_ascii_case("maxsize") {
                        acc.maxsize = acc.maxsize.max(read_vdf_u64_scalar(buf, end, cur, tag)?);
                    } else {
                        skip_vdf_scalar(buf, end, cur, tag)?;
                    }
                }
                DepotSubPath::Config => {
                    if tag == 0x01 && key_str.eq_ignore_ascii_case("oslist") {
                        acc.oslist = Some(read_cstr(buf, cur)?);
                    } else if tag == 0x01 && key_str.eq_ignore_ascii_case("language") {
                        acc.language = Some(read_cstr(buf, cur)?);
                    } else {
                        skip_vdf_scalar(buf, end, cur, tag)?;
                    }
                }
                DepotSubPath::PublicManifest => {
                    if key_str.eq_ignore_ascii_case("size") {
                        acc.pub_size = read_vdf_u64_scalar(buf, end, cur, tag)?;
                    } else if key_str.eq_ignore_ascii_case("download") {
                        acc.pub_download = read_vdf_u64_scalar(buf, end, cur, tag)?;
                    } else {
                        skip_vdf_scalar(buf, end, cur, tag)?;
                    }
                }
                DepotSubPath::Manifests | DepotSubPath::Ignored => {
                    skip_vdf_scalar(buf, end, cur, tag)?;
                }
            },
        }
    }
    Some(())
}

#[derive(Clone, Copy)]
enum AppInfoPath {
    Root,
    Common,
    Depots,
}

fn walk_appinfo_bin_vdf(
    buf: &[u8],
    end: usize,
    cur: &mut usize,
    strings: Option<&[&str]>,
    path: AppInfoPath,
    meta: &mut SteamAppMeta,
    disk_total: &mut u64,
    dl_total: &mut u64,
) -> Option<()> {
    while *cur < end && *cur < buf.len() {
        let tag = buf[*cur];
        *cur += 1;
        if tag == 0x08 {
            return Some(());
        }

        let key_str = read_vdf_key(buf, end, cur, strings)?;

        match tag {
            0x00 => {
                if matches!(path, AppInfoPath::Depots)
                    && !key_str.is_empty()
                    && key_str.bytes().all(|b| b.is_ascii_digit())
                {
                    let mut depot = DepotAccum::default();
                    walk_depot_item(
                        buf,
                        end,
                        cur,
                        strings,
                        DepotSubPath::DepotRoot,
                        &mut depot,
                    )?;
                    let os_ok = depot
                        .oslist
                        .as_deref()
                        .map(|o| o.to_ascii_lowercase().contains("windows"))
                        .unwrap_or(true);
                    let lang_ok = depot
                        .language
                        .as_deref()
                        .map(|l| l.is_empty() || l.eq_ignore_ascii_case("english"))
                        .unwrap_or(true);
                    if !depot.skip && os_ok && lang_ok {
                        let d_size = if depot.pub_size > 0 {
                            depot.pub_size
                        } else {
                            depot.maxsize
                        };
                        *disk_total = disk_total.saturating_add(d_size);
                        *dl_total = dl_total.saturating_add(depot.pub_download);
                    }
                } else {
                    let child_path = match path {
                        AppInfoPath::Common => AppInfoPath::Common,
                        AppInfoPath::Depots => AppInfoPath::Depots,
                        AppInfoPath::Root => {
                            if key_str.eq_ignore_ascii_case("common") {
                                AppInfoPath::Common
                            } else if key_str.eq_ignore_ascii_case("depots") {
                                AppInfoPath::Depots
                            } else {
                                AppInfoPath::Root
                            }
                        }
                    };
                    walk_appinfo_bin_vdf(
                        buf, end, cur, strings, child_path, meta, disk_total, dl_total,
                    )?;
                }
            }
            0x01 => {
                let val = read_cstr(buf, cur)?;
                if matches!(path, AppInfoPath::Common) {
                    if key_str.eq_ignore_ascii_case("name") && meta.name.is_empty() {
                        meta.name = val;
                    } else if key_str.eq_ignore_ascii_case("type") && meta.app_type.is_none() {
                        meta.app_type = Some(val);
                    } else if key_str.eq_ignore_ascii_case("icon") && meta.icon_hash.is_none() {
                        meta.icon_hash = Some(val);
                    }
                }
            }
            _ => skip_vdf_scalar(buf, end, cur, tag)?,
        }
    }
    Some(())
}

/// Parse `<SteamDir>/appcache/appinfo.vdf` (v27/v28/v29) cleanly for a requested set of AppIDs.
pub fn parse_appinfo_bytes(buf: &[u8], target_ids: &HashSet<u32>) -> HashMap<u32, SteamAppMeta> {
    let mut result = HashMap::new();
    if target_ids.is_empty() || buf.len() < 16 {
        return result;
    }

    let magic = u32::from_le_bytes(buf[0..4].try_into().unwrap_or([0; 4]));
    let (mut off, entries_limit, entry_header_len, strings_storage): (usize, usize, usize, Vec<&str>) =
        match magic {
            0x0756_4429 => {
                let st_off = i64::from_le_bytes(buf[8..16].try_into().unwrap_or([0; 8]));
                if st_off < 16 || (st_off as usize) + 4 > buf.len() {
                    return result;
                }
                let st_off = st_off as usize;
                let mut cur = st_off;
                let Some(count) = read_u32_le(buf, &mut cur) else {
                    return result;
                };
                let mut table = Vec::with_capacity((count as usize).min(100_000));
                for _ in 0..count {
                    if cur >= buf.len() {
                        break;
                    }
                    let start = cur;
                    let Some(rel_end) = buf[start..].iter().position(|&b| b == 0) else {
                        break;
                    };
                    table.push(std::str::from_utf8(&buf[start..start + rel_end]).unwrap_or(""));
                    cur = start + rel_end + 1;
                }
                (16, st_off, 60, table)
            }
            0x0756_4428 => (8, buf.len(), 60, Vec::new()),
            0x0756_4427 => (8, buf.len(), 40, Vec::new()),
            _ => return result,
        };

    let strings_opt = if magic == 0x0756_4429 {
        Some(strings_storage.as_slice())
    } else {
        None
    };

    while off + 8 <= entries_limit {
        let app_id = u32::from_le_bytes(buf[off..off + 4].try_into().unwrap_or([0; 4]));
        if app_id == 0 {
            break;
        }
        let size = u32::from_le_bytes(buf[off + 4..off + 8].try_into().unwrap_or([0; 4])) as usize;
        let next_off = off.saturating_add(8).saturating_add(size);
        if next_off > entries_limit {
            break;
        }

        if target_ids.contains(&app_id) && size > entry_header_len {
            let mut cur = off + 8 + entry_header_len;
            let mut meta = SteamAppMeta::default();
            let mut disk_total = 0u64;
            let mut dl_total = 0u64;
            let _ = walk_appinfo_bin_vdf(
                buf,
                next_off,
                &mut cur,
                strings_opt,
                AppInfoPath::Root,
                &mut meta,
                &mut disk_total,
                &mut dl_total,
            );
            if disk_total > 0 {
                meta.disk_bytes = Some(disk_total);
            }
            if dl_total > 0 {
                meta.download_bytes = Some(dl_total);
            }
            if !meta.name.is_empty() {
                result.insert(app_id, meta);
            }
        }
        off = next_off;
    }

    result
}

pub fn read_appinfo_metadata(
    steam_dir: &Path,
    target_ids: &HashSet<u32>,
) -> HashMap<u32, SteamAppMeta> {
    if target_ids.is_empty() {
        return HashMap::new();
    }
    let path = steam_dir.join("appcache").join("appinfo.vdf");
    let Ok(bytes) = fs::read(&path) else {
        return HashMap::new();
    };
    parse_appinfo_bytes(&bytes, target_ids)
}

pub fn read_login_users(steam_dir: &Path) -> Result<Vec<SteamUserEntry>> {
    let vdf_path = steam_dir.join("config").join("loginusers.vdf");
    if !vdf_path.exists() {
        return Ok(Vec::new());
    }

    let content = fs::read_to_string(&vdf_path)
        .with_context(|| format!("Failed to read {}", vdf_path.display()))?;
    let parsed = parse_vdf(&content).map_err(|e| anyhow::anyhow!("VDF parse error: {e}"))?;

    let Some(users_obj) = parsed.get_ci("users").and_then(|v| v.as_obj()) else {
        return Ok(Vec::new());
    };

    let mut users = Vec::new();
    for (steam_id64, val) in users_obj {
        let Some(account_name) = val
            .get_ci("AccountName")
            .and_then(|v| v.as_str())
            .map(str::to_string)
        else {
            continue;
        };
        let persona_name = val
            .get_ci("PersonaName")
            .and_then(|v| v.as_str())
            .unwrap_or(&account_name)
            .to_string();
        let most_recent = val
            .get_ci("MostRecent")
            .and_then(|v| v.as_str())
            .map(|s| s == "1")
            .unwrap_or(false);
        let wants_offline_mode = val
            .get_ci("WantsOfflineMode")
            .and_then(|v| v.as_str())
            .map(|s| s == "1")
            .unwrap_or(false);
        let timestamp = val
            .get_ci("Timestamp")
            .and_then(|v| v.as_str())
            .and_then(|s| s.parse::<i64>().ok())
            .unwrap_or(0);

        let avatar_path = find_steam_avatar_path(steam_dir, steam_id64);
        let local_apps = read_account_local_apps(steam_dir, steam_id64);

        let mut game_playtimes = HashMap::new();
        let mut detected_pairs: Vec<(String, u64, i64)> = Vec::new();
        for (id, st) in local_apps {
            if id == "228980" || !id.chars().all(|c| c.is_ascii_digit()) {
                continue;
            }
            if let Some(mins) = st.playtime_minutes {
                if mins > 0 {
                    game_playtimes.insert(id.clone(), mins);
                }
            }
            if st.last_played.unwrap_or(0) > 0 || st.playtime_minutes.unwrap_or(0) > 0 {
                detected_pairs.push((
                    id,
                    st.playtime_minutes.unwrap_or(0),
                    st.last_played.unwrap_or(0),
                ));
            }
        }
        detected_pairs.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| b.2.cmp(&a.2)));
        let detected_game_ids = detected_pairs.into_iter().map(|(id, _, _)| id).collect();

        users.push(SteamUserEntry {
            steam_id64: steam_id64.clone(),
            account_name,
            persona_name,
            most_recent,
            wants_offline_mode,
            timestamp,
            avatar_path,
            detected_game_ids,
            game_playtimes,
        });
    }

    users.sort_by(|a, b| b.timestamp.cmp(&a.timestamp));
    Ok(users)
}

fn update_login_users_vdf(
    steam_dir: &Path,
    target_username: &str,
    offline_mode: bool,
) -> Result<()> {
    let vdf_path = steam_dir.join("config").join("loginusers.vdf");
    if !vdf_path.exists() {
        return Ok(());
    }
    let content = fs::read_to_string(&vdf_path)?;
    let mut parsed = parse_vdf(&content).map_err(|e| anyhow::anyhow!("VDF parse error: {e}"))?;

    if let Some(users_val) = parsed.get_mut("users").and_then(|v| v.as_obj_mut()) {
        for (_steam_id, entry) in users_val.iter_mut() {
            let Some(obj) = entry.as_obj_mut() else {
                continue;
            };
            let is_target = obj
                .get("AccountName")
                .and_then(|v| v.as_str())
                .map(|s| s.eq_ignore_ascii_case(target_username))
                .unwrap_or(false);

            obj.insert(
                "MostRecent".to_string(),
                VdfValue::String(if is_target { "1" } else { "0" }.to_string()),
            );
            if is_target {
                obj.insert(
                    "RememberPassword".to_string(),
                    VdfValue::String("1".to_string()),
                );
                obj.insert(
                    "WantsOfflineMode".to_string(),
                    VdfValue::String(if offline_mode { "1" } else { "0" }.to_string()),
                );
            }
        }
    }

    let updated = serialize_vdf(&parsed);
    fs::write(&vdf_path, updated)?;
    Ok(())
}

/// Convert SteamID64 to 32-bit userdata folder ID
pub fn steam_id64_to_account32(steam_id64: &str) -> Option<u64> {
    let id64: u64 = steam_id64.parse().ok()?;
    id64.checked_sub(76_561_197_960_265_728)
}

/// Discover all Steam library folders from `steamapps/libraryfolders.vdf`
pub fn read_library_folders(steam_dir: &Path) -> Vec<PathBuf> {
    let mut folders = vec![steam_dir.to_path_buf()];
    let lib_vdf = steam_dir.join("steamapps").join("libraryfolders.vdf");
    if let Ok(content) = fs::read_to_string(&lib_vdf) {
        if let Ok(parsed) = parse_vdf(&content) {
            if let Some(root) = parsed.get_ci("libraryfolders").and_then(|v| v.as_obj()) {
                for (_key, val) in root {
                    if let Some(path_str) = val.get_ci("path").and_then(|v| v.as_str()) {
                        let p = PathBuf::from(path_str.replace("\\\\", "\\"));
                        if p.exists() && !folders.contains(&p) {
                            folders.push(p);
                        }
                    }
                }
            }
        }
    }
    folders
}

/// List all locally installed Steam games across all library folders.
pub fn list_installed_games(steam_dir: &Path) -> Vec<GameInfo> {
    let mut games = Vec::new();
    let mut seen_ids = HashSet::new();

    for lib in read_library_folders(steam_dir) {
        let steamapps = lib.join("steamapps");
        let Ok(entries) = fs::read_dir(&steamapps) else {
            continue;
        };
        for entry in entries.flatten() {
            let file_name = entry.file_name().to_string_lossy().to_string();
            if !file_name.starts_with("appmanifest_") || !file_name.ends_with(".acf") {
                continue;
            }
            let Ok(content) = fs::read_to_string(entry.path()) else {
                continue;
            };
            let Ok(parsed) = parse_vdf(&content) else {
                continue;
            };
            let Some(app_state) = parsed.get_ci("AppState") else {
                continue;
            };
            let Some(app_id) = app_state.get_ci("appid").and_then(|v| v.as_str()) else {
                continue;
            };
            if app_id == "228980" || !seen_ids.insert(app_id.to_string()) {
                continue;
            }
            let name = app_state
                .get_ci("name")
                .and_then(|v| v.as_str())
                .unwrap_or("Unknown Game")
                .to_string();
            let install_dir = app_state
                .get_ci("installdir")
                .and_then(|v| v.as_str())
                .map(|d| steamapps.join("common").join(d).to_string_lossy().to_string());
            let size_bytes = app_state
                .get_ci("SizeOnDisk")
                .and_then(|v| v.as_str())
                .and_then(|s| s.parse::<u64>().ok());
            let art = resolve_steam_artwork(Some(steam_dir), app_id);

            games.push(GameInfo {
                id: app_id.to_string(),
                name,
                launcher: LauncherId::Steam,
                installed: true,
                owned: false,
                install_dir,
                size_bytes,
                download_bytes: None,
                disk_bytes: size_bytes,
                last_played: None,
                playtime_minutes: None,
                header_url: art.header_url,
                logo_url: art.logo_url,
                icon_url: art.icon_url,
                icon_data_url: None,
            });
        }
    }

    games.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    games
}

/// Read per-account app usage from `localconfig.vdf` and `sharedconfig.vdf`.
pub fn read_account_local_apps(
    steam_dir: &Path,
    steam_id64: &str,
) -> HashMap<String, LocalAppStats> {
    let mut map: HashMap<String, LocalAppStats> = HashMap::new();
    let Some(acc32) = steam_id64_to_account32(steam_id64) else {
        return map;
    };
    let user_dir = steam_dir.join("userdata").join(acc32.to_string());

    let localconfig = user_dir.join("config").join("localconfig.vdf");
    if let Ok(content) = fs::read_to_string(&localconfig) {
        if let Ok(parsed) = parse_vdf(&content) {
            let apps = parsed
                .get_ci("UserLocalConfigStore")
                .and_then(|v| v.get_ci("Software"))
                .and_then(|v| v.get_ci("Valve"))
                .and_then(|v| v.get_ci("Steam"))
                .and_then(|v| v.get_ci("apps"))
                .and_then(|v| v.as_obj());

            if let Some(apps_obj) = apps {
                for (app_id, val) in apps_obj {
                    let last_played = val
                        .get_ci("LastPlayed")
                        .and_then(|v| v.as_str())
                        .and_then(|s| s.parse::<i64>().ok())
                        .filter(|&v| v > 0);
                    let playtime_minutes = val
                        .get_ci("Playtime")
                        .and_then(|v| v.as_str())
                        .and_then(|s| s.parse::<u64>().ok())
                        .filter(|&v| v > 0);
                    if last_played.is_some() || playtime_minutes.is_some() {
                        map.insert(
                            app_id.clone(),
                            LocalAppStats {
                                last_played,
                                playtime_minutes,
                            },
                        );
                    }
                }
            }
        }
    }

    let sharedconfig = user_dir.join("7").join("remote").join("sharedconfig.vdf");
    if let Ok(content) = fs::read_to_string(&sharedconfig) {
        if let Ok(parsed) = parse_vdf(&content) {
            let apps = parsed
                .get_ci("UserRoamingConfigStore")
                .and_then(|v| v.get_ci("Software"))
                .and_then(|v| v.get_ci("Valve"))
                .and_then(|v| v.get_ci("Steam"))
                .and_then(|v| v.get_ci("apps"))
                .and_then(|v| v.as_obj());
            if let Some(apps_obj) = apps {
                for (app_id, _) in apps_obj {
                    map.entry(app_id.clone()).or_insert(LocalAppStats {
                        last_played: Some(1),
                        playtime_minutes: None,
                    });
                }
            }
        }
    }

    map
}

fn extract_xml_tag<'a>(xml: &'a str, tag: &str) -> Option<String> {
    let open = format!("<{tag}>");
    let close = format!("</{tag}>");
    let start = xml.find(&open)? + open.len();
    let rest = &xml[start..];
    let end = rest.find(&close)?;
    let raw = rest[..end].trim();
    let stripped = raw
        .strip_prefix("<![CDATA[")
        .and_then(|s| s.strip_suffix("]]>"))
        .unwrap_or(raw)
        .trim();
    Some(
        stripped
            .replace("&amp;", "&")
            .replace("&apos;", "'")
            .replace("&quot;", "\"")
            .replace("&lt;", "<")
            .replace("&gt;", ">"),
    )
}

/// Parse Steam Community public owned-games XML (`?tab=all&xml=1`) without needing an API key.
pub fn parse_steam_games_xml(xml: &str, steam_dir: Option<&Path>) -> Result<Vec<GameInfo>> {
    if let Some(err) = extract_xml_tag(xml, "error") {
        anyhow::bail!("Steam Community returned: {err}");
    }
    if xml.contains("<privacyState>private</privacyState>")
        || xml.contains("<privacyState>friendsonly</privacyState>")
    {
        anyhow::bail!(
            "This Steam profile is Private/Friends-Only. Make Game Details public or add a Steam Web API Key in Settings."
        );
    }

    let mut games = Vec::new();
    let mut cursor = xml;
    while let Some(g_start) = cursor.find("<game>") {
        let after_open = &cursor[g_start + "<game>".len()..];
        let Some(g_end) = after_open.find("</game>") else {
            break;
        };
        let block = &after_open[..g_end];
        cursor = &after_open[g_end + "</game>".len()..];

        let Some(app_id) = extract_xml_tag(block, "appID").filter(|s| !s.is_empty()) else {
            continue;
        };
        let name = extract_xml_tag(block, "name")
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| format!("Steam App {app_id}"));
        let hours = extract_xml_tag(block, "hoursOnRecord")
            .and_then(|h| h.replace(',', "").parse::<f64>().ok())
            .unwrap_or(0.0);
        let playtime_minutes = if hours > 0.0 {
            Some((hours * 60.0).round() as u64)
        } else {
            None
        };
        let art = resolve_steam_artwork(steam_dir, &app_id);

        games.push(GameInfo {
            id: app_id,
            name,
            launcher: LauncherId::Steam,
            installed: false,
            owned: true,
            install_dir: None,
            size_bytes: None,
            download_bytes: None,
            disk_bytes: None,
            last_played: None,
            playtime_minutes,
            header_url: art.header_url,
            logo_url: art.logo_url,
            icon_url: art.icon_url,
            icon_data_url: None,
        });
    }

    if games.is_empty() && !xml.contains("<games>") {
        anyhow::bail!(
            "Game details are hidden on this Steam profile. Set Game Details to Public or configure a Steam Web API Key."
        );
    }

    Ok(games)
}

/// Parse Steam Community profile XML (`/?xml=1`) for `onlineState`, `vacBanned`, and `tradeBanState`.
pub fn parse_steam_profile_xml(xml: &str) -> Result<SteamProfileStatus> {
    if let Some(err) = extract_xml_tag(xml, "error") {
        anyhow::bail!("Steam profile error: {err}");
    }
    let online_state = extract_xml_tag(xml, "onlineState").filter(|s| !s.is_empty());
    let vac_banned = extract_xml_tag(xml, "vacBanned")
        .map(|s| s == "1" || s.eq_ignore_ascii_case("true"))
        .unwrap_or(false);
    let trade_banned = extract_xml_tag(xml, "tradeBanState")
        .map(|s| !s.is_empty() && !s.eq_ignore_ascii_case("none"))
        .unwrap_or(false);

    Ok(SteamProfileStatus {
        online_state,
        vac_banned,
        trade_banned,
    })
}

/// Zero-key public owned games fetcher via `steamcommunity.com/profiles/<id64>/games?tab=all&xml=1`.
pub async fn fetch_steam_owned_games_xml(
    steam_id64: &str,
    steam_dir: Option<&Path>,
) -> Result<Vec<GameInfo>> {
    let url = format!(
        "https://steamcommunity.com/profiles/{}/games?tab=all&xml=1",
        steam_id64.trim()
    );
    let client = reqwest::Client::builder()
        .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) GamerSwitcher/0.3.0")
        .build()?;
    let resp = client
        .get(&url)
        .send()
        .await
        .context("Failed to reach Steam Community XML endpoint")?;
    if !resp.status().is_success() {
        anyhow::bail!("Steam Community returned HTTP {}", resp.status());
    }
    let xml = resp.text().await?;
    parse_steam_games_xml(&xml, steam_dir)
}

/// Fetch account Online state + VAC / Trade Ban status via Steam Community XML.
pub async fn fetch_steam_profile_status(steam_id64: &str) -> Result<SteamProfileStatus> {
    let url = format!(
        "https://steamcommunity.com/profiles/{}/?xml=1",
        steam_id64.trim()
    );
    let client = reqwest::Client::builder()
        .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) GamerSwitcher/0.3.0")
        .build()?;
    let resp = client
        .get(&url)
        .send()
        .await
        .context("Failed to reach Steam profile XML")?;
    if !resp.status().is_success() {
        anyhow::bail!("Steam profile endpoint returned HTTP {}", resp.status());
    }
    let xml = resp.text().await?;
    parse_steam_profile_xml(&xml)
}

#[derive(Deserialize)]
struct OwnedGamesApiEnvelope {
    response: Option<OwnedGamesApiPayload>,
}

#[derive(Deserialize)]
struct OwnedGamesApiPayload {
    games: Option<Vec<OwnedGameApiEntry>>,
}

#[derive(Deserialize)]
struct OwnedGameApiEntry {
    appid: u64,
    name: Option<String>,
    playtime_forever: Option<u64>,
    rtime_last_played: Option<i64>,
}

/// Fetch full owned library for a SteamID64 via Steam Web API (`IPlayerService/GetOwnedGames/v1`).
pub async fn fetch_steam_owned_games_api(
    api_key: &str,
    steam_id64: &str,
    steam_dir: Option<&Path>,
) -> Result<Vec<GameInfo>> {
    let url = format!(
        "https://api.steampowered.com/IPlayerService/GetOwnedGames/v1/?key={}&steamid={}&include_appinfo=1&include_played_free_games=1&format=json",
        api_key.trim(),
        steam_id64.trim()
    );
    let resp = reqwest::get(&url)
        .await
        .context("Failed to contact Steam Web API")?;
    if !resp.status().is_success() {
        anyhow::bail!("Steam Web API returned HTTP {}", resp.status());
    }
    let body: OwnedGamesApiEnvelope = resp
        .json()
        .await
        .context("Failed to parse Steam Web API response")?;

    let mut out = Vec::new();
    if let Some(games) = body.response.and_then(|r| r.games) {
        for g in games {
            let id = g.appid.to_string();
            let art = resolve_steam_artwork(steam_dir, &id);
            out.push(GameInfo {
                id,
                name: g.name.unwrap_or_else(|| format!("Steam App {}", g.appid)),
                launcher: LauncherId::Steam,
                installed: false,
                owned: true,
                install_dir: None,
                size_bytes: None,
                download_bytes: None,
                disk_bytes: None,
                last_played: g.rtime_last_played.filter(|&t| t > 0),
                playtime_minutes: g.playtime_forever,
                header_url: art.header_url,
                logo_url: art.logo_url,
                icon_url: art.icon_url,
                icon_data_url: None,
            });
        }
    }
    Ok(out)
}

/// Copy per-game userdata folder (`userdata/<src32>/<app_id>`) to target account with `.bak` backup.
pub fn sync_steam_app_userdata(
    steam_dir: &Path,
    source_steam_id64: &str,
    target_steam_id64: &str,
    app_id: &str,
) -> Result<usize> {
    if source_steam_id64 == target_steam_id64 {
        anyhow::bail!("Source and target Steam accounts must be different.");
    }
    let src32 = steam_id64_to_account32(source_steam_id64).context("Invalid source SteamID64")?;
    let dst32 = steam_id64_to_account32(target_steam_id64).context("Invalid target SteamID64")?;

    let src_dir = steam_dir
        .join("userdata")
        .join(src32.to_string())
        .join(app_id.trim());
    if !src_dir.exists() {
        anyhow::bail!(
            "No local userdata config found for AppID {} on source account ({}).",
            app_id,
            src_dir.display()
        );
    }

    let dst_user_root = steam_dir.join("userdata").join(dst32.to_string());
    fs::create_dir_all(&dst_user_root)?;
    let dst_dir = dst_user_root.join(app_id.trim());

    if dst_dir.exists() {
        let bak_dir = dst_user_root.join(format!(
            "{}.bak_{}",
            app_id.trim(),
            chrono::Utc::now().timestamp()
        ));
        let _ = fs::rename(&dst_dir, &bak_dir);
        log_info(
            "steam-config-sync",
            format!("Backed up target config to {}", bak_dir.display()),
        );
    }

    let copied = copy_dir_recursive(&src_dir, &dst_dir)?;
    log_info(
        "steam-config-sync",
        format!(
            "Copied {} config files for AppID {} ({} -> {})",
            copied, app_id, src32, dst32
        ),
    );
    Ok(copied)
}

fn copy_dir_recursive(src: &Path, dst: &Path) -> Result<usize> {
    fs::create_dir_all(dst)?;
    let mut count = 0;
    for entry in fs::read_dir(src)? {
        let entry = entry?;
        let path = entry.path();
        let target = dst.join(entry.file_name());
        if path.is_dir() {
            count += copy_dir_recursive(&path, &target)?;
        } else if path.is_file() {
            fs::copy(&path, &target)?;
            count += 1;
        }
    }
    Ok(count)
}

pub fn switch_steam_account(
    steam_dir: &Path,
    active_vault_dir: Option<&Path>,
    target_vault_dir: Option<&Path>,
    target_username: &str,
    options: &LaunchOptions,
    relaunch: bool,
) -> Result<bool> {
    kill_processes(steam_processes())?;

    // Preserve active ConnectCache tokens before switching, then merge target's saved ConnectCache
    if let Some(active_dir) = active_vault_dir {
        backup_active_steam_connect_cache(active_dir);
    }
    if let Some(target_dir) = target_vault_dir {
        restore_steam_connect_cache(target_dir);
    }

    set_autologin_user(target_username)?;
    if let Err(e) = update_login_users_vdf(steam_dir, target_username, options.offline_mode) {
        log_warn("steam", format!("Could not update loginusers.vdf: {e}"));
    }

    if relaunch {
        let exe = steam_dir.join("steam.exe");
        let mut args = Vec::new();
        if options.silent {
            args.push("-silent".to_string());
        }
        if options.offline_mode {
            args.push("-offline".to_string());
        }
        if let Some(game_id) = options.launch_game_id.as_deref() {
            if !game_id.trim().is_empty() {
                args.push("-applaunch".to_string());
                args.push(game_id.trim().to_string());
            }
        }
        if let Some(custom) = options.custom_args.as_deref() {
            for part in custom.split_whitespace() {
                args.push(part.to_string());
            }
        }
        spawn_launcher(&exe, &args)?;
        return Ok(true);
    }

    Ok(false)
}

/// Close Steam, back up active ConnectCache, clear AutoLoginUser, and launch Steam login screen.
pub fn open_steam_login_screen(steam_dir: &Path, active_vault_dir: Option<&Path>) -> Result<()> {
    kill_processes(steam_processes())?;
    if let Some(active_dir) = active_vault_dir {
        backup_active_steam_connect_cache(active_dir);
    }
    set_autologin_user("")?;
    let exe = steam_dir.join("steam.exe");
    spawn_launcher(&exe, &[])?;
    Ok(())
}

pub fn open_steam_protocol_url(url: &str) -> Result<()> {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        std::process::Command::new("cmd")
            .args(["/C", "start", "", url])
            .creation_flags(CREATE_NO_WINDOW)
            .spawn()
            .with_context(|| format!("Failed to open Steam protocol URL: {url}"))?;
    }
    #[cfg(not(target_os = "windows"))]
    {
        std::process::Command::new("xdg-open")
            .arg(url)
            .spawn()
            .with_context(|| format!("Failed to open URL: {url}"))?;
    }
    Ok(())
}

fn strip_html_tags(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut in_tag = false;
    for ch in input.chars() {
        match ch {
            '<' => {
                in_tag = true;
                out.push(' ');
            }
            '>' => in_tag = false,
            _ if !in_tag => out.push(ch),
            _ => {}
        }
    }
    out.replace("&amp;", "&")
        .replace("&quot;", "\"")
        .replace("&#39;", "'")
        .replace("&nbsp;", " ")
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

fn extract_storage_requirement(html: &str) -> Option<String> {
    let clean = strip_html_tags(html);
    let lower = clean.to_ascii_lowercase();
    let idx = lower.find("storage:").or_else(|| lower.find("hard drive:"))?;
    let tail = &clean[idx..];
    // Take until the next requirement label or ~45 chars
    let stop = tail
        .find("Additional Notes")
        .or_else(|| tail.find("Sound Card"))
        .or_else(|| tail.find("Network:"))
        .unwrap_or_else(|| tail.len().min(60));
    let snippet = tail[..stop].trim().trim_end_matches(',').trim();
    if snippet.is_empty() {
        None
    } else {
        Some(snippet.to_string())
    }
}

#[derive(Deserialize)]
struct StoreNamedTag {
    description: String,
}

#[derive(Deserialize)]
struct StoreReleaseDate {
    date: Option<String>,
}

#[derive(Deserialize)]
struct StorePcRequirements {
    minimum: Option<String>,
    recommended: Option<String>,
}

#[derive(Deserialize)]
struct StoreAppData {
    name: Option<String>,
    short_description: Option<String>,
    header_image: Option<String>,
    #[serde(default)]
    is_free: bool,
    #[serde(default)]
    genres: Vec<StoreNamedTag>,
    #[serde(default)]
    categories: Vec<StoreNamedTag>,
    release_date: Option<StoreReleaseDate>,
    pc_requirements: Option<StorePcRequirements>,
}

#[derive(Deserialize)]
struct StoreAppEnvelope {
    success: bool,
    data: Option<StoreAppData>,
}

#[derive(Deserialize)]
struct ReviewsSummaryPayload {
    review_score_desc: Option<String>,
    total_positive: Option<u64>,
    total_reviews: Option<u64>,
}

#[derive(Deserialize)]
struct ReviewsEnvelope {
    query_summary: Option<ReviewsSummaryPayload>,
}

pub async fn fetch_steam_game_details(app_id: &str) -> Result<SteamGameDetails> {
    let trimmed = app_id.trim();
    let client = reqwest::Client::builder()
        .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) GamerSwitcher/0.6.0")
        .timeout(std::time::Duration::from_secs(8))
        .build()?;

    let store_url = format!(
        "https://store.steampowered.com/api/appdetails?appids={}&l=english",
        trimmed
    );
    let reviews_url = format!(
        "https://store.steampowered.com/appreviews/{}?json=1&language=all&num_per_page=0",
        trimmed
    );

    let (store_res, rev_res) = tokio::join!(
        client.get(&store_url).send(),
        client.get(&reviews_url).send()
    );

    let mut details = SteamGameDetails {
        app_id: trimmed.to_string(),
        name: format!("Steam App {trimmed}"),
        short_description: None,
        genres: Vec::new(),
        categories: Vec::new(),
        release_date: None,
        review_summary: None,
        review_percent: None,
        total_reviews: None,
        storage_requirement: None,
        header_image: None,
        is_free: false,
    };

    if let Ok(resp) = store_res {
        if let Ok(map) = resp
            .json::<HashMap<String, StoreAppEnvelope>>()
            .await
        {
            if let Some(env) = map.get(trimmed) {
                if env.success {
                    if let Some(data) = env.data.as_ref() {
                        if let Some(ref name) = data.name {
                            details.name = name.clone();
                        }
                        details.short_description = data.short_description.clone();
                        details.header_image = data.header_image.clone();
                        details.is_free = data.is_free;
                        details.genres = data.genres.iter().map(|g| g.description.clone()).collect();
                        details.categories = data
                            .categories
                            .iter()
                            .take(6)
                            .map(|c| c.description.clone())
                            .collect();
                        details.release_date = data.release_date.as_ref().and_then(|r| r.date.clone());
                        details.storage_requirement = data.pc_requirements.as_ref().and_then(|req| {
                            req.minimum
                                .as_deref()
                                .and_then(extract_storage_requirement)
                                .or_else(|| {
                                    req.recommended
                                        .as_deref()
                                        .and_then(extract_storage_requirement)
                                })
                        });
                    }
                }
            }
        }
    }

    if let Ok(resp) = rev_res {
        if let Ok(rev) = resp.json::<ReviewsEnvelope>().await {
            if let Some(summary) = rev.query_summary {
                details.review_summary = summary.review_score_desc;
                details.total_reviews = summary.total_reviews;
                if let (Some(pos), Some(tot)) = (summary.total_positive, summary.total_reviews) {
                    if tot > 0 {
                        details.review_percent = Some(((pos * 100) / tot).min(100) as u8);
                    }
                }
            }
        }
    }

    Ok(details)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extracts_and_injects_connect_cache_vdf() {
        let sample = r#"
"MachineUserConfigStore"
{
	"Software"
	{
		"Valve"
		{
			"Steam"
			{
				"ConnectCache"
				{
					"a1b2c3d4"		"eyJhbGciOi..."
				}
			}
		}
	}
}
"#;
        let extracted = extract_connect_cache_vdf(sample);
        assert_eq!(
            extracted.get("a1b2c3d4").map(String::as_str),
            Some("eyJhbGciOi...")
        );

        let mut new_entries = BTreeMap::new();
        new_entries.insert("f9e8d7c6".to_string(), "token_two".to_string());
        let merged = inject_connect_cache_vdf(sample, &new_entries).unwrap();
        let re_extracted = extract_connect_cache_vdf(&merged);
        assert_eq!(re_extracted.len(), 2);
        assert_eq!(
            re_extracted.get("f9e8d7c6").map(String::as_str),
            Some("token_two")
        );
    }

    #[test]
    fn parses_public_steam_games_xml_with_cdata() {
        let xml = r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<gamesList>
    <steamID64>76561198000000001</steamID64>
    <games>
        <game>
            <appID>730</appID>
            <name><![CDATA[Counter-Strike 2]]></name>
            <hoursOnRecord>1,250.5</hoursOnRecord>
        </game>
        <game>
            <appID>1245620</appID>
            <name><![CDATA[ELDEN RING]]></name>
            <hoursOnRecord>84.0</hoursOnRecord>
        </game>
    </games>
</gamesList>"#;
        let games = parse_steam_games_xml(xml, None).unwrap();
        assert_eq!(games.len(), 2);
        assert_eq!(games[0].id, "730");
        assert_eq!(games[0].name, "Counter-Strike 2");
        assert_eq!(games[0].playtime_minutes, Some(75030));
        assert_eq!(games[1].name, "ELDEN RING");
    }

    #[test]
    fn parses_steam_profile_status_and_vac_xml() {
        let xml = r#"<profile>
            <steamID64>76561198000000001</steamID64>
            <onlineState>in-game</onlineState>
            <vacBanned>1</vacBanned>
            <tradeBanState>None</tradeBanState>
        </profile>"#;
        let st = parse_steam_profile_xml(xml).unwrap();
        assert_eq!(st.online_state.as_deref(), Some("in-game"));
        assert!(st.vac_banned);
        assert!(!st.trade_banned);
    }

    #[test]
    fn resolves_nested_steam_librarycache_artwork() {
        let tmp = std::env::temp_dir().join(format!(
            "gs_art_test_{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        let hash_dir = tmp
            .join("appcache")
            .join("librarycache")
            .join("730")
            .join("abcdef123456");
        fs::create_dir_all(&hash_dir).unwrap();
        fs::write(hash_dir.join("header.jpg"), b"hdr").unwrap();
        fs::write(hash_dir.join("logo.png"), b"logo").unwrap();
        fs::write(hash_dir.join("icon.jpg"), b"ico").unwrap();

        let art = resolve_steam_artwork(Some(&tmp), "730");
        assert!(art.header_url.as_deref().unwrap().ends_with("header.jpg"));
        assert!(art.logo_url.as_deref().unwrap().ends_with("logo.png"));
        assert!(art.icon_url.as_deref().unwrap().ends_with("icon.jpg"));
        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn parses_synthetic_appinfo_v29_binary() {
        // String table: ["appinfo", "common", "name", "type", "icon"]
        let mut bin_vdf = Vec::new();
        bin_vdf.extend_from_slice(&[0x00]); // object "appinfo" (idx 0)
        bin_vdf.extend_from_slice(&0u32.to_le_bytes());
        bin_vdf.extend_from_slice(&[0x00]); // object "common" (idx 1)
        bin_vdf.extend_from_slice(&1u32.to_le_bytes());
        bin_vdf.extend_from_slice(&[0x01]); // string "name" (idx 2)
        bin_vdf.extend_from_slice(&2u32.to_le_bytes());
        bin_vdf.extend_from_slice(b"Cuphead\0");
        bin_vdf.extend_from_slice(&[0x01]); // string "type" (idx 3)
        bin_vdf.extend_from_slice(&3u32.to_le_bytes());
        bin_vdf.extend_from_slice(b"Game\0");
        bin_vdf.extend_from_slice(&[0x01]); // string "icon" (idx 4)
        bin_vdf.extend_from_slice(&4u32.to_le_bytes());
        bin_vdf.extend_from_slice(b"c19f1bd916b6d171e94089d03112ec4e4e4da84e\0");
        bin_vdf.push(0x08); // end common
        bin_vdf.push(0x08); // end appinfo

        let mut entry = Vec::new();
        entry.extend_from_slice(&268910u32.to_le_bytes());
        let size = (60 + bin_vdf.len()) as u32;
        entry.extend_from_slice(&size.to_le_bytes());
        entry.extend_from_slice(&[0u8; 60]);
        entry.extend_from_slice(&bin_vdf);

        let string_table_offset = 16 + entry.len() + 4; // +4 for sentinel app_id=0
        let mut buf = Vec::new();
        buf.extend_from_slice(&0x0756_4429u32.to_le_bytes());
        buf.extend_from_slice(&1u32.to_le_bytes());
        buf.extend_from_slice(&(string_table_offset as i64).to_le_bytes());
        buf.extend_from_slice(&entry);
        buf.extend_from_slice(&0u32.to_le_bytes()); // end sentinel
        buf.extend_from_slice(&5u32.to_le_bytes()); // 5 strings
        for s in ["appinfo", "common", "name", "type", "icon"] {
            buf.extend_from_slice(s.as_bytes());
            buf.push(0);
        }

        let mut targets = HashSet::new();
        targets.insert(268910);
        let parsed = parse_appinfo_bytes(&buf, &targets);
        let meta = parsed.get(&268910).expect("Cuphead metadata must parse");
        assert_eq!(meta.name, "Cuphead");
        assert_eq!(meta.app_type.as_deref(), Some("Game"));
        assert_eq!(
            meta.icon_hash.as_deref(),
            Some("c19f1bd916b6d171e94089d03112ec4e4e4da84e")
        );
    }

    #[test]
    fn parses_appinfo_v29_depot_sizes() {
        // String table:
        // 0: appinfo, 1: common, 2: name, 3: depots, 4: 1001, 5: config, 6: oslist,
        // 7: manifests, 8: public, 9: size, 10: download, 11: 1002, 12: dlcappid
        let strings = [
            "appinfo", "common", "name", "depots", "1001", "config", "oslist", "manifests",
            "public", "size", "download", "1002", "dlcappid",
        ];

        let mut bin_vdf = Vec::new();
        bin_vdf.extend_from_slice(&[0x00]); // appinfo
        bin_vdf.extend_from_slice(&0u32.to_le_bytes());
        bin_vdf.extend_from_slice(&[0x00]); // common
        bin_vdf.extend_from_slice(&1u32.to_le_bytes());
        bin_vdf.extend_from_slice(&[0x01]); // name
        bin_vdf.extend_from_slice(&2u32.to_le_bytes());
        bin_vdf.extend_from_slice(b"Sample Game\0");
        bin_vdf.push(0x08); // end common

        bin_vdf.extend_from_slice(&[0x00]); // depots
        bin_vdf.extend_from_slice(&3u32.to_le_bytes());

        // Depot 1001: Windows public depot (10 GB disk, 8 GB download)
        bin_vdf.extend_from_slice(&[0x00]);
        bin_vdf.extend_from_slice(&4u32.to_le_bytes());
        bin_vdf.extend_from_slice(&[0x00]); // config
        bin_vdf.extend_from_slice(&5u32.to_le_bytes());
        bin_vdf.extend_from_slice(&[0x01]); // oslist
        bin_vdf.extend_from_slice(&6u32.to_le_bytes());
        bin_vdf.extend_from_slice(b"windows\0");
        bin_vdf.push(0x08); // end config
        bin_vdf.extend_from_slice(&[0x00]); // manifests
        bin_vdf.extend_from_slice(&7u32.to_le_bytes());
        bin_vdf.extend_from_slice(&[0x00]); // public
        bin_vdf.extend_from_slice(&8u32.to_le_bytes());
        bin_vdf.extend_from_slice(&[0x01]); // size
        bin_vdf.extend_from_slice(&9u32.to_le_bytes());
        bin_vdf.extend_from_slice(b"10000000000\0");
        bin_vdf.extend_from_slice(&[0x01]); // download
        bin_vdf.extend_from_slice(&10u32.to_le_bytes());
        bin_vdf.extend_from_slice(b"8000000000\0");
        bin_vdf.push(0x08); // end public
        bin_vdf.push(0x08); // end manifests
        bin_vdf.push(0x08); // end 1001

        // Depot 1002: DLC depot (must be excluded)
        bin_vdf.extend_from_slice(&[0x00]);
        bin_vdf.extend_from_slice(&11u32.to_le_bytes());
        bin_vdf.extend_from_slice(&[0x02]); // dlcappid
        bin_vdf.extend_from_slice(&12u32.to_le_bytes());
        bin_vdf.extend_from_slice(&9999u32.to_le_bytes());
        bin_vdf.extend_from_slice(&[0x00]); // manifests
        bin_vdf.extend_from_slice(&7u32.to_le_bytes());
        bin_vdf.extend_from_slice(&[0x00]); // public
        bin_vdf.extend_from_slice(&8u32.to_le_bytes());
        bin_vdf.extend_from_slice(&[0x01]); // size
        bin_vdf.extend_from_slice(&9u32.to_le_bytes());
        bin_vdf.extend_from_slice(b"5000000000\0");
        bin_vdf.push(0x08); // end public
        bin_vdf.push(0x08); // end manifests
        bin_vdf.push(0x08); // end 1002

        bin_vdf.push(0x08); // end depots
        bin_vdf.push(0x08); // end appinfo

        let mut entry = Vec::new();
        entry.extend_from_slice(&55555u32.to_le_bytes());
        let size = (60 + bin_vdf.len()) as u32;
        entry.extend_from_slice(&size.to_le_bytes());
        entry.extend_from_slice(&[0u8; 60]);
        entry.extend_from_slice(&bin_vdf);

        let string_table_offset = 16 + entry.len() + 4;
        let mut buf = Vec::new();
        buf.extend_from_slice(&0x0756_4429u32.to_le_bytes());
        buf.extend_from_slice(&1u32.to_le_bytes());
        buf.extend_from_slice(&(string_table_offset as i64).to_le_bytes());
        buf.extend_from_slice(&entry);
        buf.extend_from_slice(&0u32.to_le_bytes());
        buf.extend_from_slice(&(strings.len() as u32).to_le_bytes());
        for s in strings {
            buf.extend_from_slice(s.as_bytes());
            buf.push(0);
        }

        let mut targets = HashSet::new();
        targets.insert(55555);
        let parsed = parse_appinfo_bytes(&buf, &targets);
        let meta = parsed.get(&55555).expect("Sample Game must parse");
        assert_eq!(meta.disk_bytes, Some(10_000_000_000));
        assert_eq!(meta.download_bytes, Some(8_000_000_000));
    }
}

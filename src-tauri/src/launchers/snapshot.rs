//! Unified snapshot-based account switching, Safe Session Rotation, fresh login launcher,
//! and dynamic game/region discovery for Epic Games, Battle.net, Riot Client, Ubisoft Connect, and EA App.

use anyhow::{Context, Result};
use std::fs;
use std::path::{Path, PathBuf};

use crate::launchers::process::{is_any_process_running, kill_processes, spawn_launcher};
use crate::storage::diagnostics::{log_info, log_warn};
use crate::types::{GameInfo, LaunchOptions, LauncherId};

pub struct LauncherSpec {
    pub process_names: &'static [&'static str],
    pub default_exe_candidates: &'static [&'static str],
}

#[derive(Debug, Clone)]
pub enum AuthTarget {
    File { rel_name: String, live_path: PathBuf },
    Dir { rel_name: String, live_path: PathBuf },
}

pub fn spec_for(launcher: LauncherId) -> LauncherSpec {
    match launcher {
        LauncherId::Steam => LauncherSpec {
            process_names: &["steam.exe", "steamwebhelper.exe"],
            default_exe_candidates: &[r"C:\Program Files (x86)\Steam\steam.exe"],
        },
        LauncherId::Epic => LauncherSpec {
            process_names: &["EpicGamesLauncher.exe", "EpicWebHelper.exe"],
            default_exe_candidates: &[
                r"C:\Program Files (x86)\Epic Games\Launcher\Portal\Binaries\Win64\EpicGamesLauncher.exe",
                r"C:\Program Files (x86)\Epic Games\Launcher\Portal\Binaries\Win32\EpicGamesLauncher.exe",
                r"C:\Program Files\Epic Games\Launcher\Portal\Binaries\Win64\EpicGamesLauncher.exe",
            ],
        },
        LauncherId::BattleNet => LauncherSpec {
            process_names: &["Battle.net.exe", "Agent.exe"],
            default_exe_candidates: &[
                r"C:\Program Files (x86)\Battle.net\Battle.net.exe",
                r"C:\Program Files\Battle.net\Battle.net.exe",
            ],
        },
        LauncherId::Riot => LauncherSpec {
            process_names: &[
                "RiotClientServices.exe",
                "RiotClientUx.exe",
                "RiotClientUxRender.exe",
            ],
            default_exe_candidates: &[
                r"C:\Riot Games\Riot Client\RiotClientServices.exe",
                r"C:\Program Files\Riot Games\Riot Client\RiotClientServices.exe",
            ],
        },
        LauncherId::Ubisoft => LauncherSpec {
            process_names: &["upc.exe", "UbisoftGameLauncher.exe", "UplayWebCore.exe"],
            default_exe_candidates: &[
                r"C:\Program Files (x86)\Ubisoft\Ubisoft Game Launcher\upc.exe",
                r"C:\Program Files\Ubisoft\Ubisoft Game Launcher\upc.exe",
            ],
        },
        LauncherId::Ea => LauncherSpec {
            process_names: &["EADesktop.exe", "EABackgroundService.exe"],
            default_exe_candidates: &[
                r"C:\Program Files\Electronic Arts\EA Desktop\EA Desktop\EADesktop.exe",
                r"C:\Program Files (x86)\Electronic Arts\EA Desktop\EA Desktop\EADesktop.exe",
            ],
        },
    }
}

pub fn detect_exe(launcher: LauncherId, custom_path: Option<&str>) -> Option<PathBuf> {
    if let Some(custom) = custom_path {
        let p = PathBuf::from(custom);
        if p.is_file() {
            return Some(p);
        }
    }

    #[cfg(target_os = "windows")]
    if launcher == LauncherId::Ubisoft {
        use winreg::enums::*;
        use winreg::RegKey;
        let hklm = RegKey::predef(HKEY_LOCAL_MACHINE);
        for sub in [
            r"SOFTWARE\WOW6432Node\Ubisoft\Launcher",
            r"SOFTWARE\Ubisoft\Launcher",
        ] {
            if let Ok(key) = hklm.open_subkey(sub) {
                if let Ok(dir) = key.get_value::<String, _>("InstallDir") {
                    let exe = PathBuf::from(dir).join("upc.exe");
                    if exe.exists() {
                        return Some(exe);
                    }
                }
            }
        }
    }

    for candidate in spec_for(launcher).default_exe_candidates {
        let p = PathBuf::from(candidate);
        if p.exists() {
            return Some(p);
        }
    }
    None
}

pub fn is_running(launcher: LauncherId) -> bool {
    is_any_process_running(spec_for(launcher).process_names)
}

/// Files and directories to snapshot and restore per launcher.
pub fn auth_targets(launcher: LauncherId) -> Vec<AuthTarget> {
    let local_app_data = dirs::data_local_dir().unwrap_or_else(|| PathBuf::from(r"C:\"));
    let roaming_app_data = dirs::config_dir().unwrap_or_else(|| PathBuf::from(r"C:\"));

    match launcher {
        LauncherId::Epic => vec![
            AuthTarget::File {
                rel_name: "GameUserSettings.ini".to_string(),
                live_path: local_app_data
                    .join("EpicGamesLauncher")
                    .join("Saved")
                    .join("Config")
                    .join("Windows")
                    .join("GameUserSettings.ini"),
            },
            AuthTarget::Dir {
                rel_name: "SavedData".to_string(),
                live_path: local_app_data
                    .join("EpicGamesLauncher")
                    .join("Saved")
                    .join("Data"),
            },
        ],
        LauncherId::BattleNet => vec![AuthTarget::File {
            rel_name: "Battle.net.config".to_string(),
            live_path: roaming_app_data.join("Battle.net").join("Battle.net.config"),
        }],
        LauncherId::Riot => vec![
            AuthTarget::File {
                rel_name: "RiotGamesPrivateSettings.yaml".to_string(),
                live_path: local_app_data
                    .join("Riot Games")
                    .join("Riot Client")
                    .join("Data")
                    .join("RiotGamesPrivateSettings.yaml"),
            },
            AuthTarget::File {
                rel_name: "RiotClientPrivateSettings.yaml".to_string(),
                live_path: local_app_data
                    .join("Riot Games")
                    .join("Riot Client")
                    .join("Data")
                    .join("RiotClientPrivateSettings.yaml"),
            },
        ],
        LauncherId::Ubisoft => vec![
            AuthTarget::File {
                rel_name: "users.dat".to_string(),
                live_path: local_app_data
                    .join("Ubisoft Game Launcher")
                    .join("users.dat"),
            },
            AuthTarget::File {
                rel_name: "settings.yml".to_string(),
                live_path: local_app_data
                    .join("Ubisoft Game Launcher")
                    .join("settings.yml"),
            },
        ],
        LauncherId::Ea => {
            let mut targets = Vec::new();
            let ea_dir = local_app_data.join("Electronic Arts").join("EA Desktop");
            if let Ok(entries) = fs::read_dir(&ea_dir) {
                for entry in entries.flatten() {
                    let name = entry.file_name().to_string_lossy().to_string();
                    if name.starts_with("user_") && name.ends_with(".ini") {
                        targets.push(AuthTarget::File {
                            rel_name: name,
                            live_path: entry.path(),
                        });
                    }
                }
            }
            let cef_default = ea_dir.join("CEF").join("BrowserCache").join("Default");
            targets.push(AuthTarget::Dir {
                rel_name: "CEF_Network".to_string(),
                live_path: cef_default.join("Network"),
            });
            targets.push(AuthTarget::Dir {
                rel_name: "CEF_LocalStorage".to_string(),
                live_path: cef_default.join("Local Storage"),
            });
            targets
        }
        LauncherId::Steam => Vec::new(),
    }
}

const IGNORED_CACHE_DIRS: &[&str] = &[
    "cache",
    "code cache",
    "gpucache",
    "dawncache",
    "grshadercache",
    "crashpad",
    "blob_storage",
];

fn copy_dir_filtered(src: &Path, dst: &Path) -> Result<usize> {
    if !src.exists() {
        return Ok(0);
    }
    fs::create_dir_all(dst)?;
    let mut copied = 0;
    for entry in fs::read_dir(src)? {
        let entry = entry?;
        let path = entry.path();
        let file_name = entry.file_name();
        let lower = file_name.to_string_lossy().to_lowercase();
        if path.is_dir() {
            if IGNORED_CACHE_DIRS.contains(&lower.as_str()) {
                continue;
            }
            copied += copy_dir_filtered(&path, &target_join(dst, &file_name))?;
        } else if path.is_file() {
            if let Ok(meta) = path.metadata() {
                if meta.len() <= 8 * 1024 * 1024 {
                    let _ = fs::copy(&path, dst.join(&file_name))?;
                    copied += 1;
                }
            }
        }
    }
    Ok(copied)
}

fn target_join(dst: &Path, name: &std::ffi::OsStr) -> PathBuf {
    dst.join(name)
}

#[derive(serde::Serialize, serde::Deserialize, Default)]
struct RegistrySnapshot {
    strings: std::collections::BTreeMap<String, String>,
    dwords: std::collections::BTreeMap<String, u32>,
}

fn registry_subkey_for(launcher: LauncherId) -> Option<&'static str> {
    match launcher {
        LauncherId::Epic => Some(r"Software\Epic Games\Unreal Engine\Identifiers"),
        LauncherId::Ubisoft => Some(r"Software\Ubisoft\Launcher"),
        _ => None,
    }
}

fn capture_launcher_registry(launcher: LauncherId, snapshot_dir: &Path) {
    #[cfg(target_os = "windows")]
    {
        use winreg::enums::*;
        use winreg::RegKey;

        let Some(subkey) = registry_subkey_for(launcher) else {
            return;
        };
        let hkcu = RegKey::predef(HKEY_CURRENT_USER);
        let Ok(key) = hkcu.open_subkey(subkey) else {
            return;
        };

        let mut snap = RegistrySnapshot::default();
        for item in key.enum_values().flatten() {
            let (name, val) = item;
            if let Ok(s) = key.get_value::<String, _>(&name) {
                snap.strings.insert(name, s);
            } else if let Ok(d) = key.get_value::<u32, _>(&name) {
                let _ = val;
                snap.dwords.insert(name, d);
            }
        }
        if !snap.strings.is_empty() || !snap.dwords.is_empty() {
            if let Ok(json) = serde_json::to_string_pretty(&snap) {
                let _ = fs::write(snapshot_dir.join("registry.json"), json);
            }
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (launcher, snapshot_dir);
    }
}

fn restore_launcher_registry(launcher: LauncherId, snapshot_dir: &Path) {
    #[cfg(target_os = "windows")]
    {
        use winreg::enums::*;
        use winreg::RegKey;

        let Some(subkey) = registry_subkey_for(launcher) else {
            return;
        };
        let reg_file = snapshot_dir.join("registry.json");
        let Ok(raw) = fs::read_to_string(reg_file) else {
            return;
        };
        let Ok(snap) = serde_json::from_str::<RegistrySnapshot>(&raw) else {
            return;
        };

        let hkcu = RegKey::predef(HKEY_CURRENT_USER);
        if let Ok((key, _)) = hkcu.create_subkey(subkey) {
            for (k, v) in snap.strings {
                let _ = key.set_value(k, &v);
            }
            for (k, v) in snap.dwords {
                let _ = key.set_value(k, &v);
            }
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (launcher, snapshot_dir);
    }
}

/// Capture currently active session files for a non-Steam launcher into `snapshot_dir`.
pub fn capture_snapshot(launcher: LauncherId, snapshot_dir: &Path) -> Result<usize> {
    fs::create_dir_all(snapshot_dir)
        .with_context(|| format!("Failed to create snapshot dir {}", snapshot_dir.display()))?;

    let mut copied = 0;
    for target in auth_targets(launcher) {
        match target {
            AuthTarget::File { rel_name, live_path } => {
                if live_path.exists() {
                    let dest = snapshot_dir.join(&rel_name);
                    fs::copy(&live_path, &dest).with_context(|| {
                        format!("Failed to copy {} -> {}", live_path.display(), dest.display())
                    })?;
                    copied += 1;
                }
            }
            AuthTarget::Dir { rel_name, live_path } => {
                if live_path.exists() {
                    let dest = snapshot_dir.join(&rel_name);
                    copied += copy_dir_filtered(&live_path, &dest)?;
                }
            }
        }
    }

    if copied == 0 {
        anyhow::bail!(
            "No active session files found for {}. Make sure you have logged in with 'Remember Me' enabled.",
            launcher.display_name()
        );
    }
    capture_launcher_registry(launcher, snapshot_dir);
    log_info(
        launcher.dir_name(),
        format!("Captured {} session item(s) into {}", copied, snapshot_dir.display()),
    );
    Ok(copied)
}

/// Safe Session Rotation: refresh the active account's snapshot before switching away from it.
pub fn sync_active_snapshot_quiet(launcher: LauncherId, active_snapshot_dir: Option<&Path>) {
    if let Some(dir) = active_snapshot_dir {
        if dir.exists() {
            if let Err(e) = capture_snapshot(launcher, dir) {
                log_warn(
                    launcher.dir_name(),
                    format!("Could not rotate active snapshot before switch: {e}"),
                );
            }
        }
    }
}

/// Restore a saved snapshot for a non-Steam launcher and optionally relaunch it.
pub fn restore_and_switch(
    launcher: LauncherId,
    active_snapshot_dir: Option<&Path>,
    target_snapshot_dir: &Path,
    exe_path: Option<&Path>,
    options: &LaunchOptions,
    relaunch: bool,
) -> Result<bool> {
    if !target_snapshot_dir.exists() {
        anyhow::bail!(
            "Snapshot directory not found: {}",
            target_snapshot_dir.display()
        );
    }

    kill_processes(spec_for(launcher).process_names)?;

    // Save latest rotated session tokens of the previously active account
    if active_snapshot_dir != Some(target_snapshot_dir) {
        sync_active_snapshot_quiet(launcher, active_snapshot_dir);
    }

    for target in auth_targets(launcher) {
        match target {
            AuthTarget::File { rel_name, live_path } => {
                let src = target_snapshot_dir.join(&rel_name);
                if src.exists() {
                    if let Some(parent) = live_path.parent() {
                        fs::create_dir_all(parent)?;
                    }
                    fs::copy(&src, &live_path).with_context(|| {
                        format!("Failed to restore {} -> {}", src.display(), live_path.display())
                    })?;
                }
            }
            AuthTarget::Dir { rel_name, live_path } => {
                let src = target_snapshot_dir.join(&rel_name);
                if src.exists() {
                    let _ = copy_dir_filtered(&src, &live_path);
                }
            }
        }
    }
    restore_launcher_registry(launcher, target_snapshot_dir);

    log_info(
        launcher.dir_name(),
        format!("Restored session snapshot from {}", target_snapshot_dir.display()),
    );

    if relaunch {
        if let Some(exe) = exe_path {
            let args = build_launcher_args(launcher, options);
            spawn_launcher(exe, &args)?;
            return Ok(true);
        }
    }
    Ok(false)
}

/// Close launcher, preserve active account snapshot, clear live auth state, and open fresh login screen.
pub fn open_launcher_login(
    launcher: LauncherId,
    active_snapshot_dir: Option<&Path>,
    exe_path: &Path,
) -> Result<()> {
    kill_processes(spec_for(launcher).process_names)?;
    sync_active_snapshot_quiet(launcher, active_snapshot_dir);

    for target in auth_targets(launcher) {
        match target {
            AuthTarget::File { rel_name, live_path } => {
                if !live_path.exists() {
                    continue;
                }
                if launcher == LauncherId::BattleNet && rel_name == "Battle.net.config" {
                    // Clear SavedAccountNames / AutoLogin while preserving Blizzard config JSON
                    if let Ok(raw) = fs::read_to_string(&live_path) {
                        if let Ok(mut json) = serde_json::from_str::<serde_json::Value>(&raw) {
                            if let Some(client) =
                                json.get_mut("Client").and_then(|v| v.as_object_mut())
                            {
                                client.insert(
                                    "AutoLogin".to_string(),
                                    serde_json::Value::String("false".to_string()),
                                );
                            }
                            if let Ok(pretty) = serde_json::to_string_pretty(&json) {
                                let _ = fs::write(&live_path, pretty);
                            }
                        }
                    }
                } else {
                    let _ = fs::remove_file(&live_path);
                }
            }
            AuthTarget::Dir { live_path, .. } => {
                if live_path.exists() {
                    let _ = fs::remove_dir_all(&live_path);
                }
            }
        }
    }

    spawn_launcher(exe_path, &[])?;
    Ok(())
}

/// Extract Riot region/shard (e.g. "EU", "NA", "AP", "KR") from `RiotGamesPrivateSettings.yaml`.
pub fn detect_riot_region_from_snapshot(snapshot_dir: &Path) -> Option<String> {
    let yaml_path = snapshot_dir.join("RiotGamesPrivateSettings.yaml");
    let content = fs::read_to_string(yaml_path).ok()?;
    parse_riot_region_yaml(&content)
}

pub fn parse_riot_region_yaml(content: &str) -> Option<String> {
    for line in content.lines() {
        let trimmed = line.trim();
        for prefix in ["region:", "shard:", "valorant_region:"] {
            if let Some(rest) = trimmed.strip_prefix(prefix) {
                let cleaned = rest.trim().trim_matches('"').trim_matches('\'');
                if !cleaned.is_empty() && cleaned.len() <= 10 {
                    return Some(cleaned.to_uppercase());
                }
            }
        }
    }
    None
}

/// Read `Client.SavedAccountNames` from `Battle.net.config` if available.
pub fn read_battlenet_saved_accounts() -> Vec<String> {
    let roaming = dirs::config_dir().unwrap_or_else(|| PathBuf::from(r"C:\"));
    let cfg_path = roaming.join("Battle.net").join("Battle.net.config");
    let Ok(raw) = fs::read_to_string(cfg_path) else {
        return Vec::new();
    };
    let Ok(json) = serde_json::from_str::<serde_json::Value>(&raw) else {
        return Vec::new();
    };
    json.get("Client")
        .and_then(|c| c.get("SavedAccountNames"))
        .and_then(|v| v.as_str())
        .map(|s| {
            s.split(',')
                .map(str::trim)
                .filter(|x| !x.is_empty())
                .map(str::to_string)
                .collect()
        })
        .unwrap_or_default()
}

fn build_launcher_args(launcher: LauncherId, options: &LaunchOptions) -> Vec<String> {
    let mut args = Vec::new();
    match launcher {
        LauncherId::Epic => {
            if options.silent {
                args.push("-silent".to_string());
            }
            if let Some(game) = options.launch_game_id.as_deref() {
                if !game.trim().is_empty() {
                    args.push(format!("-epicapp={}", game.trim()));
                }
            }
        }
        LauncherId::BattleNet => {
            if let Some(game) = options.launch_game_id.as_deref() {
                if !game.trim().is_empty() {
                    args.push(format!("--exec=launch {}", game.trim()));
                }
            }
        }
        LauncherId::Riot => {
            if let Some(game) = options.launch_game_id.as_deref() {
                if !game.trim().is_empty() {
                    args.push(format!("--launch-product={}", game.trim()));
                    args.push("--launch-patchline=live".to_string());
                }
            }
        }
        LauncherId::Ubisoft => {
            if let Some(game) = options.launch_game_id.as_deref() {
                if !game.trim().is_empty() {
                    args.push(format!("uplay://launch/{}/0", game.trim()));
                }
            }
        }
        LauncherId::Ea | LauncherId::Steam => {}
    }
    if let Some(custom) = options.custom_args.as_deref() {
        for part in custom.split_whitespace() {
            args.push(part.to_string());
        }
    }
    args
}

fn make_non_steam_game(
    id: String,
    name: String,
    launcher: LauncherId,
    installed: bool,
    owned: bool,
    install_dir: Option<String>,
    size_bytes: Option<u64>,
) -> GameInfo {
    let mut game = GameInfo {
        id,
        name,
        launcher,
        installed,
        owned,
        install_dir,
        size_bytes,
        download_bytes: None,
        disk_bytes: size_bytes,
        last_played: None,
        playtime_minutes: None,
        header_url: None,
        logo_url: None,
        icon_url: None,
        icon_data_url: None,
    };
    enrich_non_steam_artwork(&mut game);
    game
}

/// Provide official store/CDN artwork and logos for popular non-Steam titles.
pub fn enrich_non_steam_artwork(game: &mut GameInfo) {
    let lower_name = game.name.to_lowercase();
    let lower_id = game.id.to_lowercase();

    // Known Steam-equivalent CDN IDs or official title art for major multi-launcher titles
    let steam_mirror_id: Option<&str> = if lower_name.contains("rocket league") {
        Some("252950")
    } else if lower_name.contains("overwatch") || lower_id == "pro" {
        Some("2357570")
    } else if lower_name.contains("diablo iv") || lower_id == "fen" {
        Some("2344520")
    } else if lower_name.contains("call of duty") || lower_id == "auks" {
        Some("1938090")
    } else if lower_name.contains("rainbow six") {
        Some("359550")
    } else if lower_name.contains("apex legends") {
        Some("1172470")
    } else if lower_name.contains("ea sports fc 25") || lower_name.contains("fc25") {
        Some("2669320")
    } else if lower_name.contains("ea sports fc 24") || lower_name.contains("fc24") {
        Some("2195250")
    } else if lower_name.contains("grand theft auto v") || lower_name.contains("gta v") {
        Some("271590")
    } else if lower_name.contains("assassin") && lower_name.contains("mirage") {
        Some("3035570")
    } else if lower_name.contains("assassin") && lower_name.contains("valhalla") {
        Some("2208920")
    } else {
        None
    };

    if let Some(app_id) = steam_mirror_id {
        game.header_url = Some(format!(
            "https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/{app_id}/header.jpg"
        ));
        game.logo_url = Some(format!(
            "https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/{app_id}/logo.png"
        ));
        game.icon_url = Some(format!(
            "https://shared.akamai.steamstatic.com/store_item_assets/steam/apps/{app_id}/capsule_231x87.jpg"
        ));
        return;
    }

    if lower_id == "valorant" || lower_name.contains("valorant") {
        game.header_url = Some(
            "https://cmsassets.rgpub.io/sanity/images/dsfx7636/news/c6c50b680c5e1846a9c77f86d5aa357d465fa88b-1920x1080.png"
                .to_string(),
        );
    } else if lower_id == "league_of_legends" || lower_name.contains("league of legends") {
        game.header_url = Some(
            "https://cmsassets.rgpub.io/sanity/images/dsfx7636/news/9eb028de391e65072d06e77f06d0955f66b9fa2c-1920x1080.jpg"
                .to_string(),
        );
    } else if lower_id == "fortnite" || lower_name.contains("fortnite") {
        game.header_url = Some(
            "https://cdn2.unrealengine.com/fortnite-chapter-5-season-4-key-art-1920x1080-95b3b9f5a4a0.jpg"
                .to_string(),
        );
    }
}

pub fn parse_epic_manifest_json(content: &str) -> Option<GameInfo> {
    let json = serde_json::from_str::<serde_json::Value>(content).ok()?;
    let app_name = json.get("AppName").and_then(|v| v.as_str())?;
    let display_name = json
        .get("DisplayName")
        .and_then(|v| v.as_str())
        .unwrap_or(app_name)
        .to_string();
    let install_dir = json
        .get("InstallLocation")
        .and_then(|v| v.as_str())
        .map(str::to_string);
    let size_bytes = json.get("InstallSize").and_then(|v| v.as_u64());

    Some(make_non_steam_game(
        app_name.to_string(),
        display_name,
        LauncherId::Epic,
        true,
        true,
        install_dir,
        size_bytes,
    ))
}

/// Discover installed Epic Games from `C:\ProgramData\Epic\EpicGamesLauncher\Data\Manifests\*.item`
pub fn list_epic_installed_games() -> Vec<GameInfo> {
    let mut games = Vec::new();
    let manifests_dir = PathBuf::from(r"C:\ProgramData\Epic\EpicGamesLauncher\Data\Manifests");
    let Ok(entries) = fs::read_dir(&manifests_dir) else {
        return games;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.extension().and_then(|e| e.to_str()) != Some("item") {
            continue;
        }
        if let Ok(content) = fs::read_to_string(&path) {
            if let Some(game) = parse_epic_manifest_json(&content) {
                games.push(game);
            }
        }
    }
    games.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    games
}

/// Discover installed Riot games dynamically from `C:\ProgramData\Riot Games\Metadata\*`
pub fn list_riot_installed_games() -> Vec<GameInfo> {
    let mut games = Vec::new();
    let meta_dir = PathBuf::from(r"C:\ProgramData\Riot Games\Metadata");
    if let Ok(entries) = fs::read_dir(&meta_dir) {
        for entry in entries.flatten() {
            let folder = entry.file_name().to_string_lossy().to_string();
            let (id, name) = if folder.starts_with("valorant") {
                ("valorant", "VALORANT")
            } else if folder.starts_with("league_of_legends") {
                ("league_of_legends", "League of Legends")
            } else if folder.starts_with("bacon") {
                ("bacon", "Legends of Runeterra")
            } else if folder.starts_with("lion") {
                ("lion", "2XKO")
            } else {
                continue;
            };
            if !games.iter().any(|g: &GameInfo| g.id == id) {
                games.push(make_non_steam_game(
                    id.to_string(),
                    name.to_string(),
                    LauncherId::Riot,
                    true,
                    true,
                    Some(entry.path().to_string_lossy().to_string()),
                    None,
                ));
            }
        }
    }
    if games.is_empty() {
        // Fallback standard Riot titles for quick-launch selection
        for (id, name) in [
            ("valorant", "VALORANT"),
            ("league_of_legends", "League of Legends"),
        ] {
            games.push(make_non_steam_game(
                id.to_string(),
                name.to_string(),
                LauncherId::Riot,
                false,
                false,
                None,
                None,
            ));
        }
    }
    games
}

/// Discover installed Ubisoft Connect games with real commercial titles from Uninstall Registry.
pub fn list_ubisoft_installed_games() -> Vec<GameInfo> {
    let mut games = Vec::new();
    #[cfg(target_os = "windows")]
    {
        use winreg::enums::*;
        use winreg::RegKey;

        let hklm = RegKey::predef(HKEY_LOCAL_MACHINE);
        for root_path in [
            r"SOFTWARE\WOW6432Node\Ubisoft\Launcher\Installs",
            r"SOFTWARE\Ubisoft\Launcher\Installs",
        ] {
            let Ok(installs) = hklm.open_subkey(root_path) else {
                continue;
            };
            for game_id in installs.enum_keys().flatten() {
                if games.iter().any(|g: &GameInfo| g.id == game_id) {
                    continue;
                }
                let Ok(sub) = installs.open_subkey(&game_id) else {
                    continue;
                };
                let install_dir = sub.get_value::<String, _>("InstallDir").ok();

                // Try real DisplayName from Windows Uninstall Registry (`Uplay install <id>`)
                let uninstall_name = [
                    format!(
                        r"SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\Uplay install {game_id}"
                    ),
                    format!(
                        r"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\Uplay install {game_id}"
                    ),
                ]
                .iter()
                .find_map(|p| {
                    hklm.open_subkey(p)
                        .ok()
                        .and_then(|u| u.get_value::<String, _>("DisplayName").ok())
                });

                let name = uninstall_name
                    .or_else(|| {
                        install_dir
                            .as_deref()
                            .and_then(|p| Path::new(p.trim_end_matches(&['\\', '/'][..])).file_name())
                            .map(|n| n.to_string_lossy().to_string())
                    })
                    .filter(|n| !n.is_empty())
                    .unwrap_or_else(|| format!("Ubisoft Game {game_id}"));

                games.push(make_non_steam_game(
                    game_id,
                    name,
                    LauncherId::Ubisoft,
                    true,
                    true,
                    install_dir,
                    None,
                ));
            }
        }
    }
    games.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    games
}

/// Discover installed Battle.net games from Windows Uninstall Registry (`Publisher` == Blizzard).
pub fn list_battlenet_installed_games() -> Vec<GameInfo> {
    let mut games = Vec::new();
    #[cfg(target_os = "windows")]
    {
        use winreg::enums::*;
        use winreg::RegKey;

        let hklm = RegKey::predef(HKEY_LOCAL_MACHINE);
        for root in [
            r"SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall",
            r"SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall",
        ] {
            let Ok(uninst) = hklm.open_subkey(root) else {
                continue;
            };
            for key_name in uninst.enum_keys().flatten() {
                let Ok(sub) = uninst.open_subkey(&key_name) else {
                    continue;
                };
                let publisher = sub.get_value::<String, _>("Publisher").unwrap_or_default();
                if !publisher.to_lowercase().contains("blizzard") {
                    continue;
                }
                let Ok(display_name) = sub.get_value::<String, _>("DisplayName") else {
                    continue;
                };
                if display_name.contains("Battle.net") {
                    continue;
                }
                let install_dir = sub.get_value::<String, _>("InstallLocation").ok();
                let code = map_blizzard_product_code(&display_name, &key_name);
                if games.iter().any(|g: &GameInfo| g.id == code) {
                    continue;
                }
                games.push(make_non_steam_game(
                    code,
                    display_name,
                    LauncherId::BattleNet,
                    true,
                    true,
                    install_dir,
                    None,
                ));
            }
        }
    }
    games.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    games
}

#[cfg(target_os = "windows")]
fn map_blizzard_product_code(display_name: &str, fallback_key: &str) -> String {
    let lower = display_name.to_lowercase();
    if lower.contains("overwatch") {
        "Pro".to_string()
    } else if lower.contains("diablo iv") {
        "Fen".to_string()
    } else if lower.contains("world of warcraft") {
        "WoW".to_string()
    } else if lower.contains("hearthstone") {
        "WTCG".to_string()
    } else if lower.contains("call of duty") {
        "AUKS".to_string()
    } else {
        fallback_key.to_string()
    }
}

/// Discover installed EA App games from `HKLM\SOFTWARE\EA Games\*`
pub fn list_ea_installed_games() -> Vec<GameInfo> {
    let mut games = Vec::new();
    #[cfg(target_os = "windows")]
    {
        use winreg::enums::*;
        use winreg::RegKey;

        let hklm = RegKey::predef(HKEY_LOCAL_MACHINE);
        for root in [r"SOFTWARE\EA Games", r"SOFTWARE\WOW6432Node\EA Games"] {
            let Ok(ea_root) = hklm.open_subkey(root) else {
                continue;
            };
            for sub_name in ea_root.enum_keys().flatten() {
                if games.iter().any(|g: &GameInfo| g.id == sub_name) {
                    continue;
                }
                let Ok(sub) = ea_root.open_subkey(&sub_name) else {
                    continue;
                };
                let name = sub
                    .get_value::<String, _>("DisplayName")
                    .unwrap_or_else(|_| sub_name.clone());
                let install_dir = sub.get_value::<String, _>("Install Dir").ok();
                games.push(make_non_steam_game(
                    sub_name,
                    name,
                    LauncherId::Ea,
                    true,
                    true,
                    install_dir,
                    None,
                ));
            }
        }
    }
    games.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    games
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_epic_item_manifest() {
        let sample = r#"{
            "AppName": "Fortnite",
            "DisplayName": "Fortnite",
            "InstallLocation": "C:\\Program Files\\Epic Games\\Fortnite",
            "InstallSize": 48200100200
        }"#;
        let g = parse_epic_manifest_json(sample).expect("valid epic manifest");
        assert_eq!(g.id, "Fortnite");
        assert_eq!(g.name, "Fortnite");
        assert_eq!(g.size_bytes, Some(48200100200));
    }

    #[test]
    fn parses_riot_region_from_yaml() {
        let yaml = "riot-login:\n  persist:\n    region: \"eu\"\n";
        assert_eq!(parse_riot_region_yaml(yaml), Some("EU".to_string()));
    }
}

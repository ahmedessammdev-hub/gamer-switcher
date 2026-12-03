use chrono::Utc;
use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;
use tauri::{AppHandle, Emitter, Manager, State};
use uuid::Uuid;

use crate::auth_totp;
use crate::launchers::{process, snapshot, steam};
use crate::shortcuts;
use crate::state::AppCacheState;
use crate::storage::{
    backup,
    diagnostics::{self, log_error, log_info},
    drives, get_profile_snapshot_dir, hash_vault_pin, importer, load_store, save_store,
    verify_vault_pin_hash,
};
use crate::types::{
    AccountRecord, AppSettings, DiagnosticEntry, DriveInfo, ExportJsonResult, GameInfo,
    ImportCommitOptions, ImportCommitResult, ImportPreviewResult, ImportPreviewRow, LaunchOptions,
    LauncherId, LauncherInfo, MaFileImportSummary, SteamGameDetails, SwitchResult, TotpCodeResult,
    UpdateCheckResult,
};
use crate::updater_check;

fn emit_accounts_changed(app: &AppHandle) {
    let _ = app.emit("accounts-updated", ());
}

fn sanitize_for_frontend(mut acc: AccountRecord) -> AccountRecord {
    acc.has_password = acc.has_password
        || acc
            .password
            .as_deref()
            .map(|p| !p.is_empty())
            .unwrap_or(false);
    acc.password = None;
    acc
}

pub fn sort_accounts_slice(accounts: &mut [AccountRecord]) {
    accounts.sort_by(|a, b| {
        b.is_favorite
            .cmp(&a.is_favorite)
            .then_with(|| a.sort_order.cmp(&b.sort_order))
            .then_with(|| a.created_at.cmp(&b.created_at))
    });
}

fn load_games_uncached(launcher: LauncherId, custom_path: Option<&str>) -> Vec<GameInfo> {
    match launcher {
        LauncherId::Steam => steam::detect_steam_dir(custom_path)
            .map(|d| steam::list_installed_games(&d))
            .unwrap_or_default(),
        LauncherId::Epic => snapshot::list_epic_installed_games(),
        LauncherId::Ubisoft => snapshot::list_ubisoft_installed_games(),
        LauncherId::BattleNet => snapshot::list_battlenet_installed_games(),
        LauncherId::Riot => snapshot::list_riot_installed_games(),
        LauncherId::Ea => snapshot::list_ea_installed_games(),
    }
}

/// Core Steam synchronization callable both at startup and from IPC.
pub fn sync_steam_accounts_internal(cache: Option<&AppCacheState>) -> Result<Vec<AccountRecord>, String> {
    let mut store = match cache {
        Some(c) => c.get_store()?,
        None => load_store().map_err(|e| e.to_string())?,
    };
    let custom_path = store
        .settings
        .custom_launcher_paths
        .get(&LauncherId::Steam)
        .map(String::as_str);

    let steam_dir = steam::detect_steam_dir(custom_path)
        .ok_or_else(|| "Steam installation directory not found".to_string())?;

    let users = steam::read_login_users(&steam_dir).map_err(|e| e.to_string())?;
    let active_user = steam::get_active_autologin_user();
    let now = Utc::now();
    let mut next_order = store
        .accounts
        .iter()
        .map(|a| a.sort_order)
        .max()
        .unwrap_or(-1)
        + 1;

    for entry in users {
        let is_active = active_user
            .as_deref()
            .map(|u| u.eq_ignore_ascii_case(&entry.account_name))
            .unwrap_or(entry.most_recent);

        if let Some(existing) = store.accounts.iter_mut().find(|a| {
            a.launcher == LauncherId::Steam
                && (a.external_id.as_deref() == Some(&entry.steam_id64)
                    || a.username.eq_ignore_ascii_case(&entry.account_name))
        }) {
            existing.username = entry.account_name;
            existing.display_name = entry.persona_name;
            existing.external_id = Some(entry.steam_id64);
            existing.is_active = is_active;
            existing.session_ready = true;
            if entry.avatar_path.is_some() {
                existing.avatar_path = entry.avatar_path;
                existing.avatar_data_url = None;
            }
            if !entry.detected_game_ids.is_empty() {
                for gid in entry.detected_game_ids {
                    if !existing.detected_game_ids.contains(&gid) {
                        existing.detected_game_ids.push(gid);
                    }
                }
            }
            for (gid, mins) in entry.game_playtimes {
                existing.game_playtimes.entry(gid).or_insert(mins);
            }
        } else {
            let id = Uuid::new_v4().to_string();
            let vault_dir = get_profile_snapshot_dir(LauncherId::Steam, &id).ok();
            if is_active {
                if let Some(ref vd) = vault_dir {
                    steam::backup_active_steam_connect_cache(vd);
                }
            }
            store.accounts.push(AccountRecord {
                id,
                launcher: LauncherId::Steam,
                username: entry.account_name,
                display_name: entry.persona_name,
                alias: None,
                external_id: Some(entry.steam_id64),
                is_active,
                is_favorite: false,
                sort_order: next_order,
                online_state: None,
                vac_banned: false,
                trade_banned: false,
                pinned_game_ids: Vec::new(),
                detected_game_ids: entry.detected_game_ids,
                game_playtimes: entry.game_playtimes,
                avatar_path: entry.avatar_path,
                avatar_data_url: None,
                region: None,
                totp_secret: None,
                totp_is_steam: true,
                password: None,
                has_password: false,
                session_ready: true,
                group_tag: None,
                notes: None,
                health_status: None, custom_tags: Vec::new(), switch_count: 0,
                launch_options: LaunchOptions::default(),
                snapshot_dir: vault_dir.map(|p| p.to_string_lossy().to_string()),
                last_switched_at: None,
                created_at: now,
            });
            next_order += 1;
        }
    }

    match cache {
        Some(c) => {
            c.save_store(&store)?;
            c.invalidate_games(Some(LauncherId::Steam));
        }
        None => save_store(&store).map_err(|e| e.to_string())?,
    }
    log_info("steam", "Synchronized Steam accounts from loginusers.vdf");

    let mut steam_accs: Vec<AccountRecord> = store
        .accounts
        .into_iter()
        .filter(|a| a.launcher == LauncherId::Steam)
        .map(sanitize_for_frontend)
        .collect();
    sort_accounts_slice(&mut steam_accs);
    Ok(steam_accs)
}

fn sanitize_settings(mut s: AppSettings) -> AppSettings {
    s.has_vault_pin = s
        .vault_pin_hash
        .as_deref()
        .map(|h| !h.is_empty())
        .unwrap_or(false);
    s.vault_pin_hash = None;
    s
}

/// Core switching engine shared between Tauri UI, Tray, Spotlight, and CLI (`--switch`).
pub fn perform_switch_core(
    cache: Option<&AppCacheState>,
    account_id: &str,
    override_options: Option<LaunchOptions>,
    force_close_games: bool,
) -> Result<SwitchResult, String> {
    let mut store = match cache {
        Some(c) => c.get_store()?,
        None => load_store().map_err(|e| e.to_string())?,
    };

    if !force_close_games {
        let installed_dirs: Vec<String> = if let Some(c) = cache {
            LauncherId::all()
                .iter()
                .flat_map(|&l| {
                    let custom_path = store.settings.custom_launcher_paths.get(&l).cloned();
                    c.get_games_cached(l, || load_games_uncached(l, custom_path.as_deref()))
                })
                .filter(|g| g.installed)
                .filter_map(|g| g.install_dir)
                .collect()
        } else {
            Vec::new()
        };
        let running_games = process::detect_running_games_with_dirs(&installed_dirs);
        if !running_games.is_empty() {
            return Err(format!("ACTIVE_GAMES:{}", running_games.join(", ")));
        }
    }

    let idx = store
        .accounts
        .iter()
        .position(|a| a.id == account_id)
        .ok_or_else(|| "Account not found".to_string())?;

    let launcher = store.accounts[idx].launcher;
    let username = store.accounts[idx].username.clone();
    let display_name = store.accounts[idx].display_name.clone();
    let target_snapshot_dir = store.accounts[idx]
        .snapshot_dir
        .clone()
        .map(PathBuf::from)
        .or_else(|| get_profile_snapshot_dir(launcher, account_id).ok());

    let active_snapshot_dir = store
        .accounts
        .iter()
        .find(|a| a.launcher == launcher && a.is_active)
        .and_then(|a| {
            a.snapshot_dir
                .clone()
                .map(PathBuf::from)
                .or_else(|| get_profile_snapshot_dir(launcher, &a.id).ok())
        });

    let mut options =
        override_options.unwrap_or_else(|| store.accounts[idx].launch_options.clone());
    if store.accounts[idx].launch_options.safe_offline_lock {
        options.offline_mode = true;
        options.safe_offline_lock = true;
    }
    let relaunch = store.settings.auto_relaunch_after_switch;
    let custom_path = store
        .settings
        .custom_launcher_paths
        .get(&launcher)
        .map(String::as_str);

    let launched_exe = match launcher {
        LauncherId::Steam => {
            let steam_dir = steam::detect_steam_dir(custom_path)
                .ok_or_else(|| "Steam directory not found".to_string())?;
            let res = steam::switch_steam_account(
                &steam_dir,
                active_snapshot_dir.as_deref(),
                target_snapshot_dir.as_deref(),
                &username,
                &options,
                relaunch,
            )
            .map_err(|e| {
                log_error("steam", format!("Switch failed: {e}"));
                e.to_string()
            })?;
            if store.accounts[idx].snapshot_dir.is_none() {
                store.accounts[idx].snapshot_dir =
                    target_snapshot_dir.map(|p| p.to_string_lossy().to_string());
            }
            res
        }
        _ => {
            let snap = target_snapshot_dir
                .ok_or_else(|| "No saved session snapshot for this account".to_string())?;
            let exe = snapshot::detect_exe(launcher, custom_path);
            snapshot::restore_and_switch(
                launcher,
                active_snapshot_dir.as_deref(),
                &snap,
                exe.as_deref(),
                &options,
                relaunch,
            )
            .map_err(|e| {
                log_error(launcher.dir_name(), format!("Switch failed: {e}"));
                e.to_string()
            })?
        }
    };

    let now = Utc::now();
    for (i, acc) in store.accounts.iter_mut().enumerate() {
        if acc.launcher == launcher {
            acc.is_active = i == idx;
            if i == idx {
                acc.last_switched_at = Some(now);
                acc.switch_count = acc.switch_count.saturating_add(1);
            }
        }
    }

    match cache {
        Some(c) => {
            c.save_store(&store)?;
            c.invalidate_processes();
        }
        None => save_store(&store).map_err(|e| e.to_string())?,
    }
    log_info(
        launcher.dir_name(),
        format!("Switched active account to {}", display_name),
    );

    Ok(SwitchResult {
        success: true,
        launcher,
        account_id: account_id.to_string(),
        message: format!(
            "Switched {} to {}{}",
            launcher.display_name(),
            display_name,
            if launched_exe {
                " and relaunched client"
            } else {
                ""
            }
        ),
        launched_exe,
    })
}

#[tauri::command]
pub async fn get_launchers_status(
    state: State<'_, AppCacheState>,
) -> Result<Vec<LauncherInfo>, String> {
    let store = state.get_store()?;
    let running_procs = tokio::task::spawn_blocking({
        let procs = state.get_running_processes();
        move || procs
    })
    .await
    .map_err(|e| e.to_string())?;

    let mut result = Vec::new();

    for &launcher in LauncherId::all() {
        let custom_path = store
            .settings
            .custom_launcher_paths
            .get(&launcher)
            .cloned();

        let cached_games = state.get_games_cached(launcher, || {
            load_games_uncached(launcher, custom_path.as_deref())
        });
        let installed_games_count = cached_games.iter().filter(|g| g.installed).count();

        let (installed, executable_path, active_username) = match launcher {
            LauncherId::Steam => {
                let dir = steam::detect_steam_dir(custom_path.as_deref());
                let exe = dir
                    .as_ref()
                    .map(|d| d.join("steam.exe"))
                    .filter(|p| p.exists());
                let active = steam::get_active_autologin_user();
                (
                    exe.is_some(),
                    exe.map(|p| p.to_string_lossy().to_string()),
                    active,
                )
            }
            _ => {
                let exe = snapshot::detect_exe(launcher, custom_path.as_deref());
                let active = store
                    .accounts
                    .iter()
                    .find(|a| a.launcher == launcher && a.is_active)
                    .map(|a| a.display_name.clone());
                (
                    exe.is_some(),
                    exe.map(|p| p.to_string_lossy().to_string()),
                    active,
                )
            }
        };

        let running = match launcher {
            LauncherId::Steam => process::is_any_process_running_in(&running_procs, &["steam.exe"]),
            _ => process::is_any_process_running_in(
                &running_procs,
                snapshot::spec_for(launcher).process_names,
            ),
        };

        let account_count = store
            .accounts
            .iter()
            .filter(|a| a.launcher == launcher)
            .count();

        result.push(LauncherInfo {
            id: launcher,
            name: launcher.display_name().to_string(),
            installed,
            running,
            executable_path,
            active_username,
            account_count,
            installed_games_count,
        });
    }

    Ok(result)
}

#[tauri::command]
pub async fn list_accounts(
    state: State<'_, AppCacheState>,
    launcher: Option<LauncherId>,
) -> Result<Vec<AccountRecord>, String> {
    let store = state.get_store()?;
    let active_steam_user = steam::get_active_autologin_user();

    let mut accounts: Vec<AccountRecord> = store
        .accounts
        .into_iter()
        .filter(|a| launcher.map(|l| a.launcher == l).unwrap_or(true))
        .map(|mut a| {
            if a.launcher == LauncherId::Steam {
                if let Some(ref active) = active_steam_user {
                    a.is_active = a.username.eq_ignore_ascii_case(active);
                }
            }
            a
        })
        .map(sanitize_for_frontend)
        .collect();

    sort_accounts_slice(&mut accounts);
    Ok(accounts)
}

#[tauri::command]
pub async fn toggle_favorite_account(
    app: AppHandle,
    state: State<'_, AppCacheState>,
    account_id: String,
) -> Result<AccountRecord, String> {
    let mut store = state.get_store()?;
    let acc = store
        .accounts
        .iter_mut()
        .find(|a| a.id == account_id)
        .ok_or_else(|| "Account not found".to_string())?;
    acc.is_favorite = !acc.is_favorite;
    let updated = sanitize_for_frontend(acc.clone());
    state.save_store(&store)?;
    if matches!(updated.launcher, LauncherId::Steam) {
        state.invalidate_games(Some(LauncherId::Steam));
    }
    emit_accounts_changed(&app);
    Ok(updated)
}

#[tauri::command]
pub async fn toggle_game_account_link(
    app: AppHandle,
    state: State<'_, AppCacheState>,
    account_id: String,
    game_id: String,
) -> Result<AccountRecord, String> {
    let mut store = state.get_store()?;
    let acc = store
        .accounts
        .iter_mut()
        .find(|a| a.id == account_id)
        .ok_or_else(|| "Account not found".to_string())?;

    if let Some(pos) = acc.pinned_game_ids.iter().position(|id| id == &game_id) {
        acc.pinned_game_ids.remove(pos);
    } else {
        acc.pinned_game_ids.push(game_id);
    }
    let updated = sanitize_for_frontend(acc.clone());
    state.save_store(&store)?;
    if matches!(updated.launcher, LauncherId::Steam) {
        state.invalidate_games(Some(LauncherId::Steam));
    }
    emit_accounts_changed(&app);
    Ok(updated)
}

#[tauri::command]
pub async fn reorder_accounts(
    app: AppHandle,
    state: State<'_, AppCacheState>,
    ordered_ids: Vec<String>,
) -> Result<(), String> {
    let mut store = state.get_store()?;
    for (order_idx, id) in ordered_ids.iter().enumerate() {
        if let Some(acc) = store.accounts.iter_mut().find(|a| &a.id == id) {
            acc.sort_order = order_idx as i32;
        }
    }
    state.save_store(&store)?;
    emit_accounts_changed(&app);
    Ok(())
}

#[tauri::command]
pub fn parse_mafile_file(file_path: String) -> Result<MaFileImportSummary, String> {
    let raw = fs::read_to_string(&file_path)
        .map_err(|e| format!("Failed to read .maFile {file_path}: {e}"))?;
    let parsed = auth_totp::parse_sda_mafile(&raw).map_err(|e| e.to_string())?;
    Ok(MaFileImportSummary {
        imported_count: 1,
        matched_existing: 0,
        created_new: 0,
        shared_secret: Some(parsed.shared_secret),
        account_name: parsed.account_name,
        steam_id64: parsed.steam_id64,
    })
}

#[tauri::command]
pub async fn import_steam_mafiles(
    app: AppHandle,
    state: State<'_, AppCacheState>,
    file_paths: Vec<String>,
) -> Result<MaFileImportSummary, String> {
    if file_paths.is_empty() {
        return Err("No .maFile selected".to_string());
    }
    let mut store = state.get_store()?;
    let mut imported_count = 0usize;
    let mut matched_existing = 0usize;
    let mut created_new = 0usize;
    let mut next_order = store
        .accounts
        .iter()
        .map(|a| a.sort_order)
        .max()
        .unwrap_or(-1)
        + 1;

    for path in &file_paths {
        let raw = fs::read_to_string(path).map_err(|e| format!("Failed to read {path}: {e}"))?;
        let parsed = auth_totp::parse_sda_mafile(&raw)
            .map_err(|e| format!("Invalid .maFile ({path}): {e}"))?;

        let found = store.accounts.iter_mut().find(|a| {
            a.launcher == LauncherId::Steam
                && ((parsed.steam_id64.is_some() && a.external_id == parsed.steam_id64)
                    || parsed
                        .account_name
                        .as_deref()
                        .map(|n| a.username.eq_ignore_ascii_case(n))
                        .unwrap_or(false))
        });

        if let Some(acc) = found {
            acc.totp_secret = Some(parsed.shared_secret);
            acc.totp_is_steam = true;
            if acc.external_id.is_none() {
                acc.external_id = parsed.steam_id64;
            }
            matched_existing += 1;
        } else {
            let username = parsed
                .account_name
                .clone()
                .or_else(|| parsed.steam_id64.clone())
                .unwrap_or_else(|| format!("steam_{}", imported_count + 1));
            store.accounts.push(AccountRecord {
                id: Uuid::new_v4().to_string(),
                launcher: LauncherId::Steam,
                username: username.clone(),
                display_name: username,
                alias: Some("Steam Guard (.maFile)".to_string()),
                external_id: parsed.steam_id64,
                is_active: false,
                is_favorite: false,
                sort_order: next_order,
                online_state: None,
                vac_banned: false,
                trade_banned: false,
                pinned_game_ids: Vec::new(),
                detected_game_ids: Vec::new(),
                game_playtimes: HashMap::new(),
                avatar_path: None,
                avatar_data_url: None,
                region: None,
                totp_secret: Some(parsed.shared_secret),
                totp_is_steam: true,
                password: None,
                has_password: false,
                session_ready: false,
                group_tag: None,
                notes: None,
                health_status: None, custom_tags: Vec::new(), switch_count: 0,
                launch_options: LaunchOptions::default(),
                snapshot_dir: None,
                last_switched_at: None,
                created_at: Utc::now(),
            });
            next_order += 1;
            created_new += 1;
        }
        imported_count += 1;
    }

    state.save_store(&store)?;
    log_info(
        "mafile",
        format!(
            "Imported {} .maFile(s) ({} matched, {} created)",
            imported_count, matched_existing, created_new
        ),
    );
    emit_accounts_changed(&app);

    Ok(MaFileImportSummary {
        imported_count,
        matched_existing,
        created_new,
        shared_secret: None,
        account_name: None,
        steam_id64: None,
    })
}

#[tauri::command]
pub async fn sync_steam_accounts(
    app: AppHandle,
    state: State<'_, AppCacheState>,
) -> Result<Vec<AccountRecord>, String> {
    let res = sync_steam_accounts_internal(Some(state.inner()))?;
    emit_accounts_changed(&app);
    Ok(res)
}

#[tauri::command]
pub async fn open_steam_login(state: State<'_, AppCacheState>) -> Result<(), String> {
    open_launcher_login(state, LauncherId::Steam).await
}

#[tauri::command]
pub async fn open_launcher_login(
    state: State<'_, AppCacheState>,
    launcher: LauncherId,
) -> Result<(), String> {
    let store = state.get_store()?;
    let custom_path = store
        .settings
        .custom_launcher_paths
        .get(&launcher)
        .cloned();

    let active_snap = store
        .accounts
        .iter()
        .find(|a| a.launcher == launcher && a.is_active)
        .and_then(|a| {
            a.snapshot_dir
                .clone()
                .map(PathBuf::from)
                .or_else(|| get_profile_snapshot_dir(launcher, &a.id).ok())
        });

    tokio::task::spawn_blocking(move || match launcher {
        LauncherId::Steam => {
            let steam_dir = steam::detect_steam_dir(custom_path.as_deref())
                .ok_or_else(|| "Steam installation directory not found".to_string())?;
            steam::open_steam_login_screen(&steam_dir, active_snap.as_deref())
                .map_err(|e| e.to_string())
        }
        _ => {
            let exe = snapshot::detect_exe(launcher, custom_path.as_deref()).ok_or_else(|| {
                format!(
                    "{} executable not found. Configure its path in Settings.",
                    launcher.display_name()
                )
            })?;
            snapshot::open_launcher_login(launcher, active_snap.as_deref(), &exe)
                .map_err(|e| e.to_string())
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn add_steam_account_manual(
    app: AppHandle,
    state: State<'_, AppCacheState>,
    username: String,
    display_name: String,
    alias: Option<String>,
    password: Option<String>,
    group_tag: Option<String>,
) -> Result<AccountRecord, String> {
    let trimmed_user = username.trim().to_string();
    if trimmed_user.is_empty() {
        return Err("Steam username cannot be empty".to_string());
    }
    let trimmed_display = if display_name.trim().is_empty() {
        trimmed_user.clone()
    } else {
        display_name.trim().to_string()
    };
    let clean_pw = password.map(|p| p.trim().to_string()).filter(|p| !p.is_empty());
    let has_pw = clean_pw.is_some();

    let mut store = state.get_store()?;
    if store.accounts.iter().any(|a| {
        a.launcher == LauncherId::Steam && a.username.eq_ignore_ascii_case(&trimmed_user)
    }) {
        return Err(format!("Steam account '{}' is already added", trimmed_user));
    }
    let next_order = store
        .accounts
        .iter()
        .map(|a| a.sort_order)
        .max()
        .unwrap_or(-1)
        + 1;

    let record = AccountRecord {
        id: Uuid::new_v4().to_string(),
        launcher: LauncherId::Steam,
        username: trimmed_user,
        display_name: trimmed_display,
        alias: alias.filter(|s| !s.trim().is_empty()),
        external_id: None,
        is_active: false,
        is_favorite: false,
        sort_order: next_order,
        online_state: None,
        vac_banned: false,
        trade_banned: false,
        pinned_game_ids: Vec::new(),
        detected_game_ids: Vec::new(),
        game_playtimes: HashMap::new(),
        avatar_path: None,
        avatar_data_url: None,
        region: None,
        totp_secret: None,
        totp_is_steam: true,
        password: clean_pw,
        has_password: has_pw,
        session_ready: false,
        group_tag: group_tag.map(|s| s.trim().to_string()).filter(|s| !s.is_empty()),
        notes: None,
        health_status: None, custom_tags: Vec::new(), switch_count: 0,
        launch_options: LaunchOptions::default(),
        snapshot_dir: None,
        last_switched_at: None,
        created_at: Utc::now(),
    };
    store.accounts.push(record.clone());
    state.save_store(&store)?;
    emit_accounts_changed(&app);
    Ok(sanitize_for_frontend(record))
}

#[tauri::command]
pub async fn capture_launcher_account(
    app: AppHandle,
    state: State<'_, AppCacheState>,
    launcher: LauncherId,
    username: String,
    display_name: String,
    alias: Option<String>,
) -> Result<AccountRecord, String> {
    if launcher == LauncherId::Steam {
        return Err("Use Steam Sync or Add Steam Account instead".to_string());
    }
    let trimmed_user = username.trim().to_string();
    if trimmed_user.is_empty() {
        return Err("Username or label cannot be empty".to_string());
    }
    let trimmed_display = if display_name.trim().is_empty() {
        trimmed_user.clone()
    } else {
        display_name.trim().to_string()
    };

    let mut store = state.get_store()?;
    let account_id = store
        .accounts
        .iter()
        .find(|a| a.launcher == launcher && a.username.eq_ignore_ascii_case(&trimmed_user))
        .map(|a| a.id.clone())
        .unwrap_or_else(|| Uuid::new_v4().to_string());

    let snap_dir = get_profile_snapshot_dir(launcher, &account_id).map_err(|e| e.to_string())?;
    snapshot::capture_snapshot(launcher, &snap_dir).map_err(|e| e.to_string())?;

    let region = if launcher == LauncherId::Riot {
        snapshot::detect_riot_region_from_snapshot(&snap_dir)
    } else {
        None
    };

    for acc in store.accounts.iter_mut().filter(|a| a.launcher == launcher) {
        acc.is_active = false;
    }

    let next_order = store
        .accounts
        .iter()
        .map(|a| a.sort_order)
        .max()
        .unwrap_or(-1)
        + 1;

    let now = Utc::now();
    let record = if let Some(existing) = store.accounts.iter_mut().find(|a| a.id == account_id) {
        existing.display_name = trimmed_display;
        existing.alias = alias.filter(|s| !s.trim().is_empty());
        existing.is_active = true;
        existing.session_ready = true;
        existing.region = region.or_else(|| existing.region.clone());
        existing.snapshot_dir = Some(snap_dir.to_string_lossy().to_string());
        existing.clone()
    } else {
        let new_acc = AccountRecord {
            id: account_id,
            launcher,
            username: trimmed_user,
            display_name: trimmed_display,
            alias: alias.filter(|s| !s.trim().is_empty()),
            external_id: None,
            is_active: true,
            is_favorite: false,
            sort_order: next_order,
            online_state: None,
            vac_banned: false,
            trade_banned: false,
            pinned_game_ids: Vec::new(),
            detected_game_ids: Vec::new(),
            game_playtimes: HashMap::new(),
            avatar_path: None,
            avatar_data_url: None,
            region,
            totp_secret: None,
            totp_is_steam: false,
            password: None,
            has_password: false,
            session_ready: true,
            group_tag: None,
            notes: None,
            health_status: None, custom_tags: Vec::new(), switch_count: 0,
            launch_options: LaunchOptions::default(),
            snapshot_dir: Some(snap_dir.to_string_lossy().to_string()),
            last_switched_at: None,
            created_at: now,
        };
        store.accounts.push(new_acc.clone());
        new_acc
    };

    state.save_store(&store)?;
    emit_accounts_changed(&app);
    Ok(sanitize_for_frontend(record))
}

#[tauri::command]
pub fn get_battlenet_saved_accounts() -> Vec<String> {
    snapshot::read_battlenet_saved_accounts()
}

#[tauri::command]
pub async fn update_account(
    app: AppHandle,
    state: State<'_, AppCacheState>,
    account_id: String,
    alias: Option<String>,
    pinned_game_ids: Vec<String>,
    launch_options: LaunchOptions,
    totp_secret: Option<String>,
    totp_is_steam: Option<bool>,
    health_status: Option<String>,
    custom_tags: Option<Vec<String>>,
) -> Result<AccountRecord, String> {
    let mut store = state.get_store()?;
    let acc = store
        .accounts
        .iter_mut()
        .find(|a| a.id == account_id)
        .ok_or_else(|| "Account not found".to_string())?;

    acc.alias = alias.filter(|s| !s.trim().is_empty());
    acc.pinned_game_ids = pinned_game_ids;
    acc.launch_options = launch_options;
    if let Some(secret_opt) = totp_secret {
        acc.totp_secret = if secret_opt.trim().is_empty() {
            None
        } else {
            Some(secret_opt.trim().to_string())
        };
    }
    if let Some(is_steam) = totp_is_steam {
        acc.totp_is_steam = is_steam;
    }
    if let Some(health_opt) = health_status {
        let cleaned = health_opt.trim().to_ascii_lowercase();
        acc.health_status = if cleaned.is_empty() {
            None
        } else {
            Some(cleaned)
        };
    }
    if let Some(tags) = custom_tags {
        let mut clean_tags = Vec::new();
        for t in tags {
            let trimmed = t.trim().to_string();
            if !trimmed.is_empty()
                && !clean_tags
                    .iter()
                    .any(|x: &String| x.eq_ignore_ascii_case(&trimmed))
            {
                clean_tags.push(trimmed);
            }
        }
        acc.custom_tags = clean_tags;
    }
    let updated = sanitize_for_frontend(acc.clone());

    state.save_store(&store)?;
    state.invalidate_games(Some(LauncherId::Steam));
    emit_accounts_changed(&app);
    Ok(updated)
}

/// Fast RAM-only TOTP generation (zero disk read or decryption!).
#[tauri::command]
pub fn get_totp_code(
    state: State<'_, AppCacheState>,
    account_id: String,
) -> Result<TotpCodeResult, String> {
    let store = state.get_store()?;
    let acc = store
        .accounts
        .iter()
        .find(|a| a.id == account_id)
        .ok_or_else(|| "Account not found".to_string())?;
    let secret = acc
        .totp_secret
        .as_deref()
        .ok_or_else(|| "No 2FA secret configured for this account".to_string())?;
    auth_totp::generate_totp_now(secret, acc.totp_is_steam).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn delete_account(
    app: AppHandle,
    state: State<'_, AppCacheState>,
    account_id: String,
) -> Result<(), String> {
    let mut store = state.get_store()?;
    if let Some(pos) = store.accounts.iter().position(|a| a.id == account_id) {
        let removed = store.accounts.remove(pos);
        if let Some(dir) = removed.snapshot_dir {
            let _ = fs::remove_dir_all(dir);
        }
        state.save_store(&store)?;
        state.invalidate_games(Some(removed.launcher));
        emit_accounts_changed(&app);
    }
    Ok(())
}

#[tauri::command]
pub async fn switch_account(
    app: AppHandle,
    account_id: String,
    override_options: Option<LaunchOptions>,
    force_close_games: Option<bool>,
) -> Result<SwitchResult, String> {
    let app_for_blocking = app.clone();
    let force = force_close_games.unwrap_or(false);
    let res = tokio::task::spawn_blocking(move || {
        let cache = app_for_blocking.state::<AppCacheState>();
        perform_switch_core(Some(cache.inner()), &account_id, override_options, force)
    })
    .await
    .map_err(|e| e.to_string())??;
    emit_accounts_changed(&app);
    Ok(res)
}

#[tauri::command]
pub async fn fetch_steam_web_owned_games(
    app: AppHandle,
    state: State<'_, AppCacheState>,
    account_id: String,
) -> Result<Vec<GameInfo>, String> {
    let mut store = state.get_store()?;
    let api_key = store
        .settings
        .steam_api_key
        .clone()
        .filter(|k| !k.trim().is_empty());

    let steam_id64 = store
        .accounts
        .iter()
        .find(|a| a.id == account_id)
        .and_then(|a| a.external_id.clone())
        .ok_or_else(|| {
            "This Steam account has no SteamID64 yet (sync from Steam first).".to_string()
        })?;

    let custom_path = store
        .settings
        .custom_launcher_paths
        .get(&LauncherId::Steam)
        .cloned();
    let steam_dir = steam::detect_steam_dir(custom_path.as_deref());

    let fetched_games = if let Some(ref key) = api_key {
        match steam::fetch_steam_owned_games_api(key, &steam_id64, steam_dir.as_deref()).await {
            Ok(list) if !list.is_empty() => list,
            _ => steam::fetch_steam_owned_games_xml(&steam_id64, steam_dir.as_deref())
                .await
                .map_err(|e| e.to_string())?,
        }
    } else {
        steam::fetch_steam_owned_games_xml(&steam_id64, steam_dir.as_deref())
            .await
            .map_err(|e| e.to_string())?
    };

    let profile_status = steam::fetch_steam_profile_status(&steam_id64).await.ok();

    if let Some(acc) = store.accounts.iter_mut().find(|a| a.id == account_id) {
        acc.detected_game_ids = fetched_games.iter().map(|g| g.id.clone()).collect();
        for g in &fetched_games {
            if let Some(mins) = g.playtime_minutes {
                acc.game_playtimes.insert(g.id.clone(), mins);
            }
        }
        if let Some(st) = profile_status {
            acc.online_state = st.online_state;
            acc.vac_banned = st.vac_banned;
            acc.trade_banned = st.trade_banned;
        }
    }
    state.save_store(&store)?;
    state.invalidate_games(Some(LauncherId::Steam));
    emit_accounts_changed(&app);

    Ok(fetched_games)
}

#[tauri::command]
pub async fn refresh_steam_account_status(
    app: AppHandle,
    state: State<'_, AppCacheState>,
    account_id: String,
) -> Result<AccountRecord, String> {
    let mut store = state.get_store()?;
    let steam_id64 = store
        .accounts
        .iter()
        .find(|a| a.id == account_id)
        .and_then(|a| a.external_id.clone())
        .ok_or_else(|| "This Steam account has no SteamID64.".to_string())?;

    let status = steam::fetch_steam_profile_status(&steam_id64)
        .await
        .map_err(|e| e.to_string())?;

    let acc = store
        .accounts
        .iter_mut()
        .find(|a| a.id == account_id)
        .ok_or_else(|| "Account not found".to_string())?;
    acc.online_state = status.online_state;
    acc.vac_banned = status.vac_banned;
    acc.trade_banned = status.trade_banned;
    let updated = sanitize_for_frontend(acc.clone());

    state.save_store(&store)?;
    state.invalidate_games(Some(LauncherId::Steam));
    emit_accounts_changed(&app);
    Ok(updated)
}

#[tauri::command]
pub async fn check_for_updates(
    state: State<'_, AppCacheState>,
    repo_override: Option<String>,
) -> Result<UpdateCheckResult, String> {
    let store = state.get_store()?;
    let repo = repo_override
        .filter(|s| !s.trim().is_empty())
        .unwrap_or(store.settings.github_repo);
    updater_check::check_github_release(&repo)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn sync_steam_game_config(
    state: State<'_, AppCacheState>,
    source_account_id: String,
    target_account_id: String,
    app_id: String,
) -> Result<usize, String> {
    let store = state.get_store()?;
    let custom_path = store
        .settings
        .custom_launcher_paths
        .get(&LauncherId::Steam)
        .map(String::as_str);
    let steam_dir = steam::detect_steam_dir(custom_path)
        .ok_or_else(|| "Steam directory not found".to_string())?;

    let src_id64 = store
        .accounts
        .iter()
        .find(|a| a.id == source_account_id)
        .and_then(|a| a.external_id.as_deref())
        .ok_or_else(|| "Source account has no SteamID64".to_string())?;
    let dst_id64 = store
        .accounts
        .iter()
        .find(|a| a.id == target_account_id)
        .and_then(|a| a.external_id.as_deref())
        .ok_or_else(|| "Target account has no SteamID64".to_string())?;

    steam::sync_steam_app_userdata(&steam_dir, src_id64, dst_id64, &app_id)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn create_account_shortcut(
    state: State<'_, AppCacheState>,
    account_id: String,
    game_id: Option<String>,
) -> Result<String, String> {
    let store = state.get_store()?;
    let acc = store
        .accounts
        .iter()
        .find(|a| a.id == account_id)
        .ok_or_else(|| "Account not found".to_string())?;

    let title = format!("{} - {}", acc.launcher.display_name(), acc.display_name);
    let path = shortcuts::create_desktop_shortcut(&acc.id, &title, game_id.as_deref())
        .map_err(|e| e.to_string())?;
    Ok(path.to_string_lossy().to_string())
}

fn enrich_steam_games_with_owned(
    steam_dir: &std::path::Path,
    accounts: &[AccountRecord],
    games: &mut Vec<GameInfo>,
) {
    let mut all_ids: std::collections::HashSet<u32> = games
        .iter()
        .filter_map(|g| g.id.parse::<u32>().ok())
        .collect();

    let mut pinned_set: std::collections::HashSet<String> = std::collections::HashSet::new();
    let mut max_playtime: HashMap<String, u64> = HashMap::new();
    let mut owned_order: Vec<String> = Vec::new();
    let mut seen_owned: std::collections::HashSet<String> = std::collections::HashSet::new();

    for acc in accounts.iter().filter(|a| a.launcher == LauncherId::Steam) {
        for gid in &acc.pinned_game_ids {
            pinned_set.insert(gid.clone());
            if let Ok(n) = gid.parse::<u32>() {
                all_ids.insert(n);
            }
            if seen_owned.insert(gid.clone()) {
                owned_order.push(gid.clone());
            }
        }
        for gid in &acc.detected_game_ids {
            if let Ok(n) = gid.parse::<u32>() {
                all_ids.insert(n);
            }
            if seen_owned.insert(gid.clone()) {
                owned_order.push(gid.clone());
            }
        }
        for (gid, &mins) in &acc.game_playtimes {
            if mins > 0 {
                max_playtime
                    .entry(gid.clone())
                    .and_modify(|m| *m = (*m).max(mins))
                    .or_insert(mins);
            }
        }
    }

    let meta_map = steam::read_appinfo_metadata(steam_dir, &all_ids);
    let mut installed_ids: std::collections::HashSet<String> = std::collections::HashSet::new();

    for g in games.iter_mut() {
        installed_ids.insert(g.id.clone());
        if let Ok(app_num) = g.id.parse::<u32>() {
            if let Some(meta) = meta_map.get(&app_num) {
                g.disk_bytes = g.size_bytes.or(meta.disk_bytes);
                g.download_bytes = meta.download_bytes;
                let icon_is_weak = g.icon_url.is_none()
                    || g.icon_url
                        .as_deref()
                        .map(|u| u.starts_with("http"))
                        .unwrap_or(false);
                if icon_is_weak {
                    let art = steam::resolve_steam_artwork_with_icon(
                        Some(steam_dir),
                        &g.id,
                        meta.icon_hash.as_deref(),
                    );
                    if art.icon_url.is_some() {
                        g.icon_url = art.icon_url;
                    }
                    if g.header_url.is_none() {
                        g.header_url = art.header_url;
                    }
                }
            }
        }
        if g.disk_bytes.is_none() {
            g.disk_bytes = g.size_bytes;
        }
        if let Some(&mins) = max_playtime.get(&g.id) {
            if g.playtime_minutes.is_none() {
                g.playtime_minutes = Some(mins);
            }
        }
    }

    for gid in owned_order {
        if installed_ids.contains(&gid) {
            continue;
        }
        let Ok(app_num) = gid.parse::<u32>() else {
            continue;
        };
        let Some(meta) = meta_map.get(&app_num) else {
            continue;
        };
        let is_pinned = pinned_set.contains(&gid);
        if !is_pinned {
            if let Some(ref t) = meta.app_type {
                let lower = t.to_ascii_lowercase();
                if matches!(
                    lower.as_str(),
                    "tool" | "config" | "dlc" | "music" | "video" | "hardware" | "series"
                ) {
                    continue;
                }
            }
        }
        let art = steam::resolve_steam_artwork_with_icon(
            Some(steam_dir),
            &gid,
            meta.icon_hash.as_deref(),
        );
        games.push(GameInfo {
            id: gid.clone(),
            name: meta.name.clone(),
            launcher: LauncherId::Steam,
            installed: false,
            owned: true,
            install_dir: None,
            size_bytes: meta.disk_bytes,
            download_bytes: meta.download_bytes,
            disk_bytes: meta.disk_bytes,
            last_played: None,
            playtime_minutes: max_playtime.get(&gid).copied(),
            header_url: art.header_url,
            logo_url: art.logo_url,
            icon_url: art.icon_url,
            icon_data_url: None,
        });
    }
}

#[tauri::command]
pub async fn list_games_for_launcher(
    state: State<'_, AppCacheState>,
    launcher: LauncherId,
    account_id: Option<String>,
) -> Result<Vec<GameInfo>, String> {
    let store = state.get_store()?;
    let custom_path = store
        .settings
        .custom_launcher_paths
        .get(&launcher)
        .cloned();

    let mut list = state.get_games_cached(launcher, || {
        let mut base = load_games_uncached(launcher, custom_path.as_deref());
        if launcher == LauncherId::Steam {
            if let Some(steam_dir) = steam::detect_steam_dir(custom_path.as_deref()) {
                enrich_steam_games_with_owned(&steam_dir, &store.accounts, &mut base);
            }
        }
        base
    });

    if launcher == LauncherId::Steam {
        if let Some(acc_id) = account_id {
            if let Some(acc) = store.accounts.iter().find(|a| a.id == acc_id) {
                if let Some(steam_dir) = steam::detect_steam_dir(custom_path.as_deref()) {
                    if let Some(steam_id64) = acc.external_id.as_deref() {
                        let local_apps = steam::read_account_local_apps(&steam_dir, steam_id64);
                        for g in &mut list {
                            if let Some(stats) = local_apps.get(&g.id) {
                                g.owned = true;
                                g.last_played = stats.last_played;
                                g.playtime_minutes = stats.playtime_minutes;
                            }
                        }
                    }
                }
            }
        }
    }

    Ok(list)
}

/// Unified Games Hub catalog across ALL 6 launchers served from `AppCacheState` (<5ms).
#[tauri::command]
pub async fn list_all_games_hub(
    state: State<'_, AppCacheState>,
    force_refresh: Option<bool>,
) -> Result<Vec<GameInfo>, String> {
    if force_refresh.unwrap_or(false) {
        state.invalidate_games(None);
    }

    let store = state.get_store()?;
    let mut all_games: Vec<GameInfo> = Vec::new();

    for &launcher in LauncherId::all() {
        let custom_path = store
            .settings
            .custom_launcher_paths
            .get(&launcher)
            .cloned();
        let mut list = state.get_games_cached(launcher, || {
            let mut base = load_games_uncached(launcher, custom_path.as_deref());
            if launcher == LauncherId::Steam {
                if let Some(steam_dir) = steam::detect_steam_dir(custom_path.as_deref()) {
                    enrich_steam_games_with_owned(&steam_dir, &store.accounts, &mut base);
                }
            }
            base
        });

        // Mark ownership when any account for this launcher lists the game ID
        let launcher_owned: std::collections::HashSet<&str> = store
            .accounts
            .iter()
            .filter(|a| a.launcher == launcher)
            .flat_map(|a| {
                a.pinned_game_ids
                    .iter()
                    .chain(a.detected_game_ids.iter())
                    .map(String::as_str)
            })
            .collect();

        for g in &mut list {
            if launcher_owned.contains(g.id.as_str()) {
                g.owned = true;
            }
        }
        all_games.extend(list);
    }

    all_games.sort_by(|a, b| {
        b.installed
            .cmp(&a.installed)
            .then_with(|| b.playtime_minutes.unwrap_or(0).cmp(&a.playtime_minutes.unwrap_or(0)))
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });
    Ok(all_games)
}

#[tauri::command]
pub async fn kill_launcher(
    state: State<'_, AppCacheState>,
    launcher: LauncherId,
) -> Result<(), String> {
    let procs = match launcher {
        LauncherId::Steam => steam::steam_processes(),
        _ => snapshot::spec_for(launcher).process_names,
    };
    tokio::task::spawn_blocking(move || process::kill_processes(procs))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())?;
    state.invalidate_processes();
    Ok(())
}

#[tauri::command]
pub fn get_settings(state: State<'_, AppCacheState>) -> Result<AppSettings, String> {
    Ok(sanitize_settings(state.get_store()?.settings))
}

#[tauri::command]
pub async fn save_settings(
    app: AppHandle,
    state: State<'_, AppCacheState>,
    settings: AppSettings,
) -> Result<(), String> {
    let mut store = state.get_store()?;
    if store.settings.launch_on_startup != settings.launch_on_startup {
        let _ = shortcuts::set_launch_on_startup(settings.launch_on_startup);
    }
    if store.settings.custom_launcher_paths != settings.custom_launcher_paths {
        state.invalidate_games(None);
    }
    let existing_hash = store.settings.vault_pin_hash.clone();
    let existing_bookmarks = store.settings.bookmarked_game_ids.clone();
    let mut next = settings;
    next.vault_pin_hash = existing_hash;
    next.has_vault_pin = next
        .vault_pin_hash
        .as_deref()
        .map(|h| !h.is_empty())
        .unwrap_or(false);
    if next.bookmarked_game_ids.is_empty() && !existing_bookmarks.is_empty() {
        next.bookmarked_game_ids = existing_bookmarks;
    }
    store.settings = next;
    state.save_store(&store)?;
    emit_accounts_changed(&app);
    Ok(())
}

#[tauri::command]
pub fn get_diagnostics() -> Vec<DiagnosticEntry> {
    diagnostics::list_entries()
}

#[tauri::command]
pub fn clear_diagnostics() {
    diagnostics::clear_entries();
}

#[tauri::command]
pub fn export_encrypted_backup(file_path: String, password: String) -> Result<usize, String> {
    backup::export_encrypted_backup(&PathBuf::from(file_path), &password)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn import_encrypted_backup(
    app: AppHandle,
    state: State<'_, AppCacheState>,
    file_path: String,
    password: String,
) -> Result<usize, String> {
    let count = backup::import_encrypted_backup(&PathBuf::from(file_path), &password)
        .map_err(|e| e.to_string())?;
    state.invalidate_store();
    state.invalidate_games(None);
    emit_accounts_changed(&app);
    Ok(count)
}

#[tauri::command]
pub fn open_main_window(app: AppHandle) -> Result<(), String> {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.show();
        let _ = win.unminimize();
        let _ = win.set_focus();
    }
    if let Some(tray_win) = app.get_webview_window("tray") {
        let _ = tray_win.hide();
    }
    if let Some(spot_win) = app.get_webview_window("spotlight") {
        let _ = spot_win.hide();
    }
    Ok(())
}

#[tauri::command]
pub fn hide_tray_window(app: AppHandle) -> Result<(), String> {
    if let Some(tray_win) = app.get_webview_window("tray") {
        let _ = tray_win.hide();
    }
    Ok(())
}

#[tauri::command]
pub fn hide_spotlight_window(app: AppHandle) -> Result<(), String> {
    if let Some(spot_win) = app.get_webview_window("spotlight") {
        let _ = spot_win.hide();
    }
    Ok(())
}

#[tauri::command]
pub async fn preview_bulk_import(
    state: State<'_, AppCacheState>,
    raw_text: Option<String>,
    file_path: Option<String>,
    default_launcher: Option<LauncherId>,
) -> Result<ImportPreviewResult, String> {
    let text = match file_path {
        Some(ref p) if !p.trim().is_empty() => fs::read_to_string(p.trim())
            .map_err(|e| format!("Failed to read file {p}: {e}"))?,
        _ => raw_text.unwrap_or_default(),
    };
    let parsed = importer::parse_import_text(&text, default_launcher.unwrap_or(LauncherId::Steam))
        .map_err(|e| e.to_string())?;
    let store = state.get_store()?;
    let existing_keys = importer::build_duplicate_keys(&store.accounts);
    let mut seen_in_file = std::collections::HashSet::new();

    let mut new_count = 0usize;
    let mut duplicate_count = 0usize;
    let mut sample_rows = Vec::with_capacity(parsed.candidates.len().min(250));

    for c in &parsed.candidates {
        let key = (c.launcher, c.username.trim().to_ascii_lowercase());
        let dup_existing = existing_keys.contains(&key);
        let dup_file = !seen_in_file.insert(key);
        let is_duplicate = dup_existing || dup_file;
        if is_duplicate {
            duplicate_count += 1;
        } else {
            new_count += 1;
        }
        if sample_rows.len() < 250 {
            sample_rows.push(ImportPreviewRow {
                index: c.index,
                launcher: c.launcher,
                username: c.username.clone(),
                display_name: c
                    .display_name
                    .clone()
                    .unwrap_or_else(|| c.username.clone()),
                has_password: c.password.as_deref().map(|p| !p.is_empty()).unwrap_or(false),
                has_totp: c
                    .totp_secret
                    .as_deref()
                    .map(|t| !t.is_empty())
                    .unwrap_or(false),
                group_tag: c.group_tag.clone(),
                notes: c.notes.clone(),
                is_duplicate,
                duplicate_in_file: dup_file,
            });
        }
    }

    Ok(ImportPreviewResult {
        detected_format: parsed.detected_format,
        total_found: parsed.candidates.len(),
        new_count,
        duplicate_count,
        launcher_counts: importer::count_launchers(&parsed.candidates),
        sample_rows,
        errors: parsed.errors,
    })
}

#[tauri::command]
pub async fn commit_bulk_import(
    app: AppHandle,
    state: State<'_, AppCacheState>,
    raw_text: Option<String>,
    file_path: Option<String>,
    options: ImportCommitOptions,
) -> Result<ImportCommitResult, String> {
    let text = match file_path {
        Some(ref p) if !p.trim().is_empty() => fs::read_to_string(p.trim())
            .map_err(|e| format!("Failed to read file {p}: {e}"))?,
        _ => raw_text.unwrap_or_default(),
    };
    let parsed = importer::parse_import_text(
        &text,
        options.default_launcher.unwrap_or(LauncherId::Steam),
    )
    .map_err(|e| e.to_string())?;

    let mut store = state.get_store()?;
    let overwrite = options.duplicate_strategy.eq_ignore_ascii_case("overwrite")
        || options
            .duplicate_strategy
            .eq_ignore_ascii_case("overwrite_credentials");
    let batch_group = options
        .group_tag
        .as_deref()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    let mut next_order = store
        .accounts
        .iter()
        .map(|a| a.sort_order)
        .max()
        .unwrap_or(-1)
        + 1;
    let now = Utc::now();

    let mut imported_count = 0usize;
    let mut overwritten_count = 0usize;
    let mut skipped_count = 0usize;

    for cand in parsed.candidates {
        let norm_user = cand.username.trim().to_ascii_lowercase();
        let resolved_group = batch_group.clone().or(cand.group_tag.clone());
        let resolved_pw = cand.password.clone().filter(|p| !p.is_empty());
        let resolved_has_pw = resolved_pw.is_some();

        if let Some(existing) = store.accounts.iter_mut().find(|a| {
            a.launcher == cand.launcher && a.username.trim().to_ascii_lowercase() == norm_user
        }) {
            if overwrite {
                if resolved_pw.is_some() {
                    existing.password = resolved_pw;
                    existing.has_password = true;
                }
                if cand.alias.is_some() {
                    existing.alias = cand.alias;
                }
                if resolved_group.is_some() {
                    existing.group_tag = resolved_group;
                }
                if let Some(totp) = cand.totp_secret.filter(|t| !t.is_empty()) {
                    existing.totp_secret = Some(totp);
                    if let Some(is_s) = cand.totp_is_steam {
                        existing.totp_is_steam = is_s;
                    }
                }
                if let Some(notes) = cand.notes {
                    existing.notes = Some(notes);
                }
                if options.safe_offline_lock.unwrap_or(false) {
                    existing.launch_options.safe_offline_lock = true;
                    existing.launch_options.offline_mode = true;
                } else if options.offline_mode || cand.offline_mode.unwrap_or(false) {
                    existing.launch_options.offline_mode = true;
                }
                if options.silent {
                    existing.launch_options.silent = true;
                }
                overwritten_count += 1;
            } else {
                skipped_count += 1;
            }
            continue;
        }

        let mut launch_opts = LaunchOptions::default();
        let lock_offline = options.safe_offline_lock.unwrap_or(false);
        launch_opts.safe_offline_lock = lock_offline;
        launch_opts.offline_mode =
            lock_offline || options.offline_mode || cand.offline_mode.unwrap_or(false);
        launch_opts.silent = options.silent;

        let display_name = cand
            .display_name
            .unwrap_or_else(|| cand.username.clone());
        let session_ready = cand.verified.unwrap_or(options.mark_session_ready);

        store.accounts.push(AccountRecord {
            id: Uuid::new_v4().to_string(),
            launcher: cand.launcher,
            username: cand.username,
            display_name,
            alias: cand.alias,
            external_id: None,
            is_active: false,
            is_favorite: false,
            sort_order: next_order,
            online_state: None,
            vac_banned: false,
            trade_banned: false,
            pinned_game_ids: cand.games,
            detected_game_ids: Vec::new(),
            game_playtimes: HashMap::new(),
            avatar_path: None,
            avatar_data_url: None,
            region: None,
            totp_secret: cand.totp_secret,
            totp_is_steam: cand
                .totp_is_steam
                .unwrap_or(cand.launcher == LauncherId::Steam),
            password: resolved_pw,
            has_password: resolved_has_pw,
            session_ready,
            group_tag: resolved_group,
            notes: cand.notes,
            health_status: None, custom_tags: Vec::new(), switch_count: 0,
            launch_options: launch_opts,
            snapshot_dir: None,
            last_switched_at: None,
            created_at: now,
        });
        next_order += 1;
        imported_count += 1;
    }

    state.save_store(&store)?;
    emit_accounts_changed(&app);
    log_info(
        "importer",
        format!(
            "Bulk import ({}): {} added, {} updated, {} skipped",
            parsed.detected_format, imported_count, overwritten_count, skipped_count
        ),
    );

    Ok(ImportCommitResult {
        detected_format: parsed.detected_format,
        imported_count,
        overwritten_count,
        skipped_count,
        error_count: parsed.errors.len(),
    })
}

#[tauri::command]
pub fn get_account_password(
    state: State<'_, AppCacheState>,
    account_id: String,
) -> Result<String, String> {
    let store = state.get_store()?;
    let acc = store
        .accounts
        .iter()
        .find(|a| a.id == account_id)
        .ok_or_else(|| "Account not found".to_string())?;
    acc.password
        .clone()
        .filter(|p| !p.is_empty())
        .ok_or_else(|| "No password stored in vault for this account".to_string())
}

#[tauri::command]
pub async fn complete_first_time_steam_login(
    app: AppHandle,
    state: State<'_, AppCacheState>,
    account_id: String,
    alias: Option<String>,
    totp_secret: Option<String>,
    notes: Option<String>,
) -> Result<AccountRecord, String> {
    let mut store = state.get_store()?;
    let custom_path = store
        .settings
        .custom_launcher_paths
        .get(&LauncherId::Steam)
        .map(String::as_str);
    let steam_dir = steam::detect_steam_dir(custom_path)
        .ok_or_else(|| "Steam installation directory not found".to_string())?;

    let target_username = store
        .accounts
        .iter()
        .find(|a| a.id == account_id)
        .map(|a| a.username.clone())
        .ok_or_else(|| "Account not found".to_string())?;

    let users = steam::read_login_users(&steam_dir).map_err(|e| e.to_string())?;
    let active_autologin = steam::get_active_autologin_user();

    let matched_entry = users
        .into_iter()
        .find(|u| u.account_name.eq_ignore_ascii_case(&target_username))
        .ok_or_else(|| {
            let active_hint = active_autologin
                .as_deref()
                .map(|a| format!(" (Steam currently reports AutoLoginUser='{}')", a))
                .unwrap_or_default();
            format!(
                "Steam has not saved a session for '{}' in loginusers.vdf yet{}. Sign in with 'Remember my password' checked first, then click Verify & save session.",
                target_username, active_hint
            )
        })?;

    let vault_dir = get_profile_snapshot_dir(LauncherId::Steam, &account_id).ok();
    if let Some(ref vd) = vault_dir {
        steam::backup_active_steam_connect_cache(vd);
    }

    for acc in store
        .accounts
        .iter_mut()
        .filter(|a| a.launcher == LauncherId::Steam)
    {
        acc.is_active = acc.id == account_id;
    }

    let updated = {
        let acc = store
            .accounts
            .iter_mut()
            .find(|a| a.id == account_id)
            .ok_or_else(|| "Account not found".to_string())?;
        acc.display_name = matched_entry.persona_name;
        acc.external_id = Some(matched_entry.steam_id64);
        if matched_entry.avatar_path.is_some() {
            acc.avatar_path = matched_entry.avatar_path;
            acc.avatar_data_url = None;
        }
        for gid in matched_entry.detected_game_ids {
            if !acc.detected_game_ids.contains(&gid) {
                acc.detected_game_ids.push(gid);
            }
        }
        for (gid, mins) in matched_entry.game_playtimes {
            acc.game_playtimes.entry(gid).or_insert(mins);
        }
        if let Some(a) = alias.filter(|s| !s.trim().is_empty()) {
            acc.alias = Some(a.trim().to_string());
        }
        if let Some(t) = totp_secret.filter(|s| !s.trim().is_empty()) {
            acc.totp_secret = Some(t.trim().to_string());
            acc.totp_is_steam = true;
        }
        if let Some(n) = notes.filter(|s| !s.trim().is_empty()) {
            acc.notes = Some(n.trim().to_string());
        }
        acc.session_ready = true;
        acc.is_active = true;
        if acc.snapshot_dir.is_none() {
            acc.snapshot_dir = vault_dir.map(|p| p.to_string_lossy().to_string());
        }
        acc.last_switched_at = Some(Utc::now());
        sanitize_for_frontend(acc.clone())
    };

    state.save_store(&store)?;
    state.invalidate_games(Some(LauncherId::Steam));
    emit_accounts_changed(&app);
    log_info(
        "steam",
        format!(
            "Verified first-time login & saved ConnectCache vault for {}",
            target_username
        ),
    );
    Ok(updated)
}

#[tauri::command]
pub async fn delete_accounts_by_group(
    app: AppHandle,
    state: State<'_, AppCacheState>,
    group_tag: String,
    only_pending: Option<bool>,
) -> Result<usize, String> {
    let target = group_tag.trim();
    if target.is_empty() {
        return Err("Group tag cannot be empty".to_string());
    }
    let pending_only = only_pending.unwrap_or(false);
    let mut store = state.get_store()?;
    let mut removed_count = 0usize;
    let mut keep = Vec::with_capacity(store.accounts.len());
    for acc in store.accounts.drain(..) {
        let same_group = acc
            .group_tag
            .as_deref()
            .map(|g| g.eq_ignore_ascii_case(target))
            .unwrap_or(false);
        let should_delete = same_group && (!pending_only || !acc.session_ready);
        if should_delete {
            if let Some(dir) = acc.snapshot_dir {
                let _ = fs::remove_dir_all(dir);
            }
            removed_count += 1;
        } else {
            keep.push(acc);
        }
    }
    store.accounts = keep;
    if removed_count > 0 {
        state.save_store(&store)?;
        state.invalidate_games(None);
        emit_accounts_changed(&app);
    }
    Ok(removed_count)
}

#[tauri::command]
pub async fn export_accounts_json(
    state: State<'_, AppCacheState>,
    output_path: String,
    include_passwords: Option<bool>,
) -> Result<ExportJsonResult, String> {
    let store = state.get_store()?;
    let include_pw = include_passwords.unwrap_or(false);
    let json = importer::export_store_to_import_json(&store.accounts, include_pw)
        .map_err(|e| e.to_string())?;
    fs::write(&output_path, json).map_err(|e| format!("Failed to write {output_path}: {e}"))?;
    Ok(ExportJsonResult {
        path: output_path,
        exported_count: store.accounts.len(),
        included_passwords: include_pw,
    })
}

#[tauri::command]
pub async fn list_storage_drives() -> Vec<DriveInfo> {
    tokio::task::spawn_blocking(drives::list_fixed_drives)
        .await
        .unwrap_or_default()
}

#[tauri::command]
pub async fn get_steam_game_details(
    state: State<'_, AppCacheState>,
    app_id: String,
) -> Result<SteamGameDetails, String> {
    let trimmed = app_id.trim().to_string();
    if let Some(cached) = state.get_game_details(&trimmed) {
        return Ok(cached);
    }
    let details = steam::fetch_steam_game_details(&trimmed)
        .await
        .map_err(|e| e.to_string())?;
    state.put_game_details(trimmed, details.clone());
    Ok(details)
}

#[tauri::command]
pub async fn install_steam_game(
    app: AppHandle,
    state: State<'_, AppCacheState>,
    account_id: String,
    app_id: String,
) -> Result<SwitchResult, String> {
    let clean_app = app_id.trim().to_string();
    if clean_app.is_empty() || !clean_app.chars().all(|c| c.is_ascii_digit()) {
        return Err("Invalid Steam AppID for installation".to_string());
    }

    let store = state.get_store()?;
    let acc = store
        .accounts
        .iter()
        .find(|a| a.id == account_id)
        .cloned()
        .ok_or_else(|| "Account not found".to_string())?;
    if acc.launcher != LauncherId::Steam {
        return Err("Remote install URL is currently supported for Steam accounts".to_string());
    }
    if acc.launch_options.safe_offline_lock {
        return Err("Safe Offline Lock is enabled on this account. Disable it from the account menu before downloading games online.".to_string());
    }

    let steam_running = steam::is_steam_running();
    let res = if acc.is_active && steam_running {
        SwitchResult {
            success: true,
            launcher: LauncherId::Steam,
            account_id: account_id.clone(),
            message: format!("Opening Steam install dialog for AppID {clean_app}"),
            launched_exe: false,
        }
    } else {
        let mut opts = acc.launch_options.clone();
        opts.launch_game_id = None;
        opts.offline_mode = false;
        let app_clone = app.clone();
        let acc_clone = account_id.clone();
        let sw = tokio::task::spawn_blocking(move || {
            let cache = app_clone.state::<AppCacheState>();
            perform_switch_core(Some(cache.inner()), &acc_clone, Some(opts), false)
        })
        .await
        .map_err(|e| e.to_string())??;
        emit_accounts_changed(&app);

        // Wait dynamically until steamwebhelper.exe finishes initializing (up to 10s)
        for _ in 0..25 {
            if process::is_any_process_running(&["steamwebhelper.exe"]) {
                break;
            }
            tokio::time::sleep(std::time::Duration::from_millis(400)).await;
        }
        tokio::time::sleep(std::time::Duration::from_millis(500)).await;
        sw
    };

    let url = format!("steam://install/{clean_app}");
    steam::open_steam_protocol_url(&url).map_err(|e| e.to_string())?;
    Ok(res)
}

#[tauri::command]
pub async fn uninstall_steam_game(app_id: String) -> Result<(), String> {
    let clean_app = app_id.trim();
    if clean_app.is_empty() || !clean_app.chars().all(|c| c.is_ascii_digit()) {
        return Err("Invalid Steam AppID".to_string());
    }
    let url = format!("steam://uninstall/{clean_app}");
    steam::open_steam_protocol_url(&url).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn open_folder_in_explorer(path: String) -> Result<(), String> {
    let p = PathBuf::from(path.trim());
    if !p.exists() {
        return Err(format!("Folder does not exist: {}", p.display()));
    }
    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("explorer")
            .arg(&p)
            .spawn()
            .map_err(|e| format!("Failed to open Explorer: {e}"))?;
    }
    #[cfg(not(target_os = "windows"))]
    {
        std::process::Command::new("xdg-open")
            .arg(&p)
            .spawn()
            .map_err(|e| format!("Failed to open folder: {e}"))?;
    }
    Ok(())
}

#[tauri::command]
pub async fn set_account_health_status(
    app: AppHandle,
    state: State<'_, AppCacheState>,
    account_id: String,
    health_status: Option<String>,
) -> Result<AccountRecord, String> {
    let mut store = state.get_store()?;
    let acc = store
        .accounts
        .iter_mut()
        .find(|a| a.id == account_id)
        .ok_or_else(|| "Account not found".to_string())?;
    acc.health_status = health_status
        .map(|s| s.trim().to_ascii_lowercase())
        .filter(|s| !s.is_empty());
    let updated = sanitize_for_frontend(acc.clone());
    state.save_store(&store)?;
    emit_accounts_changed(&app);
    Ok(updated)
}

#[tauri::command]
pub async fn set_vault_pin(
    app: AppHandle,
    state: State<'_, AppCacheState>,
    current_pin: Option<String>,
    new_pin: Option<String>,
) -> Result<bool, String> {
    let mut store = state.get_store()?;
    if let Some(ref existing_hash) = store.settings.vault_pin_hash {
        let cur = current_pin.unwrap_or_default();
        if !verify_vault_pin_hash(&cur, existing_hash) {
            return Err("Current vault PIN is incorrect".to_string());
        }
    }
    let clean_new = new_pin.map(|s| s.trim().to_string()).filter(|s| !s.is_empty());
    if let Some(pin_val) = clean_new {
        let hashed = hash_vault_pin(&pin_val).map_err(|e| e.to_string())?;
        store.settings.vault_pin_hash = Some(hashed);
        store.settings.has_vault_pin = true;
    } else {
        store.settings.vault_pin_hash = None;
        store.settings.has_vault_pin = false;
    }
    let enabled = store.settings.has_vault_pin;
    state.save_store(&store)?;
    emit_accounts_changed(&app);
    Ok(enabled)
}

#[tauri::command]
pub fn verify_vault_pin(
    state: State<'_, AppCacheState>,
    pin: String,
) -> Result<bool, String> {
    let store = state.get_store()?;
    let Some(ref existing_hash) = store.settings.vault_pin_hash else {
        return Ok(true);
    };
    Ok(verify_vault_pin_hash(&pin, existing_hash))
}

#[tauri::command]
pub async fn toggle_game_bookmark(
    app: AppHandle,
    state: State<'_, AppCacheState>,
    game_key: String,
) -> Result<Vec<String>, String> {
    let cleaned = game_key.trim().to_string();
    if cleaned.is_empty() {
        return Err("Game key cannot be empty".to_string());
    }
    let mut store = state.get_store()?;
    if let Some(pos) = store
        .settings
        .bookmarked_game_ids
        .iter()
        .position(|k| k == &cleaned)
    {
        store.settings.bookmarked_game_ids.remove(pos);
    } else {
        store.settings.bookmarked_game_ids.push(cleaned);
    }
    let updated = store.settings.bookmarked_game_ids.clone();
    state.save_store(&store)?;
    emit_accounts_changed(&app);
    Ok(updated)
}

#[tauri::command]
pub async fn toggle_account_safe_offline(
    app: AppHandle,
    state: State<'_, AppCacheState>,
    account_id: String,
) -> Result<AccountRecord, String> {
    let mut store = state.get_store()?;
    let acc = store
        .accounts
        .iter_mut()
        .find(|a| a.id == account_id)
        .ok_or_else(|| "Account not found".to_string())?;
    let next_lock = !acc.launch_options.safe_offline_lock;
    acc.launch_options.safe_offline_lock = next_lock;
    if next_lock {
        acc.launch_options.offline_mode = true;
    }
    let updated = sanitize_for_frontend(acc.clone());
    state.save_store(&store)?;
    emit_accounts_changed(&app);
    Ok(updated)
}

#[tauri::command]
pub fn quit_app(app: AppHandle) {
    app.exit(0);
}

#[cfg(test)]
mod tests {
    use super::*;

    fn dummy_acc(id: &str, fav: bool, order: i32) -> AccountRecord {
        AccountRecord {
            id: id.to_string(),
            launcher: LauncherId::Steam,
            username: id.to_string(),
            display_name: id.to_string(),
            alias: None,
            external_id: None,
            is_active: false,
            is_favorite: fav,
            sort_order: order,
            online_state: None,
            vac_banned: false,
            trade_banned: false,
            pinned_game_ids: Vec::new(),
            detected_game_ids: Vec::new(),
            game_playtimes: HashMap::new(),
            avatar_path: None,
            avatar_data_url: None,
            region: None,
            totp_secret: None,
            totp_is_steam: true,
            password: None,
            has_password: false,
            session_ready: true,
            group_tag: None,
            notes: None,
            health_status: None, custom_tags: Vec::new(), switch_count: 0,
            launch_options: LaunchOptions::default(),
            snapshot_dir: None,
            last_switched_at: None,
            created_at: Utc::now(),
        }
    }

    #[test]
    fn sorts_favorites_first_then_sort_order() {
        let mut list = vec![
            dummy_acc("b", false, 2),
            dummy_acc("fav", true, 99),
            dummy_acc("a", false, 0),
        ];
        sort_accounts_slice(&mut list);
        assert_eq!(list[0].id, "fav");
        assert_eq!(list[1].id, "a");
        assert_eq!(list[2].id, "b");
    }
}

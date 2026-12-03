pub mod auth_totp;
pub mod commands;
pub mod launchers;
pub mod shortcuts;
pub mod state;
pub mod storage;
pub mod tray;
pub mod types;
pub mod updater_check;

use tauri::Manager;
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};

/// Check CLI arguments for headless `--switch <account_id> [--game <game_id>]`.
/// Returns `true` if handled headlessly and the process should exit immediately.
pub fn try_handle_cli_args() -> bool {
    let args: Vec<String> = std::env::args().collect();
    let Some(switch_pos) = args.iter().position(|a| a == "--switch") else {
        return false;
    };
    let Some(account_id) = args.get(switch_pos + 1) else {
        return true;
    };
    let game_id = args
        .iter()
        .position(|a| a == "--game")
        .and_then(|p| args.get(p + 1))
        .cloned();

    let override_opts = game_id.map(|gid| types::LaunchOptions {
        silent: false,
        offline_mode: false,
        safe_offline_lock: false,
        launch_game_id: Some(gid),
        custom_args: None,
    });

    let _ = commands::perform_switch_core(None, account_id, override_opts, true);
    true
}

fn setup_spotlight_shortcut(app: &tauri::AppHandle) {
    let cache = app.state::<state::AppCacheState>();
    let hotkey = cache
        .get_store()
        .map(|s| s.settings.global_hotkey)
        .unwrap_or_else(|_| "Ctrl+Shift+G".to_string());

    if hotkey.trim().is_empty() {
        return;
    }

    if let Some(spot_win) = app.get_webview_window("spotlight") {
        let spot_clone = spot_win.clone();
        spot_win.on_window_event(move |event| {
            if let tauri::WindowEvent::Focused(false) = event {
                let _ = spot_clone.hide();
            }
        });
    }

    let _ = app
        .global_shortcut()
        .on_shortcut(hotkey.as_str(), move |app_handle, _shortcut, event| {
            if event.state == ShortcutState::Pressed {
                if let Some(spot) = app_handle.get_webview_window("spotlight") {
                    if spot.is_visible().unwrap_or(false) {
                        let _ = spot.hide();
                    } else {
                        let _ = spot.center();
                        let _ = spot.show();
                        let _ = spot.set_focus();
                    }
                }
            }
        });
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let start_minimized = std::env::args().any(|a| a == "--minimized");

    tauri::Builder::default()
        .manage(state::AppCacheState::new())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .setup(move |app| {
            // Sync Steam in background thread so window renders instantly with zero startup freeze!
            let handle = app.handle().clone();
            std::thread::spawn(move || {
                let cache = handle.state::<state::AppCacheState>();
                let _ = commands::sync_steam_accounts_internal(Some(cache.inner()));
            });

            tray::setup(app.handle())?;
            setup_spotlight_shortcut(app.handle());

            if start_minimized {
                if let Some(main_win) = app.get_webview_window("main") {
                    let _ = main_win.hide();
                }
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            if window.label() == "main" {
                if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                    let close_to_tray = window
                        .app_handle()
                        .state::<state::AppCacheState>()
                        .get_store()
                        .map(|s| s.settings.close_to_tray)
                        .unwrap_or(true);
                    if close_to_tray {
                        api.prevent_close();
                        let _ = window.hide();
                    } else {
                        window.app_handle().exit(0);
                    }
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            commands::get_launchers_status,
            commands::list_accounts,
            commands::toggle_favorite_account,
            commands::toggle_game_account_link,
            commands::reorder_accounts,
            commands::parse_mafile_file,
            commands::import_steam_mafiles,
            commands::sync_steam_accounts,
            commands::open_steam_login,
            commands::open_launcher_login,
            commands::add_steam_account_manual,
            commands::capture_launcher_account,
            commands::get_battlenet_saved_accounts,
            commands::update_account,
            commands::get_totp_code,
            commands::delete_account,
            commands::switch_account,
            commands::fetch_steam_web_owned_games,
            commands::refresh_steam_account_status,
            commands::check_for_updates,
            commands::sync_steam_game_config,
            commands::create_account_shortcut,
            commands::list_games_for_launcher,
            commands::list_all_games_hub,
            commands::kill_launcher,
            commands::get_settings,
            commands::save_settings,
            commands::get_diagnostics,
            commands::clear_diagnostics,
            commands::export_encrypted_backup,
            commands::import_encrypted_backup,
            commands::preview_bulk_import,
            commands::commit_bulk_import,
            commands::get_account_password,
            commands::complete_first_time_steam_login,
            commands::delete_accounts_by_group,
            commands::export_accounts_json,
            commands::list_storage_drives,
            commands::get_steam_game_details,
            commands::install_steam_game,
            commands::uninstall_steam_game,
            commands::open_folder_in_explorer,
            commands::set_account_health_status,
            commands::set_vault_pin,
            commands::verify_vault_pin,
            commands::toggle_game_bookmark,
            commands::toggle_account_safe_offline,
            commands::open_main_window,
            commands::hide_tray_window,
            commands::hide_spotlight_window,
            commands::quit_app,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Gamer Switcher");
}

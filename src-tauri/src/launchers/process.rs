//! Native Win32 Toolhelp32 process snapshot (<0.4ms, zero child processes),
//! Active Game Guard, graceful termination, and launcher spawning.

use anyhow::{Context, Result};
use std::collections::HashSet;
use std::path::Path;
use std::process::Command;
use std::thread;
use std::time::Duration;

use crate::storage::diagnostics::{log_info, log_warn};

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

const KNOWN_GAME_EXECUTABLES: &[&str] = &[
    "cs2.exe",
    "dota2.exe",
    "hl2.exe",
    "r5apex.exe",
    "valorant-win64-shipping.exe",
    "league of legends.exe",
    "fortniteclient-win64-shipping.exe",
    "rocketleague.exe",
    "overwatch.exe",
    "rainbowsix.exe",
    "rainbowsix_vulkan.exe",
    "fc26.exe",
    "fc25.exe",
    "fc24.exe",
    "gta5.exe",
    "playgtav.exe",
    "eldenring.exe",
    "cyberpunk2077.exe",
    "rdr2.exe",
    "bg3.exe",
    "helldivers2.exe",
    "rustclient.exe",
    "tslgame.exe",
    "cod.exe",
    "diablo iv.exe",
    "wow.exe",
];

/// Fast native Win32 process snapshot via `CreateToolhelp32Snapshot` (~0.3ms, zero `tasklist.exe` spawns).
pub fn snapshot_running_processes() -> HashSet<String> {
    let mut set = HashSet::new();
    #[cfg(target_os = "windows")]
    {
        use windows_sys::Win32::Foundation::{CloseHandle, INVALID_HANDLE_VALUE};
        use windows_sys::Win32::System::Diagnostics::ToolHelp::{
            CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W,
            TH32CS_SNAPPROCESS,
        };

        unsafe {
            let snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
            if snap == INVALID_HANDLE_VALUE || snap.is_null() {
                return set;
            }

            let mut entry: PROCESSENTRY32W = std::mem::zeroed();
            entry.dwSize = std::mem::size_of::<PROCESSENTRY32W>() as u32;

            if Process32FirstW(snap, &mut entry) != 0 {
                loop {
                    let len = entry
                        .szExeFile
                        .iter()
                        .position(|&c| c == 0)
                        .unwrap_or(entry.szExeFile.len());
                    if len > 0 {
                        let exe = String::from_utf16_lossy(&entry.szExeFile[..len])
                            .trim()
                            .to_lowercase();
                        if !exe.is_empty() {
                            set.insert(exe);
                        }
                    }
                    if Process32NextW(snap, &mut entry) == 0 {
                        break;
                    }
                }
            }
            CloseHandle(snap);
        }
    }
    set
}

pub fn is_any_process_running_in(snapshot: &HashSet<String>, process_names: &[&str]) -> bool {
    process_names
        .iter()
        .any(|name| snapshot.contains(&name.to_lowercase()))
}

/// Check if any process from `process_names` (e.g. "steam.exe") is currently running.
pub fn is_any_process_running(process_names: &[&str]) -> bool {
    let snap = snapshot_running_processes();
    is_any_process_running_in(&snap, process_names)
}

fn is_ignored_helper_exe(lower_name: &str) -> bool {
    const IGNORED_PREFIXES: &[&str] = &[
        "unins",
        "vc_redist",
        "vcredist",
        "dxsetup",
        "crash",
        "easyanticheat",
        "battleye",
        "unitycrash",
        "ue4prereq",
        "ueprereq",
        "redist",
        "setup",
        "update",
        "launcher",
        "steam",
        "eaanticheat",
        "cleanup",
        "touchup",
    ];
    IGNORED_PREFIXES.iter().any(|p| lower_name.starts_with(p))
}

fn collect_exes_in_dir(dir: &Path, depth: u8, out: &mut Vec<String>) {
    if depth > 2 || !dir.is_dir() {
        return;
    }
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() {
            if depth < 2 {
                collect_exes_in_dir(&path, depth + 1, out);
            }
            continue;
        }
        let fname = entry.file_name().to_string_lossy().to_lowercase();
        if fname.ends_with(".exe") && !is_ignored_helper_exe(&fname) {
            out.push(fname);
        }
    }
}

pub fn match_running_games_in_snapshot(
    snap: &HashSet<String>,
    installed_dirs: &[String],
) -> Vec<String> {
    let mut found = Vec::new();
    let mut seen = HashSet::new();

    for &exe in KNOWN_GAME_EXECUTABLES {
        if snap.contains(exe) && seen.insert(exe.to_string()) {
            found.push(exe.to_string());
        }
    }

    for dir_str in installed_dirs {
        let mut dir_exes = Vec::new();
        collect_exes_in_dir(Path::new(dir_str), 0, &mut dir_exes);
        for exe in dir_exes {
            if snap.contains(&exe) && seen.insert(exe.clone()) {
                found.push(exe);
            }
        }
    }

    found
}

/// Active Game Guard: detects running executables from known titles AND installed game directories.
pub fn detect_running_games_with_dirs(installed_dirs: &[String]) -> Vec<String> {
    let snap = snapshot_running_processes();
    match_running_games_in_snapshot(&snap, installed_dirs)
}

/// Active Game Guard: returns names of currently running game executables so we don't kill an active match.
pub fn detect_running_games() -> Vec<String> {
    detect_running_games_with_dirs(&[])
}

/// Gracefully close then force-kill matching processes if needed.
pub fn kill_processes(process_names: &[&str]) -> Result<()> {
    #[cfg(target_os = "windows")]
    {
        if !is_any_process_running(process_names) {
            return Ok(());
        }

        log_info(
            "process",
            format!("Closing processes: {}", process_names.join(", ")),
        );

        for name in process_names {
            let mut cmd = Command::new("taskkill");
            cmd.args(["/IM", name, "/T"]);
            cmd.creation_flags(CREATE_NO_WINDOW);
            let _ = cmd.output();
        }

        for _ in 0..8 {
            if !is_any_process_running(process_names) {
                return Ok(());
            }
            thread::sleep(Duration::from_millis(250));
        }

        log_warn(
            "process",
            format!(
                "Force-terminating lingering processes: {}",
                process_names.join(", ")
            ),
        );
        for name in process_names {
            let mut cmd = Command::new("taskkill");
            cmd.args(["/F", "/IM", name, "/T"]);
            cmd.creation_flags(CREATE_NO_WINDOW);
            let _ = cmd.output();
        }
        thread::sleep(Duration::from_millis(400));
        Ok(())
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = process_names;
        Ok(())
    }
}

/// Launch an executable detached with optional arguments.
pub fn spawn_launcher(exe_path: &Path, args: &[String]) -> Result<()> {
    if !exe_path.exists() {
        anyhow::bail!("Launcher executable not found: {}", exe_path.display());
    }
    log_info(
        "process",
        format!("Spawning {} {}", exe_path.display(), args.join(" ")),
    );
    let mut cmd = Command::new(exe_path);
    if !args.is_empty() {
        cmd.args(args);
    }
    if let Some(parent) = exe_path.parent() {
        cmd.current_dir(parent);
    }
    cmd.spawn()
        .with_context(|| format!("Failed to launch {}", exe_path.display()))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn win32_process_snapshot_returns_entries() {
        let snap = snapshot_running_processes();
        assert!(!snap.is_empty(), "Expected non-empty Win32 process snapshot");
    }

    #[test]
    fn dynamic_installed_exe_guard() {
        let tmp = std::env::temp_dir().join(format!(
            "gs_guard_test_{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        std::fs::create_dir_all(&tmp).unwrap();
        std::fs::write(tmp.join("MyCustomGame.exe"), b"").unwrap();
        std::fs::write(tmp.join("unins000.exe"), b"").unwrap();
        std::fs::write(tmp.join("UnityCrashHandler64.exe"), b"").unwrap();

        let mut snap = HashSet::new();
        snap.insert("mycustomgame.exe".to_string());
        snap.insert("unins000.exe".to_string());
        snap.insert("fc26.exe".to_string());

        let dirs = vec![tmp.to_string_lossy().to_string()];
        let matches = match_running_games_in_snapshot(&snap, &dirs);
        assert!(matches.contains(&"fc26.exe".to_string()));
        assert!(matches.contains(&"mycustomgame.exe".to_string()));
        assert!(!matches.contains(&"unins000.exe".to_string()));

        let _ = std::fs::remove_dir_all(&tmp);
    }
}

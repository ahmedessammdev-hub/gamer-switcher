//! Windows Desktop Shortcut (`.lnk`) generator and Run-on-Startup Registry helper.

use anyhow::{Context, Result};
use std::path::PathBuf;

use crate::storage::diagnostics::log_info;

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

/// Enable or disable launching Gamer Switcher minimized on Windows login.
pub fn set_launch_on_startup(enabled: bool) -> Result<()> {
    #[cfg(target_os = "windows")]
    {
        use winreg::enums::*;
        use winreg::RegKey;

        let hkcu = RegKey::predef(HKEY_CURRENT_USER);
        let (run_key, _) = hkcu
            .create_subkey(r"Software\Microsoft\Windows\CurrentVersion\Run")
            .context("Failed to open Windows Run registry key")?;

        if enabled {
            let exe = std::env::current_exe().context("Could not determine current exe path")?;
            let val = format!("\"{}\" --minimized", exe.display());
            run_key.set_value("GamerSwitcher", &val)?;
            log_info("startup", format!("Enabled launch on startup: {val}"));
        } else {
            let _ = run_key.delete_value("GamerSwitcher");
            log_info("startup", "Disabled launch on startup");
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = enabled;
    }
    Ok(())
}

fn sanitize_filename(name: &str) -> String {
    name.chars()
        .map(|c| match c {
            '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*' => '_',
            other => other,
        })
        .collect::<String>()
        .trim()
        .to_string()
}

/// Create a `.lnk` shortcut on the user's Desktop that invokes `gamer-switcher.exe --switch <id>`.
pub fn create_desktop_shortcut(
    account_id: &str,
    title: &str,
    game_id: Option<&str>,
) -> Result<PathBuf> {
    let desktop = dirs::desktop_dir().context("Could not locate Desktop directory")?;
    let safe_title = sanitize_filename(title);
    let lnk_path = desktop.join(format!("{safe_title}.lnk"));
    let exe = std::env::current_exe().context("Could not determine current exe path")?;

    let mut args = format!("--switch \"{}\"", account_id);
    if let Some(gid) = game_id.filter(|s| !s.trim().is_empty()) {
        args.push_str(&format!(" --game \"{}\"", gid.trim()));
    }

    #[cfg(target_os = "windows")]
    {
        let ps_script = format!(
            "$ws = New-Object -ComObject WScript.Shell; \
             $s = $ws.CreateShortcut('{lnk}'); \
             $s.TargetPath = '{exe}'; \
             $s.Arguments = '{args}'; \
             $s.IconLocation = '{exe},0'; \
             $s.Description = 'Switch account via Gamer Switcher'; \
             $s.Save()",
            lnk = lnk_path.display().to_string().replace('\'', "''"),
            exe = exe.display().to_string().replace('\'', "''"),
            args = args.replace('\'', "''"),
        );

        let mut cmd = std::process::Command::new("powershell");
        cmd.args(["-NoProfile", "-NonInteractive", "-Command", &ps_script]);
        cmd.creation_flags(CREATE_NO_WINDOW);
        let out = cmd.output().context("Failed to execute PowerShell for .lnk")?;
        if !out.status.success() {
            anyhow::bail!(
                "Shortcut creation failed: {}",
                String::from_utf8_lossy(&out.stderr)
            );
        }
    }

    log_info(
        "shortcut",
        format!("Created desktop shortcut {}", lnk_path.display()),
    );
    Ok(lnk_path)
}

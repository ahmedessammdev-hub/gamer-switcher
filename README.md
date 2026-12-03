<div align="center">

# Gamer Switcher

**Fast, encrypted desktop account switcher & unified game library hub for Windows.**

[![Tauri v2](https://img.shields.io/badge/Tauri-v2.10-FFC131?style=flat-square&logo=tauri&logoColor=111)](https://v2.tauri.app/)
[![Rust](https://img.shields.io/badge/Rust-2021-DEA584?style=flat-square&logo=rust&logoColor=111)](https://www.rust-lang.org/)
[![React 19](https://img.shields.io/badge/React-19.1-61DAFB?style=flat-square&logo=react&logoColor=111)](https://react.dev/)
[![Platform](https://img.shields.io/badge/Platform-Windows%20x64-0078D6?style=flat-square&logo=windows&logoColor=white)](https://github.com/ahmedessammdev-hub/gamer-switcher)
[![License: MIT](https://img.shields.io/badge/License-MIT-22C55E?style=flat-square)](./LICENSE)

Switch accounts across **Steam, Epic Games, Battle.net, Riot Client, Ubisoft Connect, and EA App** in one click, inspect Steam download & disk sizes before installing, manage 100+ imported accounts cleanly, and lock your credentials behind ChaCha20-Poly1305 & PBKDF2-SHA256.

<br />

![Gamer Switcher Overview Dashboard](docs/screenshots/overview.png)

</div>

---

## Visual Tour

| Unified Games Hub (`1,429+` Titles & Live Download Sizes) | Game Details Drawer & Disk Space Guard |
| :---: | :---: |
| ![Games Hub](docs/screenshots/games-hub.png) | ![Game Details Drawer](docs/screenshots/game-details.png) |

| Steam Account Roster (`Ready` vs `Pending login`) | Storage & Fixed Drives Manager (Native Win32) |
| :---: | :---: |
| ![Steam Accounts](docs/screenshots/steam-accounts.png) | ![Storage Manager](docs/screenshots/storage.png) |

---

## Core Features

### Multi-Launcher Instant Switching
* **6 Launchers Supported:** Steam, Epic Games, Battle.net, Riot Client, Ubisoft Connect, and EA App.
* **Zero-Re-Login Vault:** Preserves per-account Steam `ConnectCache` tokens (`%LOCALAPPDATA%\Steam\local.vdf`) and Registry `AutoLoginUser` entries alongside isolated session snapshots for non-Steam clients.
* **Safe Offline Lock:** Pin shared store accounts so they strictly enforce `WantsOfflineMode=1` + `-offline` and refuse accidental online launches.
* **Quick Actions:** Re-launch, silent tray start (`-silent`), `-applaunch` quick play, custom CLI arguments, desktop `.lnk` shortcuts, and per-game userdata config sync (`userdata/<id32>/<appId>`).

### Unified Games Hub & Steam Depot Sizing
* **Local `appinfo.vdf` v29 Parser:** Reads installed and owned Steam titles, artwork hashes, app types (filtering tools/DLC noise), **compressed download size (`↓ GB`)**, and **required disk space** directly from `<SteamDir>/appcache/appinfo.vdf` in `< 20ms` with zero API rate limits.
* **Game Details Drawer:** Loads on-demand Steam Store descriptions, genres, categories, review summaries, and compares required disk size against your largest free Win32 drive.
* **Direct `Switch & Install`:** Switches to the owning Ready account, waits dynamically for `steamwebhelper.exe`, and invokes `steam://install/<appId>`.
* **Download Queue & Bookmarks:** Bookmark un-installed games into a dedicated `Queue` view with live totals for compressed download GB, disk footprint, and available drive capacity.
* **Grid & Table Views:** Instant search, size filters (`< 10 GB`, `< 30 GB`, `< 60 GB`), sort options (`Installed first`, `Most played`, `Smallest size`, `Largest size`), account filter, and lazy pagination (`24`–`36` cards/page) built for `1,400+` game catalogs.

### Bulk Account Vault & First-Time OTP Workflow
* **Multi-Format Importer:** Auto-detects `gamer-switcher/import-v1` JSON, numbered TXT credential blocks, delimited lines (`user:pass:totp`, `user|pass`), and CSV files with dry-run duplicate preview (`skip` or `overwrite`) and batch group tags.
* **Ready vs. Pending Login Workflow:** Separates 1-click ready profiles from newly imported accounts awaiting their first OTP sign-in.
* **First-Time Sign-In Wizard:** Safely backs up your active Steam vault, opens a clean Steam sign-in window, gives 1-click **Copy username / Copy password** (auto-clearing clipboard in `30s`), links optional permanent 2FA / `.maFile`, and verifies `loginusers.vdf` to promote the account to **Ready**.
* **Account Health & Custom Tags:** Rate imported accounts (`Working`, `Wrong password`, `Needs OTP`, `Empty`, `Banned`), assign custom tags, filter rosters, or bulk-clean entire groups.

### Native Win32 Performance & Protection
* **Zero Child-Process Polling:** Uses Win32 `CreateToolhelp32Snapshot` (`< 0.4ms`) for running launcher checks and `GetLogicalDrives` / `GetDiskFreeSpaceExW` / `GetVolumeInformationW` for live storage monitoring.
* **Dynamic Active Game Guard:** Protects running games before killing a launcher by scanning known titles (`fc26.exe`, `cs2.exe`, `eldenring.exe`, …) and executables inside installed game folders.
* **In-Memory `AppCacheState`:** Decrypted accounts, launcher games, and store details are cached in RAM to eliminate redundant disk reads.

### Security, Privacy & Ergonomics
* **Encrypted at Rest:** Passwords and 2FA `totp_secret` values are encrypted on disk with **ChaCha20-Poly1305** using a local 256-bit vault key (`.vault.key`) and stripped from list IPC responses (`hasPassword` only).
* **Vault PIN Lock:** Optional startup/on-demand lock hashed with **PBKDF2-HMAC-SHA256 (`100,000` rounds)** + per-user random salt and constant-time comparison.
* **Encrypted Portable Backups (`.gsw`):** Gzip + PBKDF2-HMAC-SHA256 + ChaCha20-Poly1305 bundle including all accounts, secrets, and session snapshots, plus optional `import-v1` JSON export.
* **Global Spotlight (`Ctrl+Shift+G`), System Tray & Bilingual RTL:** Switch accounts or launch/install games from anywhere via Spotlight, filter Ready accounts from the Tray popup, collapse the sidebar (`72px`), and switch seamlessly between **English (LTR)** and **العربية (RTL)**.

---

## Architecture Overview

```text
gamer-switcher/
├── src/                         # React 19 + TypeScript + Tailwind v4 + Hallmark Ribbon UI
│   ├── components/              # OverviewView, GamesHub, GameDetailsDrawer, StorageView,
│   │                            # AccountCard, BulkImportModal, FirstTimeLoginModal, VaultLockScreen…
│   ├── lib/                     # Tauri IPC wrappers, asset:// media resolver, EN/AR i18n
│   ├── App.tsx                  # Main window shell, collapsible sidebar, live status polling
│   ├── TrayMenu.tsx             # Ready-only quick switcher popup for System Tray
│   └── Spotlight.tsx            # Global Ctrl+Shift+G account & game launcher overlay
└── src-tauri/src/               # Rust / Tauri v2 backend
    ├── launchers/
    │   ├── steam.rs             # loginusers.vdf, ConnectCache local.vdf, appinfo.vdf v29 depots & artwork
    │   ├── process.rs           # Win32 Toolhelp32 snapshots & dynamic Active Game Guard
    │   ├── snapshot.rs          # Epic, Battle.net, Riot, Ubisoft & EA profile snapshots
    │   └── vdf.rs               # Case-insensitive Valve KeyValues parser/serializer
    ├── storage/
    │   ├── mod.rs               # ChaCha20-Poly1305 local store + PBKDF2-SHA256 Vault PIN
    │   ├── importer.rs          # Multi-format parser (import-v1 JSON / TXT / CSV) & exporter
    │   ├── drives.rs            # Native Win32 fixed drive & free-space enumerator
    │   ├── backup.rs            # Encrypted .gsw archive export/import
    │   └── diagnostics.rs       # Bounded in-memory event & error log
    ├── commands/mod.rs          # Async Tauri IPC commands & cache invalidation
    ├── state.rs                 # AppCacheState (RwLock store, games TTL, store details cache)
    └── auth_totp.rs             # RFC 6238 & 5-character Steam Guard TOTP generator + .maFile parser
```

---

## `gamer-switcher/import-v1` JSON Schema

The Bulk Importer natively consumes (and Settings can export) the portable `import-v1` schema:

```json
{
  "$schema": "gamer-switcher/import-v1",
  "version": 1,
  "defaults": {
    "launcher": "steam",
    "offlineMode": false,
    "silent": false
  },
  "accounts": [
    {
      "index": 1,
      "launcher": "steam",
      "username": "account_login",
      "password": "optional_plaintext_encrypted_on_import",
      "displayName": "Main Store Profile",
      "alias": "Story Pack",
      "groupTag": "Store Pack 115",
      "totpSecret": null,
      "totpIsSteam": true,
      "offlineMode": false,
      "verified": false
    }
  ]
}
```

---

## Development & Build

### Prerequisites
* **Node.js** 20+ & **pnpm** 10+
* **Rust** toolchain (`cargo` / `rustc`, tested with `x86_64-pc-windows-gnu` or MSVC)
* **Microsoft Edge WebView2** (included on Windows 10/11)

### Commands

```powershell
# Install frontend dependencies
pnpm install

# Run full desktop app in dev mode (hot-reload)
pnpm tauri dev

# Run Rust unit test suite (23 tests)
cd src-tauri; cargo test --lib; cd ..

# Build TypeScript + Vite bundle
pnpm build

# Build optimized Windows release binary & .msi installer
pnpm tauri build --bundles msi
```

> **Windows Note:** If building on GNU MinGW targets inside a Windows user folder containing spaces, `src-tauri/.cargo/config.toml` routes build artifacts cleanly outside the space-containing directory so `windres.exe` preprocesses Windows resources without errors. Always run `cargo` commands from `src-tauri/`.

---

## Security Disclaimer

This tool stores local session tokens, TOTP secrets, and encrypted account credentials strictly on your local machine under `%USERPROFILE%\.gamer-switcher\`. No telemetry or credential data is ever transmitted externally; outbound HTTP calls are limited to official Steam Community / Steam Store endpoints for public profile status, owned libraries, and store descriptions/reviews.

## License

Released under the [MIT License](./LICENSE).

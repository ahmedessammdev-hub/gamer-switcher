use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum LauncherId {
    Steam,
    Epic,
    BattleNet,
    Riot,
    Ubisoft,
    Ea,
}

impl LauncherId {
    pub fn display_name(&self) -> &'static str {
        match self {
            LauncherId::Steam => "Steam",
            LauncherId::Epic => "Epic Games",
            LauncherId::BattleNet => "Battle.net",
            LauncherId::Riot => "Riot Client",
            LauncherId::Ubisoft => "Ubisoft Connect",
            LauncherId::Ea => "EA App",
        }
    }

    pub fn dir_name(&self) -> &'static str {
        match self {
            LauncherId::Steam => "steam",
            LauncherId::Epic => "epic",
            LauncherId::BattleNet => "battlenet",
            LauncherId::Riot => "riot",
            LauncherId::Ubisoft => "ubisoft",
            LauncherId::Ea => "ea",
        }
    }

    pub fn all() -> &'static [LauncherId] {
        &[
            LauncherId::Steam,
            LauncherId::Epic,
            LauncherId::BattleNet,
            LauncherId::Riot,
            LauncherId::Ubisoft,
            LauncherId::Ea,
        ]
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GameInfo {
    pub id: String,
    pub name: String,
    pub launcher: LauncherId,
    pub installed: bool,
    #[serde(default)]
    pub owned: bool,
    pub install_dir: Option<String>,
    pub size_bytes: Option<u64>,
    #[serde(default)]
    pub download_bytes: Option<u64>,
    #[serde(default)]
    pub disk_bytes: Option<u64>,
    pub last_played: Option<i64>,
    #[serde(default)]
    pub playtime_minutes: Option<u64>,
    #[serde(default)]
    pub header_url: Option<String>,
    #[serde(default)]
    pub logo_url: Option<String>,
    #[serde(default)]
    pub icon_url: Option<String>,
    #[serde(default)]
    pub icon_data_url: Option<String>,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LaunchOptions {
    pub silent: bool,
    pub offline_mode: bool,
    #[serde(default)]
    pub safe_offline_lock: bool,
    pub launch_game_id: Option<String>,
    pub custom_args: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AccountRecord {
    pub id: String,
    pub launcher: LauncherId,
    pub username: String,
    pub display_name: String,
    pub alias: Option<String>,
    pub external_id: Option<String>,
    pub is_active: bool,
    #[serde(default)]
    pub is_favorite: bool,
    #[serde(default)]
    pub sort_order: i32,
    #[serde(default)]
    pub online_state: Option<String>,
    #[serde(default)]
    pub vac_banned: bool,
    #[serde(default)]
    pub trade_banned: bool,
    #[serde(default)]
    pub pinned_game_ids: Vec<String>,
    #[serde(default)]
    pub detected_game_ids: Vec<String>,
    /// Map of game ID -> playtime in minutes (persisted from Web API / XML / localconfig)
    #[serde(default)]
    pub game_playtimes: HashMap<String, u64>,
    #[serde(default)]
    pub avatar_path: Option<String>,
    #[serde(default)]
    pub avatar_data_url: Option<String>,
    #[serde(default)]
    pub region: Option<String>,
    #[serde(default)]
    pub totp_secret: Option<String>,
    #[serde(default)]
    pub totp_is_steam: bool,
    #[serde(default)]
    pub password: Option<String>,
    #[serde(default)]
    pub has_password: bool,
    #[serde(default = "default_true")]
    pub session_ready: bool,
    #[serde(default)]
    pub group_tag: Option<String>,
    #[serde(default)]
    pub notes: Option<String>,
    #[serde(default)]
    pub health_status: Option<String>,
    #[serde(default)]
    pub custom_tags: Vec<String>,
    #[serde(default)]
    pub switch_count: u32,
    pub launch_options: LaunchOptions,
    pub snapshot_dir: Option<String>,
    pub last_switched_at: Option<DateTime<Utc>>,
    pub created_at: DateTime<Utc>,
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LauncherInfo {
    pub id: LauncherId,
    pub name: String,
    pub installed: bool,
    pub running: bool,
    pub executable_path: Option<String>,
    pub active_username: Option<String>,
    pub account_count: usize,
    pub installed_games_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SwitchResult {
    pub success: bool,
    pub launcher: LauncherId,
    pub account_id: String,
    pub message: String,
    pub launched_exe: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TotpCodeResult {
    pub code: String,
    pub remaining_seconds: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MaFileImportSummary {
    pub imported_count: usize,
    pub matched_existing: usize,
    pub created_new: usize,
    pub shared_secret: Option<String>,
    pub account_name: Option<String>,
    pub steam_id64: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateCheckResult {
    pub current_version: String,
    pub latest_version: Option<String>,
    pub update_available: bool,
    pub release_url: Option<String>,
    pub release_notes: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiagnosticEntry {
    pub timestamp: DateTime<Utc>,
    pub level: String,
    pub source: String,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    pub close_to_tray: bool,
    pub auto_relaunch_after_switch: bool,
    #[serde(default)]
    pub privacy_mode: bool,
    #[serde(default)]
    pub compact_view: bool,
    #[serde(default = "default_theme")]
    pub theme: String,
    #[serde(default)]
    pub steam_api_key: Option<String>,
    #[serde(default)]
    pub launch_on_startup: bool,
    #[serde(default = "default_hotkey")]
    pub global_hotkey: String,
    #[serde(default = "default_repo")]
    pub github_repo: String,
    #[serde(default)]
    pub custom_launcher_paths: HashMap<LauncherId, String>,
    #[serde(default = "default_language")]
    pub language: String,
    #[serde(default)]
    pub bookmarked_game_ids: Vec<String>,
    #[serde(default)]
    pub vault_pin_hash: Option<String>,
    #[serde(default)]
    pub has_vault_pin: bool,
}

fn default_theme() -> String {
    "dark".to_string()
}

fn default_hotkey() -> String {
    "Ctrl+Shift+G".to_string()
}

fn default_repo() -> String {
    "ahmedessam/gamer-switcher".to_string()
}

fn default_language() -> String {
    "en".to_string()
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            close_to_tray: true,
            auto_relaunch_after_switch: true,
            privacy_mode: false,
            compact_view: false,
            theme: default_theme(),
            steam_api_key: None,
            launch_on_startup: false,
            global_hotkey: default_hotkey(),
            github_repo: default_repo(),
            custom_launcher_paths: HashMap::new(),
            language: default_language(),
            bookmarked_game_ids: Vec::new(),
            vault_pin_hash: None,
            has_vault_pin: false,
        }
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AccountsStore {
    pub accounts: Vec<AccountRecord>,
    pub settings: AppSettings,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportedAccountCandidate {
    pub index: usize,
    pub launcher: LauncherId,
    pub username: String,
    pub password: Option<String>,
    pub display_name: Option<String>,
    pub alias: Option<String>,
    pub group_tag: Option<String>,
    #[serde(default)]
    pub games: Vec<String>,
    pub totp_secret: Option<String>,
    #[serde(default)]
    pub totp_is_steam: Option<bool>,
    #[serde(default)]
    pub offline_mode: Option<bool>,
    pub notes: Option<String>,
    #[serde(default)]
    pub verified: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportPreviewRow {
    pub index: usize,
    pub launcher: LauncherId,
    pub username: String,
    pub display_name: String,
    pub has_password: bool,
    pub has_totp: bool,
    pub group_tag: Option<String>,
    pub notes: Option<String>,
    pub is_duplicate: bool,
    pub duplicate_in_file: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportPreviewError {
    pub line: usize,
    pub reason: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportPreviewResult {
    pub detected_format: String,
    pub total_found: usize,
    pub new_count: usize,
    pub duplicate_count: usize,
    pub launcher_counts: HashMap<String, usize>,
    pub sample_rows: Vec<ImportPreviewRow>,
    pub errors: Vec<ImportPreviewError>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportCommitOptions {
    pub duplicate_strategy: String,
    pub group_tag: Option<String>,
    pub offline_mode: bool,
    #[serde(default)]
    pub safe_offline_lock: Option<bool>,
    pub silent: bool,
    pub default_launcher: Option<LauncherId>,
    pub mark_session_ready: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportCommitResult {
    pub detected_format: String,
    pub imported_count: usize,
    pub overwritten_count: usize,
    pub skipped_count: usize,
    pub error_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportJsonResult {
    pub path: String,
    pub exported_count: usize,
    pub included_passwords: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DriveInfo {
    pub letter: String,
    pub mount_path: String,
    pub label: Option<String>,
    pub total_bytes: u64,
    pub free_bytes: u64,
    pub used_bytes: u64,
    pub used_percent: f32,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SteamGameDetails {
    pub app_id: String,
    pub name: String,
    pub short_description: Option<String>,
    pub genres: Vec<String>,
    pub categories: Vec<String>,
    pub release_date: Option<String>,
    pub review_summary: Option<String>,
    pub review_percent: Option<u8>,
    pub total_reviews: Option<u64>,
    pub storage_requirement: Option<String>,
    pub header_image: Option<String>,
    pub is_free: bool,
}

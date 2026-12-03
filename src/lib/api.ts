import { invoke } from "@tauri-apps/api/core";
import type {
  AccountHealthStatus,
  AccountRecord,
  AppSettings,
  DiagnosticEntry,
  DriveInfo,
  ExportJsonResult,
  GameInfo,
  ImportCommitOptions,
  ImportCommitResult,
  ImportPreviewResult,
  LaunchOptions,
  LauncherId,
  LauncherInfo,
  MaFileImportSummary,
  SteamGameDetails,
  SwitchResult,
  TotpCodeResult,
  UpdateCheckResult,
} from "../types";

export const api = {
  getLaunchersStatus: () => invoke<LauncherInfo[]>("get_launchers_status"),

  listAccounts: (launcher?: LauncherId) =>
    invoke<AccountRecord[]>("list_accounts", { launcher: launcher ?? null }),

  toggleFavoriteAccount: (accountId: string) =>
    invoke<AccountRecord>("toggle_favorite_account", { accountId }),

  toggleGameAccountLink: (accountId: string, gameId: string) =>
    invoke<AccountRecord>("toggle_game_account_link", { accountId, gameId }),

  reorderAccounts: (orderedIds: string[]) =>
    invoke<void>("reorder_accounts", { orderedIds }),

  parseMafileFile: (filePath: string) =>
    invoke<MaFileImportSummary>("parse_mafile_file", { filePath }),

  importSteamMafiles: (filePaths: string[]) =>
    invoke<MaFileImportSummary>("import_steam_mafiles", { filePaths }),

  syncSteamAccounts: () => invoke<AccountRecord[]>("sync_steam_accounts"),

  openSteamLogin: () => invoke<void>("open_steam_login"),

  openLauncherLogin: (launcher: LauncherId) =>
    invoke<void>("open_launcher_login", { launcher }),

  addSteamAccountManual: (params: {
    username: string;
    displayName: string;
    alias?: string;
    password?: string;
    groupTag?: string;
  }) => invoke<AccountRecord>("add_steam_account_manual", params),

  captureLauncherAccount: (params: {
    launcher: LauncherId;
    username: string;
    displayName: string;
    alias?: string;
  }) => invoke<AccountRecord>("capture_launcher_account", params),

  getBattlenetSavedAccounts: () =>
    invoke<string[]>("get_battlenet_saved_accounts"),

  updateAccount: (params: {
    accountId: string;
    alias: string | null;
    pinnedGameIds: string[];
    launchOptions: LaunchOptions;
    totpSecret?: string | null;
    totpIsSteam?: boolean | null;
    healthStatus?: AccountHealthStatus | "" | null;
    customTags?: string[];
  }) =>
    invoke<AccountRecord>("update_account", {
      ...params,
      totpSecret: params.totpSecret ?? null,
      totpIsSteam: params.totpIsSteam ?? null,
      healthStatus: params.healthStatus ?? null,
      customTags: params.customTags ?? null,
    }),

  getTotpCode: (accountId: string) =>
    invoke<TotpCodeResult>("get_totp_code", { accountId }),

  deleteAccount: (accountId: string) =>
    invoke<void>("delete_account", { accountId }),

  switchAccount: (
    accountId: string,
    overrideOptions?: LaunchOptions,
    forceCloseGames?: boolean,
  ) =>
    invoke<SwitchResult>("switch_account", {
      accountId,
      overrideOptions: overrideOptions ?? null,
      forceCloseGames: forceCloseGames ?? false,
    }),

  fetchSteamWebOwnedGames: (accountId: string) =>
    invoke<GameInfo[]>("fetch_steam_web_owned_games", { accountId }),

  refreshSteamAccountStatus: (accountId: string) =>
    invoke<AccountRecord>("refresh_steam_account_status", { accountId }),

  checkForUpdates: (repoOverride?: string) =>
    invoke<UpdateCheckResult>("check_for_updates", {
      repoOverride: repoOverride ?? null,
    }),

  syncSteamGameConfig: (
    sourceAccountId: string,
    targetAccountId: string,
    appId: string,
  ) =>
    invoke<number>("sync_steam_game_config", {
      sourceAccountId,
      targetAccountId,
      appId,
    }),

  createAccountShortcut: (accountId: string, gameId?: string) =>
    invoke<string>("create_account_shortcut", {
      accountId,
      gameId: gameId ?? null,
    }),

  listGamesForLauncher: (launcher: LauncherId, accountId?: string) =>
    invoke<GameInfo[]>("list_games_for_launcher", {
      launcher,
      accountId: accountId ?? null,
    }),

  listAllGamesHub: (forceRefresh?: boolean) =>
    invoke<GameInfo[]>("list_all_games_hub", {
      forceRefresh: forceRefresh ?? false,
    }),

  killLauncher: (launcher: LauncherId) =>
    invoke<void>("kill_launcher", { launcher }),

  getSettings: () => invoke<AppSettings>("get_settings"),

  saveSettings: (settings: AppSettings) =>
    invoke<void>("save_settings", { settings }),

  getDiagnostics: () => invoke<DiagnosticEntry[]>("get_diagnostics"),

  clearDiagnostics: () => invoke<void>("clear_diagnostics"),

  exportEncryptedBackup: (filePath: string, password: string) =>
    invoke<number>("export_encrypted_backup", { filePath, password }),

  importEncryptedBackup: (filePath: string, password: string) =>
    invoke<number>("import_encrypted_backup", { filePath, password }),

  previewBulkImport: (params: {
    rawText?: string | null;
    filePath?: string | null;
    defaultLauncher?: LauncherId | null;
  }) =>
    invoke<ImportPreviewResult>("preview_bulk_import", {
      rawText: params.rawText ?? null,
      filePath: params.filePath ?? null,
      defaultLauncher: params.defaultLauncher ?? null,
    }),

  commitBulkImport: (params: {
    rawText?: string | null;
    filePath?: string | null;
    options: ImportCommitOptions;
  }) =>
    invoke<ImportCommitResult>("commit_bulk_import", {
      rawText: params.rawText ?? null,
      filePath: params.filePath ?? null,
      options: params.options,
    }),

  getAccountPassword: (accountId: string) =>
    invoke<string>("get_account_password", { accountId }),

  completeFirstTimeSteamLogin: (params: {
    accountId: string;
    alias?: string | null;
    totpSecret?: string | null;
    notes?: string | null;
  }) =>
    invoke<AccountRecord>("complete_first_time_steam_login", {
      accountId: params.accountId,
      alias: params.alias ?? null,
      totpSecret: params.totpSecret ?? null,
      notes: params.notes ?? null,
    }),

  deleteAccountsByGroup: (groupTag: string, onlyPending?: boolean) =>
    invoke<number>("delete_accounts_by_group", {
      groupTag,
      onlyPending: onlyPending ?? false,
    }),

  exportAccountsJson: (outputPath: string, includePasswords?: boolean) =>
    invoke<ExportJsonResult>("export_accounts_json", {
      outputPath,
      includePasswords: includePasswords ?? false,
    }),

  listStorageDrives: () => invoke<DriveInfo[]>("list_storage_drives"),

  getSteamGameDetails: (appId: string) =>
    invoke<SteamGameDetails>("get_steam_game_details", { appId }),

  installSteamGame: (accountId: string, appId: string) =>
    invoke<SwitchResult>("install_steam_game", { accountId, appId }),

  uninstallSteamGame: (appId: string) =>
    invoke<void>("uninstall_steam_game", { appId }),

  openFolderInExplorer: (path: string) =>
    invoke<void>("open_folder_in_explorer", { path }),

  setAccountHealthStatus: (
    accountId: string,
    healthStatus: AccountHealthStatus | null,
  ) =>
    invoke<AccountRecord>("set_account_health_status", {
      accountId,
      healthStatus: healthStatus ?? "",
    }),

  setVaultPin: (currentPin: string | null, newPin: string | null) =>
    invoke<boolean>("set_vault_pin", {
      currentPin: currentPin ?? null,
      newPin: newPin ?? null,
    }),

  verifyVaultPin: (pin: string) =>
    invoke<boolean>("verify_vault_pin", { pin }),

  toggleGameBookmark: (gameKey: string) =>
    invoke<string[]>("toggle_game_bookmark", { gameKey }),

  toggleAccountSafeOffline: (accountId: string) =>
    invoke<AccountRecord>("toggle_account_safe_offline", { accountId }),

  openMainWindow: () => invoke<void>("open_main_window"),
  hideTrayWindow: () => invoke<void>("hide_tray_window"),
  hideSpotlightWindow: () => invoke<void>("hide_spotlight_window"),
  quitApp: () => invoke<void>("quit_app"),
};

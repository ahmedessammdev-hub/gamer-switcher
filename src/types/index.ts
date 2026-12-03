export type LauncherId =
  | "steam"
  | "epic"
  | "battle_net"
  | "riot"
  | "ubisoft"
  | "ea";

export type AppTheme = "dark" | "midnight" | "light";

export interface GameInfo {
  id: string;
  name: string;
  launcher: LauncherId;
  installed: boolean;
  owned: boolean;
  installDir: string | null;
  sizeBytes: number | null;
  downloadBytes: number | null;
  diskBytes: number | null;
  lastPlayed: number | null;
  playtimeMinutes: number | null;
  headerUrl: string | null;
  logoUrl: string | null;
  iconUrl: string | null;
  iconDataUrl: string | null;
}

export interface LaunchOptions {
  silent: boolean;
  offlineMode: boolean;
  safeOfflineLock?: boolean;
  launchGameId: string | null;
  customArgs: string | null;
}

export type AccountHealthStatus =
  | "working"
  | "wrong_password"
  | "needs_otp"
  | "empty"
  | "banned";

export interface AccountRecord {
  id: string;
  launcher: LauncherId;
  username: string;
  displayName: string;
  alias: string | null;
  externalId: string | null;
  isActive: boolean;
  isFavorite: boolean;
  sortOrder: number;
  onlineState: string | null;
  vacBanned: boolean;
  tradeBanned: boolean;
  pinnedGameIds: string[];
  detectedGameIds: string[];
  gamePlaytimes: Record<string, number>;
  avatarPath: string | null;
  avatarDataUrl: string | null;
  region: string | null;
  totpSecret: string | null;
  totpIsSteam: boolean;
  hasPassword: boolean;
  sessionReady: boolean;
  groupTag: string | null;
  notes: string | null;
  healthStatus: AccountHealthStatus | null;
  customTags: string[];
  switchCount: number;
  launchOptions: LaunchOptions;
  snapshotDir: string | null;
  lastSwitchedAt: string | null;
  createdAt: string;
}

export interface ImportPreviewRow {
  index: number;
  launcher: LauncherId;
  username: string;
  displayName: string;
  hasPassword: boolean;
  hasTotp: boolean;
  groupTag: string | null;
  notes: string | null;
  isDuplicate: boolean;
  duplicateInFile: boolean;
}

export interface ImportPreviewError {
  line: number;
  reason: string;
}

export interface ImportPreviewResult {
  detectedFormat: string;
  totalFound: number;
  newCount: number;
  duplicateCount: number;
  launcherCounts: Record<string, number>;
  sampleRows: ImportPreviewRow[];
  errors: ImportPreviewError[];
}

export interface ImportCommitOptions {
  duplicateStrategy: "skip" | "overwrite";
  groupTag: string | null;
  offlineMode: boolean;
  safeOfflineLock?: boolean;
  silent: boolean;
  defaultLauncher: LauncherId | null;
  markSessionReady: boolean;
}

export interface ImportCommitResult {
  detectedFormat: string;
  importedCount: number;
  overwrittenCount: number;
  skippedCount: number;
  errorCount: number;
}

export interface ExportJsonResult {
  path: string;
  exportedCount: number;
  includedPasswords: boolean;
}

export interface DriveInfo {
  letter: string;
  mountPath: string;
  label: string | null;
  totalBytes: number;
  freeBytes: number;
  usedBytes: number;
  usedPercent: number;
}

export interface SteamGameDetails {
  appId: string;
  name: string;
  shortDescription: string | null;
  genres: string[];
  categories: string[];
  releaseDate: string | null;
  reviewSummary: string | null;
  reviewPercent: number | null;
  totalReviews: number | null;
  storageRequirement: string | null;
  headerImage: string | null;
  isFree: boolean;
}

export interface LauncherInfo {
  id: LauncherId;
  name: string;
  installed: boolean;
  running: boolean;
  executablePath: string | null;
  activeUsername: string | null;
  accountCount: number;
  installedGamesCount: number;
}

export interface SwitchResult {
  success: boolean;
  launcher: LauncherId;
  accountId: string;
  message: string;
  launchedExe: boolean;
}

export interface TotpCodeResult {
  code: string;
  remainingSeconds: number;
}

export interface MaFileImportSummary {
  importedCount: number;
  matchedExisting: number;
  createdNew: number;
  sharedSecret: string | null;
  accountName: string | null;
  steamId64: string | null;
}

export interface UpdateCheckResult {
  currentVersion: string;
  latestVersion: string | null;
  updateAvailable: boolean;
  releaseUrl: string | null;
  releaseNotes: string | null;
}

export interface DiagnosticEntry {
  timestamp: string;
  level: string;
  source: string;
  message: string;
}

export interface AppSettings {
  closeToTray: boolean;
  autoRelaunchAfterSwitch: boolean;
  privacyMode: boolean;
  compactView: boolean;
  theme: AppTheme;
  steamApiKey: string | null;
  launchOnStartup: boolean;
  globalHotkey: string;
  githubRepo: string;
  customLauncherPaths: Partial<Record<LauncherId, string>>;
  language?: "en" | "ar";
  bookmarkedGameIds?: string[];
  hasVaultPin?: boolean;
}

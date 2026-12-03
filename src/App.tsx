import { useCallback, useEffect, useMemo, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { openUrl } from "@tauri-apps/plugin-opener";
import {
  AlertTriangle,
  ArrowUpCircle,
  Eye,
  EyeOff,
  Gamepad2,
  HardDrive,
  Languages,
  LayoutDashboard,
  LayoutGrid,
  Library,
  List,
  Lock,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  PowerOff,
  RefreshCw,
  Search,
  Settings,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { AccountCard } from "./components/AccountCard";
import { AccountEditModal } from "./components/AccountEditModal";
import { AddSteamAccountModal } from "./components/AddSteamAccountModal";
import { BulkImportModal } from "./components/BulkImportModal";
import { CaptureAccountModal } from "./components/CaptureAccountModal";
import { ConfigSyncModal } from "./components/ConfigSyncModal";
import { FirstTimeLoginModal } from "./components/FirstTimeLoginModal";
import { GamesHub } from "./components/GamesHub";
import { LauncherIcon } from "./components/LauncherIcon";
import { OverviewView } from "./components/OverviewView";
import { SettingsModal } from "./components/SettingsModal";
import { StorageView } from "./components/StorageView";
import { VaultLockScreen } from "./components/VaultLockScreen";
import { api } from "./lib/api";
import { t, type AppLanguage } from "./lib/i18n";
import type {
  AccountHealthStatus,
  AccountRecord,
  AppSettings,
  DriveInfo,
  GameInfo,
  LaunchOptions,
  LauncherId,
  LauncherInfo,
  UpdateCheckResult,
} from "./types";

type SidebarView = "overview" | "games" | "storage" | "launcher";

export function App() {
  const [view, setView] = useState<SidebarView>("overview");
  const [launchers, setLaunchers] = useState<LauncherInfo[]>([]);
  const [selectedLauncher, setSelectedLauncher] = useState<LauncherId>("steam");
  const [allAccounts, setAllAccounts] = useState<AccountRecord[]>([]);
  const [allGames, setAllGames] = useState<GameInfo[]>([]);
  const [drives, setDrives] = useState<DriveInfo[]>([]);
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem("gs.sidebarCollapsed") === "1";
    } catch {
      return false;
    }
  });
  const [gamesAccountFilter, setGamesAccountFilter] = useState("all");
  const [gamesLoading, setGamesLoading] = useState(true);
  const [gamesError, setGamesError] = useState<string | null>(null);
  const [settings, setSettings] = useState<AppSettings>({
    closeToTray: true,
    autoRelaunchAfterSwitch: true,
    privacyMode: false,
    compactView: false,
    theme: "dark",
    steamApiKey: null,
    launchOnStartup: false,
    globalHotkey: "Ctrl+Shift+G",
    githubRepo: "ahmedessam/gamer-switcher",
    customLauncherPaths: {},
    language: "en",
    bookmarkedGameIds: [],
    hasVaultPin: false,
  });
  const [vaultUnlocked, setVaultUnlocked] = useState(false);

  const [search, setSearch] = useState("");
  const [statusTab, setStatusTab] = useState<"all" | "ready" | "pending">("all");
  const [selectedGroup, setSelectedGroup] = useState("all");
  const [healthFilter, setHealthFilter] = useState<"all" | AccountHealthStatus>(
    "all",
  );
  const [confirmDeleteGroup, setConfirmDeleteGroup] = useState(false);
  const [visibleLimit, setVisibleLimit] = useState(24);
  const [switchingId, setSwitchingId] = useState<string | null>(null);
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [editingAccount, setEditingAccount] = useState<AccountRecord | null>(
    null,
  );
  const [firstTimeAccount, setFirstTimeAccount] =
    useState<AccountRecord | null>(null);
  const [configSyncSource, setConfigSyncSource] =
    useState<AccountRecord | null>(null);
  const [showAddSteamModal, setShowAddSteamModal] = useState(false);
  const [showBulkImportModal, setShowBulkImportModal] = useState(false);
  const [showCaptureModal, setShowCaptureModal] = useState(false);
  const [showSettingsModal, setShowSettingsModal] = useState(false);
  const [updateBanner, setUpdateBanner] = useState<UpdateCheckResult | null>(
    null,
  );
  const [activeGameGuardPrompt, setActiveGameGuardPrompt] = useState<{
    account: AccountRecord;
    quickGameId?: string;
    runningGames: string;
  } | null>(null);
  const [toast, setToast] = useState<{
    type: "ok" | "err";
    text: string;
  } | null>(null);

  const notify = (type: "ok" | "err", text: string) => {
    setToast({ type, text });
    setTimeout(() => setToast(null), 4800);
  };

  const refreshAll = useCallback(async (forceGamesRefresh = false) => {
    try {
      setGamesError(null);
      const [statusList, accList, gameList, appSettings, driveList] =
        await Promise.all([
          api.getLaunchersStatus(),
          api.listAccounts(),
          api.listAllGamesHub(forceGamesRefresh),
          api.getSettings(),
          api.listStorageDrives(),
        ]);
      setLaunchers(statusList);
      setAllAccounts(accList);
      setAllGames(gameList);
      setSettings(appSettings);
      setDrives(driveList);
      const langCode: AppLanguage = appSettings.language === "ar" ? "ar" : "en";
      document.documentElement.setAttribute("data-theme", appSettings.theme);
      document.documentElement.dir = langCode === "ar" ? "rtl" : "ltr";
      document.documentElement.lang = langCode;
    } catch (err) {
      setGamesError(String(err));
      notify("err", String(err));
    } finally {
      setGamesLoading(false);
    }
  }, []);

  useEffect(() => {
    refreshAll(false);
  }, [refreshAll]);

  useEffect(() => {
    api
      .checkForUpdates()
      .then((res) => {
        if (res.updateAvailable) setUpdateBanner(res);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    const unlisten = listen("accounts-updated", () => {
      refreshAll(false);
    });
    return () => {
      unlisten.then((fn) => fn());
    };
  }, [refreshAll]);

  // Lightweight 6s Win32 Running status refresh only while window is visible
  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") {
        api
          .getLaunchersStatus()
          .then((statusList) => setLaunchers(statusList))
          .catch(() => {});
      }
    }, 6000);
    return () => clearInterval(timer);
  }, []);

  const activeLauncherInfo = useMemo(
    () => launchers.find((l) => l.id === selectedLauncher),
    [launchers, selectedLauncher],
  );

  const launcherAccounts = useMemo(
    () => allAccounts.filter((a) => a.launcher === selectedLauncher),
    [allAccounts, selectedLauncher],
  );

  const launcherGames = useMemo(
    () => allGames.filter((g) => g.launcher === selectedLauncher),
    [allGames, selectedLauncher],
  );

  const readyCount = useMemo(
    () => launcherAccounts.filter((a) => a.sessionReady).length,
    [launcherAccounts],
  );

  const pendingCount = useMemo(
    () => launcherAccounts.filter((a) => !a.sessionReady).length,
    [launcherAccounts],
  );

  const groupTags = useMemo(() => {
    const tags = new Set<string>();
    for (const acc of launcherAccounts) {
      if (acc.groupTag) tags.add(acc.groupTag);
    }
    return Array.from(tags).sort((a, b) => a.localeCompare(b));
  }, [launcherAccounts]);

  useEffect(() => {
    setVisibleLimit(24);
    setConfirmDeleteGroup(false);
  }, [selectedLauncher, statusTab, selectedGroup, healthFilter, search]);

  useEffect(() => {
    if (selectedGroup !== "all" && !groupTags.includes(selectedGroup)) {
      setSelectedGroup("all");
    }
  }, [groupTags, selectedGroup]);

  const filteredAccounts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return launcherAccounts.filter((acc) => {
      if (statusTab === "ready" && !acc.sessionReady) return false;
      if (statusTab === "pending" && acc.sessionReady) return false;
      if (selectedGroup !== "all" && acc.groupTag !== selectedGroup) {
        return false;
      }
      if (healthFilter !== "all" && acc.healthStatus !== healthFilter) {
        return false;
      }
      if (!q) return true;
      const matchUser =
        acc.displayName.toLowerCase().includes(q) ||
        acc.username.toLowerCase().includes(q) ||
        (acc.alias?.toLowerCase().includes(q) ?? false) ||
        (acc.groupTag?.toLowerCase().includes(q) ?? false) ||
        (acc.notes?.toLowerCase().includes(q) ?? false) ||
        acc.customTags.some((t) => t.toLowerCase().includes(q));
      const ownedSet = new Set([
        ...acc.pinnedGameIds,
        ...acc.detectedGameIds,
      ]);
      const matchGame = launcherGames.some(
        (g) => ownedSet.has(g.id) && g.name.toLowerCase().includes(q),
      );
      return matchUser || matchGame;
    });
  }, [
    launcherAccounts,
    launcherGames,
    search,
    statusTab,
    selectedGroup,
    healthFilter,
  ]);

  const pagedAccounts = useMemo(
    () => filteredAccounts.slice(0, visibleLimit),
    [filteredAccounts, visibleLimit],
  );

  const toggleSettingFlag = async (key: "privacyMode" | "compactView") => {
    const next = { ...settings, [key]: !settings[key] };
    setSettings(next);
    await api.saveSettings(next);
  };

  const handleToggleFavorite = async (account: AccountRecord) => {
    try {
      await api.toggleFavoriteAccount(account.id);
      await refreshAll(false);
    } catch (err) {
      notify("err", String(err));
    }
  };

  const handleDropOnCard = async (targetId: string) => {
    if (!draggedId || draggedId === targetId) return;
    const currentOrder = launcherAccounts.map((a) => a.id);
    const fromIdx = currentOrder.indexOf(draggedId);
    const toIdx = currentOrder.indexOf(targetId);
    if (fromIdx === -1 || toIdx === -1) return;

    const nextIds = [...currentOrder];
    const [moved] = nextIds.splice(fromIdx, 1);
    nextIds.splice(toIdx, 0, moved);
    setDraggedId(null);

    try {
      await api.reorderAccounts(nextIds);
      await refreshAll(false);
    } catch (err) {
      notify("err", String(err));
    }
  };

  const handleSyncSteam = async () => {
    setSyncing(true);
    try {
      const synced = await api.syncSteamAccounts();
      await refreshAll(true);
      notify("ok", `Synced ${synced.length} Steam account(s)`);
    } catch (err) {
      notify("err", String(err));
    } finally {
      setSyncing(false);
    }
  };

  const executeSwitch = async (
    account: AccountRecord,
    quickGameId?: string,
    forceCloseGames = false,
  ) => {
    setSwitchingId(account.id);
    try {
      const overrideOpts: LaunchOptions | undefined = quickGameId
        ? {
            ...account.launchOptions,
            launchGameId: quickGameId,
          }
        : undefined;
      const res = await api.switchAccount(
        account.id,
        overrideOpts,
        forceCloseGames,
      );
      await refreshAll(false);
      notify("ok", res.message);
    } catch (err) {
      const msg = String(err);
      if (msg.startsWith("ACTIVE_GAMES:")) {
        setActiveGameGuardPrompt({
          account,
          quickGameId,
          runningGames: msg.replace("ACTIVE_GAMES:", ""),
        });
      } else {
        notify("err", msg);
      }
    } finally {
      setSwitchingId(null);
    }
  };

  const handleDelete = async (account: AccountRecord) => {
    try {
      await api.deleteAccount(account.id);
      await refreshAll(false);
      notify("ok", `Removed ${account.displayName}`);
    } catch (err) {
      notify("err", String(err));
    }
  };

  const handleFetchWebLibrary = async (account: AccountRecord) => {
    try {
      const webGames = await api.fetchSteamWebOwnedGames(account.id);
      await refreshAll(true);
      setAllGames((prev) => {
        const map = new Map(prev.map((g) => [`${g.launcher}-${g.id}`, g]));
        for (const wg of webGames) {
          const k = `${wg.launcher}-${wg.id}`;
          const existing = map.get(k);
          if (existing) {
            map.set(k, {
              ...existing,
              owned: true,
              playtimeMinutes: wg.playtimeMinutes ?? existing.playtimeMinutes,
            });
          } else {
            map.set(k, wg);
          }
        }
        return Array.from(map.values());
      });
      notify(
        "ok",
        `Loaded ${webGames.length} owned Steam games for ${account.displayName}`,
      );
    } catch (err) {
      notify("err", String(err));
    }
  };

  const handleRefreshStatus = async (account: AccountRecord) => {
    try {
      const updated = await api.refreshSteamAccountStatus(account.id);
      await refreshAll(false);
      notify(
        "ok",
        `Updated status for ${updated.displayName}: ${updated.onlineState ?? "offline"}${updated.vacBanned ? " (VAC Banned)" : ""}`,
      );
    } catch (err) {
      notify("err", String(err));
    }
  };

  const handleKillLauncher = async () => {
    try {
      await api.killLauncher(selectedLauncher);
      await refreshAll(false);
      notify("ok", `Stopped ${activeLauncherInfo?.name ?? selectedLauncher}`);
    } catch (err) {
      notify("err", String(err));
    }
  };

  const handleInstallGame = async (account: AccountRecord, gameId: string) => {
    setSwitchingId(account.id);
    try {
      const res = await api.installSteamGame(account.id, gameId);
      await refreshAll(false);
      notify("ok", res.message);
    } catch (err) {
      notify("err", String(err));
    } finally {
      setSwitchingId(null);
    }
  };

  const handleSetHealthStatus = async (
    account: AccountRecord,
    status: AccountHealthStatus | null,
  ) => {
    try {
      await api.setAccountHealthStatus(account.id, status);
      await refreshAll(false);
      notify(
        "ok",
        status
          ? `Marked @${account.username} as ${status.replace("_", " ")}`
          : `Cleared health status for @${account.username}`,
      );
    } catch (err) {
      notify("err", String(err));
    }
  };

  const toggleSidebarCollapsed = () => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem("gs.sidebarCollapsed", next ? "1" : "0");
      } catch {
        // ignore storage errors
      }
      return next;
    });
  };

  const handleToggleSafeOffline = async (account: AccountRecord) => {
    try {
      const updated = await api.toggleAccountSafeOffline(account.id);
      await refreshAll(false);
      notify(
        "ok",
        updated.launchOptions.safeOfflineLock
          ? `Safe Offline Lock enabled for @${account.username}`
          : `Safe Offline Lock disabled for @${account.username}`,
      );
    } catch (err) {
      notify("err", String(err));
    }
  };

  const handleToggleBookmark = async (gameKey: string) => {
    try {
      const nextList = await api.toggleGameBookmark(gameKey);
      setSettings((prev) => ({ ...prev, bookmarkedGameIds: nextList }));
    } catch (err) {
      notify("err", String(err));
    }
  };

  const handleToggleLanguage = async () => {
    const nextLang: AppLanguage = settings.language === "ar" ? "en" : "ar";
    const nextSettings = { ...settings, language: nextLang };
    setSettings(nextSettings);
    document.documentElement.dir = nextLang === "ar" ? "rtl" : "ltr";
    document.documentElement.lang = nextLang;
    await api.saveSettings(nextSettings);
  };

  const lang: AppLanguage = settings.language === "ar" ? "ar" : "en";

  if (settings.hasVaultPin && !vaultUnlocked) {
    return (
      <VaultLockScreen
        lang={lang}
        onUnlocked={() => setVaultUnlocked(true)}
      />
    );
  }

  return (
    <div className="flex h-screen select-none bg-paper text-ink">
      {/* Sidebar */}
      <aside
        className={`flex shrink-0 flex-col border-r border-rule bg-paper-2 p-3 ${
          sidebarCollapsed ? "w-[72px]" : "w-64"
        }`}
      >
        <div className="mb-4 flex items-center justify-between gap-2 px-1 pt-1">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-accent-soft text-accent">
              <Gamepad2 className="h-5 w-5" />
            </div>
            {!sidebarCollapsed && (
              <div className="min-w-0">
                <h1 className="truncate font-display text-sm font-semibold text-ink">
                  Gamer Switcher
                </h1>
                <p className="text-xs text-muted">v0.7.0 Multi-Hub</p>
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={toggleSidebarCollapsed}
            title={sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar"}
            className="rounded-lg p-1.5 text-muted hover:bg-paper-3 hover:text-ink cursor-pointer"
          >
            {sidebarCollapsed ? (
              <PanelLeftOpen className="h-4 w-4" />
            ) : (
              <PanelLeftClose className="h-4 w-4" />
            )}
          </button>
        </div>

        {/* Primary Destinations: Overview, Games Hub, Storage */}
        <div className="mb-3 space-y-1">
          <button
            type="button"
            title="Overview"
            onClick={() => setView("overview")}
            className={`flex w-full items-center ${
              sidebarCollapsed ? "justify-center" : "justify-between"
            } rounded-xl border px-3 py-2 text-left text-sm transition-colors cursor-pointer ${
              view === "overview"
                ? "border-accent/50 bg-accent-soft text-accent"
                : "border-transparent text-ink-2 hover:bg-paper-3 hover:text-ink"
            }`}
          >
            <div className="flex items-center gap-2.5">
              <LayoutDashboard className="h-4 w-4 shrink-0" />
              {!sidebarCollapsed && (
                <span className="font-medium">{t(lang, "overview")}</span>
              )}
            </div>
          </button>

          <button
            type="button"
            title="Games hub"
            onClick={() => setView("games")}
            className={`flex w-full items-center ${
              sidebarCollapsed ? "justify-center" : "justify-between"
            } rounded-xl border px-3 py-2 text-left text-sm transition-colors cursor-pointer ${
              view === "games"
                ? "border-accent/50 bg-accent-soft text-accent"
                : "border-transparent text-ink-2 hover:bg-paper-3 hover:text-ink"
            }`}
          >
            <div className="flex items-center gap-2.5">
              <Library className="h-4 w-4 shrink-0" />
              {!sidebarCollapsed && (
                <span className="font-medium">{t(lang, "gamesHub")}</span>
              )}
            </div>
            {!sidebarCollapsed && (
              <span className="rounded-md bg-paper px-1.5 py-0.5 text-xs tabular-nums text-muted">
                {allGames.length}
              </span>
            )}
          </button>

          <button
            type="button"
            title="Storage & drives"
            onClick={() => setView("storage")}
            className={`flex w-full items-center ${
              sidebarCollapsed ? "justify-center" : "justify-between"
            } rounded-xl border px-3 py-2 text-left text-sm transition-colors cursor-pointer ${
              view === "storage"
                ? "border-accent/50 bg-accent-soft text-accent"
                : "border-transparent text-ink-2 hover:bg-paper-3 hover:text-ink"
            }`}
          >
            <div className="flex items-center gap-2.5">
              <HardDrive className="h-4 w-4 shrink-0" />
              {!sidebarCollapsed && (
                <span className="font-medium">{t(lang, "storage")}</span>
              )}
            </div>
            {!sidebarCollapsed && (
              <span className="rounded-md bg-paper px-1.5 py-0.5 text-xs tabular-nums text-muted">
                {drives.length}
              </span>
            )}
          </button>
        </div>

        {!sidebarCollapsed && (
          <div className="mb-1.5 border-t border-rule-2 px-2 pt-3 text-xs font-medium text-muted">
            Launchers
          </div>
        )}

        <nav className="flex-1 space-y-1 overflow-y-auto">
          {launchers.map((l) => {
            const selected = view === "launcher" && l.id === selectedLauncher;
            return (
              <button
                key={l.id}
                type="button"
                title={l.name}
                onClick={() => {
                  setSelectedLauncher(l.id);
                  setView("launcher");
                }}
                className={`flex w-full items-center ${
                  sidebarCollapsed ? "justify-center" : "justify-between"
                } rounded-xl border px-3 py-2 text-left text-sm transition-colors cursor-pointer ${
                  selected
                    ? "border-accent/50 bg-accent-soft text-accent"
                    : "border-transparent text-ink-2 hover:bg-paper-3 hover:text-ink"
                }`}
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <LauncherIcon
                    launcher={l.id}
                    className={`h-4 w-4 shrink-0 ${
                      l.running
                        ? "text-ok"
                        : l.installed
                          ? "text-ink-2"
                          : "text-muted opacity-50"
                    }`}
                  />
                  {!sidebarCollapsed && (
                    <span className="truncate font-medium">{l.name}</span>
                  )}
                </div>
                {!sidebarCollapsed && (
                  <span className="rounded-md bg-paper px-1.5 py-0.5 text-xs tabular-nums text-muted">
                    {l.accountCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="mt-3 space-y-2 border-t border-rule-2 pt-3">
          {!sidebarCollapsed && (
            <div className="flex items-center justify-between px-2 text-xs text-muted">
              <span>Spotlight</span>
              <kbd className="rounded border border-rule bg-paper px-1.5 py-0.5 font-mono text-xs text-ink-2">
                {settings.globalHotkey}
              </kbd>
            </div>
          )}
          <div className="flex items-center gap-1.5">
            {settings.hasVaultPin && (
              <button
                type="button"
                title={t(lang, "lockVault")}
                onClick={() => setVaultUnlocked(false)}
                className="flex flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-rule bg-paper px-2.5 py-2 text-xs font-medium text-ink-2 transition-colors hover:bg-paper-3 hover:text-ink cursor-pointer"
              >
                <Lock className="h-3.5 w-3.5 shrink-0 text-warn" />
                {!sidebarCollapsed && t(lang, "lockVault")}
              </button>
            )}
            <button
              type="button"
              title="Switch language (AR / EN)"
              onClick={handleToggleLanguage}
              className="flex items-center justify-center gap-1.5 whitespace-nowrap rounded-xl border border-rule bg-paper px-2.5 py-2 text-xs font-medium text-ink-2 transition-colors hover:bg-paper-3 hover:text-ink cursor-pointer"
            >
              <Languages className="h-3.5 w-3.5 shrink-0 text-accent" />
              {!sidebarCollapsed && t(lang, "languageLabel")}
            </button>
          </div>
          <button
            type="button"
            title={t(lang, "settingsBackup")}
            onClick={() => setShowSettingsModal(true)}
            className={`flex w-full items-center ${
              sidebarCollapsed ? "justify-center" : "gap-2"
            } whitespace-nowrap rounded-xl border border-rule bg-paper px-3 py-2.5 text-xs font-medium text-ink-2 transition-colors hover:bg-paper-3 hover:text-ink cursor-pointer`}
          >
            <Settings className="h-4 w-4 shrink-0 text-muted" />
            {!sidebarCollapsed && t(lang, "settingsBackup")}
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <main className="flex min-w-0 flex-1 flex-col overflow-hidden bg-paper">
        {updateBanner && (
          <div className="flex items-center justify-between border-b border-rule bg-accent-soft px-6 py-2 text-xs text-ink">
            <div className="flex items-center gap-2">
              <ArrowUpCircle className="h-4 w-4 text-accent" />
              <span>
                Gamer Switcher <strong>v{updateBanner.latestVersion}</strong> is
                available.
              </span>
            </div>
            <div className="flex items-center gap-3">
              {updateBanner.releaseUrl && (
                <button
                  type="button"
                  onClick={() => openUrl(updateBanner.releaseUrl!)}
                  className="font-semibold text-accent hover:underline cursor-pointer"
                >
                  Download release
                </button>
              )}
              <button
                type="button"
                onClick={() => setUpdateBanner(null)}
                className="text-muted hover:text-ink cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}

        {toast && (
          <div
            className={`mx-6 mt-4 rounded-xl border px-4 py-2.5 text-xs font-medium ${
              toast.type === "ok"
                ? "border-ok/40 bg-ok-soft text-ok"
                : "border-danger/40 bg-danger-soft text-danger"
            }`}
          >
            {toast.text}
          </div>
        )}

        {view === "overview" ? (
          <OverviewView
            accounts={allAccounts}
            games={allGames}
            drives={drives}
            switchingId={switchingId}
            privacyMode={settings.privacyMode}
            lang={lang}
            onSwitchAccount={(acc) => executeSwitch(acc, undefined, false)}
            onSyncSteam={handleSyncSteam}
            onNavigateView={(nextView, launcher) => {
              if (launcher) setSelectedLauncher(launcher);
              setView(nextView);
            }}
          />
        ) : view === "games" ? (
          <GamesHub
            games={allGames}
            accounts={allAccounts}
            drives={drives}
            bookmarkedGameIds={settings.bookmarkedGameIds ?? []}
            loading={gamesLoading}
            error={gamesError}
            switchingId={switchingId}
            privacyMode={settings.privacyMode}
            lang={lang}
            accountFilterId={gamesAccountFilter}
            onAccountFilterChange={setGamesAccountFilter}
            onRefresh={() => refreshAll(true)}
            onSyncSteam={handleSyncSteam}
            onSwitchAndPlay={(acc, gid) => executeSwitch(acc, gid, false)}
            onInstallGame={handleInstallGame}
            onToggleBookmark={handleToggleBookmark}
            onToggleGameLink={async (accId, gid) => {
              await api.toggleGameAccountLink(accId, gid);
              await refreshAll(false);
            }}
          />
        ) : view === "storage" ? (
          <StorageView
            drives={drives}
            games={allGames}
            onRefresh={() => refreshAll(true)}
            onNotify={notify}
          />
        ) : (
          <>
            <header className="flex flex-wrap items-center justify-between gap-3 border-b border-rule px-6 py-4">
              <div>
                <div className="flex items-center gap-2.5">
                  <LauncherIcon
                    launcher={selectedLauncher}
                    className="h-5 w-5 text-accent"
                  />
                  <h2 className="font-display text-lg font-medium text-ink">
                    {activeLauncherInfo?.name ?? selectedLauncher}
                  </h2>
                  {activeLauncherInfo?.running && (
                    <span className="rounded-full bg-ok-soft px-2 py-0.5 text-xs font-medium text-ok">
                      Running
                    </span>
                  )}
                  {!activeLauncherInfo?.installed && (
                    <span className="rounded-full bg-warn-soft px-2 py-0.5 text-xs font-medium text-warn">
                      Not detected
                    </span>
                  )}
                </div>
                <p className="mt-0.5 text-xs text-muted">
                  {activeLauncherInfo?.installedGamesCount
                    ? `${activeLauncherInfo.installedGamesCount} installed games detected`
                    : activeLauncherInfo?.executablePath ??
                      "No launcher executable found"}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted" />
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Search accounts or games…"
                    className="h-9 w-52 rounded-lg border border-rule bg-paper-2 pl-8 pr-3 text-xs text-ink placeholder:text-muted focus:border-accent focus:outline-none"
                  />
                </div>

                <button
                  type="button"
                  onClick={() => toggleSettingFlag("privacyMode")}
                  title={
                    settings.privacyMode
                      ? "Privacy mode on"
                      : "Enable privacy mode"
                  }
                  className={`rounded-lg border p-2 transition-colors cursor-pointer ${
                    settings.privacyMode
                      ? "border-warn/40 bg-warn-soft text-warn"
                      : "border-rule bg-paper-2 text-muted hover:text-ink"
                  }`}
                >
                  {settings.privacyMode ? (
                    <EyeOff className="h-4 w-4" />
                  ) : (
                    <Eye className="h-4 w-4" />
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => toggleSettingFlag("compactView")}
                  title={
                    settings.compactView ? "Grid view" : "Compact list view"
                  }
                  className="rounded-lg border border-rule bg-paper-2 p-2 text-muted transition-colors hover:text-ink cursor-pointer"
                >
                  {settings.compactView ? (
                    <LayoutGrid className="h-4 w-4" />
                  ) : (
                    <List className="h-4 w-4" />
                  )}
                </button>

                {activeLauncherInfo?.running && (
                  <button
                    type="button"
                    onClick={handleKillLauncher}
                    className="inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-lg border border-danger/40 bg-danger-soft px-3 text-xs font-medium text-danger hover:opacity-90 cursor-pointer"
                  >
                    <PowerOff className="h-3.5 w-3.5" />
                    Stop
                  </button>
                )}

                {selectedLauncher === "steam" && (
                  <button
                    type="button"
                    onClick={handleSyncSteam}
                    disabled={syncing}
                    className="inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-lg border border-rule bg-paper-2 px-3 text-xs font-medium text-ink-2 hover:bg-paper-3 disabled:opacity-50 cursor-pointer"
                  >
                    <RefreshCw
                      className={`h-3.5 w-3.5 ${syncing ? "motion-safe:animate-spin" : ""}`}
                    />
                    Sync
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => setShowBulkImportModal(true)}
                  className="inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-lg border border-rule bg-paper-2 px-3 text-xs font-medium text-ink-2 hover:bg-paper-3 hover:text-ink cursor-pointer"
                >
                  <Upload className="h-3.5 w-3.5" />
                  Import list
                </button>

                <button
                  type="button"
                  onClick={() =>
                    selectedLauncher === "steam"
                      ? setShowAddSteamModal(true)
                      : setShowCaptureModal(true)
                  }
                  className="inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-lg bg-accent px-3.5 text-xs font-semibold text-accent-ink hover:opacity-90 cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Add account
                </button>
              </div>
            </header>

            {launcherAccounts.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-rule-2 bg-paper-2/50 px-6 py-2.5">
                <div className="flex flex-wrap items-center gap-1.5">
                  {(
                    [
                      ["all", `All (${launcherAccounts.length})`],
                      ["ready", `Ready (${readyCount})`],
                      ["pending", `Pending login (${pendingCount})`],
                    ] as const
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setStatusTab(id)}
                      className={`whitespace-nowrap rounded-lg px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer ${
                        statusTab === id
                          ? "bg-accent-soft text-accent"
                          : "text-muted hover:bg-paper-3 hover:text-ink"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={healthFilter}
                    onChange={(e) =>
                      setHealthFilter(
                        e.target.value as "all" | AccountHealthStatus,
                      )
                    }
                    className="rounded-lg border border-rule bg-paper px-2.5 py-1 text-xs text-ink focus:border-accent focus:outline-none"
                  >
                    <option value="all">All health statuses</option>
                    <option value="working">Health: Working</option>
                    <option value="wrong_password">Health: Wrong password</option>
                    <option value="needs_otp">Health: Needs OTP</option>
                    <option value="empty">Health: Empty</option>
                    <option value="banned">Health: Banned</option>
                  </select>

                  {groupTags.length > 0 && (
                    <>
                      <select
                        value={selectedGroup}
                        onChange={(e) => setSelectedGroup(e.target.value)}
                        className="rounded-lg border border-rule bg-paper px-2.5 py-1 text-xs text-ink focus:border-accent focus:outline-none"
                      >
                        <option value="all">All groups</option>
                        {groupTags.map((tag) => (
                          <option key={tag} value={tag}>
                            Group: {tag}
                          </option>
                        ))}
                      </select>

                      {selectedGroup !== "all" && !confirmDeleteGroup && (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteGroup(true)}
                          className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg border border-danger/40 bg-danger-soft px-2.5 py-1 text-xs font-medium text-danger hover:opacity-90 cursor-pointer"
                        >
                          <Trash2 className="h-3 w-3" />
                          Delete group
                        </button>
                      )}

                      {selectedGroup !== "all" && confirmDeleteGroup && (
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                const removed =
                                  await api.deleteAccountsByGroup(
                                    selectedGroup,
                                    false,
                                  );
                                setConfirmDeleteGroup(false);
                                setSelectedGroup("all");
                                await refreshAll(false);
                                notify(
                                  "ok",
                                  `Removed ${removed} accounts in group "${selectedGroup}"`,
                                );
                              } catch (err) {
                                notify("err", String(err));
                              }
                            }}
                            className="whitespace-nowrap rounded-lg bg-danger px-2.5 py-1 text-xs font-semibold text-paper hover:opacity-90 cursor-pointer"
                          >
                            Confirm delete
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteGroup(false)}
                            className="rounded-lg px-2 py-1 text-xs text-muted hover:text-ink cursor-pointer"
                          >
                            Cancel
                          </button>
                        </div>
                      )}
                    </>
                  )}
                </div>
              </div>
            )}

            <div className="flex-1 overflow-y-auto p-6">
              {filteredAccounts.length === 0 ? (
                <div className="flex h-full flex-col items-center justify-center rounded-2xl border border-dashed border-rule p-8 text-center">
                  <Gamepad2 className="mb-3 h-10 w-10 text-muted" />
                  <h3 className="font-display text-sm font-medium text-ink">
                    {launcherAccounts.length > 0
                      ? "No accounts match the active filter"
                      : `No ${activeLauncherInfo?.name ?? selectedLauncher} accounts yet`}
                  </h3>
                  <p className="mt-1 max-w-sm text-xs text-muted">
                    {launcherAccounts.length > 0
                      ? "Try switching status tabs, clearing the group filter, or adjusting your search query."
                      : selectedLauncher === "steam"
                        ? "Add an account via Steam sign-in, click Import list (.json / .txt / .csv), or Sync from loginusers.vdf."
                        : `Click Add account to open a clean login or capture your active ${activeLauncherInfo?.name ?? selectedLauncher} session.`}
                  </p>
                </div>
              ) : (
                <>
                  <div
                    className={
                      settings.compactView
                        ? "space-y-2"
                        : "grid grid-cols-1 gap-4 lg:grid-cols-2"
                    }
                  >
                    {pagedAccounts.map((acc) => (
                      <AccountCard
                        key={acc.id}
                        account={acc}
                        games={launcherGames}
                        switchingId={switchingId}
                        privacyMode={settings.privacyMode}
                        compactView={settings.compactView}
                        onSwitch={(a, quickGameId) =>
                          executeSwitch(a, quickGameId, false)
                        }
                        onToggleFavorite={handleToggleFavorite}
                        onDragStartCard={setDraggedId}
                        onDropOnCard={handleDropOnCard}
                        onEdit={setEditingAccount}
                        onDelete={handleDelete}
                        onFirstTimeLogin={setFirstTimeAccount}
                        onPasswordCopied={() =>
                          notify("ok", "Password copied to clipboard")
                        }
                        onInspectAccountGames={(accountId) => {
                          setGamesAccountFilter(accountId);
                          setView("games");
                        }}
                        onSetHealthStatus={handleSetHealthStatus}
                        onToggleSafeOffline={handleToggleSafeOffline}
                        onSyncConfig={
                          selectedLauncher === "steam"
                            ? setConfigSyncSource
                            : undefined
                        }
                        onFetchWebLibrary={
                          selectedLauncher === "steam"
                            ? handleFetchWebLibrary
                            : undefined
                        }
                        onRefreshStatus={
                          selectedLauncher === "steam"
                            ? handleRefreshStatus
                            : undefined
                        }
                        onShortcutCreated={(path) =>
                          notify("ok", `Desktop shortcut created: ${path}`)
                        }
                      />
                    ))}
                  </div>

                  {filteredAccounts.length > visibleLimit && (
                    <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rule bg-paper-2 px-4 py-3 text-xs">
                      <span className="text-muted tabular-nums">
                        Showing {pagedAccounts.length} of{" "}
                        {filteredAccounts.length} accounts
                      </span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setVisibleLimit((v) => v + 24)}
                          className="whitespace-nowrap rounded-lg border border-rule bg-paper-3 px-3 py-1.5 font-medium text-ink hover:bg-rule cursor-pointer"
                        >
                          Load 24 more
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setVisibleLimit(filteredAccounts.length)
                          }
                          className="whitespace-nowrap rounded-lg bg-accent-soft px-3 py-1.5 font-medium text-accent hover:opacity-90 cursor-pointer"
                        >
                          Show all ({filteredAccounts.length})
                        </button>
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          </>
        )}
      </main>

      {activeGameGuardPrompt && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-paper/85 p-4">
          <div className="w-full max-w-md rounded-2xl border border-warn/40 bg-paper-2 p-5">
            <div className="flex items-center gap-3 text-warn">
              <AlertTriangle className="h-5 w-5 shrink-0" />
              <h3 className="font-display font-medium">Active game detected</h3>
            </div>
            <p className="mt-2.5 text-xs text-ink-2">
              The following game process is currently running:{" "}
              <strong className="text-warn">
                {activeGameGuardPrompt.runningGames}
              </strong>
              . Switching accounts now may close your running game session.
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setActiveGameGuardPrompt(null)}
                className="rounded-lg px-4 py-2 text-xs font-medium text-ink-2 hover:bg-paper-3 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  const { account, quickGameId } = activeGameGuardPrompt;
                  setActiveGameGuardPrompt(null);
                  executeSwitch(account, quickGameId, true);
                }}
                className="rounded-lg bg-warn px-4 py-2 text-xs font-semibold text-accent-ink hover:opacity-90 cursor-pointer"
              >
                Force switch
              </button>
            </div>
          </div>
        </div>
      )}

      {editingAccount && (
        <AccountEditModal
          account={editingAccount}
          games={allGames.filter((g) => g.launcher === editingAccount.launcher)}
          onClose={() => setEditingAccount(null)}
          onSave={async (params) => {
            await api.updateAccount(params);
            await refreshAll(false);
            notify("ok", "Account configuration saved");
          }}
        />
      )}

      {configSyncSource && (
        <ConfigSyncModal
          sourceAccount={configSyncSource}
          allSteamAccounts={allAccounts.filter((a) => a.launcher === "steam")}
          games={allGames.filter((g) => g.launcher === "steam")}
          onClose={() => setConfigSyncSource(null)}
          onSuccess={(msg) => notify("ok", msg)}
        />
      )}

      {showAddSteamModal && (
        <AddSteamAccountModal
          onClose={() => setShowAddSteamModal(false)}
          onOpenSteamLogin={async () => {
            await api.openSteamLogin();
            notify("ok", "Steam login window opened");
          }}
          onSyncSteam={handleSyncSteam}
          onAddManual={async (params) => {
            await api.addSteamAccountManual(params);
            await refreshAll(false);
            notify("ok", `Added Steam account ${params.displayName}`);
          }}
          onMaFilesImported={async (msg) => {
            await refreshAll(false);
            notify("ok", msg);
          }}
        />
      )}

      {showCaptureModal && (
        <CaptureAccountModal
          launcher={selectedLauncher}
          launcherName={activeLauncherInfo?.name ?? selectedLauncher}
          onClose={() => setShowCaptureModal(false)}
          onCapture={async (params) => {
            await api.captureLauncherAccount(params);
            await refreshAll(false);
            notify("ok", `Captured ${params.displayName} session`);
          }}
        />
      )}

      {showSettingsModal && (
        <SettingsModal
          settings={settings}
          onClose={() => setShowSettingsModal(false)}
          onSave={async (next) => {
            await api.saveSettings(next);
            await refreshAll(true);
            notify("ok", "Settings saved");
          }}
          onBackupImported={() => refreshAll(true)}
        />
      )}

      {showBulkImportModal && (
        <BulkImportModal
          defaultLauncher={selectedLauncher}
          onClose={() => setShowBulkImportModal(false)}
          onImported={async (res) => {
            await refreshAll(false);
            if (res.importedCount > 0) {
              setStatusTab("pending");
            }
            notify(
              "ok",
              `Imported ${res.importedCount} accounts (${res.overwrittenCount} updated, ${res.skippedCount} skipped)`,
            );
          }}
        />
      )}

      {firstTimeAccount && (
        <FirstTimeLoginModal
          account={firstTimeAccount}
          onClose={() => setFirstTimeAccount(null)}
          onCompleted={async (updated) => {
            await refreshAll(false);
            notify(
              "ok",
              `Verified and saved session for @${updated.username} — now Ready`,
            );
          }}
        />
      )}
    </div>
  );
}
export default App;

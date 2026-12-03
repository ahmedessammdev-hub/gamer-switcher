import { memo, useEffect, useMemo, useState } from "react";
import {
  Bookmark,
  Check,
  CheckCircle2,
  Download,
  Gamepad2,
  HardDrive,
  LayoutGrid,
  Link2,
  List,
  Play,
  RefreshCw,
  Search,
} from "lucide-react";
import { t, type AppLanguage } from "../lib/i18n";
import { resolveMediaSrc } from "../lib/media";
import type {
  AccountRecord,
  DriveInfo,
  GameInfo,
  LauncherId,
} from "../types";
import { GameDetailsDrawer } from "./GameDetailsDrawer";
import { LauncherIcon } from "./LauncherIcon";

interface GamesHubProps {
  games: GameInfo[];
  accounts: AccountRecord[];
  drives: DriveInfo[];
  bookmarkedGameIds: string[];
  loading: boolean;
  error: string | null;
  switchingId: string | null;
  privacyMode: boolean;
  lang: AppLanguage;
  accountFilterId: string;
  onAccountFilterChange: (accountId: string) => void;
  onRefresh: () => void;
  onSyncSteam: () => void;
  onSwitchAndPlay: (account: AccountRecord, gameId: string) => void;
  onInstallGame: (account: AccountRecord, gameId: string) => void;
  onToggleGameLink: (accountId: string, gameId: string) => Promise<void>;
  onToggleBookmark: (gameKey: string) => Promise<void>;
}

type GameSortKey = "installed" | "playtime" | "size_asc" | "size_desc" | "name";
type SizeFilterKey = "all" | "lt10" | "lt30" | "lt60";

const LAUNCHER_CHIPS: { id: LauncherId | "all"; label: string }[] = [
  { id: "all", label: "All launchers" },
  { id: "steam", label: "Steam" },
  { id: "epic", label: "Epic Games" },
  { id: "battle_net", label: "Battle.net" },
  { id: "riot", label: "Riot Client" },
  { id: "ubisoft", label: "Ubisoft" },
  { id: "ea", label: "EA App" },
];

const GB = 1024 * 1024 * 1024;

function formatSize(bytes: number | null | undefined): string | null {
  if (!bytes || bytes <= 0) return null;
  const gb = bytes / GB;
  if (gb >= 1) return `${gb.toFixed(1)} GB`;
  const mb = bytes / (1024 * 1024);
  return `${Math.round(mb)} MB`;
}

function formatHours(mins?: number | null): string | null {
  if (!mins || mins <= 0) return null;
  if (mins < 60) return `${mins}m`;
  return `${Math.round(mins / 60)}h`;
}

function effectiveBytes(game: GameInfo): number {
  return game.installed
    ? (game.sizeBytes ?? game.diskBytes ?? 0)
    : (game.downloadBytes ?? game.diskBytes ?? 0);
}

interface GameCardItemProps {
  game: GameInfo;
  isFirst: boolean;
  bookmarked: boolean;
  maxFreeDriveBytes: number;
  launcherAccounts: AccountRecord[];
  linkedAccounts: AccountRecord[];
  switchingId: string | null;
  privacyMode: boolean;
  onOpenDetails: (game: GameInfo) => void;
  onToggleBookmark: (gameKey: string) => Promise<void>;
  onSwitchAndPlay: (account: AccountRecord, gameId: string) => void;
  onInstallGame: (account: AccountRecord, gameId: string) => void;
  onToggleGameLink: (accountId: string, gameId: string) => Promise<void>;
}

const GameCardItem = memo(function GameCardItem({
  game,
  isFirst,
  bookmarked,
  maxFreeDriveBytes,
  launcherAccounts,
  linkedAccounts,
  switchingId,
  privacyMode,
  onOpenDetails,
  onToggleBookmark,
  onSwitchAndPlay,
  onInstallGame,
  onToggleGameLink,
}: GameCardItemProps) {
  const [headerFailed, setHeaderFailed] = useState(false);
  const [logoFailed, setLogoFailed] = useState(false);
  const [showLinker, setShowLinker] = useState(false);

  const headerSrc = !headerFailed ? resolveMediaSrc(game.headerUrl) : null;
  const logoSrc = !logoFailed ? resolveMediaSrc(game.logoUrl) : null;

  const diskBytes = game.diskBytes ?? game.sizeBytes;
  const primarySizeLabel = game.installed
    ? formatSize(diskBytes)
    : formatSize(game.downloadBytes ?? diskBytes);
  const diskLabel = formatSize(diskBytes);
  const lowSpace =
    !game.installed &&
    Boolean(diskBytes && maxFreeDriveBytes > 0 && diskBytes > maxFreeDriveBytes);
  const sizeTooltip = game.installed
    ? `Installed disk size: ${primarySizeLabel ?? "Unknown"}`
    : `Steam download: ${formatSize(game.downloadBytes) ?? "Unknown"} · Disk required: ${diskLabel ?? "Unknown"}${lowSpace ? " (Exceeds largest free drive)" : ""}`;

  return (
    <article className="relative flex min-w-0 flex-col overflow-hidden rounded-2xl border border-rule bg-paper-2 transition-colors hover:border-accent/50">
      {/* Upper Artwork Stage -> opens GameDetailsDrawer (sibling Bookmark button avoids nesting) */}
      <div className="relative aspect-[460/215] w-full overflow-hidden bg-paper-3">
        <button
          type="button"
          onClick={() => onOpenDetails(game)}
          className="h-full w-full text-left cursor-pointer"
        >
          {headerSrc ? (
            <img
              src={headerSrc}
              alt={game.name}
              loading={isFirst ? "eager" : "lazy"}
              fetchPriority={isFirst ? "high" : "auto"}
              decoding="async"
              onError={() => setHeaderFailed(true)}
              className="h-full w-full object-cover"
            />
          ) : (
            <div className="flex h-full w-full items-center justify-center bg-paper-3 text-muted">
              <Gamepad2 className="h-10 w-10 opacity-40" />
            </div>
          )}

          <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-paper-2 via-paper-2/40 to-transparent" />

          {/* Game Logo + Title */}
          <div className="absolute bottom-2.5 left-3.5 right-3.5 flex items-end justify-between gap-2">
            <div className="min-w-0">
              {logoSrc && (
                <img
                  src={logoSrc}
                  alt=""
                  loading="lazy"
                  decoding="async"
                  onError={() => setLogoFailed(true)}
                  className="mb-1.5 max-h-10 max-w-[180px] object-contain object-left"
                />
              )}
              <h3 className="min-w-0 break-words font-display text-sm font-semibold leading-snug text-ink">
                {game.name}
              </h3>
            </div>
            {game.installed ? (
              <span className="shrink-0 rounded-md bg-ok-soft px-2 py-0.5 text-xs font-medium text-ok">
                Installed
              </span>
            ) : (
              game.owned && (
                <span className="shrink-0 rounded-md bg-paper-3 px-2 py-0.5 text-xs font-medium text-muted">
                  Owned
                </span>
              )
            )}
          </div>
        </button>

        {/* Launcher, Size & Queue Bookmark Badges (top overlay, not nested in trigger button) */}
        <div className="pointer-events-none absolute left-3 right-3 top-3 flex items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 rounded-lg border border-rule bg-paper/90 px-2 py-1 text-xs font-medium text-ink">
            <LauncherIcon
              launcher={game.launcher}
              className="h-3.5 w-3.5 text-accent"
            />
            <span>
              {game.launcher === "battle_net" ? "Battle.net" : game.launcher}
            </span>
          </span>
          <div className="pointer-events-auto flex items-center gap-1.5">
            {primarySizeLabel && (
              <span
                title={sizeTooltip}
                className={`inline-flex items-center gap-1 rounded-lg border bg-paper/90 px-2 py-1 text-xs tabular-nums ${
                  lowSpace
                    ? "border-warn/50 text-warn"
                    : "border-rule text-ink-2"
                }`}
              >
                {game.installed ? (
                  <HardDrive className="h-3 w-3 text-ok" />
                ) : (
                  <Download className="h-3 w-3 text-accent" />
                )}
                {primarySizeLabel}
              </span>
            )}
            <button
              type="button"
              onClick={() => onToggleBookmark(`${game.launcher}:${game.id}`)}
              title={
                bookmarked ? "Remove from download queue" : "Save to download queue"
              }
              className={`rounded-lg border p-1.5 cursor-pointer ${
                bookmarked
                  ? "border-accent bg-accent text-accent-ink"
                  : "border-rule bg-paper/90 text-muted hover:text-ink"
              }`}
            >
              <Bookmark
                className={`h-3.5 w-3.5 ${bookmarked ? "fill-current" : ""}`}
              />
            </button>
          </div>
        </div>
      </div>

      {/* Lower Accounts Strip */}
      <div className="flex flex-1 flex-col justify-between gap-3 p-3.5">
        <div>
          <div className="mb-2 flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-muted">
              Accounts ({linkedAccounts.length})
            </span>

            {launcherAccounts.length > 0 && (
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setShowLinker((v) => !v)}
                  className="inline-flex items-center gap-1 whitespace-nowrap rounded-md border border-rule bg-paper px-2 py-1 text-xs font-medium text-ink-2 transition-colors hover:border-accent/60 hover:text-ink cursor-pointer"
                >
                  <Link2 className="h-3 w-3 text-accent" />
                  Link account
                </button>

                {showLinker && (
                  <div
                    onMouseLeave={() => setShowLinker(false)}
                    className="absolute bottom-8 right-0 z-30 max-h-52 w-56 overflow-y-auto rounded-xl border border-rule bg-paper-2 p-1.5"
                  >
                    {launcherAccounts.slice(0, 60).map((acc) => {
                      const linked =
                        acc.pinnedGameIds.includes(game.id) ||
                        acc.detectedGameIds.includes(game.id);
                      const pinned = acc.pinnedGameIds.includes(game.id);
                      return (
                        <button
                          key={acc.id}
                          type="button"
                          onClick={() => onToggleGameLink(acc.id, game.id)}
                          className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-ink-2 transition-colors hover:bg-paper-3 cursor-pointer"
                        >
                          <span className="truncate">
                            {acc.displayName}
                            {!pinned && linked && (
                              <span className="ml-1 text-muted">(auto)</span>
                            )}
                          </span>
                          {pinned && (
                            <Check className="h-3.5 w-3.5 shrink-0 text-accent" />
                          )}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>

          {linkedAccounts.length === 0 ? (
            <p className="rounded-lg border border-dashed border-rule-2 px-3 py-2 text-xs text-muted">
              {launcherAccounts.length > 0
                ? "No account linked yet. Use Link account to assign one."
                : "Add an account for this launcher to launch directly."}
            </p>
          ) : (
            <div className="flex flex-wrap gap-1.5">
              {linkedAccounts.map((acc) => {
                const avatarSrc =
                  resolveMediaSrc(acc.avatarPath) ?? acc.avatarDataUrl;
                const mins =
                  acc.gamePlaytimes?.[game.id] ?? game.playtimeMinutes;
                const hours = formatHours(mins);
                const isBusy = switchingId === acc.id;
                const canInstall =
                  !game.installed &&
                  game.launcher === "steam" &&
                  acc.sessionReady;

                return (
                  <button
                    key={acc.id}
                    type="button"
                    disabled={isBusy}
                    onClick={() =>
                      game.installed
                        ? onSwitchAndPlay(acc, game.id)
                        : canInstall
                          ? onInstallGame(acc, game.id)
                          : onOpenDetails(game)
                    }
                    title={
                      game.installed
                        ? `Switch to ${acc.displayName} and launch ${game.name}`
                        : `Switch to ${acc.displayName} and install ${game.name}`
                    }
                    className={`inline-flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors cursor-pointer disabled:opacity-50 ${
                      acc.isActive
                        ? "border-ok/40 bg-ok-soft text-ok hover:border-ok"
                        : "border-rule bg-paper text-ink-2 hover:border-accent hover:text-ink"
                    }`}
                  >
                    {avatarSrc ? (
                      <img
                        src={avatarSrc}
                        alt=""
                        loading="lazy"
                        className="h-4 w-4 rounded object-cover"
                      />
                    ) : (
                      <span className="flex h-4 w-4 items-center justify-center rounded bg-paper-3 text-xs font-semibold text-ink">
                        {acc.displayName.charAt(0).toUpperCase()}
                      </span>
                    )}
                    <span className="max-w-[110px] truncate">
                      {privacyMode && acc.displayName === acc.username
                        ? `${acc.displayName.slice(0, 2)}•••`
                        : acc.displayName}
                    </span>
                    {hours && <span className="text-muted">{hours}</span>}
                    {game.installed ? (
                      acc.isActive ? (
                        <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                      ) : (
                        <Play className="h-3 w-3 shrink-0 text-accent" />
                      )
                    ) : (
                      <Download className="h-3 w-3 shrink-0 text-accent" />
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </article>
  );
});

export function GamesHub({
  games,
  accounts,
  drives,
  bookmarkedGameIds,
  loading,
  error,
  switchingId,
  privacyMode,
  lang,
  accountFilterId,
  onAccountFilterChange,
  onRefresh,
  onSyncSteam,
  onSwitchAndPlay,
  onInstallGame,
  onToggleGameLink,
  onToggleBookmark,
}: GamesHubProps) {
  const [query, setQuery] = useState("");
  const [launcherFilter, setLauncherFilter] = useState<LauncherId | "all">("all");
  const [installedOnly, setInstalledOnly] = useState(false);
  const [queueOnly, setQueueOnly] = useState(false);
  const [sortBy, setSortBy] = useState<GameSortKey>("installed");
  const [sizeFilter, setSizeFilter] = useState<SizeFilterKey>("all");
  const [viewMode, setViewMode] = useState<"grid" | "table">("grid");
  const [visibleLimit, setVisibleLimit] = useState(36);
  const [drawerGame, setDrawerGame] = useState<GameInfo | null>(null);

  const bookmarkSet = useMemo(
    () => new Set(bookmarkedGameIds),
    [bookmarkedGameIds],
  );

  useEffect(() => {
    setVisibleLimit(36);
  }, [
    query,
    launcherFilter,
    installedOnly,
    queueOnly,
    sortBy,
    sizeFilter,
    accountFilterId,
  ]);

  const maxFreeDriveBytes = useMemo(
    () => Math.max(0, ...drives.map((d) => d.freeBytes)),
    [drives],
  );

  const accountsByLauncher = useMemo(() => {
    const map: Record<string, AccountRecord[]> = {};
    for (const acc of accounts) {
      if (!map[acc.launcher]) map[acc.launcher] = [];
      map[acc.launcher].push(acc);
    }
    return map;
  }, [accounts]);

  const accountsWithGames = useMemo(
    () =>
      accounts.filter(
        (a) => a.pinnedGameIds.length > 0 || a.detectedGameIds.length > 0,
      ),
    [accounts],
  );

  const selectedAccount = useMemo(
    () =>
      accountFilterId !== "all"
        ? accounts.find((a) => a.id === accountFilterId) ?? null
        : null,
    [accounts, accountFilterId],
  );

  const selectedAccountGameIds = useMemo(() => {
    if (!selectedAccount) return null;
    return new Set([
      ...selectedAccount.pinnedGameIds,
      ...selectedAccount.detectedGameIds,
    ]);
  }, [selectedAccount]);

  const queueSummary = useMemo(() => {
    let count = 0;
    let totalDownload = 0;
    let totalDisk = 0;
    for (const g of games) {
      if (bookmarkSet.has(`${g.launcher}:${g.id}`)) {
        count += 1;
        totalDownload += g.downloadBytes ?? 0;
        totalDisk += g.diskBytes ?? g.sizeBytes ?? 0;
      }
    }
    return { count, totalDownload, totalDisk };
  }, [games, bookmarkSet]);

  const filteredGames = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = games.filter((g) => {
      if (launcherFilter !== "all" && g.launcher !== launcherFilter) {
        return false;
      }
      if (installedOnly && !g.installed) return false;
      if (queueOnly && !bookmarkSet.has(`${g.launcher}:${g.id}`)) return false;
      if (selectedAccountGameIds) {
        if (
          selectedAccount?.launcher !== g.launcher ||
          !selectedAccountGameIds.has(g.id)
        ) {
          return false;
        }
      }
      if (sizeFilter !== "all") {
        const bytes = effectiveBytes(g);
        if (bytes <= 0) return false;
        if (sizeFilter === "lt10" && bytes > 10 * GB) return false;
        if (sizeFilter === "lt30" && bytes > 30 * GB) return false;
        if (sizeFilter === "lt60" && bytes > 60 * GB) return false;
      }
      if (q && !g.name.toLowerCase().includes(q)) return false;
      return true;
    });

    const sorted = [...list];
    sorted.sort((a, b) => {
      if (sortBy === "installed") {
        return (
          Number(b.installed) - Number(a.installed) ||
          (b.playtimeMinutes ?? 0) - (a.playtimeMinutes ?? 0) ||
          a.name.localeCompare(b.name)
        );
      }
      if (sortBy === "playtime") {
        return (
          (b.playtimeMinutes ?? 0) - (a.playtimeMinutes ?? 0) ||
          Number(b.installed) - Number(a.installed) ||
          a.name.localeCompare(b.name)
        );
      }
      if (sortBy === "size_asc") {
        const sa = effectiveBytes(a) || Number.MAX_SAFE_INTEGER;
        const sb = effectiveBytes(b) || Number.MAX_SAFE_INTEGER;
        return sa - sb || a.name.localeCompare(b.name);
      }
      if (sortBy === "size_desc") {
        return (
          effectiveBytes(b) - effectiveBytes(a) || a.name.localeCompare(b.name)
        );
      }
      return a.name.localeCompare(b.name);
    });
    return sorted;
  }, [
    games,
    launcherFilter,
    installedOnly,
    queueOnly,
    bookmarkSet,
    selectedAccount,
    selectedAccountGameIds,
    sizeFilter,
    query,
    sortBy,
  ]);

  const pagedGames = useMemo(
    () => filteredGames.slice(0, visibleLimit),
    [filteredGames, visibleLimit],
  );

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      {/* Header & Filter Bar */}
      <header className="space-y-3 border-b border-rule px-6 py-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="font-display text-lg font-medium text-ink">
              {t(lang, "gamesHub")}
            </h2>
            <p className="text-xs text-muted">
              Download sizes, disk check, and 1-click Switch and Play or Install
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search games…"
                className="h-9 w-48 rounded-lg border border-rule bg-paper-2 pl-8 pr-3 text-xs text-ink placeholder:text-muted focus:border-accent focus:outline-none"
              />
            </div>

            <select
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as GameSortKey)}
              className="h-9 rounded-lg border border-rule bg-paper-2 px-2.5 text-xs text-ink focus:border-accent focus:outline-none"
            >
              <option value="installed">Sort: Installed first</option>
              <option value="playtime">Sort: Most played</option>
              <option value="size_asc">Sort: Smallest size</option>
              <option value="size_desc">Sort: Largest size</option>
              <option value="name">Sort: Name (A to Z)</option>
            </select>

            <select
              value={sizeFilter}
              onChange={(e) => setSizeFilter(e.target.value as SizeFilterKey)}
              className="h-9 rounded-lg border border-rule bg-paper-2 px-2.5 text-xs text-ink focus:border-accent focus:outline-none"
            >
              <option value="all">All sizes</option>
              <option value="lt10">Under 10 GB</option>
              <option value="lt30">Under 30 GB</option>
              <option value="lt60">Under 60 GB</option>
            </select>

            {accountsWithGames.length > 0 && (
              <select
                value={accountFilterId}
                onChange={(e) => onAccountFilterChange(e.target.value)}
                className="h-9 max-w-[180px] rounded-lg border border-rule bg-paper-2 px-2.5 text-xs text-ink focus:border-accent focus:outline-none"
              >
                <option value="all">All accounts</option>
                {accountsWithGames.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.displayName} (
                    {new Set([...a.pinnedGameIds, ...a.detectedGameIds]).size})
                  </option>
                ))}
              </select>
            )}

            <button
              type="button"
              onClick={() => setInstalledOnly((v) => !v)}
              className={`h-9 whitespace-nowrap rounded-lg border px-3 text-xs font-medium transition-colors cursor-pointer ${
                installedOnly
                  ? "border-accent bg-accent-soft text-accent"
                  : "border-rule bg-paper-2 text-ink-2 hover:bg-paper-3"
              }`}
            >
              {t(lang, "installedOnly")}
            </button>

            <button
              type="button"
              onClick={() => setQueueOnly((v) => !v)}
              className={`inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-lg border px-3 text-xs font-medium transition-colors cursor-pointer ${
                queueOnly
                  ? "border-accent bg-accent text-accent-ink"
                  : "border-rule bg-paper-2 text-ink-2 hover:bg-paper-3"
              }`}
            >
              <Bookmark className={`h-3.5 w-3.5 ${queueOnly ? "fill-current" : ""}`} />
              {t(lang, "queue")} ({queueSummary.count})
            </button>

            <div className="flex overflow-hidden rounded-lg border border-rule bg-paper-2">
              <button
                type="button"
                onClick={() => setViewMode("grid")}
                title="Grid view"
                className={`p-2 cursor-pointer ${
                  viewMode === "grid"
                    ? "bg-accent-soft text-accent"
                    : "text-muted hover:text-ink"
                }`}
              >
                <LayoutGrid className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => setViewMode("table")}
                title="Compact table view"
                className={`border-l border-rule p-2 cursor-pointer ${
                  viewMode === "table"
                    ? "bg-accent-soft text-accent"
                    : "text-muted hover:text-ink"
                }`}
              >
                <List className="h-4 w-4" />
              </button>
            </div>

            <button
              type="button"
              onClick={onRefresh}
              className="inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-lg border border-rule bg-paper-2 px-3 text-xs font-medium text-ink-2 transition-colors hover:bg-paper-3 cursor-pointer"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Refresh
            </button>
          </div>
        </div>

        {/* Launcher filter pills */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap gap-1.5">
            {LAUNCHER_CHIPS.map((chip) => {
              const active = launcherFilter === chip.id;
              return (
                <button
                  key={chip.id}
                  type="button"
                  onClick={() => setLauncherFilter(chip.id)}
                  className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer ${
                    active
                      ? "border-accent bg-accent text-accent-ink"
                      : "border-rule bg-paper-2 text-muted hover:text-ink"
                  }`}
                >
                  {chip.id !== "all" && (
                    <LauncherIcon launcher={chip.id} className="h-3.5 w-3.5" />
                  )}
                  {chip.label}
                </button>
              );
            })}
          </div>
          <span className="text-xs tabular-nums text-muted">
            {filteredGames.length} game{filteredGames.length === 1 ? "" : "s"}
          </span>
        </div>
      </header>

      {/* Content Area */}
      <div className="flex-1 overflow-y-auto p-6">
        {queueOnly && queueSummary.count > 0 && (
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-accent/40 bg-accent-soft/50 px-4 py-2.5 text-xs">
            <span className="font-medium text-ink">
              Download queue: {queueSummary.count} game
              {queueSummary.count === 1 ? "" : "s"}
            </span>
            <div className="flex flex-wrap items-center gap-4 tabular-nums">
              <span className="text-ink-2">
                Download: {formatSize(queueSummary.totalDownload) ?? "0 GB"}
              </span>
              <span className="text-ink-2">
                Disk required: {formatSize(queueSummary.totalDisk) ?? "0 GB"}
              </span>
              {maxFreeDriveBytes > 0 && queueSummary.totalDisk > 0 && (
                <span
                  className={
                    maxFreeDriveBytes >= queueSummary.totalDisk
                      ? "font-medium text-ok"
                      : "font-medium text-warn"
                  }
                >
                  Largest free drive: {formatSize(maxFreeDriveBytes)}
                </span>
              )}
            </div>
          </div>
        )}
        {loading ? (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
            {Array.from({ length: 6 }).map((_, idx) => (
              <div
                key={idx}
                className="h-64 rounded-2xl border border-rule bg-paper-2 motion-safe:animate-pulse"
              />
            ))}
          </div>
        ) : error ? (
          <div className="flex h-full flex-col items-center justify-center rounded-2xl border border-danger/40 bg-danger-soft p-8 text-center">
            <p className="text-sm font-medium text-danger">{error}</p>
            <button
              type="button"
              onClick={onRefresh}
              className="mt-4 rounded-lg bg-accent px-4 py-2 text-xs font-semibold text-accent-ink cursor-pointer"
            >
              Retry loading games
            </button>
          </div>
        ) : filteredGames.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center rounded-2xl border border-dashed border-rule p-8 text-center">
            <Gamepad2 className="mb-3 h-10 w-10 text-muted" />
            <h3 className="font-display text-sm font-medium text-ink">
              No games match your filters
            </h3>
            <p className="mt-1 max-w-sm text-xs text-muted">
              Clear your search, size, or account filter, or sync Steam accounts
              to discover your installed and owned titles.
            </p>
            <button
              type="button"
              onClick={onSyncSteam}
              className="mt-4 inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-accent px-4 py-2 text-xs font-semibold text-accent-ink cursor-pointer"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Sync Steam library
            </button>
          </div>
        ) : (
          <>
            {viewMode === "grid" ? (
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
                {pagedGames.map((game, idx) => {
                  const launcherAccounts =
                    accountsByLauncher[game.launcher] ?? [];
                  const linkedAccounts = launcherAccounts.filter(
                    (a) =>
                      a.pinnedGameIds.includes(game.id) ||
                      a.detectedGameIds.includes(game.id),
                  );
                  return (
                    <GameCardItem
                      key={`${game.launcher}-${game.id}`}
                      game={game}
                      isFirst={idx === 0}
                      bookmarked={bookmarkSet.has(`${game.launcher}:${game.id}`)}
                      maxFreeDriveBytes={maxFreeDriveBytes}
                      launcherAccounts={launcherAccounts}
                      linkedAccounts={linkedAccounts}
                      switchingId={switchingId}
                      privacyMode={privacyMode}
                      onOpenDetails={setDrawerGame}
                      onToggleBookmark={onToggleBookmark}
                      onSwitchAndPlay={onSwitchAndPlay}
                      onInstallGame={onInstallGame}
                      onToggleGameLink={onToggleGameLink}
                    />
                  );
                })}
              </div>
            ) : (
              <div className="overflow-hidden rounded-2xl border border-rule bg-paper-2">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-rule bg-paper-3 text-muted">
                    <tr>
                      <th className="px-4 py-2.5 font-medium">Game</th>
                      <th className="px-4 py-2.5 font-medium">Status</th>
                      <th className="px-4 py-2.5 font-medium text-right">
                        Download
                      </th>
                      <th className="px-4 py-2.5 font-medium text-right">
                        Disk
                      </th>
                      <th className="px-4 py-2.5 font-medium text-right">
                        Hours
                      </th>
                      <th className="px-4 py-2.5 font-medium text-right">
                        Action
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-rule-2">
                    {pagedGames.map((game, idx) => {
                      const launcherAccounts =
                        accountsByLauncher[game.launcher] ?? [];
                      const linked = launcherAccounts.filter(
                        (a) =>
                          a.pinnedGameIds.includes(game.id) ||
                          a.detectedGameIds.includes(game.id),
                      );
                      const firstAcc = linked[0];
                      const iconSrc =
                        resolveMediaSrc(game.iconUrl) ??
                        resolveMediaSrc(game.headerUrl) ??
                        game.iconDataUrl;
                      return (
                        <tr
                          key={`${game.launcher}-${game.id}`}
                          className="hover:bg-paper/40"
                        >
                          <td className="px-4 py-2.5">
                            <button
                              type="button"
                              onClick={() => setDrawerGame(game)}
                              className="flex items-center gap-2.5 text-left font-medium text-ink hover:text-accent cursor-pointer"
                            >
                              {iconSrc ? (
                                <img
                                  src={iconSrc}
                                  alt=""
                                  loading={idx === 0 ? "eager" : "lazy"}
                                  fetchPriority={idx === 0 ? "high" : "auto"}
                                  decoding="async"
                                  className="h-6 w-6 shrink-0 rounded object-cover"
                                />
                              ) : (
                                <Gamepad2 className="h-5 w-5 shrink-0 text-accent" />
                              )}
                              <span className="truncate">{game.name}</span>
                            </button>
                          </td>
                          <td className="px-4 py-2.5">
                            {game.installed ? (
                              <span className="rounded bg-ok-soft px-2 py-0.5 text-ok">
                                Installed
                              </span>
                            ) : (
                              <span className="rounded bg-paper-3 px-2 py-0.5 text-muted">
                                Owned
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-2.5 text-right tabular-nums text-ink-2">
                            {formatSize(game.downloadBytes) ?? "—"}
                          </td>
                          <td className="px-4 py-2.5 text-right tabular-nums text-ink-2">
                            {formatSize(game.diskBytes ?? game.sizeBytes) ??
                              "—"}
                          </td>
                          <td className="px-4 py-2.5 text-right tabular-nums text-muted">
                            {formatHours(game.playtimeMinutes) ?? "—"}
                          </td>
                          <td className="px-4 py-2.5 text-right">
                            {firstAcc ? (
                              game.installed ? (
                                <button
                                  type="button"
                                  disabled={switchingId === firstAcc.id}
                                  onClick={() =>
                                    onSwitchAndPlay(firstAcc, game.id)
                                  }
                                  className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg bg-accent px-2.5 py-1 font-semibold text-accent-ink hover:opacity-90 disabled:opacity-50 cursor-pointer"
                                >
                                  <Play className="h-3 w-3" />
                                  Play ({firstAcc.displayName})
                                </button>
                              ) : game.launcher === "steam" &&
                                firstAcc.sessionReady ? (
                                <button
                                  type="button"
                                  disabled={switchingId === firstAcc.id}
                                  onClick={() =>
                                    onInstallGame(firstAcc, game.id)
                                  }
                                  className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg border border-rule bg-paper px-2.5 py-1 font-medium text-ink hover:border-accent cursor-pointer"
                                >
                                  <Download className="h-3 w-3 text-accent" />
                                  Install
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setDrawerGame(game)}
                                  className="rounded-lg border border-rule bg-paper px-2.5 py-1 text-ink-2 hover:text-ink cursor-pointer"
                                >
                                  Details
                                </button>
                              )
                            ) : (
                              <button
                                type="button"
                                onClick={() => setDrawerGame(game)}
                                className="rounded-lg border border-rule bg-paper px-2.5 py-1 text-muted hover:text-ink cursor-pointer"
                              >
                                Details
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {filteredGames.length > visibleLimit && (
              <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rule bg-paper-2 px-4 py-3 text-xs">
                <span className="text-muted tabular-nums">
                  Showing {pagedGames.length} of {filteredGames.length} games
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setVisibleLimit((v) => v + 36)}
                    className="whitespace-nowrap rounded-lg border border-rule bg-paper-3 px-3 py-1.5 font-medium text-ink hover:bg-rule cursor-pointer"
                  >
                    Load 36 more
                  </button>
                  <button
                    type="button"
                    onClick={() => setVisibleLimit(filteredGames.length)}
                    className="whitespace-nowrap rounded-lg bg-accent-soft px-3 py-1.5 font-medium text-accent hover:opacity-90 cursor-pointer"
                  >
                    Show all ({filteredGames.length})
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {drawerGame && (
        <GameDetailsDrawer
          game={drawerGame}
          linkedAccounts={(accountsByLauncher[drawerGame.launcher] ?? []).filter(
            (a) =>
              a.pinnedGameIds.includes(drawerGame.id) ||
              a.detectedGameIds.includes(drawerGame.id),
          )}
          drives={drives}
          bookmarked={bookmarkSet.has(
            `${drawerGame.launcher}:${drawerGame.id}`,
          )}
          switchingId={switchingId}
          privacyMode={privacyMode}
          onClose={() => setDrawerGame(null)}
          onToggleBookmark={() =>
            onToggleBookmark(`${drawerGame.launcher}:${drawerGame.id}`)
          }
          onSwitchAndPlay={onSwitchAndPlay}
          onInstallGame={onInstallGame}
        />
      )}
    </div>
  );
}

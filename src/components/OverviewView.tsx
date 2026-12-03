import { useMemo } from "react";
import {
  ArrowRight,
  CheckCircle2,
  Clock,
  Gamepad2,
  HardDrive,
  Library,
  RefreshCw,
  ShieldCheck,
  Trophy,
  Users,
} from "lucide-react";
import { t, type AppLanguage } from "../lib/i18n";
import { resolveMediaSrc } from "../lib/media";
import type {
  AccountRecord,
  DriveInfo,
  GameInfo,
  LauncherId,
} from "../types";
import { LauncherIcon } from "./LauncherIcon";

interface OverviewViewProps {
  accounts: AccountRecord[];
  games: GameInfo[];
  drives: DriveInfo[];
  switchingId: string | null;
  privacyMode: boolean;
  lang: AppLanguage;
  onSwitchAccount: (account: AccountRecord) => void;
  onSyncSteam: () => void;
  onNavigateView: (
    view: "overview" | "games" | "storage" | "launcher",
    launcher?: LauncherId,
  ) => void;
}

function formatGb(bytes: number | null | undefined): string {
  if (!bytes || bytes <= 0) return "0 GB";
  const gb = bytes / (1024 * 1024 * 1024);
  if (gb >= 100) return `${Math.round(gb)} GB`;
  return `${gb.toFixed(1)} GB`;
}

export function OverviewView({
  accounts,
  games,
  drives,
  switchingId,
  privacyMode,
  lang,
  onSwitchAccount,
  onSyncSteam,
  onNavigateView,
}: OverviewViewProps) {
  const activeAccounts = useMemo(
    () => accounts.filter((a) => a.isActive),
    [accounts],
  );
  const primaryActive =
    activeAccounts.find((a) => a.launcher === "steam") ?? activeAccounts[0];

  const recentAccounts = useMemo(() => {
    return [...accounts]
      .filter((a) => a.sessionReady && a.lastSwitchedAt)
      .sort(
        (a, b) =>
          new Date(b.lastSwitchedAt ?? 0).getTime() -
          new Date(a.lastSwitchedAt ?? 0).getTime(),
      )
      .slice(0, 4);
  }, [accounts]);

  const stats = useMemo(() => {
    const ready = accounts.filter((a) => a.sessionReady).length;
    const pending = accounts.filter((a) => !a.sessionReady).length;
    const installedGames = games.filter((g) => g.installed);
    const ownedCount = games.filter((g) => g.owned && !g.installed).length;
    const installedBytes = installedGames.reduce(
      (sum, g) => sum + (g.sizeBytes ?? g.diskBytes ?? 0),
      0,
    );
    const totalPlaytimeMins = games.reduce(
      (sum, g) => sum + (g.playtimeMinutes ?? 0),
      0,
    );
    return {
      ready,
      pending,
      installedCount: installedGames.length,
      ownedCount,
      installedBytes,
      totalPlaytimeHours: Math.round(totalPlaytimeMins / 60),
    };
  }, [accounts, games]);

  const topPlayedGames = useMemo(() => {
    return [...games]
      .filter((g) => (g.playtimeMinutes ?? 0) > 0)
      .sort((a, b) => (b.playtimeMinutes ?? 0) - (a.playtimeMinutes ?? 0))
      .slice(0, 5);
  }, [games]);
  const maxTopMins = topPlayedGames[0]?.playtimeMinutes ?? 1;

  const primaryAvatar = primaryActive
    ? resolveMediaSrc(primaryActive.avatarPath) ?? primaryActive.avatarDataUrl
    : null;

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-rule px-6 py-4">
        <div>
          <h2 className="font-display text-lg font-medium text-ink">
            {t(lang, "overview")}
          </h2>
          <p className="text-xs text-muted">
            Active profiles, recent switches, and disk space across your system
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onSyncSteam}
            className="inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-lg border border-rule bg-paper-2 px-3 text-xs font-medium text-ink-2 transition-colors hover:bg-paper-3 hover:text-ink cursor-pointer"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            {t(lang, "syncSteam")}
          </button>
          <button
            type="button"
            onClick={() => onNavigateView("games")}
            className="inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-lg bg-accent px-3.5 text-xs font-semibold text-accent-ink transition-opacity hover:opacity-90 cursor-pointer"
          >
            <Library className="h-3.5 w-3.5" />
            {t(lang, "browseGames")} ({games.length})
          </button>
        </div>
      </header>

      <div className="flex-1 space-y-6 overflow-y-auto p-6">
        {/* Stat Row */}
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          <div className="rounded-2xl border border-rule bg-paper-2 p-4">
            <div className="flex items-center justify-between text-xs text-muted">
              <span>Ready accounts</span>
              <ShieldCheck className="h-4 w-4 text-ok" />
            </div>
            <div className="mt-2 font-display text-2xl font-semibold tabular-nums text-ink">
              {stats.ready}
            </div>
            <div className="mt-1 flex items-center justify-between gap-2 text-xs">
              <span className="text-ok">1-click switch ready</span>
              <button
                type="button"
                onClick={() => onNavigateView("launcher", "steam")}
                className="whitespace-nowrap text-accent hover:underline cursor-pointer"
              >
                Open
              </button>
            </div>
          </div>

          <div className="rounded-2xl border border-rule bg-paper-2 p-4">
            <div className="flex items-center justify-between text-xs text-muted">
              <span>Pending 1st login</span>
              <Users className="h-4 w-4 text-warn" />
            </div>
            <div className="mt-2 font-display text-2xl font-semibold tabular-nums text-ink">
              {stats.pending}
            </div>
            <div className="mt-1 flex items-center justify-between gap-2 text-xs">
              <span className="text-muted">Awaiting initial OTP</span>
              <button
                type="button"
                onClick={() => onNavigateView("launcher", "steam")}
                className="whitespace-nowrap text-accent hover:underline cursor-pointer"
              >
                Open
              </button>
            </div>
          </div>

          <div className="rounded-2xl border border-rule bg-paper-2 p-4">
            <div className="flex items-center justify-between text-xs text-muted">
              <span>Games library</span>
              <Gamepad2 className="h-4 w-4 text-accent" />
            </div>
            <div className="mt-2 font-display text-2xl font-semibold tabular-nums text-ink">
              {games.length}
            </div>
            <div className="mt-1 flex items-center justify-between gap-2 text-xs">
              <span className="text-muted">
                {stats.installedCount} installed · {stats.ownedCount} owned
              </span>
              <button
                type="button"
                onClick={() => onNavigateView("games")}
                className="whitespace-nowrap text-accent hover:underline cursor-pointer"
              >
                Open
              </button>
            </div>
          </div>

          <div className="rounded-2xl border border-rule bg-paper-2 p-4">
            <div className="flex items-center justify-between text-xs text-muted">
              <span>Installed footprint</span>
              <HardDrive className="h-4 w-4 text-accent" />
            </div>
            <div className="mt-2 font-display text-2xl font-semibold tabular-nums text-ink">
              {formatGb(stats.installedBytes)}
            </div>
            <div className="mt-1 flex items-center justify-between gap-2 text-xs">
              <span className="text-muted">
                Across {drives.length} fixed drive{drives.length === 1 ? "" : "s"}
              </span>
              <button
                type="button"
                onClick={() => onNavigateView("storage")}
                className="whitespace-nowrap text-accent hover:underline cursor-pointer"
              >
                Open
              </button>
            </div>
          </div>
        </div>

        {/* Active Account Spotlight & Recent Switches */}
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-5">
          <div className="rounded-2xl border border-rule bg-paper-2 p-5 lg:col-span-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-muted">
                Active profile
              </span>
              {primaryActive && (
                <span className="inline-flex items-center gap-1 rounded-full bg-ok-soft px-2 py-0.5 text-xs font-medium text-ok">
                  <CheckCircle2 className="h-3 w-3" />
                  Active
                </span>
              )}
            </div>

            {primaryActive ? (
              <div className="mt-4 flex items-center gap-3.5">
                {primaryAvatar ? (
                  <img
                    src={primaryAvatar}
                    alt={primaryActive.displayName}
                    loading="eager"
                    fetchPriority="high"
                    decoding="async"
                    className="h-14 w-14 shrink-0 rounded-xl object-cover ring-1 ring-ok/50"
                  />
                ) : (
                  <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-xl bg-accent-soft font-display text-lg font-semibold text-accent">
                    {primaryActive.displayName.charAt(0).toUpperCase()}
                  </div>
                )}

                <div className="min-w-0 flex-1">
                  <h3 className="truncate font-display text-base font-semibold text-ink">
                    {primaryActive.displayName}
                  </h3>
                  <p className="truncate text-xs text-muted">
                    @{privacyMode ? "••••••" : primaryActive.username}
                  </p>
                  <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                    <span className="inline-flex items-center gap-1 rounded bg-paper-3 px-2 py-0.5 text-xs text-ink-2">
                      <LauncherIcon
                        launcher={primaryActive.launcher}
                        className="h-3 w-3 text-accent"
                      />
                      {primaryActive.launcher}
                    </span>
                    {primaryActive.detectedGameIds.length +
                      primaryActive.pinnedGameIds.length >
                      0 && (
                      <span className="rounded bg-paper-3 px-2 py-0.5 text-xs text-muted">
                        {
                          new Set([
                            ...primaryActive.detectedGameIds,
                            ...primaryActive.pinnedGameIds,
                          ]).size
                        }{" "}
                        games
                      </span>
                    )}
                  </div>
                </div>
              </div>
            ) : (
              <div className="mt-4 rounded-xl border border-dashed border-rule-2 p-4 text-xs text-muted">
                No active account synced yet. Click Sync Steam or select a
                launcher to add accounts.
              </div>
            )}

            {primaryActive && (
              <div className="mt-4 flex flex-wrap gap-2 border-t border-rule-2 pt-3">
                <button
                  type="button"
                  disabled={switchingId === primaryActive.id}
                  onClick={() => onSwitchAccount(primaryActive)}
                  className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-accent px-3 py-1.5 text-xs font-semibold text-accent-ink hover:opacity-90 disabled:opacity-50 cursor-pointer"
                >
                  <RefreshCw className="h-3 w-3" />
                  Re-launch
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onNavigateView("launcher", primaryActive.launcher)
                  }
                  className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-rule bg-paper-3 px-3 py-1.5 text-xs font-medium text-ink-2 hover:text-ink cursor-pointer"
                >
                  Open roster
                  <ArrowRight className="h-3 w-3" />
                </button>
              </div>
            )}
          </div>

          <div className="rounded-2xl border border-rule bg-paper-2 p-5 lg:col-span-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-xs font-medium text-muted">
                <Clock className="h-3.5 w-3.5 text-accent" />
                Recent switches
              </div>
              <button
                type="button"
                onClick={() => onNavigateView("launcher", "steam")}
                className="text-xs text-accent hover:underline cursor-pointer"
              >
                All accounts
              </button>
            </div>

            {recentAccounts.length === 0 ? (
              <p className="mt-4 rounded-xl border border-dashed border-rule-2 p-4 text-xs text-muted">
                Accounts you switch to will appear here for instant 1-click
                return.
              </p>
            ) : (
              <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                {recentAccounts.map((acc) => {
                  const av =
                    resolveMediaSrc(acc.avatarPath) ?? acc.avatarDataUrl;
                  return (
                    <div
                      key={acc.id}
                      className="flex items-center justify-between gap-2 rounded-xl border border-rule bg-paper p-2.5"
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        {av ? (
                          <img
                            src={av}
                            alt=""
                            decoding="async"
                            className="h-8 w-8 shrink-0 rounded-lg object-cover"
                          />
                        ) : (
                          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-xs font-semibold text-accent">
                            {acc.displayName.charAt(0).toUpperCase()}
                          </div>
                        )}
                        <div className="min-w-0">
                          <div className="truncate text-xs font-medium text-ink">
                            {acc.displayName}
                          </div>
                          <div className="truncate text-xs text-muted">
                            {acc.alias ?? `@${privacyMode ? "•••" : acc.username}`}
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        disabled={switchingId === acc.id}
                        onClick={() => onSwitchAccount(acc)}
                        className="whitespace-nowrap rounded-lg bg-paper-3 px-2.5 py-1 text-xs font-medium text-ink hover:bg-accent hover:text-accent-ink disabled:opacity-50 cursor-pointer"
                      >
                        {acc.isActive ? "Active" : "Switch"}
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>

        {/* Most Played Analytics + Drives Snapshot */}
        {topPlayedGames.length > 0 && (
          <div className="rounded-2xl border border-rule bg-paper-2 p-5">
            <div className="mb-3 flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-xs font-medium text-muted">
                <Trophy className="h-3.5 w-3.5 text-warn" />
                {t(lang, "mostPlayed")}
              </div>
              <span className="text-xs tabular-nums text-muted">
                {stats.totalPlaytimeHours}h recorded across library
              </span>
            </div>
            <div className="space-y-2.5">
              {topPlayedGames.map((g) => {
                const mins = g.playtimeMinutes ?? 0;
                const hours = Math.round(mins / 60);
                const pct = Math.max(4, Math.round((mins / maxTopMins) * 100));
                const iconSrc =
                  resolveMediaSrc(g.iconUrl) ??
                  resolveMediaSrc(g.headerUrl) ??
                  g.iconDataUrl;
                return (
                  <button
                    key={`${g.launcher}-${g.id}`}
                    type="button"
                    onClick={() => onNavigateView("games")}
                    className="block w-full rounded-xl border border-rule bg-paper p-2.5 text-left transition-colors hover:border-accent/50 cursor-pointer"
                  >
                    <div className="mb-1.5 flex items-center justify-between gap-2 text-xs">
                      <span className="flex min-w-0 items-center gap-2 font-medium text-ink">
                        {iconSrc ? (
                          <img
                            src={iconSrc}
                            alt=""
                            decoding="async"
                            className="h-5 w-5 shrink-0 rounded object-cover"
                          />
                        ) : (
                          <Gamepad2 className="h-4 w-4 shrink-0 text-accent" />
                        )}
                        <span className="truncate">{g.name}</span>
                      </span>
                      <span className="shrink-0 font-medium tabular-nums text-accent">
                        {hours > 0 ? `${hours}h` : `${mins}m`}
                      </span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-paper-3">
                      <div
                        className="h-full rounded-full bg-accent"
                        style={{ width: `${pct}%` }}
                      />
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Drives Snapshot */}
        <div className="rounded-2xl border border-rule bg-paper-2 p-5">
          <div className="mb-3 flex items-center justify-between">
            <div className="flex items-center gap-1.5 text-xs font-medium text-muted">
              <HardDrive className="h-3.5 w-3.5 text-accent" />
              {t(lang, "drivesAvailability")}
            </div>
            <button
              type="button"
              onClick={() => onNavigateView("storage")}
              className="text-xs text-accent hover:underline cursor-pointer"
            >
              Manage storage
            </button>
          </div>

          <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
            {drives.map((d) => (
              <div
                key={d.letter}
                className="rounded-xl border border-rule bg-paper p-3.5"
              >
                <div className="flex items-center justify-between text-xs">
                  <span className="font-display font-semibold text-ink">
                    {d.letter}{" "}
                    {d.label ? (
                      <span className="font-normal text-muted">({d.label})</span>
                    ) : null}
                  </span>
                  <span className="font-medium tabular-nums text-ok">
                    {formatGb(d.freeBytes)} free
                  </span>
                </div>
                <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-paper-3">
                  <div
                    className={`h-full rounded-full ${
                      d.usedPercent > 90
                        ? "bg-danger"
                        : d.usedPercent > 75
                          ? "bg-warn"
                          : "bg-accent"
                    }`}
                    style={{ width: `${Math.min(100, d.usedPercent)}%` }}
                  />
                </div>
                <div className="mt-1.5 text-xs tabular-nums text-muted">
                  {formatGb(d.usedBytes)} used of {formatGb(d.totalBytes)}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

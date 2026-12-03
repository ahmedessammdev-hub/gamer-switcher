import { memo, useEffect, useState } from "react";
import {
  Check,
  CheckCircle2,
  ChevronDown,
  Clock,
  Copy,
  ExternalLink,
  FolderSync,
  Gamepad2,
  Globe,
  GripVertical,
  KeyRound,
  Lock,
  LogIn,
  MoreVertical,
  Play,
  RefreshCw,
  Settings2,
  ShieldAlert,
  Sparkles,
  Star,
  Trash2,
  VolumeX,
  WifiOff,
} from "lucide-react";
import { api } from "../lib/api";
import { resolveMediaSrc } from "../lib/media";
import type {
  AccountHealthStatus,
  AccountRecord,
  GameInfo,
  TotpCodeResult,
} from "../types";

const HEALTH_BADGES: Record<
  AccountHealthStatus,
  { label: string; cls: string }
> = {
  working: { label: "Working", cls: "bg-ok-soft text-ok" },
  wrong_password: { label: "Wrong password", cls: "bg-danger-soft text-danger" },
  needs_otp: { label: "Needs OTP", cls: "bg-warn-soft text-warn" },
  empty: { label: "Empty", cls: "bg-paper-3 text-muted" },
  banned: { label: "Banned", cls: "bg-danger-soft text-danger" },
};

interface AccountCardProps {
  account: AccountRecord;
  games: GameInfo[];
  switchingId: string | null;
  privacyMode: boolean;
  compactView: boolean;
  onSwitch: (account: AccountRecord, quickGameId?: string) => void;
  onToggleFavorite: (account: AccountRecord) => void;
  onDragStartCard: (accountId: string) => void;
  onDropOnCard: (targetAccountId: string) => void;
  onEdit: (account: AccountRecord) => void;
  onDelete: (account: AccountRecord) => void;
  onSyncConfig?: (account: AccountRecord) => void;
  onFetchWebLibrary?: (account: AccountRecord) => void;
  onRefreshStatus?: (account: AccountRecord) => void;
  onShortcutCreated?: (path: string) => void;
  onFirstTimeLogin?: (account: AccountRecord) => void;
  onPasswordCopied?: () => void;
  onInspectAccountGames?: (accountId: string) => void;
  onSetHealthStatus?: (
    account: AccountRecord,
    status: AccountHealthStatus | null,
  ) => void;
  onToggleSafeOffline?: (account: AccountRecord) => void;
}

function formatRelativeTime(iso: string | null): string | null {
  if (!iso) return null;
  const diffSec = Math.floor((Date.now() - new Date(iso).getTime()) / 1000);
  if (diffSec < 60) return "just now";
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}m ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return `${Math.floor(diffSec / 86400)}d ago`;
}

function formatHours(minutes?: number | null): string | null {
  if (!minutes || minutes <= 0) return null;
  if (minutes < 60) return `${minutes}m`;
  return `${Math.round(minutes / 60)}h`;
}

function GameBadgeIcon({ game }: { game: GameInfo }) {
  const [failed, setFailed] = useState(false);
  const src = !failed
    ? resolveMediaSrc(game.iconUrl) ??
      resolveMediaSrc(game.headerUrl) ??
      game.iconDataUrl
    : null;
  if (!src) {
    return <Gamepad2 className="h-3.5 w-3.5 shrink-0 text-accent" />;
  }
  return (
    <img
      src={src}
      alt=""
      decoding="async"
      onError={() => setFailed(true)}
      className="h-4 w-4 shrink-0 rounded-sm object-cover"
    />
  );
}

export const AccountCard = memo(function AccountCard({
  account,
  games,
  switchingId,
  privacyMode,
  compactView,
  onSwitch,
  onToggleFavorite,
  onDragStartCard,
  onDropOnCard,
  onEdit,
  onDelete,
  onSyncConfig,
  onFetchWebLibrary,
  onRefreshStatus,
  onShortcutCreated,
  onFirstTimeLogin,
  onPasswordCopied,
  onInspectAccountGames,
  onSetHealthStatus,
  onToggleSafeOffline,
}: AccountCardProps) {
  const isSwitching = switchingId === account.id;
  const [totp, setTotp] = useState<TotpCodeResult | null>(null);
  const [copiedTotp, setCopiedTotp] = useState(false);
  const [copiedPw, setCopiedPw] = useState(false);
  const [showMenu, setShowMenu] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [showQuickPlay, setShowQuickPlay] = useState(false);
  const [dragOver, setDragOver] = useState(false);

  const hasTotp = Boolean(account.totpSecret);

  // Fetch TOTP only once per 30s window; count down locally without hitting Rust IPC every second
  useEffect(() => {
    if (!hasTotp) {
      setTotp(null);
      return;
    }
    let cancelled = false;
    const fetchFresh = async () => {
      try {
        const res = await api.getTotpCode(account.id);
        if (!cancelled) setTotp(res);
      } catch {
        if (!cancelled) setTotp(null);
      }
    };
    fetchFresh();

    const timer = setInterval(() => {
      setTotp((prev) => {
        if (!prev) return prev;
        if (prev.remainingSeconds <= 1) {
          fetchFresh();
          return { ...prev, remainingSeconds: 30 };
        }
        return { ...prev, remainingSeconds: prev.remainingSeconds - 1 };
      });
    }, 1000);

    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [account.id, account.totpSecret, hasTotp]);

  const avatarSrc = resolveMediaSrc(account.avatarPath) ?? account.avatarDataUrl;

  const gamesById = new Map(games.map((g) => [g.id, g]));
  const combinedIds = Array.from(
    new Set([...account.pinnedGameIds, ...account.detectedGameIds]),
  );
  const associatedGames = combinedIds
    .map((id) => gamesById.get(id))
    .filter((g): g is GameInfo => Boolean(g))
    .sort((a, b) => {
      const aPinned = account.pinnedGameIds.includes(a.id) ? 1 : 0;
      const bPinned = account.pinnedGameIds.includes(b.id) ? 1 : 0;
      if (aPinned !== bPinned) return bPinned - aPinned;
      const aInst = a.installed ? 1 : 0;
      const bInst = b.installed ? 1 : 0;
      if (aInst !== bInst) return bInst - aInst;
      const aMins = account.gamePlaytimes?.[a.id] ?? a.playtimeMinutes ?? 0;
      const bMins = account.gamePlaytimes?.[b.id] ?? b.playtimeMinutes ?? 0;
      return bMins - aMins;
    });

  const extraDetectedCount = Math.max(
    0,
    combinedIds.length - associatedGames.length,
  );

  const launchTarget = account.launchOptions.launchGameId
    ? games.find((g) => g.id === account.launchOptions.launchGameId)
    : null;

  const initial = (account.displayName || account.username || "?")
    .charAt(0)
    .toUpperCase();

  const maskedUsername = privacyMode
    ? `${account.username.slice(0, 2)}••••••`
    : account.username;

  const handleCopyTotp = async () => {
    if (!totp) return;
    await navigator.clipboard.writeText(totp.code);
    setCopiedTotp(true);
    setTimeout(() => setCopiedTotp(false), 1800);
  };

  const handleCopyPassword = async () => {
    try {
      const pw = await api.getAccountPassword(account.id);
      await navigator.clipboard.writeText(pw);
      setCopiedPw(true);
      onPasswordCopied?.();
      setTimeout(() => setCopiedPw(false), 1800);
    } catch {
      // handled gracefully by toast or ignored
    } finally {
      setShowMenu(false);
    }
  };

  const handleCreateShortcut = async () => {
    setShowMenu(false);
    const path = await api.createAccountShortcut(
      account.id,
      account.launchOptions.launchGameId ?? undefined,
    );
    onShortcutCreated?.(path);
  };

  const relTime = formatRelativeTime(account.lastSwitchedAt);

  const dragProps = {
    draggable: true,
    onDragStart: () => onDragStartCard(account.id),
    onDragOver: (e: React.DragEvent) => {
      e.preventDefault();
      setDragOver(true);
    },
    onDragLeave: () => setDragOver(false),
    onDrop: (e: React.DragEvent) => {
      e.preventDefault();
      setDragOver(false);
      onDropOnCard(account.id);
    },
  };

  const onlineBadge =
    account.onlineState === "in-game" ? (
      <span className="inline-flex items-center gap-1 rounded-full bg-ok-soft px-2 py-0.5 text-xs font-medium text-ok">
        In-game
      </span>
    ) : account.onlineState === "online" ? (
      <span className="inline-flex items-center gap-1 rounded-full bg-accent-soft px-2 py-0.5 text-xs font-medium text-accent">
        Online
      </span>
    ) : null;

  if (compactView) {
    return (
      <div
        {...dragProps}
        className={`flex items-center justify-between gap-3 rounded-xl border px-3 py-2.5 transition-colors ${
          dragOver
            ? "border-accent"
            : account.isActive
              ? "border-ok/50 bg-ok-soft/40"
              : "border-rule bg-paper-2 hover:border-rule/80"
        }`}
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <GripVertical className="h-3.5 w-3.5 shrink-0 cursor-grab text-muted" />
          <button
            type="button"
            onClick={() => onToggleFavorite(account)}
            className="shrink-0 cursor-pointer text-muted hover:text-warn"
            title={account.isFavorite ? "Unpin favorite" : "Pin to top"}
          >
            <Star
              className={`h-3.5 w-3.5 ${
                account.isFavorite ? "fill-warn text-warn" : ""
              }`}
            />
          </button>
          {avatarSrc ? (
            <img
              src={avatarSrc}
              alt=""
              decoding="async"
              className="h-8 w-8 shrink-0 rounded-lg object-cover"
            />
          ) : (
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-xs font-semibold text-accent">
              {initial}
            </div>
          )}
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="truncate font-display text-sm font-medium text-ink">
                {account.displayName}
              </span>
              {account.isActive && (
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-ok" />
              )}
              {!account.sessionReady && (
                <span className="rounded bg-warn-soft px-1.5 py-0.5 text-xs font-medium text-warn">
                  Pending login
                </span>
              )}
              {onlineBadge}
              {account.vacBanned && (
                <span className="rounded bg-danger-soft px-1.5 py-0.5 text-xs font-medium text-danger">
                  VAC
                </span>
              )}
              {account.alias && (
                <span className="rounded bg-accent-soft px-1.5 py-0.5 text-xs text-accent">
                  {account.alias}
                </span>
              )}
              {account.groupTag && (
                <span className="rounded bg-paper-3 px-1.5 py-0.5 text-xs text-muted">
                  {account.groupTag}
                </span>
              )}
            </div>
            <div className="flex items-center gap-3 text-xs text-muted">
              <span className="truncate">@{maskedUsername}</span>
              <span className="shrink-0">{combinedIds.length} games</span>
            </div>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          {totp && (
            <button
              type="button"
              onClick={handleCopyTotp}
              className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg border border-rule bg-paper-3 px-2 py-1 font-mono text-xs text-warn hover:border-warn/50 cursor-pointer"
              title="Copy 2FA code"
            >
              <KeyRound className="h-3 w-3" />
              {copiedTotp ? "Copied" : privacyMode ? "•••••" : totp.code}
            </button>
          )}
          <button
            type="button"
            onClick={() => onEdit(account)}
            className="rounded-lg p-1.5 text-muted hover:bg-paper-3 hover:text-ink cursor-pointer"
          >
            <Settings2 className="h-3.5 w-3.5" />
          </button>
          {!account.sessionReady &&
          account.launcher === "steam" &&
          onFirstTimeLogin ? (
            <button
              type="button"
              onClick={() => onFirstTimeLogin(account)}
              className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-warn-soft px-3 py-1.5 text-xs font-semibold text-warn transition-colors hover:opacity-90 cursor-pointer"
            >
              <LogIn className="h-3 w-3" />
              Sign in (1st time)
            </button>
          ) : (
            <button
              type="button"
              onClick={() => onSwitch(account)}
              disabled={isSwitching}
              className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-accent px-3 py-1.5 text-xs font-semibold text-accent-ink transition-colors hover:opacity-90 disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw
                className={`h-3 w-3 ${isSwitching ? "motion-safe:animate-spin" : ""}`}
              />
              {account.isActive ? "Re-launch" : "Switch"}
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div
      {...dragProps}
      className={`group relative flex min-w-0 flex-col rounded-2xl border p-4 transition-colors ${
        dragOver
          ? "border-accent"
          : account.isActive
            ? "border-ok/50 bg-ok-soft/30"
            : "border-rule bg-paper-2 hover:border-accent/40"
      }`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <div
            title="Drag to reorder account"
            className="cursor-grab text-muted opacity-60 hover:opacity-100 active:cursor-grabbing"
          >
            <GripVertical className="h-4 w-4" />
          </div>

          {avatarSrc ? (
            <img
              src={avatarSrc}
              alt={account.displayName}
              loading="lazy"
              decoding="async"
              className={`h-11 w-11 shrink-0 rounded-lg object-cover ring-1 ${
                account.isActive ? "ring-ok/60" : "ring-rule"
              }`}
            />
          ) : (
            <div
              className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-base font-semibold ${
                account.isActive
                  ? "bg-ok-soft text-ok"
                  : "bg-accent-soft text-accent"
              }`}
            >
              {initial}
            </div>
          )}

          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <h3 className="truncate font-display text-sm font-medium text-ink">
                {account.displayName}
              </h3>
              {account.isActive && (
                <span className="inline-flex items-center gap-1 rounded-full bg-ok-soft px-2 py-0.5 text-xs font-medium text-ok">
                  <CheckCircle2 className="h-3 w-3" />
                  Active
                </span>
              )}
              {!account.sessionReady && (
                <span className="inline-flex items-center gap-1 rounded-full bg-warn-soft px-2 py-0.5 text-xs font-medium text-warn">
                  <Lock className="h-3 w-3" />
                  Pending login
                </span>
              )}
              {onlineBadge}
              {account.vacBanned && (
                <span className="inline-flex items-center gap-1 rounded-md bg-danger-soft px-1.5 py-0.5 text-xs font-medium text-danger">
                  <ShieldAlert className="h-3 w-3" />
                  VAC Ban
                </span>
              )}
              {account.tradeBanned && (
                <span className="rounded-md bg-danger-soft px-1.5 py-0.5 text-xs font-medium text-danger">
                  Trade Ban
                </span>
              )}
              {account.region && (
                <span className="inline-flex items-center gap-1 rounded-md bg-paper-3 px-1.5 py-0.5 text-xs font-medium text-ink-2">
                  <Globe className="h-3 w-3" />
                  {account.region}
                </span>
              )}
              {account.alias && (
                <span className="rounded-md bg-accent-soft px-2 py-0.5 text-xs font-medium text-accent">
                  {account.alias}
                </span>
              )}
              {account.groupTag && (
                <span className="rounded-md bg-paper-3 px-2 py-0.5 text-xs text-muted">
                  {account.groupTag}
                </span>
              )}
              {account.launchOptions.safeOfflineLock && (
                <span className="inline-flex items-center gap-1 rounded-md bg-warn-soft px-2 py-0.5 text-xs font-medium text-warn">
                  <Lock className="h-3 w-3" />
                  Offline lock
                </span>
              )}
              {account.healthStatus && HEALTH_BADGES[account.healthStatus] && (
                <span
                  className={`rounded-md px-2 py-0.5 text-xs font-medium ${HEALTH_BADGES[account.healthStatus].cls}`}
                >
                  {HEALTH_BADGES[account.healthStatus].label}
                </span>
              )}
              {account.customTags.map((tag) => (
                <span
                  key={tag}
                  className="rounded-md border border-rule-2 px-1.5 py-0.5 text-xs text-ink-2"
                >
                  {tag}
                </span>
              ))}
            </div>
            <div className="mt-0.5 flex flex-wrap items-center gap-3 text-xs text-muted">
              <span className="truncate">@{maskedUsername}</span>
              {!privacyMode && account.externalId && (
                <span className="font-mono text-xs text-muted">
                  {account.externalId}
                </span>
              )}
              {relTime && (
                <span className="inline-flex items-center gap-1">
                  <Clock className="h-3 w-3" /> {relTime}
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Top-right Favorite + Edit + Menu */}
        <div className="relative flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => onToggleFavorite(account)}
            title={account.isFavorite ? "Unpin favorite" : "Pin to top"}
            className="rounded-lg p-1.5 text-muted transition-colors hover:bg-paper-3 hover:text-warn cursor-pointer"
          >
            <Star
              className={`h-4 w-4 ${
                account.isFavorite ? "fill-warn text-warn" : ""
              }`}
            />
          </button>
          <button
            type="button"
            onClick={() => onEdit(account)}
            title="Configure games, 2FA and launch options"
            className="rounded-lg p-1.5 text-muted transition-colors hover:bg-paper-3 hover:text-ink cursor-pointer"
          >
            <Settings2 className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => setShowMenu((s) => !s)}
            className="rounded-lg p-1.5 text-muted transition-colors hover:bg-paper-3 hover:text-ink cursor-pointer"
          >
            <MoreVertical className="h-4 w-4" />
          </button>

          {showMenu && (
            <div
              onMouseLeave={() => {
                setShowMenu(false);
                setConfirmDelete(false);
              }}
              className="absolute right-0 top-9 z-30 w-60 rounded-xl border border-rule bg-paper-2 p-1.5"
            >
              {account.hasPassword && (
                <button
                  type="button"
                  onClick={handleCopyPassword}
                  className="flex w-full items-center gap-2 whitespace-nowrap rounded-lg px-2.5 py-2 text-left text-xs text-ink-2 transition-colors hover:bg-paper-3 cursor-pointer"
                >
                  {copiedPw ? (
                    <Check className="h-3.5 w-3.5 shrink-0 text-ok" />
                  ) : (
                    <Copy className="h-3.5 w-3.5 shrink-0 text-warn" />
                  )}
                  {copiedPw ? "Password copied" : "Copy password"}
                </button>
              )}
              <button
                type="button"
                onClick={handleCreateShortcut}
                className="flex w-full items-center gap-2 whitespace-nowrap rounded-lg px-2.5 py-2 text-left text-xs text-ink-2 transition-colors hover:bg-paper-3 cursor-pointer"
              >
                <ExternalLink className="h-3.5 w-3.5 shrink-0 text-accent" />
                Create desktop shortcut
              </button>
              {account.launcher === "steam" && onFetchWebLibrary && (
                <button
                  type="button"
                  onClick={() => {
                    setShowMenu(false);
                    onFetchWebLibrary(account);
                  }}
                  className="flex w-full items-center gap-2 whitespace-nowrap rounded-lg px-2.5 py-2 text-left text-xs text-ink-2 transition-colors hover:bg-paper-3 cursor-pointer"
                >
                  <Sparkles className="h-3.5 w-3.5 shrink-0 text-warn" />
                  Sync owned games
                </button>
              )}
              {account.launcher === "steam" && onRefreshStatus && (
                <button
                  type="button"
                  onClick={() => {
                    setShowMenu(false);
                    onRefreshStatus(account);
                  }}
                  className="flex w-full items-center gap-2 whitespace-nowrap rounded-lg px-2.5 py-2 text-left text-xs text-ink-2 transition-colors hover:bg-paper-3 cursor-pointer"
                >
                  <RefreshCw className="h-3.5 w-3.5 shrink-0 text-accent" />
                  Refresh online status
                </button>
              )}
              {account.launcher === "steam" && onSyncConfig && (
                <button
                  type="button"
                  onClick={() => {
                    setShowMenu(false);
                    onSyncConfig(account);
                  }}
                  className="flex w-full items-center gap-2 whitespace-nowrap rounded-lg px-2.5 py-2 text-left text-xs text-ink-2 transition-colors hover:bg-paper-3 cursor-pointer"
                >
                  <FolderSync className="h-3.5 w-3.5 shrink-0 text-ok" />
                  Copy game config to alt…
                </button>
              )}
              {onSetHealthStatus && (
                <>
                  <div className="my-1 border-t border-rule-2" />
                  <div className="px-2.5 py-1 text-xs font-medium text-muted">
                    Health status
                  </div>
                  <div className="grid grid-cols-2 gap-1 px-1.5 pb-1">
                    {(
                      [
                        ["working", "Working"],
                        ["wrong_password", "Bad pass"],
                        ["needs_otp", "Needs OTP"],
                        ["empty", "Empty"],
                      ] as const
                    ).map(([st, lbl]) => (
                      <button
                        key={st}
                        type="button"
                        onClick={() => {
                          setShowMenu(false);
                          onSetHealthStatus(
                            account,
                            account.healthStatus === st ? null : st,
                          );
                        }}
                        className={`rounded-md px-2 py-1 text-left text-xs cursor-pointer ${
                          account.healthStatus === st
                            ? "bg-accent-soft text-accent font-medium"
                            : "text-ink-2 hover:bg-paper-3"
                        }`}
                      >
                        {lbl}
                      </button>
                    ))}
                  </div>
                </>
              )}
              {onToggleSafeOffline && (
                <button
                  type="button"
                  onClick={() => {
                    setShowMenu(false);
                    onToggleSafeOffline(account);
                  }}
                  className="flex w-full items-center justify-between gap-2 whitespace-nowrap rounded-lg px-2.5 py-2 text-left text-xs text-ink-2 transition-colors hover:bg-paper-3 cursor-pointer"
                >
                  <span className="inline-flex items-center gap-2">
                    <WifiOff className="h-3.5 w-3.5 shrink-0 text-warn" />
                    Safe offline lock
                  </span>
                  {account.launchOptions.safeOfflineLock && (
                    <Check className="h-3.5 w-3.5 text-ok" />
                  )}
                </button>
              )}
              <div className="my-1 border-t border-rule-2" />
              {!confirmDelete ? (
                <button
                  type="button"
                  onClick={() => setConfirmDelete(true)}
                  className="flex w-full items-center gap-2 whitespace-nowrap rounded-lg px-2.5 py-2 text-left text-xs text-danger transition-colors hover:bg-danger-soft cursor-pointer"
                >
                  <Trash2 className="h-3.5 w-3.5 shrink-0" />
                  Remove account
                </button>
              ) : (
                <div className="flex items-center gap-1.5 px-1.5 py-1">
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmDelete(false);
                      setShowMenu(false);
                      onDelete(account);
                    }}
                    className="flex-1 whitespace-nowrap rounded-lg bg-danger px-2.5 py-1.5 text-center text-xs font-semibold text-paper hover:opacity-90 cursor-pointer"
                  >
                    Confirm remove
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(false)}
                    className="rounded-lg px-2.5 py-1.5 text-xs text-muted hover:text-ink cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Live 2FA / Steam Guard Bar */}
      {totp && (
        <div className="mt-3 flex items-center justify-between rounded-lg border border-warn/30 bg-warn-soft px-3 py-1.5">
          <div className="flex items-center gap-2">
            <KeyRound className="h-3.5 w-3.5 text-warn" />
            <span className="text-xs text-ink-2">
              {account.totpIsSteam ? "Steam Guard:" : "2FA Code:"}
            </span>
            <span className="font-mono text-sm font-semibold text-warn">
              {privacyMode ? "•••••" : totp.code}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-xs tabular-nums text-muted">
              {totp.remainingSeconds} sec
            </span>
            <button
              type="button"
              onClick={handleCopyTotp}
              className="inline-flex items-center gap-1 whitespace-nowrap rounded bg-paper-2 px-2 py-0.5 text-xs font-medium text-ink transition-colors hover:bg-paper-3 cursor-pointer"
            >
              {copiedTotp ? (
                <>
                  <Check className="h-3 w-3 text-ok" /> Copied
                </>
              ) : (
                <>
                  <Copy className="h-3 w-3" /> Copy
                </>
              )}
            </button>
          </div>
        </div>
      )}

      {/* Owned & Pinned Games with real game icons & playtime hours */}
      <div className="mt-3 flex flex-wrap items-center gap-1.5">
        {associatedGames.length > 0 ? (
          <>
            {associatedGames.slice(0, 8).map((g) => {
              const isPinned = account.pinnedGameIds.includes(g.id);
              const mins = account.gamePlaytimes?.[g.id] ?? g.playtimeMinutes;
              const hoursLabel = formatHours(mins);
              return (
                <span
                  key={g.id}
                  className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-1 text-xs ${
                    isPinned
                      ? "border-accent/40 bg-accent-soft text-accent"
                      : "border-rule-2 bg-paper-3 text-ink-2"
                  }`}
                >
                  <GameBadgeIcon game={g} />
                  <span className="max-w-[135px] truncate">{g.name}</span>
                  {hoursLabel && (
                    <span className="text-xs text-muted">{hoursLabel}</span>
                  )}
                </span>
              );
            })}
            {associatedGames.length + extraDetectedCount > 8 &&
              (onInspectAccountGames ? (
                <button
                  type="button"
                  onClick={() => onInspectAccountGames(account.id)}
                  title="Open all games for this account in Games hub"
                  className="rounded-md bg-paper-3 px-2 py-1 text-xs text-accent hover:bg-accent-soft cursor-pointer"
                >
                  +{associatedGames.length + extraDetectedCount - 8} more
                </button>
              ) : (
                <span className="rounded-md bg-paper-3 px-2 py-1 text-xs text-muted">
                  +{associatedGames.length + extraDetectedCount - 8} more
                </span>
              ))}
          </>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            {combinedIds.length > 0 && (
              <span className="rounded-md bg-paper-3 px-2 py-1 text-xs text-muted">
                {combinedIds.length} library games
              </span>
            )}
            <button
              type="button"
              onClick={() => onEdit(account)}
              className="whitespace-nowrap text-xs text-muted transition-colors hover:text-ink cursor-pointer"
            >
              + Pin games to account
            </button>
          </div>
        )}
      </div>

      {/* Launch Flags & Switch + Quick Play Button */}
      <div className="mt-4 flex items-center justify-between gap-3 border-t border-rule-2 pt-3">
        <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted">
          {account.launchOptions.silent && (
            <span className="inline-flex items-center gap-1 rounded bg-paper-3 px-1.5 py-0.5">
              <VolumeX className="h-3 w-3" /> Silent
            </span>
          )}
          {account.launchOptions.offlineMode && (
            <span className="inline-flex items-center gap-1 rounded bg-paper-3 px-1.5 py-0.5">
              <WifiOff className="h-3 w-3" /> Offline
            </span>
          )}
          {launchTarget && (
            <span className="inline-flex items-center gap-1 rounded bg-accent-soft px-1.5 py-0.5 text-accent">
              <Play className="h-3 w-3" /> {launchTarget.name}
            </span>
          )}
          {account.switchCount > 0 && (
            <span>{account.switchCount}× switched</span>
          )}
        </div>

        <div className="relative flex items-center">
          {!account.sessionReady &&
          account.launcher === "steam" &&
          onFirstTimeLogin ? (
            <button
              type="button"
              onClick={() => onFirstTimeLogin(account)}
              className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-warn-soft px-3.5 py-1.5 text-xs font-semibold text-warn transition-colors hover:opacity-90 cursor-pointer"
            >
              <LogIn className="h-3.5 w-3.5" />
              Sign in (1st time)
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={() => onSwitch(account)}
                disabled={isSwitching}
                className={`inline-flex items-center gap-1.5 whitespace-nowrap px-3.5 py-1.5 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50 ${
                  games.length > 0 ? "rounded-l-lg" : "rounded-lg"
                } ${
                  account.isActive
                    ? "bg-paper-3 text-ink hover:bg-rule"
                    : "bg-accent text-accent-ink hover:opacity-90"
                }`}
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${isSwitching ? "motion-safe:animate-spin" : ""}`}
                />
                {isSwitching
                  ? "Switching…"
                  : account.isActive
                    ? "Re-launch"
                    : "Switch account"}
              </button>

              {games.length > 0 && (
                <button
                  type="button"
                  disabled={isSwitching}
                  onClick={() => setShowQuickPlay((v) => !v)}
                  title="Switch and immediately launch a game"
                  className={`inline-flex items-center rounded-r-lg border-l px-2 py-1.5 text-xs transition-colors cursor-pointer ${
                    account.isActive
                      ? "border-rule bg-paper-3 text-ink-2 hover:bg-rule"
                      : "border-accent-ink/20 bg-accent text-accent-ink hover:opacity-90"
                  }`}
                >
                  <ChevronDown className="h-3.5 w-3.5" />
                </button>
              )}
            </>
          )}

          {showQuickPlay && (
            <div
              onMouseLeave={() => setShowQuickPlay(false)}
              className="absolute bottom-9 right-0 z-30 max-h-56 w-56 overflow-y-auto rounded-xl border border-rule bg-paper-2 p-1.5"
            >
              <div className="px-2 py-1 text-xs font-medium text-muted">
                Switch and play
              </div>
              {games.map((g) => (
                <button
                  key={g.id}
                  type="button"
                  onClick={() => {
                    setShowQuickPlay(false);
                    onSwitch(account, g.id);
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-ink-2 transition-colors hover:bg-accent-soft hover:text-accent cursor-pointer"
                >
                  <Play className="h-3 w-3 shrink-0 text-ok" />
                  <span className="truncate">{g.name}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
});

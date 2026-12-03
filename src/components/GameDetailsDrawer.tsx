import { useEffect, useState } from "react";
import {
  AlertTriangle,
  Bookmark,
  CheckCircle2,
  Download,
  Gamepad2,
  HardDrive,
  Play,
  Star,
  X,
} from "lucide-react";
import { api } from "../lib/api";
import { resolveMediaSrc } from "../lib/media";
import type {
  AccountRecord,
  DriveInfo,
  GameInfo,
  SteamGameDetails,
} from "../types";

interface GameDetailsDrawerProps {
  game: GameInfo;
  linkedAccounts: AccountRecord[];
  drives: DriveInfo[];
  bookmarked: boolean;
  switchingId: string | null;
  privacyMode: boolean;
  onClose: () => void;
  onToggleBookmark: () => void;
  onSwitchAndPlay: (account: AccountRecord, gameId: string) => void;
  onInstallGame: (account: AccountRecord, gameId: string) => void;
}

function formatGb(bytes: number | null | undefined): string {
  if (!bytes || bytes <= 0) return "Unknown";
  const gb = bytes / (1024 * 1024 * 1024);
  if (gb >= 1) return `${gb.toFixed(1)} GB`;
  return `${Math.round(bytes / (1024 * 1024))} MB`;
}

function formatHours(mins?: number | null): string | null {
  if (!mins || mins <= 0) return null;
  if (mins < 60) return `${mins}m`;
  return `${Math.round(mins / 60)}h`;
}

export function GameDetailsDrawer({
  game,
  linkedAccounts,
  drives,
  bookmarked,
  switchingId,
  privacyMode,
  onClose,
  onToggleBookmark,
  onSwitchAndPlay,
  onInstallGame,
}: GameDetailsDrawerProps) {
  const [details, setDetails] = useState<SteamGameDetails | null>(null);
  const [loading, setLoading] = useState(game.launcher === "steam");

  useEffect(() => {
    if (game.launcher !== "steam") {
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    api
      .getSteamGameDetails(game.id)
      .then((res) => {
        if (!cancelled) setDetails(res);
      })
      .catch(() => {
        // Optional metadata; gracefully degrade to local depot info
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [game.id, game.launcher]);

  const headerSrc =
    resolveMediaSrc(game.headerUrl) ?? details?.headerImage ?? null;
  const logoSrc = resolveMediaSrc(game.logoUrl);

  const requiredDisk = game.diskBytes ?? game.sizeBytes ?? null;
  const bestDrive = drives.reduce<DriveInfo | null>(
    (best, d) => (!best || d.freeBytes > best.freeBytes ? d : best),
    null,
  );
  const fitsOnDrive =
    requiredDisk && bestDrive ? bestDrive.freeBytes >= requiredDisk : true;

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-paper/75">
      <div className="flex h-full w-full max-w-lg flex-col border-l border-rule bg-paper-2">
        {/* Hero Artwork */}
        <div className="relative aspect-[460/215] w-full shrink-0 overflow-hidden bg-paper-3">
          {headerSrc ? (
            <img
              src={headerSrc}
              alt={game.name}
              loading="eager"
              fetchPriority="high"
              decoding="async"
              className="h-full w-full object-cover"
            />
          ) : (
            <div className="flex h-full w-full items-center justify-center text-muted">
              <Gamepad2 className="h-12 w-12 opacity-40" />
            </div>
          )}
          <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-paper-2 via-paper-2/40 to-transparent" />
          <div className="absolute right-3 top-3 flex items-center gap-1.5">
            <button
              type="button"
              onClick={onToggleBookmark}
              title={bookmarked ? "Remove from download queue" : "Add to download queue"}
              className={`inline-flex items-center gap-1 whitespace-nowrap rounded-lg border px-2.5 py-1.5 text-xs font-medium cursor-pointer ${
                bookmarked
                  ? "border-accent bg-accent text-accent-ink"
                  : "border-rule bg-paper/90 text-ink hover:bg-paper"
              }`}
            >
              <Bookmark className={`h-3.5 w-3.5 ${bookmarked ? "fill-current" : ""}`} />
              {bookmarked ? "In queue" : "Queue"}
            </button>
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-rule bg-paper/90 p-1.5 text-ink hover:bg-paper cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="absolute bottom-3 left-4 right-4">
            {logoSrc && (
              <img
                src={logoSrc}
                alt=""
                className="mb-1.5 max-h-10 max-w-[200px] object-contain object-left"
              />
            )}
            <h2 className="font-display text-lg font-semibold text-ink">
              {details?.name ?? game.name}
            </h2>
          </div>
        </div>

        {/* Scrollable Details */}
        <div className="flex-1 space-y-5 overflow-y-auto p-5">
          {/* Size & Drive Check */}
          <div className="grid grid-cols-2 gap-3">
            <div className="rounded-xl border border-rule bg-paper p-3">
              <div className="flex items-center gap-1.5 text-xs text-muted">
                <Download className="h-3.5 w-3.5 text-accent" />
                Steam download
              </div>
              <div className="mt-1 font-display text-base font-semibold tabular-nums text-ink">
                {game.downloadBytes
                  ? formatGb(game.downloadBytes)
                  : game.installed
                    ? "Installed"
                    : "Checking…"}
              </div>
            </div>

            <div className="rounded-xl border border-rule bg-paper p-3">
              <div className="flex items-center gap-1.5 text-xs text-muted">
                <HardDrive className="h-3.5 w-3.5 text-accent" />
                Disk required
              </div>
              <div className="mt-1 font-display text-base font-semibold tabular-nums text-ink">
                {requiredDisk
                  ? formatGb(requiredDisk)
                  : details?.storageRequirement ?? "Unknown"}
              </div>
            </div>
          </div>

          {!game.installed && bestDrive && requiredDisk && (
            <div
              className={`flex items-center gap-2 rounded-xl border px-3.5 py-2.5 text-xs ${
                fitsOnDrive
                  ? "border-ok/40 bg-ok-soft text-ok"
                  : "border-warn/40 bg-warn-soft text-warn"
              }`}
            >
              {fitsOnDrive ? (
                <CheckCircle2 className="h-4 w-4 shrink-0" />
              ) : (
                <AlertTriangle className="h-4 w-4 shrink-0" />
              )}
              <span>
                {fitsOnDrive
                  ? `Fits cleanly on ${bestDrive.letter} (${formatGb(bestDrive.freeBytes)} free)`
                  : `Warning: needs ${formatGb(requiredDisk)}, largest free space is ${formatGb(bestDrive.freeBytes)} on ${bestDrive.letter}`}
              </span>
            </div>
          )}

          {/* Reviews & Genres */}
          {loading ? (
            <div className="space-y-2 rounded-xl border border-rule bg-paper p-4">
              <div className="h-3 w-1/2 rounded bg-paper-3 motion-safe:animate-pulse" />
              <div className="h-3 w-full rounded bg-paper-3 motion-safe:animate-pulse" />
            </div>
          ) : (
            details && (
              <div className="space-y-3 rounded-xl border border-rule bg-paper p-4">
                {(details.reviewSummary || details.releaseDate) && (
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    {details.reviewSummary && (
                      <span className="inline-flex items-center gap-1.5 rounded-md bg-accent-soft px-2 py-0.5 font-medium text-accent">
                        <Star className="h-3 w-3" />
                        {details.reviewSummary}
                        {details.reviewPercent !== null
                          ? ` (${details.reviewPercent}%)`
                          : ""}
                      </span>
                    )}
                    {details.releaseDate && (
                      <span className="text-muted">{details.releaseDate}</span>
                    )}
                  </div>
                )}

                {details.shortDescription && (
                  <p className="text-xs leading-relaxed text-ink-2">
                    {details.shortDescription}
                  </p>
                )}

                {(details.genres.length > 0 || details.categories.length > 0) && (
                  <div className="flex flex-wrap gap-1.5">
                    {details.genres.map((g) => (
                      <span
                        key={g}
                        className="rounded-md bg-paper-3 px-2 py-0.5 text-xs text-ink-2"
                      >
                        {g}
                      </span>
                    ))}
                    {details.categories.slice(0, 3).map((c) => (
                      <span
                        key={c}
                        className="rounded-md border border-rule-2 px-2 py-0.5 text-xs text-muted"
                      >
                        {c}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            )
          )}

          {/* Linked Accounts */}
          <div className="space-y-2">
            <h3 className="text-xs font-medium text-muted">
              Accounts owning this game ({linkedAccounts.length})
            </h3>
            {linkedAccounts.length === 0 ? (
              <p className="rounded-xl border border-dashed border-rule-2 p-3 text-xs text-muted">
                No linked accounts yet.
              </p>
            ) : (
              <div className="space-y-2">
                {linkedAccounts.map((acc) => {
                  const hours = formatHours(acc.gamePlaytimes?.[game.id]);
                  const isBusy = switchingId === acc.id;
                  return (
                    <div
                      key={acc.id}
                      className="flex items-center justify-between gap-3 rounded-xl border border-rule bg-paper p-3"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="truncate text-xs font-medium text-ink">
                            {acc.displayName}
                          </span>
                          {acc.isActive && (
                            <span className="rounded bg-ok-soft px-1.5 py-0.5 text-xs text-ok">
                              Active
                            </span>
                          )}
                        </div>
                        <div className="mt-0.5 text-xs text-muted">
                          @{privacyMode ? "••••••" : acc.username}
                          {hours ? ` · ${hours} played` : ""}
                        </div>
                      </div>

                      {game.installed ? (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => onSwitchAndPlay(acc, game.id)}
                          className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-accent px-3 py-1.5 text-xs font-semibold text-accent-ink hover:opacity-90 disabled:opacity-50 cursor-pointer"
                        >
                          <Play className="h-3 w-3" />
                          Switch and play
                        </button>
                      ) : game.launcher === "steam" ? (
                        <button
                          type="button"
                          disabled={isBusy || !acc.sessionReady}
                          onClick={() => onInstallGame(acc, game.id)}
                          className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-accent px-3 py-1.5 text-xs font-semibold text-accent-ink hover:opacity-90 disabled:opacity-50 cursor-pointer"
                        >
                          <Download className="h-3 w-3" />
                          Switch and install
                        </button>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

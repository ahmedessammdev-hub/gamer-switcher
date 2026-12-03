import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import {
  CheckCircle2,
  CornerDownLeft,
  Download,
  Gamepad2,
  Play,
  Search,
  Zap,
} from "lucide-react";
import { api } from "./lib/api";
import { resolveMediaSrc } from "./lib/media";
import type { AccountRecord, GameInfo, LauncherId } from "./types";

const LAUNCHER_LABELS: Record<LauncherId, string> = {
  steam: "Steam",
  epic: "Epic",
  battle_net: "Battle.net",
  riot: "Riot",
  ubisoft: "Ubisoft",
  ea: "EA App",
};

function formatSize(bytes: number | null | undefined): string | null {
  if (!bytes || bytes <= 0) return null;
  const gb = bytes / (1024 * 1024 * 1024);
  if (gb >= 1) return `${gb.toFixed(1)} GB`;
  return `${Math.round(bytes / (1024 * 1024))} MB`;
}

type SpotlightEntry =
  | { kind: "account"; acc: AccountRecord }
  | { kind: "game"; game: GameInfo; owner: AccountRecord };

export function Spotlight() {
  const [accounts, setAccounts] = useState<AccountRecord[]>([]);
  const [allGames, setAllGames] = useState<GameInfo[]>([]);
  const [query, setQuery] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [switching, setSwitching] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const loadAll = useCallback(async () => {
    try {
      const [allAccounts, hubGames, settings] = await Promise.all([
        api.listAccounts(),
        api.listAllGamesHub(false),
        api.getSettings(),
      ]);
      setAccounts(allAccounts);
      setAllGames(hubGames);
      document.documentElement.setAttribute("data-theme", settings.theme);
    } catch {
      // ignore spotlight load errors
    }
  }, []);

  useEffect(() => {
    if (document.visibilityState === "visible") {
      loadAll();
      inputRef.current?.focus();
    }
    const unlisten = listen("accounts-updated", () => {
      if (document.visibilityState === "visible") {
        loadAll();
      }
    });
    const onFocus = () => {
      setQuery("");
      setSelectedIndex(0);
      loadAll();
      setTimeout(() => inputRef.current?.focus(), 30);
    };
    window.addEventListener("focus", onFocus);
    return () => {
      unlisten.then((fn) => fn());
      window.removeEventListener("focus", onFocus);
    };
  }, [loadAll]);

  const entries = useMemo<SpotlightEntry[]>(() => {
    const q = query.trim().toLowerCase();
    const out: SpotlightEntry[] = [];

    const matchedAccounts = accounts
      .filter((acc) => {
        if (!q) return acc.sessionReady;
        return (
          acc.displayName.toLowerCase().includes(q) ||
          acc.username.toLowerCase().includes(q) ||
          (acc.alias?.toLowerCase().includes(q) ?? false) ||
          LAUNCHER_LABELS[acc.launcher].toLowerCase().includes(q)
        );
      })
      .slice(0, q ? 6 : 12);

    for (const acc of matchedAccounts) {
      out.push({ kind: "account", acc });
    }

    if (q) {
      const matchedGames = allGames
        .filter((g) => g.name.toLowerCase().includes(q))
        .slice(0, 12);
      for (const game of matchedGames) {
        const owners = accounts
          .filter(
            (a) =>
              a.launcher === game.launcher &&
              a.sessionReady &&
              (a.pinnedGameIds.includes(game.id) ||
                a.detectedGameIds.includes(game.id)),
          )
          .sort(
            (a, b) =>
              Number(b.isActive) - Number(a.isActive) ||
              (b.gamePlaytimes?.[game.id] ?? 0) -
                (a.gamePlaytimes?.[game.id] ?? 0),
          );
        if (owners[0]) {
          out.push({ kind: "game", game, owner: owners[0] });
        }
      }
    }

    return out;
  }, [accounts, allGames, query]);

  const handleSelectEntry = async (entry: SpotlightEntry) => {
    setSwitching(true);
    try {
      if (entry.kind === "account") {
        await api.switchAccount(entry.acc.id, undefined, true);
      } else if (entry.game.installed) {
        await api.switchAccount(
          entry.owner.id,
          { ...entry.owner.launchOptions, launchGameId: entry.game.id },
          true,
        );
      } else if (entry.game.launcher === "steam") {
        await api.installSteamGame(entry.owner.id, entry.game.id);
      } else {
        await api.switchAccount(entry.owner.id, undefined, true);
      }
      await api.hideSpotlightWindow();
    } finally {
      setSwitching(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      api.hideSpotlightWindow();
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      setSelectedIndex((i) => Math.min(i + 1, Math.max(0, entries.length - 1)));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setSelectedIndex((i) => Math.max(i - 1, 0));
    } else if (e.key === "Enter" && entries[selectedIndex]) {
      e.preventDefault();
      handleSelectEntry(entries[selectedIndex]);
    }
  };

  return (
    <div
      onKeyDown={handleKeyDown}
      className="flex h-screen flex-col overflow-hidden rounded-2xl border border-rule bg-paper text-ink"
    >
      <div className="flex items-center gap-3 border-b border-rule px-4 py-3.5">
        <Zap className="h-4 w-4 shrink-0 text-accent" />
        <input
          ref={inputRef}
          type="text"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setSelectedIndex(0);
          }}
          placeholder="Search games to play/install, or accounts to switch…"
          className="flex-1 bg-transparent text-sm text-ink placeholder:text-muted focus:outline-none"
        />
        <kbd className="rounded border border-rule bg-paper-2 px-1.5 py-0.5 font-mono text-xs text-muted">
          ESC
        </kbd>
      </div>

      <div className="flex-1 space-y-1 overflow-y-auto p-2">
        {entries.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center text-xs text-muted">
            <Search className="mb-2 h-5 w-5" />
            No matching account or game found
          </div>
        ) : (
          entries.map((entry, idx) => {
            const active = idx === selectedIndex;
            if (entry.kind === "account") {
              const { acc } = entry;
              const avatarSrc =
                resolveMediaSrc(acc.avatarPath) ?? acc.avatarDataUrl;
              return (
                <button
                  key={`acc-${acc.id}`}
                  type="button"
                  onClick={() => handleSelectEntry(entry)}
                  disabled={switching}
                  className={`flex w-full items-center justify-between rounded-xl border px-3 py-2.5 text-left transition-colors cursor-pointer ${
                    active
                      ? "border-accent/50 bg-accent-soft text-ink"
                      : "border-transparent text-ink-2 hover:bg-paper-2"
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-3">
                    {avatarSrc ? (
                      <img
                        src={avatarSrc}
                        alt=""
                        className="h-8 w-8 rounded-lg object-cover"
                      />
                    ) : (
                      <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-paper-3 text-xs font-semibold text-accent">
                        {acc.displayName.charAt(0).toUpperCase()}
                      </div>
                    )}
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="truncate text-xs font-semibold">
                          {acc.displayName}
                        </span>
                        <span className="rounded bg-paper-3 px-1.5 py-0.5 text-xs text-muted">
                          {LAUNCHER_LABELS[acc.launcher]}
                        </span>
                        {acc.isActive && (
                          <CheckCircle2 className="h-3.5 w-3.5 text-ok" />
                        )}
                      </div>
                      <div className="flex items-center gap-2 truncate text-xs text-muted">
                        <span>@{acc.username}</span>
                        {acc.alias && <span>{acc.alias}</span>}
                      </div>
                    </div>
                  </div>
                  <CornerDownLeft className="h-3.5 w-3.5 shrink-0 text-muted" />
                </button>
              );
            }

            const { game, owner } = entry;
            const iconSrc =
              resolveMediaSrc(game.iconUrl) ??
              resolveMediaSrc(game.headerUrl) ??
              game.iconDataUrl;
            const sizeLabel = game.installed
              ? formatSize(game.sizeBytes ?? game.diskBytes)
              : formatSize(game.downloadBytes ?? game.diskBytes);

            return (
              <button
                key={`game-${game.launcher}-${game.id}`}
                type="button"
                onClick={() => handleSelectEntry(entry)}
                disabled={switching}
                className={`flex w-full items-center justify-between rounded-xl border px-3 py-2.5 text-left transition-colors cursor-pointer ${
                  active
                    ? "border-accent/50 bg-accent-soft text-ink"
                    : "border-transparent text-ink-2 hover:bg-paper-2"
                }`}
              >
                <div className="flex min-w-0 items-center gap-3">
                  {iconSrc ? (
                    <img
                      src={iconSrc}
                      alt=""
                      className="h-8 w-8 rounded-lg object-cover"
                    />
                  ) : (
                    <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-paper-3 text-accent">
                      <Gamepad2 className="h-4 w-4" />
                    </div>
                  )}
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="truncate text-xs font-semibold">
                        {game.name}
                      </span>
                      {game.installed ? (
                        <span className="inline-flex items-center gap-1 rounded bg-ok-soft px-1.5 py-0.5 text-xs text-ok">
                          <Play className="h-2.5 w-2.5" />
                          Play
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded bg-paper-3 px-1.5 py-0.5 text-xs text-accent">
                          <Download className="h-2.5 w-2.5" />
                          Install{sizeLabel ? ` (${sizeLabel})` : ""}
                        </span>
                      )}
                    </div>
                    <div className="truncate text-xs text-muted">
                      via {owner.displayName} · {LAUNCHER_LABELS[game.launcher]}
                    </div>
                  </div>
                </div>
                <CornerDownLeft className="h-3.5 w-3.5 shrink-0 text-muted" />
              </button>
            );
          })
        )}
      </div>
    </div>
  );
}

export default Spotlight;

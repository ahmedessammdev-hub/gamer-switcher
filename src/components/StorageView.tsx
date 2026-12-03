import { useMemo, useState } from "react";
import {
  FolderOpen,
  Gamepad2,
  HardDrive,
  RefreshCw,
  Search,
  Trash2,
} from "lucide-react";
import { api } from "../lib/api";
import { resolveMediaSrc } from "../lib/media";
import type { DriveInfo, GameInfo } from "../types";
import { LauncherIcon } from "./LauncherIcon";

interface StorageViewProps {
  drives: DriveInfo[];
  games: GameInfo[];
  onRefresh: () => void;
  onNotify: (type: "ok" | "err", text: string) => void;
}

function formatGb(bytes: number | null | undefined): string {
  if (!bytes || bytes <= 0) return "—";
  const gb = bytes / (1024 * 1024 * 1024);
  if (gb >= 1) return `${gb.toFixed(1)} GB`;
  return `${Math.round(bytes / (1024 * 1024))} MB`;
}

export function StorageView({
  drives,
  games,
  onRefresh,
  onNotify,
}: StorageViewProps) {
  const [query, setQuery] = useState("");

  const installedGames = useMemo(() => {
    const q = query.trim().toLowerCase();
    return games
      .filter((g) => g.installed)
      .filter((g) => !q || g.name.toLowerCase().includes(q))
      .sort(
        (a, b) =>
          (b.sizeBytes ?? b.diskBytes ?? 0) -
          (a.sizeBytes ?? a.diskBytes ?? 0),
      );
  }, [games, query]);

  const totalInstalledBytes = useMemo(
    () =>
      installedGames.reduce(
        (sum, g) => sum + (g.sizeBytes ?? g.diskBytes ?? 0),
        0,
      ),
    [installedGames],
  );

  const handleOpenFolder = async (dir: string) => {
    try {
      await api.openFolderInExplorer(dir);
    } catch (err) {
      onNotify("err", String(err));
    }
  };

  const handleUninstallSteam = async (appId: string, name: string) => {
    try {
      await api.uninstallSteamGame(appId);
      onNotify("ok", `Opened Steam uninstall dialog for ${name}`);
    } catch (err) {
      onNotify("err", String(err));
    }
  };

  return (
    <div className="flex flex-1 flex-col overflow-hidden">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-rule px-6 py-4">
        <div>
          <h2 className="font-display text-lg font-medium text-ink">
            Storage and drives
          </h2>
          <p className="text-xs text-muted">
            {installedGames.length} installed games using{" "}
            {formatGb(totalInstalledBytes)}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <div className="relative">
            <Search className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter installed games…"
              className="h-9 w-52 rounded-lg border border-rule bg-paper-2 pl-8 pr-3 text-xs text-ink placeholder:text-muted focus:border-accent focus:outline-none"
            />
          </div>
          <button
            type="button"
            onClick={onRefresh}
            className="inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-lg border border-rule bg-paper-2 px-3 text-xs font-medium text-ink-2 hover:bg-paper-3 cursor-pointer"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </button>
        </div>
      </header>

      <div className="flex-1 space-y-6 overflow-y-auto p-6">
        {/* Drives Grid */}
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          {drives.map((d) => (
            <div
              key={d.letter}
              className="rounded-2xl border border-rule bg-paper-2 p-4"
            >
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <HardDrive className="h-4 w-4 text-accent" />
                  <span className="font-display text-sm font-semibold text-ink">
                    {d.letter}{" "}
                    {d.label ? (
                      <span className="font-normal text-muted">
                        ({d.label})
                      </span>
                    ) : null}
                  </span>
                </div>
                <span className="rounded bg-paper-3 px-2 py-0.5 text-xs tabular-nums text-muted">
                  {Math.round(d.usedPercent)}% full
                </span>
              </div>
              <div className="mt-3 h-2.5 w-full overflow-hidden rounded-full bg-paper-3">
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
              <div className="mt-2 flex items-center justify-between text-xs tabular-nums">
                <span className="font-medium text-ok">
                  {formatGb(d.freeBytes)} free
                </span>
                <span className="text-muted">{formatGb(d.totalBytes)} total</span>
              </div>
            </div>
          ))}
        </div>

        {/* Installed Games Table */}
        <div className="overflow-hidden rounded-2xl border border-rule bg-paper-2">
          <div className="border-b border-rule px-4 py-3 text-xs font-medium text-muted">
            Installed games by disk usage ({installedGames.length})
          </div>
          {installedGames.length === 0 ? (
            <div className="p-8 text-center text-xs text-muted">
              No installed games match your filter.
            </div>
          ) : (
            <table className="w-full text-left text-xs">
              <thead className="border-b border-rule bg-paper-3 text-muted">
                <tr>
                  <th className="px-4 py-2.5 font-medium">Game</th>
                  <th className="px-4 py-2.5 font-medium">Launcher</th>
                  <th className="px-4 py-2.5 font-medium">Install folder</th>
                  <th className="px-4 py-2.5 font-medium text-right">Size</th>
                  <th className="px-4 py-2.5 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-rule-2">
                {installedGames.map((g, idx) => {
                  const iconSrc =
                    resolveMediaSrc(g.iconUrl) ??
                    resolveMediaSrc(g.headerUrl) ??
                    g.iconDataUrl;
                  return (
                    <tr key={`${g.launcher}-${g.id}`} className="hover:bg-paper/40">
                      <td className="px-4 py-2.5">
                        <div className="flex items-center gap-2.5">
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
                          <span className="font-medium text-ink">{g.name}</span>
                        </div>
                      </td>
                      <td className="px-4 py-2.5 text-ink-2">
                        <span className="inline-flex items-center gap-1.5">
                          <LauncherIcon
                            launcher={g.launcher}
                            className="h-3.5 w-3.5 text-accent"
                          />
                          {g.launcher}
                        </span>
                      </td>
                      <td className="max-w-xs truncate px-4 py-2.5 font-mono text-muted">
                        {g.installDir ?? "—"}
                      </td>
                      <td className="px-4 py-2.5 text-right font-medium tabular-nums text-ink">
                        {formatGb(g.sizeBytes ?? g.diskBytes)}
                      </td>
                      <td className="px-4 py-2.5">
                        <div className="flex items-center justify-end gap-1.5">
                          {g.installDir && (
                            <button
                              type="button"
                              onClick={() => handleOpenFolder(g.installDir!)}
                              className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg border border-rule bg-paper px-2.5 py-1 text-xs text-ink-2 hover:text-ink cursor-pointer"
                            >
                              <FolderOpen className="h-3 w-3" />
                              Folder
                            </button>
                          )}
                          {g.launcher === "steam" && (
                            <button
                              type="button"
                              onClick={() =>
                                handleUninstallSteam(g.id, g.name)
                              }
                              className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg border border-danger/40 bg-danger-soft px-2.5 py-1 text-xs text-danger hover:opacity-90 cursor-pointer"
                            >
                              <Trash2 className="h-3 w-3" />
                              Uninstall
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
}

import { useState } from "react";
import { FolderSync, X } from "lucide-react";
import { api } from "../lib/api";
import type { AccountRecord, GameInfo } from "../types";

interface ConfigSyncModalProps {
  sourceAccount: AccountRecord;
  allSteamAccounts: AccountRecord[];
  games: GameInfo[];
  onClose: () => void;
  onSuccess: (msg: string) => void;
}

const PRESET_APPS = [
  { id: "730", name: "Counter-Strike 2 (730)" },
  { id: "570", name: "Dota 2 (570)" },
  { id: "440", name: "Team Fortress 2 (440)" },
  { id: "1172470", name: "Apex Legends (1172470)" },
];

export function ConfigSyncModal({
  sourceAccount,
  allSteamAccounts,
  games,
  onClose,
  onSuccess,
}: ConfigSyncModalProps) {
  const targets = allSteamAccounts.filter((a) => a.id !== sourceAccount.id);
  const [targetId, setTargetId] = useState(targets[0]?.id ?? "");
  const [appId, setAppId] = useState("730");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSync = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!targetId || !appId.trim()) return;
    setError(null);
    setBusy(true);
    try {
      const count = await api.syncSteamGameConfig(
        sourceAccount.id,
        targetId,
        appId.trim(),
      );
      const targetName =
        targets.find((t) => t.id === targetId)?.displayName ?? "target account";
      onSuccess(
        `Copied ${count} config files (AppID ${appId}) from ${sourceAccount.displayName} to ${targetName}`,
      );
      onClose();
    } catch (err) {
      setError(String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-paper/85 p-4">
      <div className="w-full max-w-md rounded-2xl border border-rule bg-paper-2">
        <div className="flex items-center justify-between border-b border-rule px-5 py-4">
          <div>
            <h2 className="font-display font-medium text-ink">
              Sync game config (userdata)
            </h2>
            <p className="text-xs text-muted">
              Source: {sourceAccount.displayName}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-muted hover:bg-paper-3 hover:text-ink cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSync} className="space-y-4 p-5">
          <p className="rounded-lg border border-rule bg-paper p-3 text-xs text-muted">
            Copies crosshair, keybinds, and local config from{" "}
            <code>userdata/&lt;src&gt;/&lt;AppID&gt;</code> to the target
            account (automatically creates a <code>.bak</code> backup first).
          </p>

          <div>
            <label className="mb-1 block text-xs font-medium text-ink-2">
              Target Steam account
            </label>
            {targets.length === 0 ? (
              <p className="text-xs text-warn">
                Add at least one more Steam account to sync configs to it.
              </p>
            ) : (
              <select
                value={targetId}
                onChange={(e) => setTargetId(e.target.value)}
                className="w-full rounded-lg border border-rule bg-paper px-3 py-2 text-sm text-ink focus:border-accent focus:outline-none"
              >
                {targets.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.displayName} (@{t.username})
                  </option>
                ))}
              </select>
            )}
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-ink-2">
              Game or Steam AppID
            </label>
            <div className="mb-2 flex flex-wrap gap-1.5">
              {PRESET_APPS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setAppId(p.id)}
                  className={`rounded-md px-2 py-1 text-xs cursor-pointer ${
                    appId === p.id
                      ? "bg-accent text-accent-ink"
                      : "bg-paper-3 text-ink-2 hover:text-ink"
                  }`}
                >
                  {p.name}
                </button>
              ))}
            </div>

            {games.length > 0 && (
              <select
                value={appId}
                onChange={(e) => setAppId(e.target.value)}
                className="mb-2 w-full rounded-lg border border-rule bg-paper px-3 py-1.5 text-xs text-ink-2 focus:border-accent focus:outline-none"
              >
                {games.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.name} ({g.id})
                  </option>
                ))}
              </select>
            )}

            <input
              type="text"
              required
              value={appId}
              onChange={(e) => setAppId(e.target.value)}
              placeholder="Steam AppID (730)"
              className="w-full rounded-lg border border-rule bg-paper px-3 py-2 text-sm text-ink focus:border-accent focus:outline-none"
            />
          </div>

          {error && (
            <p className="rounded-lg bg-danger-soft px-3 py-2 text-xs text-danger">
              {error}
            </p>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg px-4 py-2 text-xs font-medium text-ink-2 hover:bg-paper-3 cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy || targets.length === 0}
              className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-accent px-4 py-2 text-xs font-semibold text-accent-ink hover:opacity-90 disabled:opacity-50 cursor-pointer"
            >
              <FolderSync className="h-3.5 w-3.5" />
              {busy ? "Copying…" : "Sync config"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

import { useState } from "react";
import { FileKey2, LogIn, RefreshCw, UserPlus, X } from "lucide-react";
import { open } from "@tauri-apps/plugin-dialog";
import { api } from "../lib/api";

interface AddSteamAccountModalProps {
  onClose: () => void;
  onOpenSteamLogin: () => Promise<void>;
  onSyncSteam: () => Promise<void>;
  onAddManual: (params: {
    username: string;
    displayName: string;
    alias?: string;
    password?: string;
  }) => Promise<void>;
  onMaFilesImported: (msg: string) => Promise<void>;
}

export function AddSteamAccountModal({
  onClose,
  onOpenSteamLogin,
  onSyncSteam,
  onAddManual,
  onMaFilesImported,
}: AddSteamAccountModalProps) {
  const [tab, setTab] = useState<"login" | "mafile" | "manual">("login");
  const [username, setUsername] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [alias, setAlias] = useState("");
  const [manualPassword, setManualPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loginLaunched, setLoginLaunched] = useState(false);

  const handleLaunchLogin = async () => {
    setError(null);
    setBusy(true);
    try {
      await onOpenSteamLogin();
      setLoginLaunched(true);
    } catch (err) {
      setError(String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleSyncAfterLogin = async () => {
    setError(null);
    setBusy(true);
    try {
      await onSyncSteam();
      onClose();
    } catch (err) {
      setError(String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleBulkMaFileImport = async () => {
    setError(null);
    const selected = await open({
      multiple: true,
      filters: [
        { name: "Steam Authenticator (.maFile)", extensions: ["maFile", "json"] },
      ],
    });
    if (!selected) return;
    const paths = Array.isArray(selected) ? selected : [selected];
    if (paths.length === 0) return;

    setBusy(true);
    try {
      const res = await api.importSteamMafiles(paths);
      await onMaFilesImported(
        `Imported ${res.importedCount} .maFile(s) (${res.matchedExisting} matched, ${res.createdNew} added)`,
      );
      onClose();
    } catch (err) {
      setError(String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleManualSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await onAddManual({
        username,
        displayName: displayName || username,
        alias: alias || undefined,
        password: manualPassword || undefined,
      });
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
          <h2 className="font-display font-medium text-ink">
            Add Steam account
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-muted hover:bg-paper-3 hover:text-ink cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex gap-1 border-b border-rule px-5 pt-3">
          <button
            type="button"
            onClick={() => setTab("login")}
            className={`whitespace-nowrap border-b-2 px-3 pb-2.5 text-xs font-medium transition-colors cursor-pointer ${
              tab === "login"
                ? "border-accent text-accent"
                : "border-transparent text-muted hover:text-ink"
            }`}
          >
            Sign in via Steam
          </button>
          <button
            type="button"
            onClick={() => setTab("mafile")}
            className={`whitespace-nowrap border-b-2 px-3 pb-2.5 text-xs font-medium transition-colors cursor-pointer ${
              tab === "mafile"
                ? "border-accent text-accent"
                : "border-transparent text-muted hover:text-ink"
            }`}
          >
            Import .maFile
          </button>
          <button
            type="button"
            onClick={() => setTab("manual")}
            className={`whitespace-nowrap border-b-2 px-3 pb-2.5 text-xs font-medium transition-colors cursor-pointer ${
              tab === "manual"
                ? "border-accent text-accent"
                : "border-transparent text-muted hover:text-ink"
            }`}
          >
            Manual
          </button>
        </div>

        <div className="p-5">
          {tab === "login" && (
            <div className="space-y-4">
              <ol className="list-decimal space-y-1.5 pl-4 text-xs text-ink-2">
                <li>
                  Click <strong>Open Steam login</strong> below (your active
                  ConnectCache session is backed up automatically first).
                </li>
                <li>
                  Log into your new account with{" "}
                  <strong>Remember my password</strong> checked.
                </li>
                <li>
                  Click <strong>Sync and import</strong> to pull it into Gamer
                  Switcher.
                </li>
              </ol>

              {error && (
                <p className="rounded-lg bg-danger-soft px-3 py-2 text-xs text-danger">
                  {error}
                </p>
              )}

              <div className="flex flex-col gap-2 pt-1">
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleLaunchLogin}
                  className="inline-flex w-full items-center justify-center gap-2 whitespace-nowrap rounded-lg bg-accent px-4 py-2.5 text-xs font-semibold text-accent-ink hover:opacity-90 disabled:opacity-50 cursor-pointer"
                >
                  <LogIn className="h-4 w-4" />
                  {loginLaunched ? "Re-open Steam login" : "Open Steam login"}
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleSyncAfterLogin}
                  className="inline-flex w-full items-center justify-center gap-2 whitespace-nowrap rounded-lg border border-rule bg-paper-3 px-4 py-2.5 text-xs font-semibold text-ink hover:bg-rule disabled:opacity-50 cursor-pointer"
                >
                  <RefreshCw
                    className={`h-4 w-4 ${busy ? "motion-safe:animate-spin" : ""}`}
                  />
                  Sync and import
                </button>
              </div>
            </div>
          )}

          {tab === "mafile" && (
            <div className="space-y-4">
              <p className="rounded-xl border border-warn/30 bg-warn-soft p-3 text-xs text-ink-2">
                Select one or multiple{" "}
                <strong>Steam Desktop Authenticator (.maFile)</strong> files.
                Gamer Switcher matches them to your Steam accounts by
                SteamID64 or username and encrypts every{" "}
                <code>shared_secret</code> locally with ChaCha20-Poly1305.
              </p>

              {error && (
                <p className="rounded-lg bg-danger-soft px-3 py-2 text-xs text-danger">
                  {error}
                </p>
              )}

              <button
                type="button"
                disabled={busy}
                onClick={handleBulkMaFileImport}
                className="inline-flex w-full items-center justify-center gap-2 whitespace-nowrap rounded-lg bg-accent px-4 py-2.5 text-xs font-semibold text-accent-ink hover:opacity-90 disabled:opacity-50 cursor-pointer"
              >
                <FileKey2 className="h-4 w-4" />
                {busy ? "Importing…" : "Choose .maFile(s)"}
              </button>
            </div>
          )}

          {tab === "manual" && (
            <form onSubmit={handleManualSubmit} className="space-y-4">
              <div>
                <label className="mb-1 block text-xs font-medium text-ink-2">
                  Steam account username *
                </label>
                <input
                  type="text"
                  required
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="Exact Steam login username"
                  className="w-full rounded-lg border border-rule bg-paper px-3 py-2 text-sm text-ink focus:border-accent focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-ink-2">
                  Display name
                </label>
                <input
                  type="text"
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="Ahmed Alt"
                  className="w-full rounded-lg border border-rule bg-paper px-3 py-2 text-sm text-ink focus:border-accent focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-ink-2">
                  Alias or games note
                </label>
                <input
                  type="text"
                  value={alias}
                  onChange={(e) => setAlias(e.target.value)}
                  placeholder="CS2 Prime, Elden Ring"
                  className="w-full rounded-lg border border-rule bg-paper px-3 py-2 text-sm text-ink focus:border-accent focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-ink-2">
                  Password (optional, stored encrypted in vault)
                </label>
                <input
                  type="password"
                  value={manualPassword}
                  onChange={(e) => setManualPassword(e.target.value)}
                  placeholder="Optional for 1-click copy on first login"
                  className="w-full rounded-lg border border-rule bg-paper px-3 py-2 text-sm text-ink focus:border-accent focus:outline-none"
                />
              </div>

              {error && (
                <p className="rounded-lg bg-danger-soft px-3 py-2 text-xs text-danger">
                  {error}
                </p>
              )}

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={onClose}
                  className="rounded-lg px-4 py-2 text-xs font-medium text-ink-2 hover:bg-paper-3 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-accent px-4 py-2 text-xs font-semibold text-accent-ink hover:opacity-90 disabled:opacity-50 cursor-pointer"
                >
                  <UserPlus className="h-3.5 w-3.5" />
                  Add account
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}

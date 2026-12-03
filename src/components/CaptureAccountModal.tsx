import { useEffect, useState } from "react";
import { Camera, LogIn, X } from "lucide-react";
import { api } from "../lib/api";
import type { LauncherId } from "../types";

interface CaptureAccountModalProps {
  launcher: LauncherId;
  launcherName: string;
  onClose: () => void;
  onCapture: (params: {
    launcher: LauncherId;
    username: string;
    displayName: string;
    alias?: string;
  }) => Promise<void>;
}

export function CaptureAccountModal({
  launcher,
  launcherName,
  onClose,
  onCapture,
}: CaptureAccountModalProps) {
  const [username, setUsername] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [alias, setAlias] = useState("");
  const [savedEmails, setSavedEmails] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (launcher === "battle_net") {
      api.getBattlenetSavedAccounts().then(setSavedEmails).catch(() => {});
    }
  }, [launcher]);

  const handleOpenCleanLogin = async () => {
    setError(null);
    setInfo(null);
    setLoading(true);
    try {
      await api.openLauncherLogin(launcher);
      setInfo(
        `Opened ${launcherName} login window (previous active session backed up). Sign in with Remember Me, then capture below.`,
      );
    } catch (err) {
      setError(String(err));
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      await onCapture({
        launcher,
        username,
        displayName: displayName || username,
        alias: alias || undefined,
      });
      onClose();
    } catch (err) {
      setError(String(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-paper/85 p-4">
      <div className="w-full max-w-md rounded-2xl border border-rule bg-paper-2">
        <div className="flex items-center justify-between border-b border-rule px-5 py-4">
          <h2 className="font-display font-medium text-ink">
            Add {launcherName} account
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-muted hover:bg-paper-3 hover:text-ink cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 p-5">
          <div className="space-y-2.5 rounded-xl border border-rule bg-paper p-3">
            <p className="text-xs text-ink-2">
              Need to sign into a <strong>new</strong> {launcherName} account?
              Open a clean login screen (your current active session is backed up
              automatically first):
            </p>
            <button
              type="button"
              disabled={loading}
              onClick={handleOpenCleanLogin}
              className="inline-flex w-full items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border border-accent/40 bg-accent-soft px-3 py-2 text-xs font-semibold text-accent hover:opacity-90 disabled:opacity-50 cursor-pointer"
            >
              <LogIn className="h-3.5 w-3.5" />
              Open clean {launcherName} login
            </button>
          </div>

          {savedEmails.length > 0 && (
            <div>
              <span className="mb-1 block text-xs text-muted">
                Detected Battle.net accounts:
              </span>
              <div className="flex flex-wrap gap-1.5">
                {savedEmails.map((email) => (
                  <button
                    key={email}
                    type="button"
                    onClick={() => {
                      setUsername(email);
                      if (!displayName) setDisplayName(email.split("@")[0]);
                    }}
                    className="rounded-md bg-paper-3 px-2 py-1 text-xs text-ink-2 hover:text-ink cursor-pointer"
                  >
                    {email}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div>
            <label className="mb-1 block text-xs font-medium text-ink-2">
              Account username or email *
            </label>
            <input
              type="text"
              required
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="ahmed_main"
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
              placeholder="Ahmed (Main)"
              className="w-full rounded-lg border border-rule bg-paper px-3 py-2 text-sm text-ink focus:border-accent focus:outline-none"
            />
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-ink-2">
              Tag or games note
            </label>
            <input
              type="text"
              value={alias}
              onChange={(e) => setAlias(e.target.value)}
              placeholder="Valorant Diamond, GTA V"
              className="w-full rounded-lg border border-rule bg-paper px-3 py-2 text-sm text-ink focus:border-accent focus:outline-none"
            />
          </div>

          {info && (
            <p className="rounded-lg bg-ok-soft px-3 py-2 text-xs text-ok">
              {info}
            </p>
          )}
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
              disabled={loading}
              className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-accent px-4 py-2 text-xs font-semibold text-accent-ink hover:opacity-90 disabled:opacity-50 cursor-pointer"
            >
              <Camera className="h-3.5 w-3.5" />
              {loading ? "Working…" : "Capture session"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

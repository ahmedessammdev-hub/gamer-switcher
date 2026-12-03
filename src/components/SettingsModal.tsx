import { useEffect, useState } from "react";
import {
  Activity,
  ArrowUpCircle,
  Download,
  FolderOpen,
  RefreshCw,
  ShieldCheck,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { open, save } from "@tauri-apps/plugin-dialog";
import { openUrl } from "@tauri-apps/plugin-opener";
import { api } from "../lib/api";
import type {
  AppSettings,
  AppTheme,
  DiagnosticEntry,
  LauncherId,
  UpdateCheckResult,
} from "../types";

interface SettingsModalProps {
  settings: AppSettings;
  onClose: () => void;
  onSave: (settings: AppSettings) => Promise<void>;
  onBackupImported: () => Promise<void>;
}

const LAUNCHER_LIST: { id: LauncherId; label: string }[] = [
  { id: "steam", label: "Steam (steam.exe)" },
  { id: "epic", label: "Epic Games (EpicGamesLauncher.exe)" },
  { id: "battle_net", label: "Battle.net (Battle.net.exe)" },
  { id: "riot", label: "Riot Client (RiotClientServices.exe)" },
  { id: "ubisoft", label: "Ubisoft Connect (upc.exe)" },
  { id: "ea", label: "EA App (EADesktop.exe)" },
];

export function SettingsModal({
  settings,
  onClose,
  onSave,
  onBackupImported,
}: SettingsModalProps) {
  const [tab, setTab] = useState<"general" | "paths" | "backup" | "logs">(
    "general",
  );
  const [draft, setDraft] = useState<AppSettings>(settings);
  const [password, setPassword] = useState("");
  const [includeJsonPasswords, setIncludeJsonPasswords] = useState(false);
  const [currentPin, setCurrentPin] = useState("");
  const [newPin, setNewPin] = useState("");
  const [pinMsg, setPinMsg] = useState<string | null>(null);
  const [logs, setLogs] = useState<DiagnosticEntry[]>([]);
  const [updateInfo, setUpdateInfo] = useState<UpdateCheckResult | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const loadLogs = async () => {
    try {
      const list = await api.getDiagnostics();
      setLogs(list);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    if (tab === "logs") {
      loadLogs();
    }
  }, [tab]);

  const handleSaveSettings = async () => {
    setBusy(true);
    try {
      await onSave(draft);
      onClose();
    } finally {
      setBusy(false);
    }
  };

  const handleCheckUpdate = async () => {
    setBusy(true);
    setErrorMsg(null);
    try {
      const res = await api.checkForUpdates(draft.githubRepo);
      setUpdateInfo(res);
    } catch (err) {
      setErrorMsg(String(err));
    } finally {
      setBusy(false);
    }
  };

  const handlePickExe = async (launcher: LauncherId) => {
    const selected = await open({
      multiple: false,
      filters: [{ name: "Executable", extensions: ["exe"] }],
    });
    if (!selected || typeof selected !== "string") return;
    setDraft({
      ...draft,
      customLauncherPaths: {
        ...draft.customLauncherPaths,
        [launcher]: selected,
      },
    });
  };

  const handleExport = async () => {
    setStatusMsg(null);
    setErrorMsg(null);
    if (password.trim().length < 4) {
      setErrorMsg("Enter a backup password (at least 4 characters).");
      return;
    }
    const filePath = await save({
      defaultPath: "gamer-switcher-backup.gsw",
      filters: [{ name: "Gamer Switcher Backup", extensions: ["gsw"] }],
    });
    if (!filePath) return;

    setBusy(true);
    try {
      const count = await api.exportEncryptedBackup(filePath, password);
      setStatusMsg(`Encrypted backup saved (${count} accounts).`);
    } catch (err) {
      setErrorMsg(String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleImport = async () => {
    setStatusMsg(null);
    setErrorMsg(null);
    if (password.trim().length < 4) {
      setErrorMsg("Enter the backup password to decrypt.");
      return;
    }
    const selected = await open({
      multiple: false,
      filters: [{ name: "Gamer Switcher Backup", extensions: ["gsw"] }],
    });
    if (!selected || typeof selected !== "string") return;

    setBusy(true);
    try {
      const count = await api.importEncryptedBackup(selected, password);
      await onBackupImported();
      setStatusMsg(`Restored ${count} accounts from encrypted backup.`);
    } catch (err) {
      setErrorMsg(String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleUpdateVaultPin = async (clearPin: boolean) => {
    setErrorMsg(null);
    setPinMsg(null);
    setBusy(true);
    try {
      const enabled = await api.setVaultPin(
        draft.hasVaultPin ? currentPin : null,
        clearPin ? null : newPin,
      );
      setDraft({ ...draft, hasVaultPin: enabled });
      setCurrentPin("");
      setNewPin("");
      setPinMsg(enabled ? "Vault PIN updated and active." : "Vault PIN removed.");
      await onBackupImported();
    } catch (err) {
      setErrorMsg(String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleExportJson = async () => {
    setStatusMsg(null);
    setErrorMsg(null);
    const filePath = await save({
      defaultPath: "gamer-switcher-accounts.json",
      filters: [{ name: "Gamer Switcher JSON (import-v1)", extensions: ["json"] }],
    });
    if (!filePath) return;

    setBusy(true);
    try {
      const res = await api.exportAccountsJson(filePath, includeJsonPasswords);
      setStatusMsg(
        `Exported ${res.exportedCount} accounts to ${res.path}${res.includedPasswords ? " (including passwords)" : ""}.`,
      );
    } catch (err) {
      setErrorMsg(String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-paper/85 p-4">
      <div className="w-full max-w-xl rounded-2xl border border-rule bg-paper-2">
        <div className="flex items-center justify-between border-b border-rule px-5 py-4">
          <h2 className="font-display font-medium text-ink">
            Settings and tools
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-muted hover:bg-paper-3 hover:text-ink cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex gap-1 border-b border-rule px-5 pt-2.5">
          {(
            [
              ["general", "General"],
              ["paths", "Launcher paths"],
              ["backup", "Encrypted backup"],
              ["logs", "Diagnostics"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`whitespace-nowrap border-b-2 px-3 pb-2.5 text-xs font-medium transition-colors cursor-pointer ${
                tab === id
                  ? "border-accent text-accent"
                  : "border-transparent text-muted hover:text-ink"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="max-h-[65vh] overflow-y-auto p-5">
          {tab === "general" && (
            <div className="space-y-4">
              <div className="space-y-3 rounded-xl border border-rule bg-paper p-4">
                <h3 className="text-xs font-medium text-muted">
                  Desktop behavior
                </h3>
                <label className="flex items-center justify-between text-sm text-ink-2 cursor-pointer">
                  <span>Minimize to System Tray when closing</span>
                  <input
                    type="checkbox"
                    checked={draft.closeToTray}
                    onChange={(e) =>
                      setDraft({ ...draft, closeToTray: e.target.checked })
                    }
                    className="rounded border-rule bg-paper-2"
                  />
                </label>
                <label className="flex items-center justify-between text-sm text-ink-2 cursor-pointer">
                  <span>Auto-relaunch game client after switching</span>
                  <input
                    type="checkbox"
                    checked={draft.autoRelaunchAfterSwitch}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        autoRelaunchAfterSwitch: e.target.checked,
                      })
                    }
                    className="rounded border-rule bg-paper-2"
                  />
                </label>
                <label className="flex items-center justify-between text-sm text-ink-2 cursor-pointer">
                  <span>Launch minimized on Windows startup</span>
                  <input
                    type="checkbox"
                    checked={draft.launchOnStartup}
                    onChange={(e) =>
                      setDraft({ ...draft, launchOnStartup: e.target.checked })
                    }
                    className="rounded border-rule bg-paper-2"
                  />
                </label>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label className="mb-1 block text-xs font-medium text-ink-2">
                    Appearance theme
                  </label>
                  <select
                    value={draft.theme}
                    onChange={(e) =>
                      setDraft({ ...draft, theme: e.target.value as AppTheme })
                    }
                    className="w-full rounded-lg border border-rule bg-paper px-3 py-2 text-xs text-ink focus:border-accent focus:outline-none"
                  >
                    <option value="dark">Ribbon Night (Default)</option>
                    <option value="midnight">Midnight OLED</option>
                    <option value="light">Ribbon Dawn (Light)</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-ink-2">
                    Interface language
                  </label>
                  <select
                    value={draft.language ?? "en"}
                    onChange={(e) =>
                      setDraft({
                        ...draft,
                        language: e.target.value as "en" | "ar",
                      })
                    }
                    className="w-full rounded-lg border border-rule bg-paper px-3 py-2 text-xs text-ink focus:border-accent focus:outline-none"
                  >
                    <option value="en">English (LTR)</option>
                    <option value="ar">العربية (RTL)</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-ink-2">
                    Global spotlight hotkey
                  </label>
                  <input
                    type="text"
                    value={draft.globalHotkey}
                    onChange={(e) =>
                      setDraft({ ...draft, globalHotkey: e.target.value })
                    }
                    placeholder="Ctrl+Shift+G"
                    className="w-full rounded-lg border border-rule bg-paper px-3 py-2 text-xs text-ink focus:border-accent focus:outline-none"
                  />
                </div>
              </div>

              {/* Vault PIN Lock */}
              <div className="space-y-2.5 rounded-xl border border-rule bg-paper p-4">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-medium text-ink">
                    Vault PIN lock
                  </h3>
                  <span
                    className={`rounded px-2 py-0.5 text-xs ${
                      draft.hasVaultPin
                        ? "bg-ok-soft text-ok"
                        : "bg-paper-3 text-muted"
                    }`}
                  >
                    {draft.hasVaultPin ? "Enabled" : "Off"}
                  </span>
                </div>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {draft.hasVaultPin && (
                    <input
                      type="password"
                      value={currentPin}
                      onChange={(e) => setCurrentPin(e.target.value)}
                      placeholder="Current PIN…"
                      className="rounded-lg border border-rule bg-paper-2 px-3 py-1.5 text-xs text-ink placeholder:text-muted focus:border-accent focus:outline-none"
                    />
                  )}
                  <input
                    type="password"
                    value={newPin}
                    onChange={(e) => setNewPin(e.target.value)}
                    placeholder="New PIN (4+ characters)…"
                    className="rounded-lg border border-rule bg-paper-2 px-3 py-1.5 text-xs text-ink placeholder:text-muted focus:border-accent focus:outline-none"
                  />
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={busy || newPin.trim().length < 4}
                    onClick={() => handleUpdateVaultPin(false)}
                    className="whitespace-nowrap rounded-lg bg-accent px-3 py-1.5 text-xs font-semibold text-accent-ink hover:opacity-90 disabled:opacity-50 cursor-pointer"
                  >
                    {draft.hasVaultPin ? "Change PIN" : "Set vault PIN"}
                  </button>
                  {draft.hasVaultPin && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => handleUpdateVaultPin(true)}
                      className="whitespace-nowrap rounded-lg border border-danger/40 bg-danger-soft px-3 py-1.5 text-xs font-medium text-danger hover:opacity-90 disabled:opacity-50 cursor-pointer"
                    >
                      Remove PIN
                    </button>
                  )}
                </div>
                {pinMsg && <p className="text-xs text-ok">{pinMsg}</p>}
                {errorMsg && tab === "general" && (
                  <p className="text-xs text-danger">{errorMsg}</p>
                )}
              </div>

              <div>
                <label className="mb-1 block text-xs font-medium text-ink-2">
                  Steam Web API key (optional)
                </label>
                <input
                  type="password"
                  value={draft.steamApiKey ?? ""}
                  onChange={(e) =>
                    setDraft({
                      ...draft,
                      steamApiKey: e.target.value.trim() || null,
                    })
                  }
                  placeholder="Optional: needed only for private Steam libraries"
                  className="w-full rounded-lg border border-rule bg-paper px-3 py-2 text-xs text-ink placeholder:text-muted focus:border-accent focus:outline-none"
                />
              </div>

              <div className="space-y-2 rounded-xl border border-rule bg-paper p-3.5">
                <label className="block text-xs font-medium text-ink-2">
                  GitHub Releases update feed
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    value={draft.githubRepo}
                    onChange={(e) =>
                      setDraft({ ...draft, githubRepo: e.target.value })
                    }
                    placeholder="owner/gamer-switcher"
                    className="flex-1 rounded-lg border border-rule bg-paper-2 px-3 py-1.5 text-xs text-ink focus:border-accent focus:outline-none"
                  />
                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleCheckUpdate}
                    className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-rule bg-paper-3 px-3 py-1.5 text-xs font-medium text-ink hover:bg-rule cursor-pointer"
                  >
                    <ArrowUpCircle className="h-3.5 w-3.5 text-accent" />
                    Check updates
                  </button>
                </div>
                {updateInfo && (
                  <div className="flex items-center justify-between pt-1 text-xs">
                    {updateInfo.updateAvailable ? (
                      <>
                        <span className="text-ok">
                          New version v{updateInfo.latestVersion} available
                        </span>
                        {updateInfo.releaseUrl && (
                          <button
                            type="button"
                            onClick={() => openUrl(updateInfo.releaseUrl!)}
                            className="font-semibold text-accent hover:underline cursor-pointer"
                          >
                            Open release
                          </button>
                        )}
                      </>
                    ) : (
                      <span className="text-muted">
                        Up to date (v{updateInfo.currentVersion})
                      </span>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}

          {tab === "paths" && (
            <div className="space-y-3">
              <p className="text-xs text-muted">
                Leave empty for automatic detection, or browse to a custom
                executable if installed in a non-standard location.
              </p>
              {LAUNCHER_LIST.map(({ id, label }) => (
                <div key={id} className="space-y-1">
                  <label className="block text-xs font-medium text-ink-2">
                    {label}
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={draft.customLauncherPaths[id] ?? ""}
                      onChange={(e) => {
                        const val = e.target.value;
                        const nextPaths = { ...draft.customLauncherPaths };
                        if (val.trim()) {
                          nextPaths[id] = val;
                        } else {
                          delete nextPaths[id];
                        }
                        setDraft({ ...draft, customLauncherPaths: nextPaths });
                      }}
                      placeholder="Auto-detected"
                      className="flex-1 rounded-lg border border-rule bg-paper px-3 py-1.5 text-xs text-ink placeholder:text-muted focus:border-accent focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => handlePickExe(id)}
                      className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg border border-rule bg-paper-3 px-3 py-1.5 text-xs text-ink-2 hover:text-ink cursor-pointer"
                    >
                      <FolderOpen className="h-3.5 w-3.5" />
                      Browse
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {tab === "backup" && (
            <div className="space-y-4">
              <div className="space-y-3 rounded-xl border border-rule bg-paper p-4">
                <div className="flex items-center gap-2">
                  <ShieldCheck className="h-4 w-4 text-ok" />
                  <h3 className="text-xs font-medium text-ink">
                    Encrypted backup (.gsw)
                  </h3>
                </div>
                <p className="text-xs text-muted">
                  Exports all accounts, 2FA secrets, game tags, launch options,
                  and session snapshots encrypted with ChaCha20-Poly1305.
                </p>
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Backup encryption password…"
                  className="w-full rounded-lg border border-rule bg-paper-2 px-3 py-2 text-sm text-ink placeholder:text-muted focus:border-accent focus:outline-none"
                />
                <div className="flex gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleExport}
                    className="inline-flex flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border border-rule bg-paper-3 px-3 py-2 text-xs font-medium text-ink hover:bg-rule disabled:opacity-50 cursor-pointer"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Export encrypted
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleImport}
                    className="inline-flex flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border border-rule bg-paper-3 px-3 py-2 text-xs font-medium text-ink hover:bg-rule disabled:opacity-50 cursor-pointer"
                  >
                    <Upload className="h-3.5 w-3.5" />
                    Import backup
                  </button>
                </div>
              </div>

              <div className="space-y-3 rounded-xl border border-rule bg-paper p-4">
                <h3 className="text-xs font-medium text-ink">
                  Portable JSON export (import-v1)
                </h3>
                <p className="text-xs text-muted">
                  Export your account roster in standard JSON format for editing
                  or re-importing later.
                </p>
                <label className="flex items-center gap-2 text-xs text-ink-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includeJsonPasswords}
                    onChange={(e) => setIncludeJsonPasswords(e.target.checked)}
                    className="rounded border-rule bg-paper-2"
                  />
                  Include passwords and 2FA secrets (plain JSON)
                </label>
                <button
                  type="button"
                  disabled={busy}
                  onClick={handleExportJson}
                  className="inline-flex w-full items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border border-rule bg-paper-3 px-3 py-2 text-xs font-medium text-ink hover:bg-rule disabled:opacity-50 cursor-pointer"
                >
                  <Download className="h-3.5 w-3.5" />
                  Export JSON (import-v1)
                </button>
              </div>

              {statusMsg && (
                <p className="rounded-lg bg-ok-soft px-3 py-2 text-xs text-ok">
                  {statusMsg}
                </p>
              )}
              {errorMsg && (
                <p className="rounded-lg bg-danger-soft px-3 py-2 text-xs text-danger">
                  {errorMsg}
                </p>
              )}
            </div>
          )}

          {tab === "logs" && (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5 text-xs text-muted">
                  <Activity className="h-3.5 w-3.5 text-accent" />
                  Recent launcher and switch events ({logs.length})
                </div>
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    onClick={loadLogs}
                    className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg bg-paper-3 px-2.5 py-1 text-xs text-ink-2 hover:text-ink cursor-pointer"
                  >
                    <RefreshCw className="h-3 w-3" /> Refresh
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      await api.clearDiagnostics();
                      setLogs([]);
                    }}
                    className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg bg-paper-3 px-2.5 py-1 text-xs text-muted hover:text-danger cursor-pointer"
                  >
                    <Trash2 className="h-3 w-3" /> Clear
                  </button>
                </div>
              </div>

              <div className="max-h-64 space-y-1.5 overflow-y-auto rounded-xl border border-rule bg-paper p-3 text-xs">
                {logs.length === 0 ? (
                  <p className="py-8 text-center text-muted">
                    No diagnostic events recorded yet.
                  </p>
                ) : (
                  logs.map((entry, idx) => (
                    <div
                      key={idx}
                      className="border-b border-rule-2 pb-1.5 last:border-0"
                    >
                      <span className="text-muted">
                        [{new Date(entry.timestamp).toLocaleTimeString()}]
                      </span>{" "}
                      <span
                        className={
                          entry.level === "error"
                            ? "font-medium text-danger"
                            : entry.level === "warn"
                              ? "font-medium text-warn"
                              : "font-medium text-ok"
                        }
                      >
                        {entry.level}
                      </span>{" "}
                      <span className="text-accent">({entry.source})</span>{" "}
                      <span className="text-ink-2">{entry.message}</span>
                    </div>
                  ))
                )}
              </div>
            </div>
          )}
        </div>

        <div className="flex justify-end gap-2 border-t border-rule px-5 py-3.5">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg px-4 py-2 text-xs font-medium text-ink-2 hover:bg-paper-3 cursor-pointer"
          >
            Close
          </button>
          <button
            type="button"
            onClick={handleSaveSettings}
            disabled={busy}
            className="rounded-lg bg-accent px-4 py-2 text-xs font-semibold text-accent-ink hover:opacity-90 disabled:opacity-50 cursor-pointer"
          >
            Save settings
          </button>
        </div>
      </div>
    </div>
  );
}

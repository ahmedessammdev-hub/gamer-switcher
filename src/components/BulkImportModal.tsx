import { useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  FileJson,
  FolderOpen,
  KeyRound,
  Lock,
  Upload,
  X,
} from "lucide-react";
import { open } from "@tauri-apps/plugin-dialog";
import { api } from "../lib/api";
import type {
  ImportCommitResult,
  ImportPreviewResult,
  LauncherId,
} from "../types";

interface BulkImportModalProps {
  defaultLauncher: LauncherId;
  onClose: () => void;
  onImported: (result: ImportCommitResult) => Promise<void>;
}

export function BulkImportModal({
  defaultLauncher,
  onClose,
  onImported,
}: BulkImportModalProps) {
  const [filePath, setFilePath] = useState<string | null>(null);
  const [rawText, setRawText] = useState("");
  const [selectedLauncher, setSelectedLauncher] =
    useState<LauncherId>(defaultLauncher);
  const [preview, setPreview] = useState<ImportPreviewResult | null>(null);
  const [duplicateStrategy, setDuplicateStrategy] = useState<
    "skip" | "overwrite"
  >("skip");
  const [groupTag, setGroupTag] = useState("Store Pack 115");
  const [offlineMode, setOfflineMode] = useState(false);
  const [safeOfflineLock, setSafeOfflineLock] = useState(false);
  const [silent, setSilent] = useState(false);
  const [markSessionReady, setMarkSessionReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const runPreview = async (nextPath: string | null, nextText: string) => {
    setError(null);
    setBusy(true);
    try {
      const res = await api.previewBulkImport({
        filePath: nextPath,
        rawText: nextPath ? null : nextText,
        defaultLauncher: selectedLauncher,
      });
      setPreview(res);
      const firstGroup = res.sampleRows.find((r) => r.groupTag)?.groupTag;
      if (firstGroup) {
        setGroupTag(firstGroup);
      }
    } catch (err) {
      setPreview(null);
      setError(String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleBrowseFile = async () => {
    setError(null);
    const selected = await open({
      multiple: false,
      filters: [
        {
          name: "Accounts (JSON, TXT, CSV)",
          extensions: ["json", "txt", "csv"],
        },
      ],
    });
    if (!selected || typeof selected !== "string") return;
    setFilePath(selected);
    setRawText("");
    await runPreview(selected, "");
  };

  const handleCommit = async () => {
    if (!preview) return;
    setError(null);
    setBusy(true);
    try {
      const result = await api.commitBulkImport({
        filePath,
        rawText: filePath ? null : rawText,
        options: {
          duplicateStrategy,
          groupTag: groupTag.trim() || null,
          offlineMode: offlineMode || safeOfflineLock,
          safeOfflineLock,
          silent,
          defaultLauncher: selectedLauncher,
          markSessionReady,
        },
      });
      await onImported(result);
      onClose();
    } catch (err) {
      setError(String(err));
    } finally {
      setBusy(false);
    }
  };

  const actionableCount = preview
    ? duplicateStrategy === "overwrite"
      ? preview.totalFound
      : preview.newCount
    : 0;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-paper/85 p-4">
      <div className="flex max-h-[88vh] w-full max-w-2xl flex-col rounded-2xl border border-rule bg-paper-2">
        <div className="flex items-center justify-between border-b border-rule px-5 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-accent-soft text-accent">
              <FileJson className="h-4 w-4" />
            </div>
            <div>
              <h2 className="font-display font-medium text-ink">
                Bulk import accounts
              </h2>
              <p className="text-xs text-muted">
                Supports gamer-switcher JSON (import-v1), structured TXT blocks,
                user:pass lines, and CSV.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-muted hover:bg-paper-3 hover:text-ink cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          {/* Source picker */}
          <div className="rounded-xl border border-rule bg-paper p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0 flex-1">
                <p className="text-xs font-medium text-ink">
                  Source file or raw list
                </p>
                <p className="truncate font-mono text-xs text-muted">
                  {filePath ?? "No file chosen — pick a file or paste below"}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <select
                  value={selectedLauncher}
                  onChange={(e) =>
                    setSelectedLauncher(e.target.value as LauncherId)
                  }
                  className="rounded-lg border border-rule bg-paper-2 px-2.5 py-1.5 text-xs text-ink focus:border-accent focus:outline-none"
                >
                  <option value="steam">Default: Steam</option>
                  <option value="epic">Default: Epic Games</option>
                  <option value="battle_net">Default: Battle.net</option>
                  <option value="riot">Default: Riot Client</option>
                  <option value="ubisoft">Default: Ubisoft Connect</option>
                  <option value="ea">Default: EA App</option>
                </select>
                <button
                  type="button"
                  onClick={handleBrowseFile}
                  disabled={busy}
                  className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-accent px-3 py-1.5 text-xs font-semibold text-accent-ink hover:opacity-90 disabled:opacity-50 cursor-pointer"
                >
                  <FolderOpen className="h-3.5 w-3.5" />
                  Choose file
                </button>
              </div>
            </div>

            {!filePath && (
              <div className="space-y-2">
                <textarea
                  value={rawText}
                  onChange={(e) => setRawText(e.target.value)}
                  rows={4}
                  placeholder="Paste JSON (import-v1), numbered TXT blocks, user:pass lines, or CSV…"
                  className="w-full rounded-lg border border-rule bg-paper-2 px-3 py-2 font-mono text-xs text-ink placeholder:text-muted focus:border-accent focus:outline-none"
                />
                <div className="flex justify-end">
                  <button
                    type="button"
                    disabled={busy || !rawText.trim()}
                    onClick={() => runPreview(null, rawText)}
                    className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border border-rule bg-paper-3 px-3 py-1.5 text-xs font-medium text-ink hover:bg-rule disabled:opacity-50 cursor-pointer"
                  >
                    Preview pasted text
                  </button>
                </div>
              </div>
            )}
          </div>

          {error && (
            <div className="flex items-start gap-2 rounded-xl border border-danger/40 bg-danger-soft px-3.5 py-2.5 text-xs text-danger">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {preview && (
            <>
              {/* Dry-run summary metrics */}
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                <div className="rounded-xl border border-rule bg-paper p-3">
                  <div className="text-xs text-muted">Detected format</div>
                  <div className="mt-1 truncate font-mono text-xs font-medium text-accent">
                    {preview.detectedFormat}
                  </div>
                </div>
                <div className="rounded-xl border border-rule bg-paper p-3">
                  <div className="text-xs text-muted">Accounts found</div>
                  <div className="mt-1 font-display text-base font-semibold tabular-nums text-ink">
                    {preview.totalFound}
                  </div>
                </div>
                <div className="rounded-xl border border-rule bg-paper p-3">
                  <div className="text-xs text-muted">New accounts</div>
                  <div className="mt-1 font-display text-base font-semibold tabular-nums text-ok">
                    {preview.newCount}
                  </div>
                </div>
                <div className="rounded-xl border border-rule bg-paper p-3">
                  <div className="text-xs text-muted">Duplicates</div>
                  <div className="mt-1 font-display text-base font-semibold tabular-nums text-warn">
                    {preview.duplicateCount}
                  </div>
                </div>
              </div>

              {/* Batch options */}
              <div className="grid grid-cols-1 gap-3 rounded-xl border border-rule bg-paper p-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-ink-2">
                    Group tag (for filtering / bulk cleanup)
                  </label>
                  <input
                    type="text"
                    value={groupTag}
                    onChange={(e) => setGroupTag(e.target.value)}
                    placeholder="e.g. Store Pack 115"
                    className="w-full rounded-lg border border-rule bg-paper-2 px-3 py-1.5 text-xs text-ink placeholder:text-muted focus:border-accent focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-ink-2">
                    If username already exists
                  </label>
                  <select
                    value={duplicateStrategy}
                    onChange={(e) =>
                      setDuplicateStrategy(
                        e.target.value as "skip" | "overwrite",
                      )
                    }
                    className="w-full rounded-lg border border-rule bg-paper-2 px-3 py-1.5 text-xs text-ink focus:border-accent focus:outline-none"
                  >
                    <option value="skip">Skip existing accounts (Safe)</option>
                    <option value="overwrite">
                      Update password / group / notes
                    </option>
                  </select>
                </div>

                <label className="flex items-center gap-2 text-xs text-ink-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={offlineMode}
                    onChange={(e) =>
                      setOfflineMode(e.target.checked || safeOfflineLock)
                    }
                    className="rounded border-rule bg-paper-2"
                  />
                  Default to Offline Mode (-offline)
                </label>
                <label className="flex items-center gap-2 text-xs text-ink-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={silent}
                    onChange={(e) => setSilent(e.target.checked)}
                    className="rounded border-rule bg-paper-2"
                  />
                  Default to Silent launch (-silent)
                </label>
                <label className="flex items-center gap-2 text-xs text-ink-2 sm:col-span-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={safeOfflineLock}
                    onChange={(e) => {
                      setSafeOfflineLock(e.target.checked);
                      if (e.target.checked) setOfflineMode(true);
                    }}
                    className="rounded border-rule bg-paper-2"
                  />
                  Lock imported accounts in Safe Offline Mode (prevents
                  accidental online launch)
                </label>
                <label className="flex items-center gap-2 text-xs text-ink-2 sm:col-span-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={markSessionReady}
                    onChange={(e) => setMarkSessionReady(e.target.checked)}
                    className="rounded border-rule bg-paper-2"
                  />
                  Mark imported accounts as Ready immediately (skip Pending login
                  tab)
                </label>
              </div>

              {/* Vault encryption note */}
              <div className="flex items-center gap-2 rounded-xl border border-rule bg-ok-soft/40 px-3.5 py-2 text-xs text-ok">
                <Lock className="h-3.5 w-3.5 shrink-0" />
                <span>
                  Imported passwords and 2FA secrets are encrypted on disk with
                  ChaCha20-Poly1305 and stripped from regular list views.
                </span>
              </div>

              {/* Errors if any */}
              {preview.errors.length > 0 && (
                <div className="rounded-xl border border-warn/40 bg-warn-soft p-3 text-xs text-warn">
                  <p className="font-medium">
                    Skipped {preview.errors.length} malformed entry lines:
                  </p>
                  <ul className="mt-1 space-y-0.5 text-xs">
                    {preview.errors.slice(0, 5).map((err, i) => (
                      <li key={i}>
                        Line {err.line}: {err.reason}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Preview Table */}
              <div className="overflow-hidden rounded-xl border border-rule bg-paper">
                <div className="max-h-56 overflow-y-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="sticky top-0 border-b border-rule bg-paper-3 text-muted">
                      <tr>
                        <th className="px-3 py-2 font-medium">#</th>
                        <th className="px-3 py-2 font-medium">Username</th>
                        <th className="px-3 py-2 font-medium">Vault</th>
                        <th className="px-3 py-2 font-medium">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-rule-2">
                      {preview.sampleRows.map((row) => (
                        <tr key={`${row.index}-${row.username}`}>
                          <td className="px-3 py-1.5 font-mono text-muted">
                            {row.index}
                          </td>
                          <td className="px-3 py-1.5 font-medium text-ink">
                            @{row.username}
                          </td>
                          <td className="px-3 py-1.5">
                            <div className="flex items-center gap-1.5">
                              {row.hasPassword && (
                                <span className="inline-flex items-center gap-1 rounded bg-paper-3 px-1.5 py-0.5 text-xs text-ink-2">
                                  <Lock className="h-2.5 w-2.5 text-ok" />
                                  Password
                                </span>
                              )}
                              {row.hasTotp && (
                                <span className="inline-flex items-center gap-1 rounded bg-warn-soft px-1.5 py-0.5 text-xs text-warn">
                                  <KeyRound className="h-2.5 w-2.5" />
                                  2FA
                                </span>
                              )}
                            </div>
                          </td>
                          <td className="px-3 py-1.5">
                            {row.isDuplicate ? (
                              <span className="rounded bg-warn-soft px-1.5 py-0.5 text-xs text-warn">
                                Duplicate
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 rounded bg-ok-soft px-1.5 py-0.5 text-xs text-ok">
                                <CheckCircle2 className="h-2.5 w-2.5" />
                                New
                              </span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-rule px-5 py-3.5">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg px-4 py-2 text-xs font-medium text-ink-2 hover:bg-paper-3 cursor-pointer"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={busy || !preview || actionableCount === 0}
            onClick={handleCommit}
            className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-accent px-4 py-2 text-xs font-semibold text-accent-ink hover:opacity-90 disabled:opacity-50 cursor-pointer"
          >
            <Upload className="h-3.5 w-3.5" />
            {busy
              ? "Importing…"
              : preview
                ? `Import ${actionableCount} account${actionableCount === 1 ? "" : "s"}`
                : "Select source first"}
          </button>
        </div>
      </div>
    </div>
  );
}

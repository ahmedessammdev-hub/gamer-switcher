import { useState } from "react";
import { Check, FileKey2, KeyRound, Search, X } from "lucide-react";
import { open } from "@tauri-apps/plugin-dialog";
import { api } from "../lib/api";
import type {
  AccountHealthStatus,
  AccountRecord,
  GameInfo,
  LaunchOptions,
} from "../types";

interface AccountEditModalProps {
  account: AccountRecord;
  games: GameInfo[];
  onClose: () => void;
  onSave: (params: {
    accountId: string;
    alias: string | null;
    pinnedGameIds: string[];
    launchOptions: LaunchOptions;
    totpSecret: string | null;
    totpIsSteam: boolean;
    healthStatus?: AccountHealthStatus | "" | null;
    customTags?: string[];
  }) => Promise<void>;
}

const PRESET_TAGS = ["Main", "Offline", "Shared", "Story"];

export function AccountEditModal({
  account,
  games,
  onClose,
  onSave,
}: AccountEditModalProps) {
  const [alias, setAlias] = useState(account.alias ?? "");
  const [pinnedIds, setPinnedIds] = useState<string[]>(account.pinnedGameIds);
  const [options, setOptions] = useState<LaunchOptions>(account.launchOptions);
  const [totpSecret, setTotpSecret] = useState(account.totpSecret ?? "");
  const [totpIsSteam, setTotpIsSteam] = useState(
    account.totpSecret ? account.totpIsSteam : account.launcher === "steam",
  );
  const [healthStatus, setHealthStatus] = useState<AccountHealthStatus | "">(
    account.healthStatus ?? "",
  );
  const [tagsText, setTagsText] = useState(account.customTags.join(", "));
  const [mafileStatus, setMafileStatus] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [saving, setSaving] = useState(false);

  const filteredGames = [...games]
    .filter((g) => g.name.toLowerCase().includes(search.toLowerCase()))
    .sort((a, b) => {
      const aPinned = pinnedIds.includes(a.id) ? 1 : 0;
      const bPinned = pinnedIds.includes(b.id) ? 1 : 0;
      if (aPinned !== bPinned) return bPinned - aPinned;
      if (a.installed !== b.installed) return Number(b.installed) - Number(a.installed);
      return (b.playtimeMinutes ?? 0) - (a.playtimeMinutes ?? 0);
    });
  const visibleGames = filteredGames.slice(0, 30);

  const togglePin = (id: string) => {
    setPinnedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id],
    );
  };

  const handleImportMaFile = async () => {
    setMafileStatus(null);
    const selected = await open({
      multiple: false,
      filters: [
        { name: "Steam Authenticator (.maFile)", extensions: ["maFile", "json"] },
      ],
    });
    if (!selected || typeof selected !== "string") return;
    try {
      const parsed = await api.parseMafileFile(selected);
      if (parsed.sharedSecret) {
        setTotpSecret(parsed.sharedSecret);
        setTotpIsSteam(true);
        setMafileStatus(
          `Loaded shared_secret${parsed.accountName ? ` for ${parsed.accountName}` : ""}`,
        );
      }
    } catch (err) {
      setMafileStatus(`Error: ${String(err)}`);
    }
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      await onSave({
        accountId: account.id,
        alias: alias.trim() || null,
        pinnedGameIds: pinnedIds,
        launchOptions: options,
        totpSecret: totpSecret.trim(),
        totpIsSteam,
        healthStatus,
        customTags: tagsText
          .split(",")
          .map((t) => t.trim())
          .filter(Boolean),
      });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-paper/85 p-4">
      <div className="w-full max-w-lg rounded-2xl border border-rule bg-paper-2">
        <div className="flex items-center justify-between border-b border-rule px-5 py-4">
          <div>
            <h2 className="font-display font-medium text-ink">
              Configure {account.displayName}
            </h2>
            <p className="text-xs text-muted">@{account.username}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-muted hover:bg-paper-3 hover:text-ink cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="max-h-[72vh] space-y-5 overflow-y-auto p-5">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-ink-2">
              Account alias or tag
            </label>
            <input
              type="text"
              value={alias}
              onChange={(e) => setAlias(e.target.value)}
              placeholder="CS2 Prime, Main Library, Alt…"
              className="w-full rounded-lg border border-rule bg-paper px-3 py-2 text-sm text-ink placeholder:text-muted focus:border-accent focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-ink-2">
                Account health status
              </label>
              <select
                value={healthStatus}
                onChange={(e) =>
                  setHealthStatus(e.target.value as AccountHealthStatus | "")
                }
                className="w-full rounded-lg border border-rule bg-paper px-3 py-2 text-xs text-ink focus:border-accent focus:outline-none"
              >
                <option value="">Unrated</option>
                <option value="working">Working</option>
                <option value="wrong_password">Wrong password</option>
                <option value="needs_otp">Needs email / phone OTP</option>
                <option value="empty">Empty library</option>
                <option value="banned">Banned / Restricted</option>
              </select>
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-medium text-ink-2">
                Custom tags (comma-separated)
              </label>
              <input
                type="text"
                value={tagsText}
                onChange={(e) => setTagsText(e.target.value)}
                placeholder="Main, Offline, Story…"
                className="w-full rounded-lg border border-rule bg-paper px-3 py-2 text-xs text-ink placeholder:text-muted focus:border-accent focus:outline-none"
              />
              <div className="mt-1.5 flex flex-wrap gap-1">
                {PRESET_TAGS.map((preset) => (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => {
                      const curr = tagsText
                        .split(",")
                        .map((s) => s.trim())
                        .filter(Boolean);
                      if (
                        !curr.some(
                          (x) => x.toLowerCase() === preset.toLowerCase(),
                        )
                      ) {
                        setTagsText([...curr, preset].join(", "));
                      }
                    }}
                    className="rounded border border-rule-2 bg-paper px-1.5 py-0.5 text-xs text-muted hover:text-ink cursor-pointer"
                  >
                    + {preset}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="space-y-3 rounded-xl border border-rule bg-paper p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <KeyRound className="h-3.5 w-3.5 text-warn" />
                <h3 className="text-xs font-medium text-ink-2">
                  2FA / Steam Guard
                </h3>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleImportMaFile}
                  className="inline-flex items-center gap-1 whitespace-nowrap rounded-md border border-rule bg-paper-2 px-2 py-1 text-xs font-medium text-ink-2 hover:bg-paper-3 cursor-pointer"
                >
                  <FileKey2 className="h-3 w-3 text-warn" />
                  Import .maFile
                </button>
                <label className="flex items-center gap-1.5 text-xs text-muted cursor-pointer">
                  <input
                    type="checkbox"
                    checked={totpIsSteam}
                    onChange={(e) => setTotpIsSteam(e.target.checked)}
                    className="rounded border-rule bg-paper-2"
                  />
                  Steam 5-char
                </label>
              </div>
            </div>
            <input
              type="password"
              value={totpSecret}
              onChange={(e) => setTotpSecret(e.target.value)}
              placeholder={
                totpIsSteam
                  ? "Base64 shared_secret or import .maFile"
                  : "Base32 TOTP secret key"
              }
              className="w-full rounded-lg border border-rule bg-paper-2 px-3 py-1.5 text-xs text-ink placeholder:text-muted focus:border-accent focus:outline-none"
            />
            {mafileStatus && (
              <p className="text-xs text-ok">{mafileStatus}</p>
            )}
            <p className="text-xs text-muted">
              Encrypted locally on disk with ChaCha20-Poly1305. Leave empty to
              disable.
            </p>
          </div>

          <div className="space-y-3 rounded-xl border border-rule bg-paper p-3.5">
            <h3 className="text-xs font-medium text-ink-2">Launch options</h3>
            <div className="flex flex-wrap gap-4">
              <label className="flex items-center gap-2 text-sm text-ink-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={options.silent}
                  onChange={(e) =>
                    setOptions({ ...options, silent: e.target.checked })
                  }
                  className="rounded border-rule bg-paper-2"
                />
                Silent launch (tray)
              </label>
              <label className="flex items-center gap-2 text-sm text-ink-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={options.offlineMode}
                  onChange={(e) =>
                    setOptions({
                      ...options,
                      offlineMode: e.target.checked || Boolean(options.safeOfflineLock),
                    })
                  }
                  className="rounded border-rule bg-paper-2"
                />
                Offline mode
              </label>
              <label className="flex items-center gap-2 text-sm text-ink-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(options.safeOfflineLock)}
                  onChange={(e) =>
                    setOptions({
                      ...options,
                      safeOfflineLock: e.target.checked,
                      offlineMode: e.target.checked ? true : options.offlineMode,
                    })
                  }
                  className="rounded border-rule bg-paper-2"
                />
                Safe offline lock (shared account)
              </label>
            </div>

            {games.length > 0 && (
              <div>
                <label className="mb-1 block text-xs text-muted">
                  Auto-launch game after switching
                </label>
                <select
                  value={options.launchGameId ?? ""}
                  onChange={(e) =>
                    setOptions({
                      ...options,
                      launchGameId: e.target.value || null,
                    })
                  }
                  className="w-full rounded-lg border border-rule bg-paper-2 px-3 py-2 text-sm text-ink focus:border-accent focus:outline-none"
                >
                  <option value="">None (open launcher only)</option>
                  {visibleGames.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div>
              <label className="mb-1 block text-xs text-muted">
                Custom CLI arguments
              </label>
              <input
                type="text"
                value={options.customArgs ?? ""}
                onChange={(e) =>
                  setOptions({
                    ...options,
                    customArgs: e.target.value || null,
                  })
                }
                placeholder="-no-browser -nofriendsui"
                className="w-full rounded-lg border border-rule bg-paper-2 px-3 py-1.5 text-xs text-ink placeholder:text-muted focus:border-accent focus:outline-none"
              />
            </div>
          </div>

          {games.length > 0 && (
            <div>
              <div className="mb-2 flex items-center justify-between gap-2">
                <label className="text-xs font-medium text-ink-2">
                  Pinned games ({pinnedIds.length} pinned)
                </label>
                <div className="relative">
                  <Search className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted" />
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Filter games…"
                    className="rounded-lg border border-rule bg-paper pl-8 pr-3 py-1 text-xs text-ink placeholder:text-muted focus:border-accent focus:outline-none"
                  />
                </div>
              </div>

              <div className="max-h-40 space-y-1 overflow-y-auto rounded-xl border border-rule bg-paper p-2">
                {visibleGames.map((g) => {
                  const selected = pinnedIds.includes(g.id);
                  const autoOwned = account.detectedGameIds.includes(g.id);
                  return (
                    <button
                      key={g.id}
                      type="button"
                      onClick={() => togglePin(g.id)}
                      className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs transition-colors cursor-pointer ${
                        selected
                          ? "bg-accent-soft text-accent"
                          : "text-ink-2 hover:bg-paper-3"
                      }`}
                    >
                      <span className="truncate">
                        {g.name}
                        {autoOwned && (
                          <span className="ml-2 text-xs text-ok">
                            (Played/Owned)
                          </span>
                        )}
                      </span>
                      {selected && (
                        <Check className="h-3.5 w-3.5 shrink-0 text-accent" />
                      )}
                    </button>
                  );
                })}
                {filteredGames.length > 30 && (
                  <p className="px-2.5 py-1 text-xs text-muted">
                    Showing 30 of {filteredGames.length} games, type to filter
                  </p>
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
            Cancel
          </button>
          <button
            type="button"
            onClick={handleSave}
            disabled={saving}
            className="rounded-lg bg-accent px-4 py-2 text-xs font-semibold text-accent-ink hover:opacity-90 disabled:opacity-50 cursor-pointer"
          >
            {saving ? "Saving…" : "Save changes"}
          </button>
        </div>
      </div>
    </div>
  );
}

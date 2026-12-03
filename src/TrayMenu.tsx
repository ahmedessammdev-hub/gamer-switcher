import { useCallback, useEffect, useMemo, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import {
  CheckCircle2,
  ExternalLink,
  Gamepad2,
  Power,
  RefreshCw,
  Search,
  Star,
} from "lucide-react";
import { api } from "./lib/api";
import { resolveMediaSrc } from "./lib/media";
import type { AccountRecord, LauncherId, LauncherInfo } from "./types";

export function TrayMenu() {
  const [launchers, setLaunchers] = useState<LauncherInfo[]>([]);
  const [selectedLauncher, setSelectedLauncher] = useState<LauncherId>("steam");
  const [accounts, setAccounts] = useState<AccountRecord[]>([]);
  const [privacyMode, setPrivacyMode] = useState(false);
  const [search, setSearch] = useState("");
  const [switchingId, setSwitchingId] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    try {
      const [statusList, accList, settings] = await Promise.all([
        api.getLaunchersStatus(),
        api.listAccounts(selectedLauncher),
        api.getSettings(),
      ]);
      setLaunchers(statusList);
      setAccounts(accList.filter((a) => a.sessionReady));
      setPrivacyMode(settings.privacyMode);
      document.documentElement.setAttribute("data-theme", settings.theme);
    } catch {
      // ignore background tray errors
    }
  }, [selectedLauncher]);

  useEffect(() => {
    if (document.visibilityState === "visible") {
      loadData();
    }
    const onVisible = () => {
      if (document.visibilityState === "visible") {
        loadData();
      }
    };
    const unlisten = listen("accounts-updated", () => {
      if (document.visibilityState === "visible") {
        loadData();
      }
    });
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", loadData);
    return () => {
      unlisten.then((fn) => fn());
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", loadData);
    };
  }, [loadData]);

  const filteredAccounts = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return accounts;
    return accounts.filter(
      (a) =>
        a.displayName.toLowerCase().includes(q) ||
        a.username.toLowerCase().includes(q) ||
        (a.alias?.toLowerCase().includes(q) ?? false),
    );
  }, [accounts, search]);

  const handleSwitch = async (id: string) => {
    setSwitchingId(id);
    try {
      await api.switchAccount(id, undefined, true);
      await loadData();
    } finally {
      setSwitchingId(null);
    }
  };

  return (
    <div className="flex h-screen flex-col rounded-2xl border border-rule bg-paper text-ink">
      <div className="flex items-center justify-between border-b border-rule px-3.5 py-2.5">
        <div className="flex items-center gap-2">
          <Gamepad2 className="h-4 w-4 text-accent" />
          <span className="font-display text-xs font-semibold">
            Gamer Switcher
          </span>
        </div>
        <button
          type="button"
          onClick={() => api.openMainWindow()}
          className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs text-ink-2 hover:bg-paper-3 cursor-pointer"
        >
          <ExternalLink className="h-3 w-3" />
          Open
        </button>
      </div>

      <div className="flex gap-1 overflow-x-auto border-b border-rule-2 px-2.5 py-2">
        {launchers.map((l) => (
          <button
            key={l.id}
            type="button"
            onClick={() => {
              setSelectedLauncher(l.id);
              setSearch("");
            }}
            className={`shrink-0 whitespace-nowrap rounded-lg px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer ${
              l.id === selectedLauncher
                ? "bg-accent text-accent-ink"
                : "bg-paper-2 text-muted hover:text-ink"
            }`}
          >
            {l.name}
          </button>
        ))}
      </div>

      {accounts.length > 5 && (
        <div className="border-b border-rule-2 px-2.5 py-1.5">
          <div className="relative">
            <Search className="absolute left-2.5 top-1/2 h-3 w-3 -translate-y-1/2 text-muted" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter ready accounts…"
              className="h-7 w-full rounded-lg border border-rule bg-paper-2 pl-7 pr-2.5 text-xs text-ink placeholder:text-muted focus:border-accent focus:outline-none"
            />
          </div>
        </div>
      )}

      <div className="flex-1 space-y-1.5 overflow-y-auto p-2.5">
        {filteredAccounts.length === 0 ? (
          <div className="flex h-full items-center justify-center px-4 text-center text-xs text-muted">
            {accounts.length === 0
              ? "No Ready accounts yet for this launcher."
              : "No ready account matches your search."}
          </div>
        ) : (
          filteredAccounts.map((acc) => {
            const avatarSrc =
              resolveMediaSrc(acc.avatarPath) ?? acc.avatarDataUrl;
            return (
              <button
                key={acc.id}
                type="button"
                onClick={() => handleSwitch(acc.id)}
                disabled={switchingId === acc.id}
                className={`flex w-full items-center justify-between rounded-xl border px-3 py-2 text-left transition-colors cursor-pointer ${
                  acc.isActive
                    ? "border-ok/40 bg-ok-soft/40"
                    : "border-rule bg-paper-2 hover:bg-paper-3"
                }`}
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  {avatarSrc ? (
                    <img
                      src={avatarSrc}
                      alt=""
                      className="h-7 w-7 shrink-0 rounded-md object-cover"
                    />
                  ) : (
                    <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md bg-paper-3 text-xs font-semibold text-accent">
                      {acc.displayName.charAt(0).toUpperCase()}
                    </div>
                  )}
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      {acc.isFavorite && (
                        <Star className="h-3 w-3 shrink-0 fill-warn text-warn" />
                      )}
                      <span className="truncate text-xs font-semibold text-ink">
                        {acc.displayName}
                      </span>
                      {acc.vacBanned && (
                        <span className="rounded bg-danger-soft px-1 py-0.5 text-xs font-medium text-danger">
                          VAC
                        </span>
                      )}
                      {acc.alias && (
                        <span className="rounded bg-accent-soft px-1.5 py-0.5 text-xs text-accent">
                          {acc.alias}
                        </span>
                      )}
                    </div>
                    <p className="truncate text-xs text-muted">
                      @
                      {privacyMode
                        ? `${acc.username.slice(0, 2)}••••`
                        : acc.username}
                    </p>
                  </div>
                </div>
                {switchingId === acc.id ? (
                  <RefreshCw className="h-3.5 w-3.5 motion-safe:animate-spin text-accent" />
                ) : acc.isActive ? (
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-ok" />
                ) : (
                  <span className="text-xs font-medium text-accent">
                    Switch
                  </span>
                )}
              </button>
            );
          })
        )}
      </div>

      <div className="flex items-center justify-between border-t border-rule px-3 py-2">
        <button
          type="button"
          onClick={() => api.hideTrayWindow()}
          className="text-xs text-muted hover:text-ink cursor-pointer"
        >
          Close popup
        </button>
        <button
          type="button"
          onClick={() => api.quitApp()}
          className="inline-flex items-center gap-1 text-xs text-danger hover:opacity-80 cursor-pointer"
        >
          <Power className="h-3 w-3" />
          Quit
        </button>
      </div>
    </div>
  );
}
export default TrayMenu;

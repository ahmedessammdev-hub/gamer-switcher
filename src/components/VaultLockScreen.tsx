import { useState } from "react";
import { AlertCircle, Lock, Unlock } from "lucide-react";
import { api } from "../lib/api";
import { t, type AppLanguage } from "../lib/i18n";

interface VaultLockScreenProps {
  lang: AppLanguage;
  onUnlocked: () => void;
}

export function VaultLockScreen({ lang, onUnlocked }: VaultLockScreenProps) {
  const [pin, setPin] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pin.trim()) return;
    setError(null);
    setBusy(true);
    try {
      const ok = await api.verifyVaultPin(pin);
      if (ok) {
        onUnlocked();
      } else {
        setError(t(lang, "wrongPin"));
        setPin("");
      }
    } catch (err) {
      setError(String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-paper p-4">
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-sm rounded-2xl border border-rule bg-paper-2 p-6 text-center"
      >
        <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-accent-soft text-accent">
          <Lock className="h-6 w-6" />
        </div>
        <h1 className="font-display text-lg font-semibold text-ink">
          {t(lang, "unlockTitle")}
        </h1>
        <p className="mt-1.5 text-xs text-muted">{t(lang, "unlockSubtitle")}</p>

        <input
          type="password"
          autoFocus
          value={pin}
          onChange={(e) => setPin(e.target.value)}
          placeholder="••••"
          className="mt-5 w-full rounded-xl border border-rule bg-paper px-4 py-2.5 text-center font-mono text-base text-ink placeholder:text-muted focus:border-accent focus:outline-none"
        />

        {error && (
          <div className="mt-3 flex items-center justify-center gap-1.5 rounded-lg bg-danger-soft px-3 py-2 text-xs text-danger">
            <AlertCircle className="h-3.5 w-3.5 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <button
          type="submit"
          disabled={busy || !pin.trim()}
          className="mt-4 inline-flex w-full items-center justify-center gap-2 whitespace-nowrap rounded-xl bg-accent px-4 py-2.5 text-xs font-semibold text-accent-ink hover:opacity-90 disabled:opacity-50 cursor-pointer"
        >
          <Unlock className="h-3.5 w-3.5" />
          {t(lang, "unlockButton")}
        </button>
      </form>
    </div>
  );
}

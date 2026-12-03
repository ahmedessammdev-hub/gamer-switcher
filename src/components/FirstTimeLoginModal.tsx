import { useEffect, useState } from "react";
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  Eye,
  EyeOff,
  FileKey2,
  KeyRound,
  LogIn,
  ShieldCheck,
  X,
} from "lucide-react";
import { open } from "@tauri-apps/plugin-dialog";
import { api } from "../lib/api";
import type { AccountRecord } from "../types";

interface FirstTimeLoginModalProps {
  account: AccountRecord;
  onClose: () => void;
  onCompleted: (updated: AccountRecord) => Promise<void>;
}

export function FirstTimeLoginModal({
  account,
  onClose,
  onCompleted,
}: FirstTimeLoginModalProps) {
  const [loginLaunched, setLoginLaunched] = useState(false);
  const [copiedUser, setCopiedUser] = useState(false);
  const [copiedPass, setCopiedPass] = useState(false);
  const [clipboardTimer, setClipboardTimer] = useState<number | null>(null);
  const [revealedPassword, setRevealedPassword] = useState<string | null>(null);
  const [alias, setAlias] = useState(account.alias ?? "");
  const [totpSecret, setTotpSecret] = useState(account.totpSecret ?? "");
  const [notes, setNotes] = useState(account.notes ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (clipboardTimer === null) return;
    if (clipboardTimer <= 0) {
      navigator.clipboard.writeText("").catch(() => {});
      setClipboardTimer(null);
      return;
    }
    const id = setTimeout(() => setClipboardTimer((t) => (t ? t - 1 : 0)), 1000);
    return () => clearTimeout(id);
  }, [clipboardTimer]);

  const handleOpenCleanLogin = async () => {
    setError(null);
    setBusy(true);
    try {
      await api.openSteamLogin();
      setLoginLaunched(true);
    } catch (err) {
      setError(String(err));
    } finally {
      setBusy(false);
    }
  };

  const handleCopyUsername = async () => {
    await navigator.clipboard.writeText(account.username);
    setCopiedUser(true);
    setTimeout(() => setCopiedUser(false), 1800);
  };

  const handleCopyPassword = async () => {
    setError(null);
    try {
      const pw =
        revealedPassword ?? (await api.getAccountPassword(account.id));
      await navigator.clipboard.writeText(pw);
      setCopiedPass(true);
      setClipboardTimer(30);
      setTimeout(() => setCopiedPass(false), 1800);
    } catch (err) {
      setError(String(err));
    }
  };

  const handleToggleReveal = async () => {
    setError(null);
    if (revealedPassword !== null) {
      setRevealedPassword(null);
      return;
    }
    try {
      const pw = await api.getAccountPassword(account.id);
      setRevealedPassword(pw);
    } catch (err) {
      setError(String(err));
    }
  };

  const handlePickMaFile = async () => {
    setError(null);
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
      }
    } catch (err) {
      setError(String(err));
    }
  };

  const handleVerifySession = async () => {
    setError(null);
    setBusy(true);
    try {
      const updated = await api.completeFirstTimeSteamLogin({
        accountId: account.id,
        alias: alias.trim() || null,
        totpSecret: totpSecret.trim() || null,
        notes: notes.trim() || null,
      });
      await onCompleted(updated);
      onClose();
    } catch (err) {
      setError(String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-paper/85 p-4">
      <div className="w-full max-w-lg rounded-2xl border border-rule bg-paper-2">
        <div className="flex items-center justify-between border-b border-rule px-5 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-accent-soft text-accent">
              <KeyRound className="h-4 w-4" />
            </div>
            <div>
              <h2 className="font-display font-medium text-ink">
                First-time Steam sign-in
              </h2>
              <p className="font-mono text-xs text-muted">@{account.username}</p>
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

        <div className="space-y-4 p-5">
          {/* Step 1: Open Steam cleanly */}
          <div className="rounded-xl border border-rule bg-paper p-3.5">
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-xs font-medium text-ink">
                  1. Open clean Steam login
                </p>
                <p className="mt-0.5 text-xs text-muted">
                  Saves your current account vault safely, then opens Steam
                  sign-in.
                </p>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={handleOpenCleanLogin}
                className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-semibold cursor-pointer disabled:opacity-50 ${
                  loginLaunched
                    ? "bg-ok-soft text-ok"
                    : "bg-accent text-accent-ink hover:opacity-90"
                }`}
              >
                {loginLaunched ? (
                  <>
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    Opened
                  </>
                ) : (
                  <>
                    <LogIn className="h-3.5 w-3.5" />
                    Open Steam
                  </>
                )}
              </button>
            </div>
          </div>

          {/* Step 2: Copy credentials */}
          <div className="rounded-xl border border-rule bg-paper p-3.5 space-y-2.5">
            <div className="flex items-center justify-between">
              <p className="text-xs font-medium text-ink">
                2. Copy credentials and enter your 1-time OTP
              </p>
              {clipboardTimer !== null && clipboardTimer > 0 && (
                <span className="tabular-nums text-xs text-warn">
                  Clearing clipboard in {clipboardTimer}s
                </span>
              )}
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={handleCopyUsername}
                className="inline-flex flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border border-rule bg-paper-2 px-3 py-2 text-xs font-medium text-ink hover:border-accent/50 cursor-pointer"
              >
                {copiedUser ? (
                  <Check className="h-3.5 w-3.5 text-ok" />
                ) : (
                  <Copy className="h-3.5 w-3.5 text-accent" />
                )}
                {copiedUser ? "Username copied" : "Copy username"}
              </button>

              {account.hasPassword && (
                <>
                  <button
                    type="button"
                    onClick={handleCopyPassword}
                    className="inline-flex flex-1 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border border-rule bg-paper-2 px-3 py-2 text-xs font-medium text-ink hover:border-accent/50 cursor-pointer"
                  >
                    {copiedPass ? (
                      <Check className="h-3.5 w-3.5 text-ok" />
                    ) : (
                      <Copy className="h-3.5 w-3.5 text-accent" />
                    )}
                    {copiedPass ? "Password copied" : "Copy password"}
                  </button>
                  <button
                    type="button"
                    onClick={handleToggleReveal}
                    title={revealedPassword !== null ? "Hide password" : "Reveal"}
                    className="rounded-lg border border-rule bg-paper-2 px-2.5 py-2 text-muted hover:text-ink cursor-pointer"
                  >
                    {revealedPassword !== null ? (
                      <EyeOff className="h-3.5 w-3.5" />
                    ) : (
                      <Eye className="h-3.5 w-3.5" />
                    )}
                  </button>
                </>
              )}
            </div>

            {revealedPassword !== null && (
              <div className="rounded-lg border border-rule bg-paper-2 px-3 py-1.5 font-mono text-xs text-ink select-text">
                {revealedPassword}
              </div>
            )}

            <p className="text-xs text-muted">
              Tick <strong>Remember my password</strong> inside Steam when
              entering the OTP code. After this once, switching takes 1 click
              without OTP.
            </p>
          </div>

          {/* Step 3: Optional details + 2FA */}
          <div className="space-y-2.5 rounded-xl border border-rule bg-paper p-3.5">
            <p className="text-xs font-medium text-ink">
              3. Verify and save permanent session
            </p>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs text-muted">
                  Game / Alias tag (optional)
                </label>
                <input
                  type="text"
                  value={alias}
                  onChange={(e) => setAlias(e.target.value)}
                  placeholder="e.g. CS2 Prime, Elden Ring…"
                  className="w-full rounded-lg border border-rule bg-paper-2 px-2.5 py-1.5 text-xs text-ink placeholder:text-muted focus:border-accent focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-muted">
                  2FA Shared Secret (optional)
                </label>
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    value={totpSecret}
                    onChange={(e) => setTotpSecret(e.target.value)}
                    placeholder="If permanent 2FA key…"
                    className="min-w-0 flex-1 rounded-lg border border-rule bg-paper-2 px-2.5 py-1.5 font-mono text-xs text-ink placeholder:text-muted focus:border-accent focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={handlePickMaFile}
                    title="Load from .maFile"
                    className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg border border-rule bg-paper-3 px-2 py-1.5 text-xs text-ink-2 hover:text-ink cursor-pointer"
                  >
                    <FileKey2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            </div>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Optional notes…"
              className="w-full rounded-lg border border-rule bg-paper-2 px-2.5 py-1.5 text-xs text-ink placeholder:text-muted focus:border-accent focus:outline-none"
            />
          </div>

          {error && (
            <div className="flex items-start gap-2 rounded-xl border border-danger/40 bg-danger-soft px-3.5 py-2.5 text-xs text-danger">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{error}</span>
            </div>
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
            disabled={busy}
            onClick={handleVerifySession}
            className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-ok px-4 py-2 text-xs font-semibold text-paper hover:opacity-90 disabled:opacity-50 cursor-pointer"
          >
            <ShieldCheck className="h-3.5 w-3.5" />
            {busy ? "Verifying…" : "Verify and save session"}
          </button>
        </div>
      </div>
    </div>
  );
}

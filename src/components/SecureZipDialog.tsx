import { useEffect, useState } from "react";
import { Dialog, DialogSurface, DialogBody, DialogTitle, DialogContent, DialogActions, Button, Input, Checkbox, Field } from "@fluentui/react-components";
import { LockClosed20Regular } from "@fluentui/react-icons";

export interface SecureZipAsk {
  /** "compress": a zip with an optional password. "encrypt": a password is required. */
  mode: "compress" | "encrypt";
  /** What's being packed, for the message. */
  label: string;
  /** Suggested zip name, without .zip. */
  name: string;
  resolve: (r: SecureZipResult | null) => void;
}

export interface SecureZipResult {
  name: string;
  password: string;
  hint: string;
  /** AES-256 (true) or the older zip password everything opens (false). */
  strong: boolean;
  /** Encrypt: move the originals to the Trash afterwards. */
  trashOriginals: boolean;
}

/** Compress to ZIP and Encrypt: name, password (typed twice), an optional hint and the strength. */
export function SecureZipDialog({ ask, onClose }: { ask: SecureZipAsk | null; onClose: () => void }) {
  const [name, setName] = useState("");
  const [pw, setPw] = useState("");
  const [again, setAgain] = useState("");
  const [hint, setHint] = useState("");
  const [strong, setStrong] = useState(true);
  const [trash, setTrash] = useState(false);
  useEffect(() => {
    setName(ask?.name ?? ""); setPw(""); setAgain(""); setHint(""); setStrong(true); setTrash(false);
  }, [ask]);
  if (!ask) return null;
  const encrypt = ask.mode === "encrypt";
  const mismatch = pw.length > 0 && pw !== again;
  const hintGivesItAway = hint.trim().length > 0 && pw.length > 0 && hint.toLowerCase().includes(pw.toLowerCase());
  const ok = name.trim().length > 0 && !/[/:]/.test(name) && (encrypt ? pw.length > 0 : true) && !mismatch && !hintGivesItAway;
  const finish = (r: SecureZipResult | null) => { ask.resolve(r); onClose(); };
  return (
    <Dialog open onOpenChange={(_, d) => { if (!d.open) finish(null); }}>
      <DialogSurface style={{ maxWidth: 460 }}>
        <form onSubmit={(e) => { e.preventDefault(); if (ok) finish({ name: name.trim(), password: pw, hint: pw ? hint.trim() : "", strong: encrypt || strong, trashOriginals: encrypt && trash }); }}>
          <DialogBody>
            <DialogTitle>{encrypt ? <span className="secure-title"><LockClosed20Regular /> Encrypt</span> : "Compress to ZIP file"}</DialogTitle>
            <DialogContent className="prompt secure-zip">
              <div>{encrypt ? <>Lock {ask.label} with a password. Only someone with the password can open it.</> : <>Make a .zip of {ask.label}.</>}</div>
              <Field label="Name">
                <Input value={name} onChange={(_, d) => setName(d.value)} contentAfter={<span className="muted">.zip</span>} />
              </Field>
              <Field label={encrypt ? "Password" : "Password (optional)"}>
                <Input type="password" value={pw} onChange={(_, d) => setPw(d.value)} autoFocus placeholder={encrypt ? undefined : "No password"} />
              </Field>
              {pw && (
                <Field validationState={mismatch && again ? "error" : "none"} validationMessage={mismatch && again ? "The passwords don't match." : undefined}>
                  <Input type="password" value={again} onChange={(_, d) => setAgain(d.value)} placeholder="Type it again" />
                </Field>
              )}
              {pw && (
                <Field label="Password hint (optional)" hint="Anyone can read the hint, so make it something only the right person understands."
                  validationState={hintGivesItAway ? "error" : "none"} validationMessage={hintGivesItAway ? "The hint can't contain the password." : undefined}>
                  <Input value={hint} onChange={(_, d) => setHint(d.value)} placeholder="e.g. Our first dog's name" maxLength={200} />
                </Field>
              )}
              {pw && !encrypt && (
                <Checkbox checked={strong} onChange={(_, d) => setStrong(!!d.checked)}
                  label="Strong encryption (AES-256)" />
              )}
              {pw && (
                <small className="muted">
                  {encrypt || strong
                    ? "AES-256 zips open in Pane, Keka, The Unarchiver, 7-Zip and WinRAR, but not in macOS Archive Utility or Windows' built-in zip support. There's no way to recover a forgotten password."
                    : "The standard zip password opens anywhere, but it's weak: don't rely on it for sensitive files."}
                </small>
              )}
              {encrypt && (
                <Checkbox checked={trash} onChange={(_, d) => setTrash(!!d.checked)}
                  label="Move the originals to the Trash afterwards" />
              )}
            </DialogContent>
            <DialogActions>
              <Button appearance="primary" type="submit" disabled={!ok}>{encrypt ? "Encrypt" : "Compress"}</Button>
              <Button onClick={() => finish(null)}>Cancel</Button>
            </DialogActions>
          </DialogBody>
        </form>
      </DialogSurface>
    </Dialog>
  );
}

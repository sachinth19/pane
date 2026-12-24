import { useEffect, useState } from "react";
import { Dialog, DialogSurface, DialogBody, DialogTitle, DialogContent, DialogActions, Button, Input } from "@fluentui/react-components";

export interface PromptAsk {
  title: string;
  message: React.ReactNode;
  /** Shown under the field. */
  note?: string;
  okLabel: string;
  /** What the field starts with. */
  initial?: string;
  password?: boolean;
  /** An empty answer is allowed (e.g. "no password"). */
  allowEmpty?: boolean;
  /** Ask the same thing twice, for new passwords. */
  confirm?: boolean;
  resolve: (value: string | null) => void;
}

/** A small window that asks for one piece of text, such as an archive password. */
export function PromptDialog({ ask, onClose }: { ask: PromptAsk | null; onClose: () => void }) {
  const [value, setValue] = useState("");
  const [again, setAgain] = useState("");
  useEffect(() => { setValue(ask?.initial ?? ""); setAgain(""); }, [ask]);
  if (!ask) return null;
  const mismatch = !!ask.confirm && value !== again;
  const ok = (ask.allowEmpty || value.length > 0) && !mismatch;
  const finish = (v: string | null) => { ask.resolve(v); onClose(); };
  return (
    <Dialog open onOpenChange={(_, d) => { if (!d.open) finish(null); }}>
      <DialogSurface style={{ maxWidth: 420 }}>
        <form onSubmit={(e) => { e.preventDefault(); if (ok) finish(value); }}>
          <DialogBody>
            <DialogTitle>{ask.title}</DialogTitle>
            <DialogContent className="prompt">
              <div>{ask.message}</div>
              <Input type={ask.password ? "password" : "text"} value={value} onChange={(_, d) => setValue(d.value)} autoFocus
                placeholder={ask.allowEmpty && ask.password ? "No password" : undefined} />
              {ask.confirm && value && (
                <Input type="password" value={again} onChange={(_, d) => setAgain(d.value)} placeholder="Type it again" />
              )}
              {mismatch && again && <small className="prompt-error">The passwords don't match.</small>}
              {ask.note && <small className="muted">{ask.note}</small>}
            </DialogContent>
            <DialogActions>
              <Button appearance="primary" type="submit" disabled={!ok}>{ask.okLabel}</Button>
              <Button onClick={() => finish(null)}>Cancel</Button>
            </DialogActions>
          </DialogBody>
        </form>
      </DialogSurface>
    </Dialog>
  );
}

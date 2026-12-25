import { Fragment } from "react";
import {
  Dialog, DialogSurface, DialogBody, DialogTitle, DialogContent, DialogActions, Button, ProgressBar, Spinner,
} from "@fluentui/react-components";
import { CheckmarkCircle24Regular, ErrorCircle24Regular, ArrowDownload24Regular, ArrowSync24Regular } from "@fluentui/react-icons";
import type { UpdateState } from "../updater";

interface Props {
  state: UpdateState;
  open: boolean;
  auto: boolean;
  onInstall: () => void;
  onRestart: () => void;
  onClose: () => void;
  onSkip: (version: string) => void;
}

/** Turns release-note markdown into simple paragraphs, bullet lists and bold text. */
function Notes({ text }: { text: string }) {
  const lines = text.replace(/\r/g, "").split("\n").map((l) => l.trimEnd());
  const bold = (s: string) => s
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1") // links -> their text
    .split(/(\*\*[^*]+\*\*)/g)
    .map((part, i) => (part.startsWith("**") && part.endsWith("**") ? <b key={i}>{part.slice(2, -2)}</b> : <Fragment key={i}>{part}</Fragment>));
  const blocks: React.ReactNode[] = [];
  let list: string[] = [];
  const flush = () => { if (list.length) { blocks.push(<ul key={blocks.length}>{list.map((l, i) => <li key={i}>{bold(l)}</li>)}</ul>); list = []; } };
  for (const l of lines) {
    const t = l.trim();
    if (/^[-*•]\s+/.test(t)) { list.push(t.replace(/^[-*•]\s+/, "")); continue; }
    flush();
    if (!t) continue;
    if (/^#+\s/.test(t)) blocks.push(<h4 key={blocks.length}>{bold(t.replace(/^#+\s+/, ""))}</h4>);
    else blocks.push(<p key={blocks.length}>{bold(t)}</p>);
  }
  flush();
  return <div className="update-notes">{blocks}</div>;
}

/** The "A new version of Pane is available" window, with what's new and download progress. */
export function UpdateDialog({ state, open, auto, onInstall, onRestart, onClose, onSkip }: Props) {
  if (!open || state.kind === "idle") return null;
  const info = "info" in state ? state.info : null;
  const icon = state.kind === "error" ? <ErrorCircle24Regular className="update-icon bad" />
    : state.kind === "latest" || state.kind === "ready" ? <CheckmarkCircle24Regular className="update-icon good" />
    : state.kind === "checking" ? <ArrowSync24Regular className="update-icon" />
    : <ArrowDownload24Regular className="update-icon" />;
  const title = state.kind === "checking" ? "Checking for updates…"
    : state.kind === "latest" ? "Pane is up to date"
    : state.kind === "available" ? `Pane ${info!.version} is available`
    : state.kind === "downloading" ? `Downloading Pane ${info!.version}…`
    : state.kind === "ready" ? `Pane ${info!.version} is ready`
    : "Update problem";

  return (
    <Dialog open onOpenChange={(_, d) => { if (!d.open) onClose(); }}>
      <DialogSurface style={{ maxWidth: 580 }}>
        <DialogBody>
          <DialogTitle><span className="update-title">{icon}{title}</span></DialogTitle>
          <DialogContent>
            {state.kind === "checking" && <div className="scan-busy"><Spinner size="tiny" /> Asking GitHub for the latest version…</div>}
            {state.kind === "latest" && <p>You have the latest version{state.current !== "preview" ? ` (${state.current})` : ""}.</p>}
            {state.kind === "error" && <p className="pre-line">{state.message}</p>}
            {info && (
              <>
                <p className="update-versions">
                  {state.kind === "ready" ? "Restart Pane to start using it. Your tabs come back where you left them."
                    : <>You have {info.current}.{auto ? "" : " Automatic updates are off, so Pane asks first."}</>}
                </p>
                {state.kind === "downloading" && (
                  <div className="update-progress-row">
                    <ProgressBar value={state.percent != null ? state.percent / 100 : undefined} thickness="large" />
                    <span className="muted">{state.percent != null ? `${state.percent}%` : ""}</span>
                  </div>
                )}
                {info.notes.trim() && (
                  <>
                    <h3 className="update-whats-new">What's new</h3>
                    <Notes text={info.notes} />
                  </>
                )}
              </>
            )}
          </DialogContent>
          <DialogActions className="update-actions">
            {state.kind === "available" && <Button appearance="primary" onClick={onInstall}>Update now</Button>}
            {state.kind === "available" && <Button onClick={() => onSkip(info!.version)}>Skip this version</Button>}
            {state.kind === "ready" && <Button appearance="primary" onClick={onRestart}>Restart now</Button>}
            <Button onClick={onClose}>
              {state.kind === "available" || state.kind === "ready" ? "Later" : state.kind === "downloading" ? "Hide" : "Close"}
            </Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}

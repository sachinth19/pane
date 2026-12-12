import { useEffect } from "react";
import { Button, ProgressBar } from "@fluentui/react-components";
import { ArrowSync20Regular, CheckmarkCircle20Regular, ErrorCircle20Regular, ArrowDownload20Regular } from "@fluentui/react-icons";
import type { UpdateState } from "../updater";

interface Props {
  state: UpdateState;
  onInstall: () => void;
  onRestart: () => void;
  onDismiss: () => void;
}

/** A slim bar under the command bar that appears only when there's something to say about updates. */
export function UpdateBar({ state, onInstall, onRestart, onDismiss }: Props) {
  // "You're up to date" goes away by itself.
  useEffect(() => {
    if (state.kind !== "latest") return;
    const t = window.setTimeout(onDismiss, 4000);
    return () => window.clearTimeout(t);
  }, [state.kind]);

  if (state.kind === "idle") return null;
  return (
    <div className={"update-bar" + (state.kind === "error" ? " error" : "")} role="status">
      {state.kind === "checking" && <><ArrowSync20Regular /><span>Checking for updates…</span></>}
      {state.kind === "latest" && <><CheckmarkCircle20Regular /><span>You have the latest version of Pane ({state.current}).</span></>}
      {state.kind === "available" && (
        <>
          <ArrowDownload20Regular />
          <span>Pane {state.version} is available.</span>
          <Button size="small" appearance="primary" onClick={onInstall}>Update now</Button>
          <Button size="small" appearance="subtle" onClick={onDismiss}>Later</Button>
        </>
      )}
      {state.kind === "downloading" && (
        <>
          <ArrowDownload20Regular />
          <span>Downloading Pane {state.version}…{state.percent != null ? ` ${state.percent}%` : ""}</span>
          <ProgressBar className="update-progress" value={state.percent != null ? state.percent / 100 : undefined} />
        </>
      )}
      {state.kind === "ready" && (
        <>
          <CheckmarkCircle20Regular />
          <span>Pane {state.version} is installed. Restart to start using it.</span>
          <Button size="small" appearance="primary" onClick={onRestart}>Restart now</Button>
          <Button size="small" appearance="subtle" onClick={onDismiss}>Later</Button>
        </>
      )}
      {state.kind === "error" && (
        <>
          <ErrorCircle20Regular />
          <span className="update-msg">{state.message}</span>
          <Button size="small" appearance="subtle" onClick={onDismiss}>Close</Button>
        </>
      )}
    </div>
  );
}

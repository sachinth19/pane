import {
  Dialog, DialogSurface, DialogBody, DialogTitle, DialogContent, DialogActions, Button, Spinner,
} from "@fluentui/react-components";
import type { Properties } from "../api";
import { FileIcon } from "../fileIcons";
import { dateTime, sizeHuman, typeLabel } from "../format";

interface Props {
  props: Properties | "loading" | null;
  onClose: () => void;
}

/** Windows-style Properties window (General tab). */
export function PropertiesDialog({ props, onClose }: Props) {
  return (
    <Dialog open={props != null} onOpenChange={(_, d) => { if (!d.open) onClose(); }}>
      <DialogSurface style={{ maxWidth: 420 }}>
        <DialogBody>
          <DialogTitle>{props && props !== "loading" ? `${props.name} Properties` : "Properties"}</DialogTitle>
          <DialogContent>
            {props === "loading" || props == null ? (
              <Spinner label="Calculating…" />
            ) : (
              <div className="props">
                <div className="props-head">
                  <FileIcon isDir={props.is_dir} ext={props.name.includes(".") ? props.name.split(".").pop()!.toLowerCase() : ""} size={40} path={props.path} />
                  <span className="props-name">{props.name}</span>
                </div>
                <hr />
                <dl>
                  <dt>Type:</dt><dd>{typeLabel(props.is_dir, props.is_dir ? "" : (props.name.includes(".") ? props.name.split(".").pop()!.toLowerCase() : ""))}</dd>
                  <dt>Location:</dt><dd className="wrap">{props.path}</dd>
                </dl>
                <hr />
                <dl>
                  <dt>Size:</dt><dd>{sizeHuman(props.size)} ({props.size.toLocaleString()} bytes)</dd>
                  {props.is_dir && <><dt>Contains:</dt><dd>{props.files.toLocaleString()} Files, {props.folders.toLocaleString()} Folders</dd></>}
                </dl>
                <hr />
                <dl>
                  <dt>Created:</dt><dd>{dateTime(props.created)}</dd>
                  <dt>Modified:</dt><dd>{dateTime(props.modified)}</dd>
                  <dt>Accessed:</dt><dd>{dateTime(props.accessed)}</dd>
                </dl>
                <hr />
                <dl>
                  <dt>Attributes:</dt>
                  <dd>
                    <label><input type="checkbox" readOnly checked={props.readonly} /> Read-only</label>{"  "}
                    <label><input type="checkbox" readOnly checked={props.hidden} /> Hidden</label>
                  </dd>
                </dl>
              </div>
            )}
          </DialogContent>
          <DialogActions>
            <Button appearance="primary" onClick={onClose}>OK</Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}

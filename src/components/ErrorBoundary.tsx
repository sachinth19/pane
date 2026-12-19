import { Component } from "react";
import type { ErrorInfo, ReactNode } from "react";
import { Button } from "@fluentui/react-components";

/**
 * If something in the window breaks, show what happened and a way back,
 * instead of leaving a blank window.
 */
export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null; stack: string }> {
  state = { error: null as Error | null, stack: "" };

  static getDerivedStateFromError(error: Error) { return { error, stack: "" }; }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("Pane hit a problem", error, info.componentStack);
    this.setState({ stack: info.componentStack ?? "" });
  }

  render() {
    const { error, stack } = this.state;
    if (!error) return this.props.children;
    const details = `${error.name}: ${error.message}\n${error.stack ?? ""}\n${stack}`;
    return (
      <div className="crash">
        <h2>Pane ran into a problem</h2>
        <p>Your files are fine; this is only the window. Reload to carry on where you were.</p>
        <div className="crash-buttons">
          <Button appearance="primary" onClick={() => window.location.reload()}>Reload Pane</Button>
          <Button onClick={() => navigator.clipboard?.writeText(details).catch(() => {})}>Copy details</Button>
        </div>
        <pre className="crash-details">{error.message}</pre>
      </div>
    );
  }
}

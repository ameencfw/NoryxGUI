import { Component, StrictMode, Suspense, lazy, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import IdeSplash from "./components/ide/IdeSplash";
import "./styles.css";
import { startZoom } from "./lib/zoom";
import { toast } from "./components/feedback";
import { t } from "./i18n";

// The code editor runs in a second window ("ide") built from the same page.
const isIde =
  typeof window !== "undefined" &&
  (window as unknown as { __TAURI_INTERNALS__?: { metadata?: { currentWindow?: { label?: string } } } }).__TAURI_INTERNALS__?.metadata
    ?.currentWindow?.label === "ide";
const IdeApp = lazy(() => import("./components/ide/IdeApp"));

// Ctrl+= / Ctrl+- / Ctrl+0 zoom this window, like VS Code.
startZoom(isIde ? "ide" : "main", (percent) => toast(t("common.zoom", { percent }), "info"));


/** Shows what went wrong instead of a blank window if rendering fails. */
class Crash extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <div className="grid h-full place-items-center bg-bg p-6 text-fg">
        <div className="max-w-lg">
          <p className="text-[15px] font-semibold">Something went wrong in this window.</p>
          <pre className="selectable mt-3 max-h-60 overflow-auto rounded-lg border border-border bg-subtle p-3 text-[12px] whitespace-pre-wrap text-muted">
            {String(error.stack || error.message || error)}
          </pre>
          <button
            type="button"
            className="mt-4 rounded-lg bg-accent px-3 py-1.5 text-[13px] font-medium text-accent-fg"
            onClick={() => location.reload()}
          >
            Reload
          </button>
        </div>
      </div>
    );
  }
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Crash>
      {isIde ? (
        // The outline shows while the editor's code loads, then the editor fades in.
        <Suspense fallback={<IdeSplash />}>
          <IdeApp />
        </Suspense>
      ) : (
        <App />
      )}
    </Crash>
  </StrictMode>,
);

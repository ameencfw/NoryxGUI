import { useT } from "@/i18n";
import { BRAND } from "@/config/brand";
import { installUpdate, useUpdater } from "@/store/updater";
import { formatBytes } from "@/lib/format";
import { Download, RefreshCw } from "./icons";
import { Button, Spinner } from "./ui";
import { Logo } from "./Logo";

function progressText(t: ReturnType<typeof useT>, u: ReturnType<typeof useUpdater.getState>) {
  const pct = u.total ? Math.round((u.downloaded / u.total) * 100) : null;
  if (u.status === "error") return u.error ?? "";
  if (u.status === "downloading") return pct !== null ? `${pct}% · ${formatBytes(u.downloaded)}` : formatBytes(u.downloaded);
  if (u.status === "installing") return t("updater.installing");
  return t("updater.versionReady", { version: u.version ?? "" });
}

const PENDING = new Set(["available", "downloading", "installing", "error"]);

/** True when a newer version was found and hasn't been installed yet. */
function useUpdatePending(): boolean {
  return useUpdater((u) => !!u.version && PENDING.has(u.status));
}

/** True when the app must be updated before it can be used. */
export function useUpdateRequired(): boolean {
  const pending = useUpdatePending();
  return useUpdater((u) => pending && u.blocking);
}

/**
 * Full-window screen shown at startup when a newer version exists. NoryxGUI can't be used
 * until it is updated. If the update server can't be reached, the app opens as usual.
 */
export function UpdateRequired() {
  const t = useT();
  const u = useUpdater();
  const busy = u.status === "downloading" || u.status === "installing";
  const pct = u.total ? Math.round((u.downloaded / u.total) * 100) : null;

  return (
    <div className="flex h-full flex-col items-center justify-center overflow-y-auto bg-bg px-6 py-10" role="alertdialog" aria-labelledby="update-title">
      <Logo className="mb-5 size-16" />
      <h1 id="update-title" className="text-xl font-semibold tracking-tight">
        {t("updater.requiredTitle")}
      </h1>
      <p className="mt-2 max-w-md text-center text-[13.5px] text-muted">
        {t("updater.requiredBody", { version: u.version ?? "", current: BRAND.version })}
      </p>

      {u.notes && !busy && (
        <div className="mt-5 max-h-48 w-full max-w-md overflow-y-auto rounded-xl border border-border bg-panel p-3.5">
          <div className="mb-1 text-[12px] font-medium text-muted">{t("updater.notes")}</div>
          <p className="selectable text-[13px] whitespace-pre-line">{u.notes}</p>
        </div>
      )}

      <div className="mt-6 w-full max-w-xs">
        {busy ? (
          <>
            <div className="mb-2 flex items-center justify-center gap-2 text-[13px] text-muted">
              <Spinner className="size-4" />
              {progressText(t, u)}
            </div>
            <div className="h-1.5 overflow-hidden rounded-full bg-subtle">
              <div className="chart-bar h-full rounded-full transition-[width]" style={{ width: `${pct ?? 30}%` }} />
            </div>
          </>
        ) : (
          <Button variant="primary" className="w-full" onClick={() => void installUpdate()} data-autofocus>
            {u.status === "error" ? <RefreshCw className="size-4" /> : <Download className="size-4" />}
            {u.status === "error" ? t("common.retry") : t("updater.updateNow")}
          </Button>
        )}
        {u.status === "error" && <p className="selectable mt-3 text-center text-[12px] text-danger">{u.error}</p>}
      </div>
    </div>
  );
}

/** Card at the bottom of the sidebar when a new version is found while the app is open. */
export function UpdateBanner() {
  const t = useT();
  const u = useUpdater();
  const pending = useUpdatePending();
  if (!pending) return null;
  const busy = u.status === "downloading" || u.status === "installing";
  const pct = u.total ? Math.round((u.downloaded / u.total) * 100) : null;

  return (
    <div className="anim-pop mx-2 mb-2 rounded-xl border border-accent/40 bg-accent-soft p-3" role="status">
      <div className="flex items-start gap-2.5">
        <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-lg bg-accent text-accent-fg">
          {busy ? <Spinner className="size-4 text-accent-fg" /> : <Download className="size-4" />}
        </span>
        <div className="min-w-0 flex-1">
          <div className="text-[13px] font-semibold">
            {u.status === "installing"
              ? t("updater.installing")
              : u.status === "downloading"
                ? t("updater.downloading")
                : u.status === "error"
                  ? t("updater.failed")
                  : t("updater.available")}
          </div>
          <div className="text-[12px] text-muted">{u.status === "available" ? t("updater.requiredSoon") : progressText(t, u)}</div>
        </div>
      </div>
      {u.status === "downloading" && (
        <div className="mt-2.5 h-1 overflow-hidden rounded-full bg-border">
          <div className="chart-bar h-full rounded-full transition-[width]" style={{ width: `${pct ?? 30}%` }} />
        </div>
      )}
      {(u.status === "available" || u.status === "error") && (
        <Button size="sm" variant="primary" className="mt-2.5 w-full" onClick={() => void installUpdate()}>
          {u.status === "error" ? <RefreshCw className="size-3.5" /> : <Download className="size-3.5" />}
          {u.status === "error" ? t("common.retry") : t("updater.updateNow")}
        </Button>
      )}
    </div>
  );
}

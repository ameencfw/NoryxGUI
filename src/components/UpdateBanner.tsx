import { useT } from "@/i18n";
import { dismissUpdate, installUpdate, useUpdater } from "@/store/updater";
import { formatBytes } from "@/lib/format";
import { Download, RefreshCw, X } from "./icons";
import { Button, IconButton, Spinner } from "./ui";

/** Small card at the bottom of the sidebar when a new version is available. */
export function UpdateBanner() {
  const t = useT();
  const u = useUpdater();
  const busy = u.status === "downloading" || u.status === "installing";
  const show = (u.status === "available" && !u.dismissed) || busy || (u.status === "error" && u.version);
  if (!show) return null;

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
          <div className="text-[12px] text-muted">
            {u.status === "error"
              ? u.error
              : u.status === "downloading"
                ? pct !== null
                  ? `${pct}% · ${formatBytes(u.downloaded)}`
                  : formatBytes(u.downloaded)
                : t("updater.versionReady", { version: u.version ?? "" })}
          </div>
        </div>
        {!busy && (
          <IconButton size="sm" label={t("updater.later")} onClick={dismissUpdate}>
            <X className="size-3.5" />
          </IconButton>
        )}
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

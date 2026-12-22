// Settings → Account → Backup → Google Drive: automatic backups (daily or weekly, keep the
// newest few) and the list of them, each one restorable.

import { useCallback, useEffect, useState } from "react";
import { useT } from "@/i18n";
import { useSettings } from "@/store/settings";
import { driveList, type DriveBackup } from "@/lib/cloud";
import { nextDue, runAutoBackup, useAutoBackup } from "@/lib/autoBackup";
import { formatBytes, formatDateTime } from "@/lib/format";
import { Button, Select, Spinner, Switch } from "../ui";
import { toast } from "../feedback";
import { RefreshCw } from "../icons";

export function AutoBackup({ busy, onRestore }: { busy: boolean; onRestore: (file: DriveBackup) => Promise<void> }) {
  const t = useT();
  const mode = useSettings((s) => s.driveAuto);
  const keep = useSettings((s) => s.driveAutoKeep);
  const chats = useSettings((s) => s.driveAutoChats);
  const set = useSettings((s) => s.set);
  const { running, last, error } = useAutoBackup();
  const [files, setFiles] = useState<DriveBackup[] | null>(null);

  const load = useCallback(() => {
    driveList()
      .then((all) => setFiles(all.filter((f) => f.appProperties?.auto === "true")))
      .catch(() => setFiles([]));
  }, []);
  // Reload after each automatic backup.
  useEffect(load, [load, last]);

  const due = nextDue(mode, last, null);
  const backUpNow = async () => {
    if (await runAutoBackup(true)) toast(t("backup.autoSaved"), "success");
    else {
      const err = useAutoBackup.getState().error;
      if (err) toast(t("backup.failed", { error: err }), "error");
    }
  };

  return (
    <div className="space-y-3 border-t border-border pt-3">
      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <div className="text-[13px] font-medium">{t("backup.auto")}</div>
          <p className="text-[12px] text-muted">{t("backup.autoHint")}</p>
        </div>
        <Select<"off" | "daily" | "weekly">
          label={t("backup.auto")}
          value={mode}
          onChange={(v) => set({ driveAuto: v })}
          options={[
            { value: "off", label: t("backup.autoOff") },
            { value: "daily", label: t("backup.autoDaily") },
            { value: "weekly", label: t("backup.autoWeekly") },
          ]}
        />
      </div>

      {mode !== "off" && (
        <>
          <div className="flex items-center gap-3">
            <span className="flex-1 text-[13px]">{t("backup.autoKeep")}</span>
            <Select<number>
              label={t("backup.autoKeep")}
              value={keep}
              onChange={(v) => set({ driveAutoKeep: v })}
              options={[3, 5, 10, 20].map((n) => ({ value: n, label: t("backup.autoKeepN", { count: n }) }))}
            />
          </div>
          <div className="flex items-center gap-3">
            <span className="flex-1 text-[13px]">{t("backup.autoChats")}</span>
            <Switch checked={chats} onChange={(v) => set({ driveAutoChats: v })} label={t("backup.autoChats")} />
          </div>
          <div className="rounded-lg bg-subtle px-3 py-2 text-[12px] text-muted">
            {running ? (
              <span className="flex items-center gap-2">
                <Spinner className="size-3" />
                {t("backup.autoRunning")}
              </span>
            ) : (
              <>
                <div>{last ? t("backup.autoLast", { date: formatDateTime(last) }) : t("backup.autoNever")}</div>
                {due !== null && due > Date.now() && <div>{t("backup.autoNext", { date: formatDateTime(due) })}</div>}
                {error && <div className="text-danger">{t("backup.failed", { error })}</div>}
              </>
            )}
          </div>
          <p className="text-[12px] text-muted">{t("backup.autoNoPassword")}</p>
          <Button size="sm" variant="ghost" disabled={busy || running} onClick={() => void backUpNow()}>
            <RefreshCw className="size-3.5" />
            {t("backup.autoNow")}
          </Button>
        </>
      )}

      {!!files?.length && (
        <details className="text-[13px]">
          <summary className="cursor-pointer text-[12px] font-medium text-muted select-none">{t("backup.autoList", { count: files.length })}</summary>
          <div className="mt-2 divide-y divide-border rounded-lg border border-border">
            {files.map((f) => (
              <div key={f.id} className="flex items-center gap-2 px-3 py-1.5">
                <span className="min-w-0 flex-1 truncate">{formatDateTime(Date.parse(f.modifiedTime))}</span>
                <span className="shrink-0 text-[12px] text-faint">
                  {formatBytes(Number(f.size))}
                  {f.appProperties?.conversations ? ` · ${t("backup.autoChatsN", { count: Number(f.appProperties.conversations) })}` : ""}
                </span>
                <Button size="sm" variant="ghost" disabled={busy || running} onClick={() => void onRestore(f)}>
                  {t("backup.restore")}
                </Button>
              </div>
            ))}
          </div>
        </details>
      )}
    </div>
  );
}

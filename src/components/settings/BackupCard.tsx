// Settings → Account → Backup: one set of contents, three places to keep it.
// - NoryxGUI cloud: members with the Essential role in the Discord server (one backup).
// - Google Drive: the user's own Drive (NoryxGUI only sees the file it creates).
// - A file on this PC.
// A backup password always encrypts the backup on this computer first.

import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useT, type TFunction } from "@/i18n";
import { BRAND } from "@/config/brand";
import { useSettings } from "@/store/settings";
import { native } from "@/lib/native";
import { portablePatch } from "@/lib/settingsTransfer";
import { buildBackup } from "@/lib/backupBuild";
import { conversationMarkdown, exportFileName } from "@/lib/exportChat";
import { formatBytes, formatCost, formatDateTime } from "@/lib/format";
import {
  deleteBackup,
  downloadBackup,
  downloadDrive,
  driveConnect,
  driveDelete,
  driveDisconnect,
  driveInfo,
  driveStatus,
  getBackup,
  isLocked,
  openBackupFile,
  refreshAccount,
  saveBackupFile,
  toBase64,
  unpack,
  uploadBackup,
  uploadDrive,
  useAccount,
  type CloudBackup,
  type DriveBackup,
} from "@/lib/cloud";
import type { Message, SessionInfo } from "@/lib/opencode/types";
import { AutoBackup } from "./AutoBackup";
import { Button, Spinner, cx } from "../ui";
import { confirmDialog, toast } from "../feedback";
import { AlertTriangle, CloudIcon, DiscordIcon, Download, FileText, LockIcon, Sparkles, Trash2 } from "../icons";
import { exportLabels } from "../chat/ExportDialog";

type Where = "cloud" | "drive" | "file";
type Meta = Record<string, string | number | boolean>;
type Work = { text: string; done: number; total: number } | null;

const errText = (e: unknown) => String((e as Error)?.message ?? e);

function backupError(t: TFunction, e: unknown): string {
  const m = errText(e);
  const known: Record<string, string> = {
    exists: t("backup.exists"),
    "wrong-password": t("backup.wrongPassword"),
    "need-password": t("backup.needPassword"),
    corrupt: t("backup.corrupt"),
    "premium-required": t("backup.premiumRequired"),
    "premium-unavailable": t("backup.premiumUnavailable"),
    "drive-not-configured": t("backup.driveNotSetUp"),
    "drive-signed-out": t("backup.driveSignedOut"),
    "drive-denied": t("backup.driveDenied"),
    "drive-full": t("backup.driveFull"),
    timeout: t("account.timeout"),
  };
  return known[m] ?? t("backup.failed", { error: m });
}

function Progress({ text, done, total }: { text: string; done: number; total: number }) {
  const pct = total ? Math.round((done / total) * 100) : 0;
  return (
    <div className="mt-3">
      <div className="mb-1 flex items-center gap-2 text-[12px] text-muted">
        <Spinner className="size-3" />
        {text}
        <span className="ms-auto tabular-nums">{pct}%</span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-subtle">
        <div className="h-full rounded-full bg-accent transition-[width]" style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

/** "Saved on …" box with size, contents and password state. */
function SavedBox({ when, size, meta, icon }: { when: string; size: number; meta: Meta; icon: React.ReactNode }) {
  const t = useT();
  const locked = meta.encrypted === true || meta.encrypted === "true";
  return (
    <div className="rounded-lg bg-subtle px-3 py-2.5 text-[13px]">
      <div className="flex items-center gap-2 font-medium">
        {locked ? <LockIcon className="size-3.5 text-success" /> : icon}
        {t("backup.savedOn", { date: formatDateTime(Date.parse(when)) })}
      </div>
      <div className="mt-1 text-[12px] text-muted">
        {t("backup.details", { size: formatBytes(size), skills: Number(meta.skills ?? 0), chats: Number(meta.conversations ?? 0) })}
        {locked ? ` · ${t("backup.withPassword")}` : ""}
      </div>
    </div>
  );
}

export default function BackupCard() {
  const t = useT();
  const user = useAccount((s) => s.user);
  const premium = useAccount((s) => s.premium);
  const [where, setWhere] = useState<Where | null>(null);
  const [what, setWhat] = useState({ settings: true, skills: true, conversations: true });
  const [password, setPassword] = useState("");
  const [password2, setPassword2] = useState("");
  const [restorePw, setRestorePw] = useState("");
  const [work, setWork] = useState<Work>(null);

  // Cloud
  const [cloud, setCloud] = useState<CloudBackup | null | undefined>(undefined);
  const loadCloud = useCallback(() => {
    if (!useAccount.getState().user) return setCloud(null);
    getBackup()
      .then(setCloud)
      .catch(() => setCloud(null));
  }, []);
  useEffect(loadCloud, [loadCloud, user?.id]);

  // Google Drive
  const [driveEmail, setDriveEmail] = useState<string | null | undefined>(undefined);
  const [drive, setDrive] = useState<DriveBackup | null | undefined>(undefined);
  const [connecting, setConnecting] = useState(false);
  const loadDrive = useCallback(async () => {
    const email = await driveStatus().catch(() => null);
    setDriveEmail(email);
    if (!email) return setDrive(null);
    setDrive(undefined);
    try {
      setDrive(await driveInfo());
    } catch (e) {
      setDrive(null);
      if (errText(e) === "drive-signed-out") setDriveEmail(null);
    }
  }, []);
  useEffect(() => {
    void loadDrive();
  }, [loadDrive]);

  // First tab: wherever a backup already is, else the cloud for members, else Drive if
  // connected, else a file.
  const tab: Where = where ?? (cloud || premium ? "cloud" : driveEmail ? "drive" : "file");

  const canCreate = what.settings || what.skills || what.conversations;

  /** Packs the chosen contents (and encrypts with the password). */
  const build = async (): Promise<{ bytes: Uint8Array; meta: Meta } | null> => {
    if (password && password !== password2) {
      toast(t("backup.passwordMismatch"), "error");
      return null;
    }
    return buildBackup(what, password, (text, done, total) => setWork({ text, done, total }));
  };

  const finishCreate = (message: string) => {
    setPassword("");
    setPassword2("");
    toast(message, "success");
  };

  const run = async (job: () => Promise<void>, after?: () => void) => {
    try {
      await job();
    } catch (e) {
      toast(backupError(t, e), "error");
    } finally {
      setWork(null);
      after?.();
    }
  };

  /** Applies a downloaded backup: settings, skills, and conversations as Markdown files. */
  const restoreBytes = async (bytes: Uint8Array) => {
    if (isLocked(bytes) && !restorePw) throw new Error("need-password");
    setWork({ text: t("backup.unpacking"), done: 0, total: 1 });
    const c = await unpack(bytes, restorePw);
    const done: string[] = [];
    if (c.settings) {
      const s = useSettings.getState();
      s.set(portablePatch(s, c.settings));
      done.push(t("backup.part.settings"));
    }
    if (c.skills?.length) {
      const added = await invoke<number>("skills_unpack", { files: c.skills });
      done.push(t("backup.part.skills", { count: added }));
    }
    if (c.conversations?.length) {
      const enc = new TextEncoder();
      const files = c.conversations.map((conv, i) => {
        const session = conv.session as SessionInfo;
        const md = conversationMarkdown({
          session,
          messages: conv.messages as Message[],
          labels: exportLabels(t),
          options: { reasoning: false, tools: true, redact: false },
          date: formatDateTime,
          cost: formatCost,
          appName: BRAND.name,
        });
        return { path: `${String(i + 1).padStart(3, "0")} ${exportFileName(session.title, "md")}`, data: toBase64(enc.encode(md)) };
      });
      await invoke<string>("save_restored_chats", { files });
      done.push(t("backup.part.chats", { count: files.length }));
    }
    setRestorePw("");
    toast(t("backup.restored", { what: done.join(", ") || "-" }), "success");
  };

  const confirmRestore = async () =>
    (await confirmDialog({ title: t("backup.restoreTitle"), body: t("backup.restoreBody"), confirmLabel: t("backup.restore") })).ok;

  // ── Actions ──

  const createCloud = () =>
    run(async () => {
      const b = await build();
      if (!b) return;
      const saved = await uploadBackup(b.bytes, b.meta, (done, total) => setWork({ text: t("backup.uploading"), done, total }));
      setCloud(saved);
      finishCreate(t("backup.saved"));
    }, loadCloud);

  const restoreCloud = async () => {
    if (!cloud || !(await confirmRestore())) return;
    await run(async () => restoreBytes(await downloadBackup(cloud, (done, total) => setWork({ text: t("backup.downloading"), done, total }))));
  };

  const deleteCloud = async () => {
    const { ok } = await confirmDialog({ title: t("backup.deleteTitle"), body: t("backup.deleteBody"), confirmLabel: t("backup.delete"), danger: true });
    if (!ok) return;
    await run(async () => {
      await deleteBackup();
      setCloud(null);
      useAccount.setState({ backupDeleteAt: null });
      toast(t("backup.deleted"), "success");
    });
  };

  const connectDrive = async () => {
    setConnecting(true);
    try {
      const r = await driveConnect();
      toast(t("backup.driveConnected", { email: r.email || "Google" }), "success");
      await loadDrive();
    } catch (e) {
      toast(backupError(t, e), "error");
    } finally {
      setConnecting(false);
    }
  };

  const disconnectDrive = async () => {
    await driveDisconnect().catch(() => {});
    setDriveEmail(null);
    setDrive(null);
  };

  const createDrive = async () => {
    if (drive) {
      const { ok } = await confirmDialog({
        title: t("backup.driveReplaceTitle"),
        body: t("backup.driveReplaceBody", { date: formatDateTime(Date.parse(drive.modifiedTime)) }),
        confirmLabel: t("backup.replace"),
      });
      if (!ok) return;
    }
    await run(
      async () => {
        const b = await build();
        if (!b) return;
        await uploadDrive(b.bytes, b.meta, (done, total) => setWork({ text: t("backup.uploading"), done, total }));
        finishCreate(t("backup.driveSaved"));
      },
      () => void loadDrive(),
    );
  };

  const restoreDrive = async () => {
    if (!drive || !(await confirmRestore())) return;
    await run(async () => restoreBytes(await downloadDrive(drive, (done, total) => setWork({ text: t("backup.downloading"), done, total }))));
  };

  const deleteDrive = async () => {
    if (!drive) return;
    const { ok } = await confirmDialog({ title: t("backup.driveDeleteTitle"), body: t("backup.driveDeleteBody"), confirmLabel: t("backup.delete"), danger: true });
    if (!ok) return;
    await run(async () => {
      await driveDelete(drive.id);
      setDrive(null);
      toast(t("backup.deleted"), "success");
    });
  };

  const createFile = () =>
    run(async () => {
      const b = await build();
      if (!b) return;
      const day = new Date().toISOString().slice(0, 10);
      const saved = await saveBackupFile(b.bytes, `NoryxGUI backup ${day}.nrxbackup`, (done, total) => setWork({ text: t("backup.writing"), done, total }));
      if (saved) finishCreate(t("backup.fileSaved"));
    });

  const restoreFile = () =>
    run(async () => {
      const bytes = await openBackupFile((done, total) => setWork({ text: t("backup.reading"), done, total }));
      if (!bytes || !(await confirmRestore())) return;
      await restoreBytes(bytes);
    });

  // ── View ──

  const box = "h-9 w-full rounded-lg border border-border bg-elevated px-3 text-sm outline-none focus:border-accent";

  const includeForm = (
    <div className="space-y-3">
      <div className="space-y-2">
        {(["settings", "skills", "conversations"] as const).map((k) => (
          <label key={k} className="flex items-center gap-2 text-[13px]">
            <input type="checkbox" checked={what[k]} onChange={(e) => setWhat((w) => ({ ...w, [k]: e.target.checked }))} className="size-4 accent-[var(--color-accent)]" />
            {t(`backup.include.${k}`)}
          </label>
        ))}
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        <input type="password" className={box} value={password} onChange={(e) => setPassword(e.target.value)} placeholder={t("backup.password")} aria-label={t("backup.password")} autoComplete="new-password" />
        <input type="password" className={box} value={password2} onChange={(e) => setPassword2(e.target.value)} placeholder={t("backup.password2")} aria-label={t("backup.password2")} autoComplete="new-password" disabled={!password} />
      </div>
      <p className="text-[12px] text-muted">{t("backup.passwordHint")}</p>
    </div>
  );

  const restorePassword = (
    <input type="password" className={box} value={restorePw} onChange={(e) => setRestorePw(e.target.value)} placeholder={t("backup.passwordIfAny")} aria-label={t("backup.passwordIfAny")} autoComplete="off" />
  );

  const tabs: { id: Where; label: string; icon: React.ReactNode }[] = [
    { id: "cloud", label: t("backup.where.cloud"), icon: <CloudIcon className="size-3.5" /> },
    { id: "drive", label: t("backup.where.drive"), icon: <DriveIcon className="size-3.5" /> },
    { id: "file", label: t("backup.where.file"), icon: <FileText className="size-3.5" /> },
  ];

  const deleteAt = cloud?.deleteAt ?? null;

  return (
    <section className="mb-5 rounded-xl border border-border p-4">
      <div className="mb-1 flex items-center gap-2">
        <span className="text-accent [&>svg]:size-4">
          <CloudIcon />
        </span>
        <h3 className="flex-1 text-[13px] font-semibold">{t("backup.title")}</h3>
      </div>
      <p className="mb-3 text-[12px] text-muted">{t("backup.hint")}</p>

      <div role="tablist" className="mb-4 grid grid-cols-3 gap-1 rounded-lg border border-border p-1">
        {tabs.map((x) => (
          <button
            key={x.id}
            type="button"
            role="tab"
            aria-selected={tab === x.id}
            disabled={!!work}
            onClick={() => setWhere(x.id)}
            className={cx(
              "flex items-center justify-center gap-1.5 rounded-md px-2 py-1.5 text-[12px] font-medium",
              tab === x.id ? "bg-accent text-accent-fg" : "text-muted hover:bg-hover hover:text-fg",
            )}
          >
            {x.icon}
            <span className="truncate">{x.label}</span>
          </button>
        ))}
      </div>

      {tab === "cloud" && (
        <div className="space-y-3">
          {premium && (
            <div className="inline-flex items-center gap-1.5 rounded-full bg-accent-soft px-2.5 py-0.5 text-[11px] font-medium text-accent">
              <Sparkles className="size-3" />
              {t("backup.premiumActive")}
            </div>
          )}
          {!user ? (
            <p className="text-[12px] text-muted">{t("backup.needSignIn")}</p>
          ) : cloud === undefined ? (
            <Spinner className="size-4" />
          ) : cloud?.status === "ready" ? (
            <>
              {deleteAt && (
                <div className="flex gap-2 rounded-lg border border-warning/40 bg-warning/10 px-3 py-2.5 text-[12px]">
                  <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" />
                  <span>{t("backup.deleteWarning", { date: formatDateTime(Date.parse(deleteAt)) })}</span>
                </div>
              )}
              <SavedBox when={cloud.readyAt ?? cloud.createdAt} size={cloud.size} meta={cloud.meta} icon={<CloudIcon className="size-3.5 text-accent" />} />
              {!!cloud.meta.encrypted && restorePassword}
              <div className="flex flex-wrap gap-2">
                <Button variant="primary" size="sm" disabled={!!work} onClick={() => void restoreCloud()}>
                  {t("backup.restore")}
                </Button>
                <Button size="sm" variant="ghost" className="text-danger" disabled={!!work} onClick={() => void deleteCloud()}>
                  <Trash2 className="size-3.5" />
                  {t("backup.delete")}
                </Button>
              </div>
              <p className="text-[12px] text-muted">{t("backup.oneOnly")}</p>
            </>
          ) : premium ? (
            <>
              {cloud?.status === "uploading" && <p className="text-[12px] text-warning">{t("backup.unfinished")}</p>}
              {includeForm}
              <Button variant="primary" size="sm" disabled={!!work || !canCreate} onClick={() => void createCloud()}>
                <CloudIcon className="size-4" />
                {t("backup.create")}
              </Button>
            </>
          ) : (
            <div className="rounded-lg border border-accent/30 bg-accent-soft/40 p-3.5">
              <div className="flex items-center gap-2 text-[13px] font-semibold">
                <Sparkles className="size-4 text-accent" />
                {t("backup.premiumTitle")}
              </div>
              <p className="mt-1 text-[12px] text-muted">{t("backup.premiumBody")}</p>
              <div className="mt-3 flex flex-wrap gap-2">
                <Button variant="primary" size="sm" onClick={() => void native.openUrl(BRAND.discord)}>
                  <DiscordIcon className="size-4" />
                  {t("backup.getPremium")}
                </Button>
                <Button size="sm" variant="ghost" onClick={() => void refreshAccount().then(loadCloud)}>
                  {t("backup.checkAgain")}
                </Button>
              </div>
            </div>
          )}
        </div>
      )}

      {tab === "drive" && (
        <div className="space-y-3">
          <p className="text-[12px] text-muted">{t("backup.driveHint")}</p>
          {driveEmail === undefined ? (
            <Spinner className="size-4" />
          ) : !driveEmail ? (
            <>
              <Button variant="primary" size="sm" loading={connecting} onClick={() => void connectDrive()}>
                <DriveIcon className="size-4" />
                {t("backup.driveConnect")}
              </Button>
              {connecting && <p className="text-[12px] text-muted">{t("backup.driveWaiting")}</p>}
            </>
          ) : (
            <>
              <div className="flex items-center gap-2 text-[12px]">
                <DriveIcon className="size-3.5 text-accent" />
                <span className="min-w-0 truncate" dir="ltr">
                  {t("backup.driveConnectedAs", { email: driveEmail || "Google" })}
                </span>
                <Button size="sm" variant="ghost" className="ms-auto" disabled={!!work} onClick={() => void disconnectDrive()}>
                  {t("backup.driveDisconnect")}
                </Button>
              </div>
              {drive === undefined ? (
                <Spinner className="size-4" />
              ) : drive ? (
                <>
                  <SavedBox when={drive.modifiedTime} size={Number(drive.size)} meta={drive.appProperties ?? {}} icon={<DriveIcon className="size-3.5 text-accent" />} />
                  {restorePassword}
                  <div className="flex flex-wrap gap-2">
                    <Button variant="primary" size="sm" disabled={!!work} onClick={() => void restoreDrive()}>
                      {t("backup.restore")}
                    </Button>
                    <Button size="sm" variant="ghost" className="text-danger" disabled={!!work} onClick={() => void deleteDrive()}>
                      <Trash2 className="size-3.5" />
                      {t("backup.delete")}
                    </Button>
                  </div>
                </>
              ) : (
                <p className="text-[12px] text-muted">{t("backup.driveNone")}</p>
              )}
              <div className="border-t border-border pt-3">{includeForm}</div>
              <Button variant="primary" size="sm" disabled={!!work || !canCreate} onClick={() => void createDrive()}>
                <DriveIcon className="size-4" />
                {t("backup.driveSave")}
              </Button>
              <AutoBackup
                busy={!!work}
                onRestore={async (file) => {
                  if (!(await confirmRestore())) return;
                  await run(async () => restoreBytes(await downloadDrive(file, (done, total) => setWork({ text: t("backup.downloading"), done, total }))));
                }}
              />
            </>
          )}
        </div>
      )}

      {tab === "file" && (
        <div className="space-y-3">
          <p className="text-[12px] text-muted">{t("backup.fileHint")}</p>
          {includeForm}
          <Button variant="primary" size="sm" disabled={!!work || !canCreate} onClick={() => void createFile()}>
            <Download className="size-4" />
            {t("backup.fileSave")}
          </Button>
          <div className="space-y-2 border-t border-border pt-3">
            {restorePassword}
            <Button size="sm" disabled={!!work} onClick={() => void restoreFile()}>
              <FileText className="size-4" />
              {t("backup.fileRestore")}
            </Button>
          </div>
        </div>
      )}

      {work && <Progress {...work} />}
    </section>
  );
}

/** Google Drive's triangle, drawn in the current color. */
function DriveIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" className={className} aria-hidden>
      <path d="M8.5 3.5h7l6 10.5-3.5 6h-12L2.5 14z" />
      <path d="M8.5 3.5 15 14.5M15.5 3.5 9 14.5M2.5 14h19" />
    </svg>
  );
}

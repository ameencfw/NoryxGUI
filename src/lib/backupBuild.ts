// Packs a backup (settings, skills, conversations), used by Settings → Account → Backup and
// by automatic Google Drive backups.

import { invoke } from "@tauri-apps/api/core";
import { BRAND } from "@/config/brand";
import { useSettings } from "@/store/settings";
import { useConnection } from "@/store/connection";
import { exportText } from "./settingsTransfer";
import { MAX_BACKUP, pack, type BackupContents } from "./cloud";
import { formatBytes } from "./format";
import { t } from "@/i18n";
import type { SessionInfo } from "./opencode/types";
import { fetchAllMessages } from "@/components/chat/ExportDialog";

export type BackupMeta = Record<string, string | number | boolean>;
export interface BackupParts {
  settings: boolean;
  skills: boolean;
  conversations: boolean;
}
export type BackupStep = (text: string, done: number, total: number) => void;

export async function allSessions(): Promise<SessionInfo[]> {
  const client = useConnection.getState().client;
  if (!client) return [];
  const out: SessionInfo[] = [];
  for (const archived of [false, true]) {
    let cursor: string | undefined;
    for (let page = 0; page < 50; page++) {
      const r = await client.listSessions({ limit: 200, archived, cursor });
      out.push(...r.data);
      cursor = r.cursor?.next ?? undefined;
      if (!cursor || !r.data.length) break;
    }
  }
  return out;
}

/** Packs the chosen parts, encrypted with `password` when there is one. */
export async function buildBackup(what: BackupParts, password: string, step: BackupStep = () => {}): Promise<{ bytes: Uint8Array; meta: BackupMeta }> {
  const contents: BackupContents = { format: "noryxgui-cloud-backup", version: 1, app: BRAND.version, created: new Date().toISOString() };
  if (what.settings) contents.settings = JSON.parse(exportText(useSettings.getState(), BRAND.version)).settings;
  if (what.skills) {
    step(t("backup.packingSkills"), 0, 1);
    contents.skills = await invoke("skills_pack");
  }
  if (what.conversations) {
    const client = useConnection.getState().client;
    if (!client) throw new Error(t("backup.needServer"));
    const sessions = await allSessions();
    contents.conversations = [];
    for (let i = 0; i < sessions.length; i++) {
      step(t("backup.packingChats"), i, sessions.length);
      contents.conversations.push({ session: sessions[i], messages: await fetchAllMessages(client, sessions[i].id) });
    }
  }
  step(password ? t("backup.encrypting") : t("backup.packing"), 0, 1);
  const bytes = await pack(contents, password);
  if (bytes.length > MAX_BACKUP) throw new Error(t("backup.tooLarge", { size: formatBytes(bytes.length), max: formatBytes(MAX_BACKUP) }));
  const meta: BackupMeta = {
    app: BRAND.version,
    encrypted: !!password,
    settings: !!contents.settings,
    skills: contents.skills?.length ?? 0,
    conversations: contents.conversations?.length ?? 0,
  };
  return { bytes, meta };
}

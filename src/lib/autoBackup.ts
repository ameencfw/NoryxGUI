// Automatic Google Drive backups: once a day or once a week, a new backup file in the user's
// own Drive, keeping the newest few. Runs in the background while the app is open; a missed
// day runs at the next start.

import { create } from "zustand";
import { useSettings } from "@/store/settings";
import { useConnection } from "@/store/connection";
import { t } from "@/i18n";
import { driveStatus, drivePrune, uploadDrive } from "./cloud";
import { buildBackup } from "./backupBuild";

const LAST_KEY = "noryx.driveAuto.last";
const FAIL_KEY = "noryx.driveAuto.failed";
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** A little early is fine: "daily" shouldn't slide later by the check interval every day. */
const PERIOD = { daily: DAY - HOUR, weekly: 7 * DAY - HOUR } as const;
const CHECK_MS = 30 * 60_000;

export const useAutoBackup = create<{ running: boolean; last: number | null; error: string | null }>(() => ({
  running: false,
  last: readNumber(LAST_KEY),
  error: null,
}));

function readNumber(key: string): number | null {
  try {
    const n = Number(localStorage.getItem(key));
    return Number.isFinite(n) && n > 0 ? n : null;
  } catch {
    return null;
  }
}

function write(key: string, value: number | null) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, String(value));
  } catch {
    /* storage blocked: the next start backs up again, which is harmless */
  }
}

/** When the next automatic backup is due, or null when they're off. */
export function nextDue(mode: "off" | "daily" | "weekly", last: number | null, failedAt: number | null, now = Date.now()): number | null {
  if (mode === "off") return null;
  let due = last === null ? now : last + PERIOD[mode];
  // After a failure, wait an hour before trying again.
  if (failedAt !== null) due = Math.max(due, failedAt + HOUR);
  return due;
}

/** Backs up now if one is due (or always, with `force`). Returns true when a backup was saved. */
export async function runAutoBackup(force = false): Promise<boolean> {
  const s = useSettings.getState();
  const state = useAutoBackup.getState();
  if (state.running) return false;
  if (!force) {
    const due = nextDue(s.driveAuto, state.last, readNumber(FAIL_KEY));
    if (due === null || due > Date.now()) return false;
  }
  if (!(await driveStatus().catch(() => null))) {
    if (force) useAutoBackup.setState({ error: t("backup.driveSignedOut") });
    return false;
  }
  // Conversations come from OpenCode: wait until it's connected rather than skip them.
  const chats = s.driveAutoChats;
  if (chats && !useConnection.getState().client) return false;

  useAutoBackup.setState({ running: true, error: null });
  try {
    const { bytes, meta } = await buildBackup({ settings: true, skills: true, conversations: chats }, "");
    await uploadDrive(bytes, meta, () => {}, true);
    await drivePrune(useSettings.getState().driveAutoKeep).catch(() => 0);
    const now = Date.now();
    write(LAST_KEY, now);
    write(FAIL_KEY, null);
    useAutoBackup.setState({ running: false, last: now });
    return true;
  } catch (e) {
    write(FAIL_KEY, Date.now());
    useAutoBackup.setState({ running: false, error: String((e as Error)?.message ?? e) });
    return false;
  }
}

let started = false;

/** Checks shortly after start and then every half hour. Call once. */
export function startAutoBackup() {
  if (started) return;
  started = true;
  setTimeout(() => void runAutoBackup(), 2 * 60_000);
  setInterval(() => void runAutoBackup(), CHECK_MS);
  // Turning it on starts the first backup soon, instead of at the next half hour.
  useSettings.subscribe((s, prev) => {
    if (s.driveAuto !== prev.driveAuto && s.driveAuto !== "off") setTimeout(() => void runAutoBackup(), 5_000);
  });
}

import { DEFAULT_SETTINGS, sanitize, type Settings } from "@/store/settings";

/**
 * Settings that belong to this computer or to the user's history, not to their taste.
 * They are never written to a backup or a profile, and never replaced by one.
 */
const LOCAL_ONLY = new Set<keyof Settings>([
  // Sharing usage stats is agreed to on each device, never carried over by a backup.
  "cloudStats",
  // Sync itself is switched on per computer.
  "cloudSync",
  // Google Drive is connected per computer, so its automatic backups are set up per computer.
  "driveAuto",
  // Keyed by folder paths on this computer.
  "pinned",
  "driveAutoKeep",
  "driveAutoChats",
  "onboarded",
  "lastSeenVersion",
  "notesHidden",
  "notesLastShown",
  "opencodePath",
  "defaultProjectDir",
  "projects",
  "activeProject",
  "lastSessionId",
  "favoriteSessions",
  // Files in this computer's assets folder.
  "bgImage",
  "fontUiFile",
  "fontCodeFile",
  "editorBgImage",
  "profiles",
  "activeProfile",
]);

export const PORTABLE_KEYS = (Object.keys(DEFAULT_SETTINGS) as (keyof Settings)[]).filter((k) => !LOCAL_ONLY.has(k));

const FORMAT = "noryx-settings";

/** The portable part of the settings. */
export function pickPortable(s: Settings): Partial<Settings> {
  return Object.fromEntries(PORTABLE_KEYS.map((k) => [k, s[k]])) as Partial<Settings>;
}

/** The text of a backup file. */
export function exportText(s: Settings, appVersion: string, now = new Date()): string {
  return JSON.stringify(
    { format: FORMAT, version: 1, app: appVersion, exported: now.toISOString(), settings: pickPortable(s) },
    null,
    2,
  );
}

/**
 * Portable values from a profile or a backup, cleaned the same way as the settings file.
 * Values that are missing or have the wrong type keep what `current` has.
 */
export function portablePatch(current: Settings, values: Record<string, unknown>): Partial<Settings> {
  const merged: Record<string, unknown> = { ...current };
  for (const k of PORTABLE_KEYS) if (k in values) merged[k] = values[k];
  return pickPortable(sanitize(merged));
}

export type ImportResult = { ok: true; patch: Partial<Settings>; count: number } | { ok: false };

/** Reads a backup file. Anything that isn't one of ours is refused. */
export function parseImport(text: string, current: Settings): ImportResult {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return { ok: false };
  }
  if (!data || typeof data !== "object") return { ok: false };
  const { format, settings } = data as Record<string, unknown>;
  if (format !== FORMAT || !settings || typeof settings !== "object" || Array.isArray(settings)) return { ok: false };
  const values = settings as Record<string, unknown>;
  const count = PORTABLE_KEYS.filter((k) => k in values).length;
  if (!count) return { ok: false };
  return { ok: true, patch: portablePatch(current, values), count };
}

/** Names of the portable settings where the profile differs from `current`. */
export function changedKeys(current: Settings, values: Record<string, unknown>): string[] {
  const patch = portablePatch(current, values);
  return PORTABLE_KEYS.filter((k) => JSON.stringify(patch[k]) !== JSON.stringify(current[k]));
}

/** A file name such as "noryx-settings-2026-12-13.json". */
export function backupFileName(now = new Date()): string {
  const d = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  return `noryx-settings-${d}.json`;
}

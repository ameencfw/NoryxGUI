// "New" badges: a small label on things added in the current release. They show for
// 7 days from the first launch of that version, and stop as soon as another update is
// installed. The start date lives in localStorage, which both windows share.

import { BRAND } from "@/config/brand";

/** Where each badge appears, and the version that added it. */
export const NEW_FEATURES = {
  /** Code button in the chat sidebar. */
  ide: "0.5.0",
  /** Settings tabs and sections. */
  "settings.editor": "0.5.0",
  "settings.backup": "0.5.0",
  "shortcut.editor": "0.5.0",
  /** IDE activity bar. */
  "ide.search": "0.5.0",
  "ide.scm": "0.5.0",
  "ide.remote": "0.5.0",
  "ide.terminal": "0.5.0",
} as const;

export type NewFeature = keyof typeof NEW_FEATURES;

/** How long badges stay after an update. */
export const NEW_FOR_MS = 7 * 24 * 60 * 60 * 1000;

const STORAGE = "noryx.newSince";

export interface Since {
  version: string;
  at: number;
}

/** When `version` was first launched: the stored date if it's for this version, else now. */
export function sinceFor(version: string, now: number, stored: unknown): Since {
  const s = stored as Partial<Since> | null;
  if (s && s.version === version && typeof s.at === "number" && s.at <= now) return { version, at: s.at };
  return { version, at: now };
}

/** Whether a badge shows: added in the running version, first launched less than 7 days ago. */
export function isNew(id: NewFeature, since: Since, now: number): boolean {
  return NEW_FEATURES[id] === since.version && now - since.at < NEW_FOR_MS;
}

let cached: Since | undefined;

/** Reads (and on first launch of a version, records) when this version started. */
export function currentSince(): Since {
  if (cached) return cached;
  let stored: unknown = null;
  try {
    stored = JSON.parse(localStorage.getItem(STORAGE) ?? "null");
  } catch {
    /* unreadable: count from now */
  }
  cached = sinceFor(BRAND.version, Date.now(), stored);
  try {
    localStorage.setItem(STORAGE, JSON.stringify(cached));
  } catch {
    /* storage unavailable: badges count from this launch */
  }
  return cached;
}

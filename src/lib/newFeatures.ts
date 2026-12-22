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
  /** 0.6: settings tabs (account, saved prompts, monthly limit). */
  "settings.account": "0.6.0",
  "settings.prompts": "0.6.0",
  "settings.limits": "0.6.0",
  /** 0.6: IDE (replace lives in search, tasks in source control). */
  "ide.replace": "0.6.0",
  "ide.tasks": "0.6.0",
  "ide.split": "0.6.0",
  /** 0.6: Source control history, and the app color sets in Customize. */
  "ide.history": "0.6.0",
  "settings.customize": "0.6.0",
} as const;

export type NewFeature = keyof typeof NEW_FEATURES;

/** How long badges stay after an update. */
export const NEW_FOR_MS = 7 * 24 * 60 * 60 * 1000;

const STORAGE = "noryx.newSince";

export interface Since {
  version: string;
  at: number;
}

/**
 * When this release line was first launched: the stored date if it's for the same line (so
 * a fix release like 0.5.1 continues 0.5.0's 7 days instead of starting over), else now.
 */
export function sinceFor(version: string, now: number, stored: unknown): Since {
  const s = stored as Partial<Since> | null;
  if (s && typeof s.version === "string" && sameLine(s.version, version) && typeof s.at === "number" && s.at <= now) {
    return { version, at: s.at };
  }
  return { version, at: now };
}

/** "0.5.0" and "0.5.1" are the same release line; "0.6.0" is not. */
export function sameLine(a: string, b: string): boolean {
  const line = (v: string) => v.split(".").slice(0, 2).join(".");
  return line(a) === line(b);
}

/**
 * Whether a badge shows: added in this release line (a fix release like 0.5.1 keeps the
 * 0.5.0 badges), and this version was first launched less than 7 days ago.
 */
export function isNew(id: NewFeature, since: Since, now: number): boolean {
  return sameLine(NEW_FEATURES[id], since.version) && now - since.at < NEW_FOR_MS;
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

// Settings sync for Essential members: the portable settings (the same ones a backup holds,
// with saved prompts) are kept in one encrypted copy on the account and follow you to every
// computer you sign in on.
//
// The server keeps a revision number. A save names the revision it started from; if another
// computer saved first, the save is refused (409), the newer copy is taken, and the changes
// made here since the last sync are put back on top before saving again. So two computers
// changing different settings both keep their change, and for the same setting the later one
// wins.

import { create } from "zustand";
import { useSettings, type Settings } from "@/store/settings";
import { pickPortable, portablePatch } from "./settingsTransfer";
import { call, fromBase64, toBase64, useAccount } from "./cloud";
import { isNative } from "./native";

type Values = Record<string, unknown>;

interface Saved {
  rev: number;
  /** The settings as they were on the server at `rev`. */
  values: Values;
}

export const useSync = create<{ status: "off" | "idle" | "syncing" | "error"; last: number; error: string }>(() => ({
  status: "off",
  last: 0,
  error: "",
}));

const PUSH_DELAY = 3000;
const PULL_EVERY = 5 * 60 * 1000;
const enc = new TextEncoder();
const dec = new TextDecoder();

const key = (uid: string) => `noryx.sync.${uid}`;

function loadSaved(uid: string): Saved {
  try {
    const v = JSON.parse(localStorage.getItem(key(uid)) ?? "null");
    if (v && typeof v.rev === "number" && v.values && typeof v.values === "object") return v;
  } catch {
    /* unreadable: start over */
  }
  return { rev: 0, values: {} };
}

function storeSaved(uid: string, s: Saved) {
  try {
    localStorage.setItem(key(uid), JSON.stringify(s));
  } catch {
    /* storage unavailable: the next start syncs again */
  }
}

const portable = (): Values => pickPortable(useSettings.getState() as Settings) as Values;
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Settings changed here since the last sync (key → value). */
export function localChanges(current: Values, base: Values): Values {
  const out: Values = {};
  for (const [k, v] of Object.entries(current)) if (!same(v, base[k])) out[k] = v;
  return out;
}

function active(): string | null {
  const { user, premium } = useAccount.getState();
  return isNative && user && premium && useSettings.getState().cloudSync ? user.id : null;
}

// One sync at a time; a request during a sync runs once it's done.
let running: Promise<void> | null = null;
let again = false;

function schedule(): Promise<void> {
  if (running) {
    again = true;
    return running;
  }
  running = (async () => {
    do {
      again = false;
      await syncOnce();
    } while (again);
  })().finally(() => {
    running = null;
  });
  return running;
}

/** Pulls the server copy, puts local changes on top, and saves if anything is new. */
async function syncOnce(): Promise<void> {
  const uid = active();
  if (!uid) {
    useSync.setState({ status: "off" });
    return;
  }
  useSync.setState({ status: "syncing", error: "" });
  try {
    let saved = loadSaved(uid);
    for (let attempt = 0; attempt < 3; attempt++) {
      const remote = await call<{ rev: number; data: string | null }>("sync");
      if (remote.rev !== saved.rev) {
        const values: Values = remote.data ? JSON.parse(dec.decode(fromBase64(remote.data))) : {};
        // First sync on this computer: an existing copy wins over this computer's settings.
        const mine = saved.rev === 0 && remote.rev > 0 ? {} : localChanges(portable(), saved.values);
        saved = { rev: remote.rev, values };
        storeSaved(uid, saved);
        const s = useSettings.getState();
        const next = { ...portable(), ...values, ...mine };
        if (!same(next, portable())) s.set(portablePatch(s, next));
      }
      const current = portable();
      if (same(current, saved.values) && saved.rev > 0) break;
      try {
        const r = await call<{ rev: number }>("sync-put", { baseRev: saved.rev, data: toBase64(enc.encode(JSON.stringify(current))) });
        saved = { rev: r.rev, values: current };
        storeSaved(uid, saved);
        break;
      } catch (e) {
        if (String(e) !== "conflict") throw e;
        // Someone else saved first: go round again with their copy.
      }
    }
    useSync.setState({ status: "idle", last: Date.now() });
  } catch (e) {
    const msg = String((e as Error)?.message ?? e);
    useSync.setState({ status: msg === "premium-required" ? "off" : "error", error: msg });
  }
}

/** Sync now (Settings → Account). */
export const syncNow = () => schedule();

let started = false;

/** Starts syncing in the main window: now, after changes, on focus and every few minutes. */
export function startSettingsSync() {
  if (started || !isNative) return;
  started = true;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let lastPull = 0;
  const pull = () => {
    lastPull = Date.now();
    void schedule();
  };

  useSettings.subscribe((s, prev) => {
    if (s.cloudSync !== prev.cloudSync) return pull();
    if (!active() || !s.loaded) return;
    clearTimeout(timer);
    timer = setTimeout(() => void schedule(), PUSH_DELAY);
  });
  useAccount.subscribe((s, prev) => {
    if (s.user?.id !== prev.user?.id || s.premium !== prev.premium) pull();
  });
  window.addEventListener("focus", () => {
    if (Date.now() - lastPull > 60_000) pull();
  });
  setInterval(pull, PULL_EVERY);
  pull();
}

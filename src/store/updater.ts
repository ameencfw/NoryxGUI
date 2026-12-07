// App self-update via the Tauri updater. The update manifest (latest.json) and the
// signed installer are published on amtixdev.xyz; every download is verified against
// the public key in tauri.conf.json before it is installed.

import { create } from "zustand";
import type { Update } from "@tauri-apps/plugin-updater";
import { isNative, native } from "@/lib/native";

export type UpdateStatus = "idle" | "checking" | "none" | "available" | "downloading" | "installing" | "error";

interface UpdaterState {
  status: UpdateStatus;
  version?: string;
  notes?: string;
  date?: string;
  downloaded: number;
  total?: number;
  error?: string;
  lastChecked?: number;
  dismissed: boolean;
}

export const useUpdater = create<UpdaterState>(() => ({ status: "idle", downloaded: 0, dismissed: false }));

let pending: Update | null = null;

/** Checks the update server. Silent checks never surface network errors. */
export async function checkForUpdates({ silent = false } = {}) {
  if (!isNative) return;
  const st = useUpdater.getState().status;
  if (st === "checking" || st === "downloading" || st === "installing") return;
  useUpdater.setState({ status: "checking", error: undefined });
  try {
    const { check } = await import("@tauri-apps/plugin-updater");
    const update = await check({ timeout: 15_000 });
    pending = update;
    if (update) {
      useUpdater.setState({
        status: "available",
        version: update.version,
        notes: update.body ?? undefined,
        date: update.date ?? undefined,
        lastChecked: Date.now(),
        dismissed: false,
      });
    } else {
      useUpdater.setState({ status: "none", lastChecked: Date.now() });
    }
  } catch (e) {
    useUpdater.setState(
      silent ? { status: "idle" } : { status: "error", error: String((e as Error)?.message ?? e), lastChecked: Date.now() },
    );
  }
}

/** Downloads, verifies and installs the pending update, then restarts the app. */
export async function installUpdate() {
  if (!pending) return;
  const update = pending;
  useUpdater.setState({ status: "downloading", downloaded: 0, total: undefined, error: undefined });
  try {
    await update.download((ev) => {
      if (ev.event === "Started") useUpdater.setState({ total: ev.data.contentLength ?? undefined });
      else if (ev.event === "Progress")
        useUpdater.setState((s) => ({ downloaded: s.downloaded + ev.data.chunkLength }));
    });
    useUpdater.setState({ status: "installing" });
    // Stop the OpenCode server this app started, so nothing is left running.
    await native.stopServer().catch(() => {});
    await update.install();
    const { relaunch } = await import("@tauri-apps/plugin-process");
    await relaunch();
  } catch (e) {
    useUpdater.setState({ status: "error", error: String((e as Error)?.message ?? e) });
  }
}

export function dismissUpdate() {
  useUpdater.setState({ dismissed: true });
}

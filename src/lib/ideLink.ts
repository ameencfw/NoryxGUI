// Chat ↔ IDE: a file the AI mentions (`src/App.tsx:42`) or edits opens at that line in
// the IDE window. The IDE may not be open yet, so the request waits here until the IDE
// asks for it (ide-open-file-request) or confirms it (ide-open-file-ack).

import { emitTo } from "@tauri-apps/api/event";
import { toast } from "@/components/feedback";
import { t } from "@/i18n";
import { useSettings } from "@/store/settings";
import { isNative, native } from "./native";
import { toProjectPath, type FileRef } from "./fileRef";

export { firstChangedLine, parseFileRef, type FileRef } from "./fileRef";

export interface OpenRequest {
  path: string;
  line?: number;
  /** 0-based, the editor's own. */
  col?: number;
  at: number;
}

let pending: OpenRequest | null = null;

/** The request still waiting for the IDE, if it isn't too old to matter. */
export function takePending(now = Date.now()): OpenRequest | null {
  return pending && now - pending.at < 20_000 ? pending : null;
}

export function clearPending() {
  pending = null;
}

/** Opens a file from the chat in the IDE, at a line when one is given. */
export async function openInIde(ref: FileRef) {
  if (!isNative) return;
  const root = useSettings.getState().activeProject;
  const path = toProjectPath(root, ref.path);
  if (!path) {
    toast(t("ideLink.outside", { path: ref.path }), "info");
    return;
  }
  pending = { path, line: ref.line, col: ref.col ? ref.col - 1 : undefined, at: Date.now() };
  try {
    await native.openIde();
    // An IDE that's already open takes it now; a new one asks for it once it's ready.
    await emitTo("ide", "ide-open-file", pending);
  } catch (e) {
    toast(String(e), "error");
  }
}

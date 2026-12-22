// Feature counts from the IDE window go to the main window, which holds the account and
// decides (by the user's "Share usage stats" choice) whether they are kept at all.

import { emitTo } from "@tauri-apps/api/event";
import { isNative } from "./native";

export function ideTrack(name: string) {
  if (isNative) void emitTo("main", "ide-track", name).catch(() => {});
}

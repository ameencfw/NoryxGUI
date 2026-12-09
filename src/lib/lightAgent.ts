// Keeps NoryxGUI's light agent file (~/.config/opencode/agents/noryx-light.md) in line with
// Settings → Local models → Skills for local models. OpenCode reloads agents on its own.

import { useEffect } from "react";
import { useSettings } from "@/store/settings";
import { useConnection } from "@/store/connection";
import { native } from "./native";

export function useLightAgentSync() {
  const mode = useSettings((s) => s.localSkills);
  const keep = useSettings((s) => s.localSkillsKeep);
  const client = useConnection((s) => s.client);
  const key = keep.join("\n");

  useEffect(() => {
    const list = key ? key.split("\n") : [];
    const write = mode === "hide" ? native.writeLightAgent(list) : native.removeLightAgent();
    write
      // OpenCode picks up the file change itself; refreshing makes the agent list current sooner.
      .then(() => setTimeout(() => void useConnection.getState().refreshCatalog(), 1500))
      .catch((e) => console.error("Could not update the light agent", e));
  }, [mode, key, client]);
}

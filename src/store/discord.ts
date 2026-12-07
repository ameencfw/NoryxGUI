// Keeps Discord Rich Presence in sync with what the user is doing.
// Updates are debounced and only sent when the visible text changes, which keeps well
// under Discord's rate limit (5 updates per 20 seconds).

import { create } from "zustand";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { BRAND } from "@/config/brand";
import { t } from "@/i18n";
import { isNative } from "@/lib/native";
import { formatCost, formatNumber } from "@/lib/format";
import { fillTemplate, type PresenceVars } from "@/lib/presence";
import { folderName, useSettings } from "./settings";
import { useChat } from "./chat";
import { useConnection } from "./connection";

export type DiscordStatus = "off" | "connecting" | "connected" | "unavailable" | "no-app-id";

export const useDiscord = create<{ status: DiscordStatus }>(() => ({ status: "off" }));

const startedAt = Date.now();

/** Current values for every placeholder. */
export function presenceVars(): PresenceVars {
  const settings = useSettings.getState();
  const chat = useChat.getState();
  const conn = useConnection.getState();
  const session = chat.sessions.find((s) => s.id === chat.activeId);
  const modelRef =
    session?.model ??
    chat.draftModel ??
    settings.defaultModel ??
    (conn.defaultModel ? { id: conn.defaultModel.id, providerID: conn.defaultModel.providerID } : null);
  const model = modelRef ? conn.models.find((m) => m.id === modelRef.id && m.providerID === modelRef.providerID) : null;
  const provider = modelRef ? conn.providers.find((p) => p.id === modelRef.providerID) : null;
  const agentId = session?.agent || chat.draftAgent || settings.defaultAgent;
  const agent = conn.agents.find((a) => a.id === agentId);
  const busy = chat.activeId ? !!chat.busy[chat.activeId] : false;
  const tokens = session ? session.tokens.input + session.tokens.output + session.tokens.reasoning : 0;

  return {
    model: model?.name ?? modelRef?.id ?? "",
    provider: provider?.name ?? modelRef?.providerID ?? "",
    agent: agent?.name ?? agentId ?? "",
    project: settings.activeProject ? folderName(settings.activeProject) : "",
    conversation: session?.title ?? "",
    status: busy ? t("discord.status.working") : session ? t("discord.status.idle") : t("discord.status.browsing"),
    tokens: tokens ? formatNumber(tokens) : "",
    cost: session && session.cost > 0 ? formatCost(session.cost) : "",
    app: BRAND.name,
    version: BRAND.version,
  };
}

export function buildPresence() {
  const s = useSettings.getState();
  const vars = presenceVars();
  return {
    clientId: BRAND.discordAppId,
    name: BRAND.name,
    details: fillTemplate(s.discordDetails, vars) || BRAND.name,
    state: fillTemplate(s.discordState, vars) || undefined,
    start: s.discordShowTime ? startedAt : undefined,
    largeImage: BRAND.presenceImage,
    largeText: `${BRAND.name} ${BRAND.version}`,
    buttons: s.discordShowButton ? [{ label: t("discord.button"), url: BRAND.productPage }] : [],
  };
}

let timer: ReturnType<typeof setTimeout> | undefined;
let lastSent = "";

function sync() {
  if (!isNative) return;
  const s = useSettings.getState();
  const ready = useConnection.getState().phase === "ready" && s.onboarded;
  if (!s.discordEnabled || !ready) {
    if (lastSent !== "off") {
      lastSent = "off";
      void invoke("discord_clear").catch(() => {});
    }
    if (!s.discordEnabled) useDiscord.setState({ status: "off" });
    return;
  }
  if (!BRAND.discordAppId) {
    useDiscord.setState({ status: "no-app-id" });
    return;
  }
  const presence = buildPresence();
  const key = JSON.stringify(presence);
  if (key === lastSent) return;
  lastSent = key;
  void invoke("discord_set", { presence }).catch((e) => console.warn("Discord presence:", e));
}

function schedule() {
  clearTimeout(timer);
  timer = setTimeout(sync, 2000);
}

let started = false;

/** Starts watching app state. Safe to call more than once. */
export function startDiscordPresence() {
  if (started) return;
  started = true;
  useSettings.subscribe(schedule);
  useChat.subscribe(schedule);
  useConnection.subscribe(schedule);
  if (isNative) {
    void listen<Exclude<DiscordStatus, "no-app-id">>("discord-status", (e) => useDiscord.setState({ status: e.payload }));
  }
  schedule();
}

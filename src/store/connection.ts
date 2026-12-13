import { create } from "zustand";
import { native, type DetectResult, type Installation, type ServerInfo } from "@/lib/native";
import { OpenCodeClient } from "@/lib/opencode/client";
import { subscribe, type StreamStatus } from "@/lib/opencode/events";
import type { AgentInfo, CommandInfo, ModelInfo, ProviderInfo, ServerEvent, SkillInfo } from "@/lib/opencode/types";
import { useSettings } from "./settings";

export type Phase = "booting" | "missing" | "unsupported" | "stopped" | "starting" | "ready" | "error";

interface ConnectionStore {
  phase: Phase;
  error: string;
  detect: DetectResult | null;
  installation: Installation | null;
  server: ServerInfo | null;
  client: OpenCodeClient | null;
  stream: StreamStatus;
  agents: AgentInfo[];
  models: ModelInfo[];
  commands: CommandInfo[];
  skills: SkillInfo[];
  providers: ProviderInfo[];
  defaultModel: ModelInfo | null;
  catalogLoading: boolean;
  /** The first model and agent list after starting has arrived (or failed). */
  catalogReady: boolean;

  boot: () => Promise<void>;
  redetect: () => Promise<DetectResult>;
  start: () => Promise<void>;
  stop: () => Promise<void>;
  restart: () => Promise<void>;
  useInstallation: (inst: Installation) => Promise<void>;
  refreshCatalog: () => Promise<void>;
}

type Listener = (ev: ServerEvent) => void;
const listeners = new Set<Listener>();
const resyncListeners = new Set<() => void>();

/** Registers a handler for every server event. Returns an unsubscribe function. */
export function onServerEvent(fn: Listener) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
export function onResync(fn: () => void) {
  resyncListeners.add(fn);
  return () => resyncListeners.delete(fn);
}

let unsubscribeStream: (() => void) | null = null;
let catalogTimer: ReturnType<typeof setTimeout> | undefined;

const CATALOG_EVENTS = new Set([
  "provider.updated",
  "model.updated",
  "agent.updated",
  "integration.updated",
  "credential.updated",
  "credential.switched",
  "models-dev.refreshed",
  "config.updated",
  "command.updated",
  "skill.updated",
]);

export const useConnection = create<ConnectionStore>((set, get) => ({
  phase: "booting",
  error: "",
  detect: null,
  installation: null,
  server: null,
  client: null,
  stream: "closed",
  agents: [],
  models: [],
  commands: [],
  skills: [],
  providers: [],
  defaultModel: null,
  catalogLoading: false,
  catalogReady: false,

  async redetect() {
    const result = await native.detect(useSettings.getState().opencodePath || undefined);
    set({ detect: result, installation: result.installation });
    return result;
  },

  async boot() {
    set({ phase: "booting", error: "" });
    try {
      const result = await get().redetect();
      if (!result.installation) return set({ phase: "missing" });
      if (!result.installation.supported) return set({ phase: "unsupported" });
      if (useSettings.getState().autoStartServer || !useSettings.getState().onboarded) {
        await get().start();
      } else {
        set({ phase: "stopped" });
      }
    } catch (e) {
      set({ phase: "error", error: String((e as Error).message ?? e) });
    }
  },

  async start() {
    const inst = get().installation;
    if (!inst) return set({ phase: "missing" });
    set({ phase: "starting", error: "", catalogReady: false });
    unsubscribeStream?.();
    unsubscribeStream = null;
    try {
      const settings = useSettings.getState();
      const server = await native.startServer(inst.path, settings.activeProject || undefined, settings.aiAskBeforeEdits);
      const client = new OpenCodeClient({ url: server.url, username: server.username, password: server.password });
      await client.info();
      set({ server, client, phase: "ready" });
      unsubscribeStream = subscribe(client, {
        onStatus: (stream) => set({ stream }),
        onResync: () => {
          resyncListeners.forEach((fn) => fn());
          void get().refreshCatalog();
        },
        onEvent: (ev) => {
          if (CATALOG_EVENTS.has(ev.type)) {
            // Several of these arrive together; refresh once.
            clearTimeout(catalogTimer);
            catalogTimer = setTimeout(() => void get().refreshCatalog(), 300);
          }
          listeners.forEach((fn) => fn(ev));
        },
      });
      await get().refreshCatalog();
    } catch (e) {
      set({ phase: "error", error: String((e as Error).message ?? e), client: null, server: null });
    }
  },

  async stop() {
    unsubscribeStream?.();
    unsubscribeStream = null;
    await native.stopServer();
    set({ phase: "stopped", server: null, client: null, stream: "closed" });
  },

  async restart() {
    await get().stop();
    await get().start();
  },

  async useInstallation(inst) {
    useSettings.getState().set({ opencodePath: inst.source === "custom" ? inst.path : "" });
    set({ installation: inst });
    if (!inst.supported) return set({ phase: "unsupported" });
    await get().restart();
  },

  async refreshCatalog() {
    const client = get().client;
    if (!client) return;
    const dir = useSettings.getState().activeProject || undefined;
    set({ catalogLoading: true });
    try {
      const [agents, models, providers, defaultModel, commands, skills] = await Promise.all([
        client.listAgents(dir),
        client.listModels(dir),
        client.listProviders(dir),
        client.defaultModel(dir).catch(() => null),
        client.listCommands(dir).catch(() => [] as CommandInfo[]),
        client.listSkills(dir).catch(() => [] as SkillInfo[]),
      ]);
      set({ agents, models, providers, defaultModel, commands, skills });
    } catch (e) {
      console.error("Failed to load catalog", e);
    } finally {
      set({ catalogLoading: false, catalogReady: true });
    }
  },
}));

// The server process died without us stopping it: surface it so the user can restart.
void native.onServerExited(() => {
  unsubscribeStream?.();
  unsubscribeStream = null;
  useConnection.setState({
    phase: "error",
    error: "server-exited",
    server: null,
    client: null,
    stream: "closed",
  });
});

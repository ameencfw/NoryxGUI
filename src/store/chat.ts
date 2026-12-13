import { create } from "zustand";
import { applyEvent, isMessageEvent, mergeLatest } from "@/lib/opencode/reduce";
import { parseCommand } from "@/lib/slash";
import type {
  FileAttachmentInput,
  FormInfo,
  Message,
  ModelRef,
  PermissionRequest,
  ServerEvent,
  SessionInfo,
  StoredFile,
  StructuredError,
  UserMessage,
} from "@/lib/opencode/types";
import { onResync, onServerEvent, useConnection } from "./connection";
import { useSettings } from "./settings";
import { agentFor } from "@/lib/local";

export interface Thread {
  messages: Message[];
  olderCursor: string | null;
  loading: boolean;
  loaded: boolean;
  error: string;
}

export interface OutgoingAttachment {
  name: string;
  mime: string;
  dataUrl: string;
  size: number;
}

export interface FailedSend {
  text: string;
  attachments: OutgoingAttachment[];
  skills: string[];
  error: string;
}

interface ChatStore {
  sessions: SessionInfo[];
  archived: SessionInfo[];
  sessionsLoading: boolean;
  sessionsError: string;
  activeId: string | null;
  threads: Record<string, Thread>;
  busy: Record<string, boolean>;
  retryStatus: Record<string, { attempt: number; message: string; next: number } | undefined>;
  failed: Record<string, FailedSend | undefined>;
  permissions: PermissionRequest[];
  forms: FormInfo[];
  /** Model/agent chosen in the composer before a conversation exists. */
  draftModel: ModelRef | null;
  draftAgent: string;
  /** Text pushed into the composer (edit & resend). */
  /** Fills the message box. `append` adds to what's typed instead of replacing it. */
  composerSeed: { text: string; attachments: OutgoingAttachment[]; skills?: string[]; append?: boolean; nonce: number } | null;

  loadSessions: () => Promise<void>;
  loadArchived: () => Promise<void>;
  open: (id: string | null) => Promise<void>;
  newConversation: () => void;
  loadOlder: (id: string) => Promise<void>;
  reloadThread: (id: string) => Promise<void>;
  /** Sends a message (or runs a /command). `skills` are skill ids attached to the message. */
  send: (text: string, attachments: OutgoingAttachment[], skills?: string[]) => Promise<void>;
  retryFailed: (sessionID: string) => Promise<void>;
  cancel: () => Promise<void>;
  /** Rewinds to before `msg` and loads it into the composer. File changes are only undone when asked. */
  editMessage: (msg: UserMessage, undoFiles: boolean) => Promise<void>;
  retryLast: () => Promise<void>;
  setModel: (model: ModelRef) => Promise<void>;
  setAgent: (agent: string) => Promise<void>;
  archive: (id: string, archived: boolean) => Promise<void>;
  remove: (id: string) => Promise<void>;
  replyPermission: (req: PermissionRequest, decision: "once" | "always" | "reject") => Promise<void>;
  removeForm: (id: string) => void;
}

const emptyThread = (): Thread => ({ messages: [], olderCursor: null, loading: false, loaded: false, error: "" });

function client() {
  const c = useConnection.getState().client;
  if (!c) throw new Error("not-connected");
  return c;
}

function errorText(e: unknown) {
  return e instanceof Error ? e.message : String(e);
}

function toStored(a: OutgoingAttachment): StoredFile {
  return { data: a.dataUrl.split(",")[1] ?? "", mime: a.mime, name: a.name, source: { type: "inline" } };
}

export function storedToAttachment(f: StoredFile): OutgoingAttachment {
  const dataUrl = `data:${f.mime};base64,${f.data}`;
  return { name: f.name ?? "file", mime: f.mime, dataUrl, size: Math.floor((f.data.length * 3) / 4) };
}

// ── Streaming batching ────────────────────────────────────────────────────
// Token deltas can arrive hundreds of times per second. They are queued and applied
// once per animation frame so React renders at most ~60 times/s, and only the message
// being streamed gets a new object.
let queue: ServerEvent[] = [];
let frame = 0;

function flush() {
  frame = 0;
  const events = queue;
  queue = [];
  const threads = { ...useChat.getState().threads };
  let changed = false;
  for (const ev of events) {
    const sid = ev.data.sessionID as string;
    const thread = threads[sid];
    if (!thread?.loaded) continue;
    const next = applyEvent(thread.messages, ev);
    if (next !== thread.messages) {
      threads[sid] = { ...thread, messages: next };
      changed = true;
    }
  }
  if (changed) useChat.setState({ threads });
}

function enqueue(ev: ServerEvent) {
  queue.push(ev);
  if (!frame) frame = requestAnimationFrame(flush);
}

function patchSession(id: string, patch: (s: SessionInfo) => SessionInfo) {
  useChat.setState((st) => ({
    sessions: st.sessions.map((s) => (s.id === id ? patch(s) : s)),
    archived: st.archived.map((s) => (s.id === id ? patch(s) : s)),
  }));
}

let reconcileTimers: Record<string, ReturnType<typeof setTimeout>> = {};

function scheduleReconcile(id: string) {
  clearTimeout(reconcileTimers[id]);
  reconcileTimers[id] = setTimeout(() => void useChat.getState().reloadThread(id), 150);
}

export const useChat = create<ChatStore>((set, get) => ({
  sessions: [],
  archived: [],
  sessionsLoading: false,
  sessionsError: "",
  activeId: null,
  threads: {},
  busy: {},
  retryStatus: {},
  failed: {},
  permissions: [],
  forms: [],
  draftModel: null,
  draftAgent: "",
  composerSeed: null,

  async loadSessions() {
    set({ sessionsLoading: true, sessionsError: "" });
    try {
      const res = await client().listSessions({ limit: 200, archived: false });
      const busy: Record<string, boolean> = {};
      for (const s of res.data) {
        if (s.time.busy && (!s.time.idle || s.time.busy > s.time.idle)) busy[s.id] = true;
      }
      set({ sessions: res.data, busy: { ...get().busy, ...busy } });
    } catch (e) {
      set({ sessionsError: errorText(e) });
    } finally {
      set({ sessionsLoading: false });
    }
  },

  async loadArchived() {
    try {
      const res = await client().listSessions({ limit: 200, archived: true });
      set({ archived: res.data });
    } catch (e) {
      console.error(e);
    }
  },

  async open(id) {
    set({ activeId: id });
    useSettings.getState().set({ lastSessionId: id ?? "" });
    if (!id) return;
    const session = get().sessions.find((s) => s.id === id) ?? get().archived.find((s) => s.id === id);
    if (session && session.location.directory !== useSettings.getState().activeProject) {
      useSettings.getState().addProject(session.location.directory);
    }
    const thread = get().threads[id];
    if (!thread?.loaded) await get().reloadThread(id);
    else scheduleReconcile(id);
    // Pending approvals for this conversation (e.g. after a restart).
    try {
      const [perms, forms] = await Promise.all([client().listPermissions(id), client().listForms(id)]);
      set((st) => ({
        permissions: [...st.permissions.filter((p) => p.sessionID !== id), ...perms],
        forms: [...st.forms.filter((f) => f.sessionID !== id), ...forms],
      }));
    } catch {
      /* optional */
    }
  },

  newConversation() {
    set({ activeId: null });
    useSettings.getState().set({ lastSessionId: "" });
  },

  async reloadThread(id) {
    const prev = get().threads[id] ?? emptyThread();
    set((st) => ({ threads: { ...st.threads, [id]: { ...prev, loading: true, error: "" } } }));
    try {
      const res = await client().listMessages(id, { limit: useSettings.getState().historyPageSize });
      const page = res.data.slice().reverse();
      set((st) => {
        const cur = st.threads[id] ?? emptyThread();
        return {
          threads: {
            ...st.threads,
            [id]: {
              messages: cur.loaded ? mergeLatest(cur.messages, page) : page,
              olderCursor: cur.loaded ? cur.olderCursor : (res.cursor.next ?? null),
              loading: false,
              loaded: true,
              error: "",
            },
          },
        };
      });
    } catch (e) {
      set((st) => ({
        threads: { ...st.threads, [id]: { ...(st.threads[id] ?? emptyThread()), loading: false, error: errorText(e) } },
      }));
    }
  },

  async loadOlder(id) {
    const thread = get().threads[id];
    if (!thread?.olderCursor || thread.loading) return;
    set((st) => ({ threads: { ...st.threads, [id]: { ...thread, loading: true } } }));
    try {
      const res = await client().listMessages(id, { cursor: thread.olderCursor });
      const older = res.data.slice().reverse();
      set((st) => {
        const cur = st.threads[id];
        const ids = new Set(cur.messages.map((m) => m.id));
        return {
          threads: {
            ...st.threads,
            [id]: {
              ...cur,
              loading: false,
              olderCursor: res.cursor.next ?? null,
              messages: [...older.filter((m) => !ids.has(m.id)), ...cur.messages],
            },
          },
        };
      });
    } catch (e) {
      set((st) => ({ threads: { ...st.threads, [id]: { ...st.threads[id], loading: false, error: errorText(e) } } }));
    }
  },

  async send(text, attachments, skills = []) {
    const settings = useSettings.getState();
    let id = get().activeId;
    const c = client();
    const files: FileAttachmentInput[] = attachments.map((a) => ({ uri: a.dataUrl, name: a.name }));

    if (!id) {
      const directory = settings.activeProject;
      if (!directory) throw new Error("no-project");
      const model = get().draftModel ?? settings.defaultModel ?? undefined;
      const agent = agentFor(
        model?.providerID ?? useConnection.getState().defaultModel?.providerID,
        get().draftAgent || settings.defaultAgent || undefined,
        settings.localSkills,
      );
      const session = await c.createSession({ directory, model, agent });
      id = session.id;
      set((st) => ({
        sessions: [session, ...st.sessions.filter((s) => s.id !== session.id)],
        activeId: session.id,
        threads: { ...st.threads, [session.id]: { ...emptyThread(), loaded: true } },
      }));
      settings.set({ lastSessionId: session.id });
    }

    const sid = id;

    // The setting or model may have changed since the agent was chosen; fix it before sending.
    const current = get().sessions.find((x) => x.id === sid);
    if (current?.model) {
      const want = agentFor(current.model.providerID, current.agent, settings.localSkills);
      if (want && want !== current.agent) {
        await c.switchAgent(sid, want).catch(() => {});
        patchSession(sid, (x) => ({ ...x, agent: want }));
      }
    }

    // "/name args" for a known OpenCode command runs that command. Its expanded prompt
    // arrives through the event stream, so nothing is added optimistically.
    const command = parseCommand(
      text,
      useConnection.getState().commands.map((cmd) => cmd.name),
    );
    if (command) {
      set((st) => ({ busy: { ...st.busy, [sid]: true }, failed: { ...st.failed, [sid]: undefined } }));
      try {
        await c.runCommand(sid, { name: command.name, text: command.args, files, skills });
      } catch (e) {
        set((st) => ({
          busy: { ...st.busy, [sid]: false },
          failed: { ...st.failed, [sid]: { text, attachments, skills, error: errorText(e) } },
        }));
      }
      return;
    }

    const tempId = `local_${Date.now()}`;
    const optimistic: UserMessage = {
      id: tempId,
      type: "user",
      text,
      files: attachments.map(toStored),
      skills: skills.map((s) => ({ id: s })),
      time: { created: Date.now() },
      metadata: { pending: true },
    };
    set((st) => {
      const thread = st.threads[sid] ?? { ...emptyThread(), loaded: true };
      return {
        threads: { ...st.threads, [sid]: { ...thread, messages: [...thread.messages, optimistic] } },
        busy: { ...st.busy, [sid]: true },
        failed: { ...st.failed, [sid]: undefined },
      };
    });

    try {
      const res = await c.prompt(sid, { text, files, skills });
      // Swap the temporary id for the server's id (unless the event already added it).
      set((st) => {
        const thread = st.threads[sid];
        const exists = thread.messages.some((m) => m.id === res.id);
        const messages = exists
          ? thread.messages.filter((m) => m.id !== tempId)
          : thread.messages.map((m) => (m.id === tempId ? { ...m, id: res.id } : m));
        return { threads: { ...st.threads, [sid]: { ...thread, messages } } };
      });
    } catch (e) {
      set((st) => {
        const thread = st.threads[sid];
        return {
          threads: { ...st.threads, [sid]: { ...thread, messages: thread.messages.filter((m) => m.id !== tempId) } },
          busy: { ...st.busy, [sid]: false },
          failed: { ...st.failed, [sid]: { text, attachments, skills, error: errorText(e) } },
        };
      });
    }
  },

  async retryFailed(sessionID) {
    const f = get().failed[sessionID];
    if (!f) return;
    set((st) => ({ failed: { ...st.failed, [sessionID]: undefined } }));
    await get().send(f.text, f.attachments, f.skills);
  },

  async cancel() {
    const id = get().activeId;
    if (!id) return;
    try {
      await client().interrupt(id);
    } finally {
      set((st) => ({ busy: { ...st.busy, [id]: false } }));
      scheduleReconcile(id);
    }
  },

  async editMessage(msg, undoFiles) {
    const id = get().activeId;
    if (!id) return;
    await client().revertTo(id, msg.id, undoFiles);
    set({
      composerSeed: {
        text: msg.text,
        attachments: (msg.files ?? []).map(storedToAttachment),
        skills: (msg.skills ?? []).map((sk) => sk.id),
        nonce: Date.now(),
      },
    });
    set((st) => ({ threads: { ...st.threads, [id]: emptyThread() } }));
    await get().reloadThread(id);
  },

  async retryLast() {
    const id = get().activeId;
    if (!id) return;
    const msgs = get().threads[id]?.messages ?? [];
    const lastUser = [...msgs].reverse().find((m): m is UserMessage => m.type === "user");
    if (!lastUser) return;
    await client().revertTo(id, lastUser.id);
    set((st) => ({ threads: { ...st.threads, [id]: emptyThread() } }));
    await get().reloadThread(id);
    await get().send(
      lastUser.text,
      (lastUser.files ?? []).map(storedToAttachment),
      (lastUser.skills ?? []).map((sk) => sk.id),
    );
  },

  async setModel(model) {
    const mode = useSettings.getState().localSkills;
    const id = get().activeId;
    if (!id) {
      const agent = agentFor(model.providerID, get().draftAgent || undefined, mode);
      set({ draftModel: model, ...(agent !== undefined && agent !== get().draftAgent ? { draftAgent: agent } : {}) });
      return;
    }
    await client().switchModel(id, model);
    patchSession(id, (s) => ({ ...s, model }));
    const session = get().sessions.find((x) => x.id === id);
    const agent = agentFor(model.providerID, session?.agent, mode);
    if (agent && agent !== session?.agent) {
      await client().switchAgent(id, agent);
      patchSession(id, (s) => ({ ...s, agent }));
    }
  },

  async setAgent(agent) {
    const id = get().activeId;
    if (!id) {
      set({ draftAgent: agent });
      return;
    }
    await client().switchAgent(id, agent);
    patchSession(id, (s) => ({ ...s, agent }));
  },

  async archive(id, archived) {
    await client().updateSession(id, { archived });
    if (archived) {
      set((st) => {
        const s = st.sessions.find((x) => x.id === id);
        return {
          sessions: st.sessions.filter((x) => x.id !== id),
          archived: s ? [{ ...s, time: { ...s.time, archived: Date.now() } }, ...st.archived] : st.archived,
        };
      });
    } else {
      set((st) => {
        const s = st.archived.find((x) => x.id === id);
        return {
          archived: st.archived.filter((x) => x.id !== id),
          sessions: s ? [{ ...s, time: { ...s.time, archived: undefined } }, ...st.sessions] : st.sessions,
        };
      });
    }
  },

  async remove(id) {
    await client().deleteSession(id);
    set((st) => {
      const threads = { ...st.threads };
      delete threads[id];
      return {
        sessions: st.sessions.filter((s) => s.id !== id),
        archived: st.archived.filter((s) => s.id !== id),
        threads,
        activeId: st.activeId === id ? null : st.activeId,
      };
    });
    const favs = useSettings.getState().favoriteSessions;
    if (favs.includes(id)) useSettings.getState().set({ favoriteSessions: favs.filter((f) => f !== id) });
  },

  async replyPermission(req, decision) {
    await client().replyPermission(req.sessionID, req.id, decision);
    set((st) => ({ permissions: st.permissions.filter((p) => p.id !== req.id) }));
  },

  removeForm(id) {
    set((st) => ({ forms: st.forms.filter((f) => f.id !== id) }));
  },
}));

// ── Server event routing ──────────────────────────────────────────────────
function handleEvent(ev: ServerEvent) {
  const d = ev.data;
  const sid = d.sessionID as string | undefined;
  const st = useChat.getState();

  if (sid && isMessageEvent(ev.type)) enqueue(ev);

  switch (ev.type) {
    case "session.created": {
      if (!sid || d.parentID) return;
      if (st.sessions.some((s) => s.id === sid)) return;
      useConnection
        .getState()
        .client?.getSession(sid)
        .then((s) => useChat.setState((cur) => ({ sessions: [s, ...cur.sessions.filter((x) => x.id !== s.id)] })))
        .catch(() => {});
      return;
    }
    case "session.renamed":
      if (sid) patchSession(sid, (s) => ({ ...s, title: d.title as string }));
      return;
    case "session.usage.updated":
      if (sid)
        patchSession(sid, (s) => ({
          ...s,
          cost: d.cost as number,
          tokens: d.tokens as SessionInfo["tokens"],
        }));
      return;
    case "session.model.selected":
      if (sid) patchSession(sid, (s) => ({ ...s, model: d.model as ModelRef }));
      return;
    case "session.agent.selected":
      if (sid) patchSession(sid, (s) => ({ ...s, agent: d.agent as string }));
      return;
    case "session.deleted":
      if (sid)
        useChat.setState((cur) => ({
          sessions: cur.sessions.filter((s) => s.id !== sid),
          archived: cur.archived.filter((s) => s.id !== sid),
          activeId: cur.activeId === sid ? null : cur.activeId,
        }));
      return;
    case "session.archived":
    case "session.unarchived":
      void st.loadSessions();
      if (st.archived.length) void st.loadArchived();
      return;
    case "session.execution.started":
      if (sid) {
        useChat.setState((cur) => ({ busy: { ...cur.busy, [sid]: true } }));
        patchSession(sid, (s) => ({ ...s, time: { ...s.time, updated: Date.now(), busy: Date.now() } }));
      }
      return;
    case "session.execution.succeeded":
    case "session.execution.failed":
    case "session.execution.interrupted":
    case "session.idle":
      if (sid) {
        useChat.setState((cur) => ({
          busy: { ...cur.busy, [sid]: false },
          retryStatus: { ...cur.retryStatus, [sid]: undefined },
        }));
        patchSession(sid, (s) => ({
          ...s,
          outcome:
            ev.type === "session.execution.failed"
              ? "failed"
              : ev.type === "session.execution.interrupted"
                ? "interrupted"
                : s.outcome,
          time: { ...s.time, updated: Date.now(), idle: Date.now() },
        }));
        // Reconcile the streamed view with the stored history.
        if (useChat.getState().threads[sid]?.loaded) scheduleReconcile(sid);
      }
      return;
    case "session.status": {
      const status = d.status as { type: string; attempt?: number; message?: string; next?: number };
      if (sid)
        useChat.setState((cur) => ({
          retryStatus: {
            ...cur.retryStatus,
            [sid]:
              status.type === "retry"
                ? { attempt: status.attempt ?? 0, message: status.message ?? "", next: status.next ?? 0 }
                : undefined,
          },
        }));
      return;
    }
    case "permission.asked":
      useChat.setState((cur) => ({
        permissions: [...cur.permissions.filter((p) => p.id !== d.id), d as unknown as PermissionRequest],
      }));
      return;
    case "permission.replied":
      useChat.setState((cur) => ({ permissions: cur.permissions.filter((p) => p.id !== d.requestID) }));
      return;
    case "form.created": {
      const form = d.form as FormInfo;
      useChat.setState((cur) => ({ forms: [...cur.forms.filter((f) => f.id !== form.id), form] }));
      return;
    }
    case "form.replied":
    case "form.cancelled":
      useChat.setState((cur) => ({ forms: cur.forms.filter((f) => f.id !== d.id) }));
      return;
  }
}

onServerEvent(handleEvent);

// After a stream reconnect, events may have been missed: refetch what is on screen.
onResync(() => {
  const st = useChat.getState();
  void st.loadSessions();
  if (st.activeId) void st.reloadThread(st.activeId);
});

export function sessionError(err?: StructuredError) {
  return err ? err.message || err.type : "";
}

export function resetChatTimers() {
  Object.values(reconcileTimers).forEach(clearTimeout);
  reconcileTimers = {};
}

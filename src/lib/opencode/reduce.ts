import type {
  AssistantBlock,
  AssistantMessage,
  Message,
  ModelRef,
  ServerEvent,
  StoredFile,
  StructuredError,
  ToolBlock,
  ToolContent,
  TokenUsage,
  UserMessage,
} from "./types";

/** Assistant message with a private index from stream ordinals to content positions. */
type Streaming = AssistantMessage & { _idx?: Record<string, number> };

const ASSISTANT_EVENTS = new Set([
  "session.step.started",
  "session.step.first-token",
  "session.step.ended",
  "session.step.failed",
  "session.text.started",
  "session.text.delta",
  "session.text.ended",
  "session.reasoning.started",
  "session.reasoning.delta",
  "session.reasoning.ended",
  "session.tool.input.started",
  "session.tool.input.delta",
  "session.tool.input.ended",
  "session.tool.called",
  "session.tool.progress",
  "session.tool.success",
  "session.tool.failed",
  "session.retry.scheduled",
]);

export function isMessageEvent(type: string) {
  return ASSISTANT_EVENTS.has(type) || type === "session.inbox.enqueued";
}

type D = Record<string, unknown>;

function upsertBlock(
  msg: Streaming,
  key: string,
  create: () => AssistantBlock,
  update: (b: AssistantBlock) => AssistantBlock | null,
): Streaming {
  const idx = { ...(msg._idx ?? {}) };
  const content = msg.content.slice();
  let i = idx[key];
  if (i === undefined || !content[i]) {
    i = content.length;
    content.push(create());
    idx[key] = i;
  }
  const next = update(content[i]);
  if (next) content[i] = next;
  return { ...msg, content, _idx: idx };
}

function applyToAssistant(msg: Streaming, type: string, d: D, created: number): Streaming {
  const ord = d.ordinal as number;
  switch (type) {
    case "session.step.started":
      return { ...msg, agent: (d.agent as string) ?? msg.agent, model: (d.model as ModelRef) ?? msg.model };
    case "session.step.first-token":
      return { ...msg, time: { ...msg.time, firstToken: created } };
    case "session.text.started":
      return upsertBlock(msg, `text:${ord}`, () => ({ type: "text", text: "" }), () => null);
    case "session.text.delta":
      return upsertBlock(
        msg,
        `text:${ord}`,
        () => ({ type: "text", text: "" }),
        (b) => ({ ...b, text: (b as { text: string }).text + (d.delta as string) }) as AssistantBlock,
      );
    case "session.text.ended":
      return upsertBlock(msg, `text:${ord}`, () => ({ type: "text", text: "" }), () => ({
        type: "text",
        text: d.text as string,
      }));
    case "session.reasoning.started":
      return upsertBlock(
        msg,
        `reasoning:${ord}`,
        () => ({ type: "reasoning", text: "", time: { created } }),
        () => null,
      );
    case "session.reasoning.delta":
      return upsertBlock(
        msg,
        `reasoning:${ord}`,
        () => ({ type: "reasoning", text: "", time: { created } }),
        (b) => ({ ...b, text: (b as { text: string }).text + (d.delta as string) }) as AssistantBlock,
      );
    case "session.reasoning.ended":
      return upsertBlock(
        msg,
        `reasoning:${ord}`,
        () => ({ type: "reasoning", text: "", time: { created } }),
        (b) => ({
          type: "reasoning",
          text: d.text as string,
          time: { created: (b as { time?: { created: number } }).time?.created ?? created, completed: created },
        }),
      );
    case "session.retry.scheduled":
      return {
        ...msg,
        retry: { attempt: d.attempt as number, at: d.at as number, error: d.error as StructuredError },
      };
    case "session.step.ended":
      return {
        ...msg,
        finish: d.finish as string,
        cost: d.cost as number,
        tokens: d.tokens as TokenUsage,
        retry: undefined,
        time: { ...msg.time, completed: created },
      };
    case "session.step.failed":
      return {
        ...msg,
        finish: "error",
        error: d.error as StructuredError,
        retry: undefined,
        time: { ...msg.time, completed: created },
      };
  }

  // Tool lifecycle
  const id = d.id as string;
  const key = `tool:${id}`;
  const newTool = (): ToolBlock => ({
    type: "tool",
    id,
    name: (d.name as string) ?? "tool",
    state: { status: "streaming", input: "" },
    time: { created },
  });
  const tool = (b: AssistantBlock) => b as ToolBlock;
  switch (type) {
    case "session.tool.input.started":
      return upsertBlock(msg, key, newTool, (b) => ({ ...tool(b), name: (d.name as string) ?? tool(b).name }));
    case "session.tool.input.delta":
      return upsertBlock(msg, key, newTool, (b) => {
        const t = tool(b);
        if (t.state.status !== "streaming") return null;
        return { ...t, state: { status: "streaming", input: t.state.input + (d.delta as string) } };
      });
    case "session.tool.input.ended":
      return upsertBlock(msg, key, newTool, (b) => {
        const t = tool(b);
        if (t.state.status !== "streaming") return null;
        return { ...t, state: { status: "streaming", input: d.text as string } };
      });
    case "session.tool.called":
      return upsertBlock(msg, key, newTool, (b) => ({
        ...tool(b),
        executed: d.executed as boolean,
        state: { status: "running", input: (d.input as Record<string, unknown>) ?? {}, metadata: {} },
        time: { ...tool(b).time, ran: created },
      }));
    case "session.tool.progress":
      return upsertBlock(msg, key, newTool, (b) => {
        const t = tool(b);
        if (t.state.status !== "running") return null;
        return {
          ...t,
          state: { ...t.state, metadata: { ...(t.state.metadata ?? {}), ...(d.metadata as object) } },
        };
      });
    case "session.tool.success":
      return upsertBlock(msg, key, newTool, (b) => {
        const t = tool(b);
        const input = t.state.status === "streaming" ? {} : t.state.input;
        return {
          ...t,
          state: {
            status: "completed",
            input,
            content: d.content as ToolContent[],
            metadata: d.metadata as Record<string, unknown>,
          },
          time: { ...t.time, completed: created },
        };
      });
    case "session.tool.failed":
      return upsertBlock(msg, key, newTool, (b) => {
        const t = tool(b);
        const input = t.state.status === "streaming" ? {} : t.state.input;
        return {
          ...t,
          state: {
            status: "error",
            input,
            error: d.error as StructuredError,
            content: d.content as ToolContent[] | undefined,
            metadata: d.metadata as Record<string, unknown>,
          },
          time: { ...t.time, completed: created },
        };
      });
  }
  return msg;
}

/**
 * Applies one server event to a session's ordered message list. Returns a new array
 * (only the touched message is replaced) or the same array when nothing changed.
 */
export function applyEvent(messages: Message[], ev: ServerEvent): Message[] {
  const d = ev.data as D;
  const created = ev.created ?? Date.now();

  if (ev.type === "session.inbox.enqueued") {
    const item = d.item as { type?: string; payload?: { text: string; files?: StoredFile[] } } | undefined;
    const id = d.inboxID as string;
    if (item?.type !== "user" || !item.payload || messages.some((m) => m.id === id)) return messages;
    const user: UserMessage = {
      id,
      type: "user",
      text: item.payload.text,
      files: item.payload.files,
      time: { created },
    };
    return [...messages, user];
  }

  if (!ASSISTANT_EVENTS.has(ev.type)) return messages;
  const id = d.assistantMessageID as string | undefined;
  if (!id) return messages;

  let i = -1;
  for (let k = messages.length - 1; k >= 0; k--) {
    if (messages[k].id === id) {
      i = k;
      break;
    }
  }
  const out = messages.slice();
  if (i < 0) {
    const fresh: Streaming = {
      id,
      type: "assistant",
      agent: (d.agent as string) ?? "",
      model: (d.model as ModelRef) ?? { id: "", providerID: "" },
      content: [],
      time: { created },
    };
    out.push(applyToAssistant(fresh, ev.type, d, created));
    return out;
  }
  const current = messages[i];
  if (current.type !== "assistant") return messages;
  out[i] = applyToAssistant(current as Streaming, ev.type, d, created);
  return out;
}

/** Merges a freshly fetched newest page into the loaded history (oldest first). */
export function mergeLatest(existing: Message[], page: Message[]): Message[] {
  if (page.length === 0) return existing;
  const ids = new Set(page.map((m) => m.id));
  const firstTime = page[0].time.created;
  const older = existing.filter((m) => !ids.has(m.id) && m.time.created < firstTime);
  // Keep optimistic messages that the server has not listed yet (still in the inbox).
  const pending = existing.filter(
    (m) => !ids.has(m.id) && m.time.created >= firstTime && m.type === "user" && m.metadata?.pending,
  );
  return [...older, ...page, ...pending];
}

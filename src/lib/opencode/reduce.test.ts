import { describe, expect, it } from "vitest";
import { applyEvent, mergeLatest } from "./reduce";
import type { AssistantMessage, Message, ServerEvent } from "./types";

const sid = "ses_1";
const mid = "msg_a";
let n = 0;
const ev = (type: string, data: Record<string, unknown>): ServerEvent => ({
  id: `evt_${n++}`,
  type,
  created: 1000 + n,
  data: { sessionID: sid, assistantMessageID: mid, ...data },
});

function run(events: ServerEvent[], start: Message[] = []) {
  return events.reduce((msgs, e) => applyEvent(msgs, e), start);
}

describe("applyEvent", () => {
  it("assembles streamed text and reasoning in order", () => {
    const msgs = run([
      ev("session.step.started", { agent: "build", model: { id: "m", providerID: "p" } }),
      ev("session.reasoning.started", { ordinal: 0 }),
      ev("session.reasoning.delta", { ordinal: 0, delta: "Hmm" }),
      ev("session.reasoning.ended", { ordinal: 0, text: "Hmm, ok" }),
      ev("session.text.started", { ordinal: 0 }),
      ev("session.text.delta", { ordinal: 0, delta: "Hel" }),
      ev("session.text.delta", { ordinal: 0, delta: "lo" }),
      ev("session.step.ended", { finish: "stop", cost: 0, tokens: { input: 1, output: 2, reasoning: 0, cache: { read: 0, write: 0 } } }),
    ]);
    expect(msgs).toHaveLength(1);
    const a = msgs[0] as AssistantMessage;
    expect(a.agent).toBe("build");
    expect(a.content).toEqual([
      expect.objectContaining({ type: "reasoning", text: "Hmm, ok" }),
      { type: "text", text: "Hello" },
    ]);
    expect(a.finish).toBe("stop");
    expect(a.time.completed).toBeDefined();
  });

  it("tracks a tool call through its lifecycle", () => {
    const msgs = run([
      ev("session.step.started", { agent: "build", model: { id: "m", providerID: "p" } }),
      ev("session.tool.input.started", { id: "call_1", name: "bash" }),
      ev("session.tool.input.delta", { id: "call_1", delta: '{"command":' }),
      ev("session.tool.called", { id: "call_1", input: { command: "ls" }, executed: true }),
      ev("session.tool.progress", { id: "call_1", metadata: { pct: 50 } }),
      ev("session.tool.success", { id: "call_1", content: [{ type: "text", text: "a.txt" }], executed: true }),
    ]);
    const tool = (msgs[0] as AssistantMessage).content[0];
    expect(tool).toMatchObject({
      type: "tool",
      name: "bash",
      state: { status: "completed", input: { command: "ls" }, content: [{ type: "text", text: "a.txt" }] },
    });
  });

  it("records tool failures and step errors", () => {
    const msgs = run([
      ev("session.tool.input.started", { id: "c", name: "edit" }),
      ev("session.tool.called", { id: "c", input: {}, executed: true }),
      ev("session.tool.failed", { id: "c", error: { type: "x", message: "denied" }, executed: true }),
      ev("session.step.failed", { error: { type: "api", message: "rate limited" } }),
    ]);
    const a = msgs[0] as AssistantMessage;
    expect(a.content[0]).toMatchObject({ state: { status: "error", error: { message: "denied" } } });
    expect(a.error?.message).toBe("rate limited");
  });

  it("only replaces the message that changed", () => {
    const other: Message = { id: "msg_user", type: "user", text: "hi", time: { created: 1 } };
    const before = run([ev("session.text.started", { ordinal: 0 })], [other]);
    const after = applyEvent(before, ev("session.text.delta", { ordinal: 0, delta: "x" }));
    expect(after[0]).toBe(before[0]);
    expect(after[1]).not.toBe(before[1]);
  });

  it("ignores unrelated events without copying", () => {
    const msgs: Message[] = [];
    expect(applyEvent(msgs, ev("session.renamed", { title: "x" }))).toBe(msgs);
  });

  it("adds user messages sent from other clients", () => {
    const msgs = applyEvent([], {
      id: "e",
      type: "session.inbox.enqueued",
      data: { sessionID: sid, inboxID: "msg_u", item: { type: "user", payload: { text: "from tui" } } },
    });
    expect(msgs).toEqual([expect.objectContaining({ id: "msg_u", type: "user", text: "from tui" })]);
    // Not duplicated
    expect(
      applyEvent(msgs, {
        id: "e2",
        type: "session.inbox.enqueued",
        data: { sessionID: sid, inboxID: "msg_u", item: { type: "user", payload: { text: "from tui" } } },
      }),
    ).toBe(msgs);
  });
});

describe("mergeLatest", () => {
  const m = (id: string, created: number): Message => ({ id, type: "user", text: id, time: { created } });
  it("keeps older loaded history and replaces the newest page", () => {
    const existing = [m("a", 1), m("b", 2), m("c", 3)];
    const page = [m("b", 2), { ...m("c", 3), text: "updated" } as Message, m("d", 4)];
    const out = mergeLatest(existing, page);
    expect(out.map((x) => x.id)).toEqual(["a", "b", "c", "d"]);
    expect((out[2] as { text: string }).text).toBe("updated");
  });
});

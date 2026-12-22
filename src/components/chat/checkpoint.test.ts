import { describe, expect, it } from "vitest";
import type { Message } from "@/lib/opencode/types";
import { checkpointFiles } from "./MessageList";

const user = (id: string) => ({ id, type: "user", text: id, time: { created: 0 } }) as unknown as Message;
const edit = (id: string, files: string[]) =>
  ({
    id,
    type: "assistant",
    time: { created: 0 },
    content: files.map((f, i) => ({
      type: "tool",
      id: `${id}-${i}`,
      name: "edit",
      time: { created: 0 },
      state: { status: "completed", input: { filePath: f }, content: [] },
    })),
  }) as unknown as Message;
const read = (id: string) =>
  ({
    id,
    type: "assistant",
    time: { created: 0 },
    content: [{ type: "tool", id, name: "read", time: { created: 0 }, state: { status: "completed", input: { filePath: "x.ts" }, content: [] } }],
  }) as unknown as Message;

describe("checkpointFiles", () => {
  it("lists the files changed from each user message to the end", () => {
    const rows = [user("u1"), edit("a1", ["a.ts"]), user("u2"), read("a2"), user("u3"), edit("a3", ["b.ts", "a.ts"])];
    const out = checkpointFiles(rows);
    expect(out[0]?.sort()).toEqual(["a.ts", "b.ts"]);
    expect(out[2]?.sort()).toEqual(["a.ts", "b.ts"]);
    expect(out[4]?.sort()).toEqual(["a.ts", "b.ts"]);
    expect(out[1]).toBeUndefined();
  });

  it("has no checkpoint when nothing was changed after the message", () => {
    const rows = [user("u1"), edit("a1", ["a.ts"]), user("u2"), read("a2")];
    const out = checkpointFiles(rows);
    expect(out[0]).toEqual(["a.ts"]);
    expect(out[2]).toBeUndefined();
  });
});

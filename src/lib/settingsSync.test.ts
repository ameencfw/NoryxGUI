import { describe, expect, it } from "vitest";
import { localChanges } from "./settingsSync";

describe("settings sync", () => {
  it("finds only what changed here since the last sync", () => {
    const base = { theme: "dark", accent: "violet", prompts: [{ id: "a", name: "Review", text: "x" }] };
    expect(localChanges({ ...base }, base)).toEqual({});
    expect(localChanges({ ...base, accent: "blue" }, base)).toEqual({ accent: "blue" });
    const prompts = [{ id: "a", name: "Review", text: "y" }];
    expect(localChanges({ ...base, prompts }, base)).toEqual({ prompts });
    // A key the last sync didn't have counts as a change.
    expect(localChanges({ ...base, fontSize: "lg" }, base)).toEqual({ fontSize: "lg" });
  });
});

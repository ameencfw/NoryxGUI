import { describe, expect, it, vi } from "vitest";
import { Text } from "@codemirror/state";

vi.mock("../feedback", () => ({ toast: () => {} }));

const { findConflicts, resolvedText } = await import("./conflicts");
const { stashLabel } = await import("./StashSection");

const doc = (s: string) => Text.of(s.split("\n"));

describe("merge conflicts in the editor", () => {
  const text = ["a", "<<<<<<< HEAD", "mine", "=======", "theirs 1", "theirs 2", ">>>>>>> feature", "b"].join("\n");

  it("finds a conflict and its labels", () => {
    const [c, ...rest] = findConflicts(doc(text));
    expect(rest).toEqual([]);
    expect(c).toMatchObject({ start: 2, base: null, middle: 4, end: 7, oursLabel: "HEAD", theirsLabel: "feature" });
  });

  it("keeps one side or both", () => {
    const d = doc(text);
    const c = findConflicts(d)[0];
    expect(resolvedText(d, c, "ours")).toBe("mine");
    expect(resolvedText(d, c, "theirs")).toBe("theirs 1\ntheirs 2");
    expect(resolvedText(d, c, "both")).toBe("mine\ntheirs 1\ntheirs 2");
  });

  it("understands diff3 style with the common base", () => {
    const d = doc(["<<<<<<< HEAD", "mine", "||||||| base", "old", "=======", "theirs", ">>>>>>> x"].join("\n"));
    const c = findConflicts(d)[0];
    expect(c.base).toBe(3);
    expect(resolvedText(d, c, "ours")).toBe("mine");
    expect(resolvedText(d, c, "theirs")).toBe("theirs");
  });

  it("handles empty sides and skips unfinished blocks", () => {
    const d = doc(["<<<<<<< HEAD", "=======", "new", ">>>>>>> x", "<<<<<<< HEAD", "half"].join("\n"));
    const list = findConflicts(d);
    expect(list).toHaveLength(1);
    expect(resolvedText(d, list[0], "ours")).toBe("");
    expect(resolvedText(d, list[0], "both")).toBe("new");
    // A Markdown rule of equals signs isn't a marker on its own.
    expect(findConflicts(doc("Title\n=======\ntext"))).toEqual([]);
  });
});

describe("stash labels", () => {
  it("splits git's stash messages", () => {
    expect(stashLabel("On main: fix login")).toEqual({ branch: "main", text: "fix login" });
    expect(stashLabel("WIP on feature/x: 1a2b3c4 Add page")).toEqual({ branch: "feature/x", text: "Add page" });
    expect(stashLabel("something else")).toEqual({ branch: "", text: "something else" });
  });
});

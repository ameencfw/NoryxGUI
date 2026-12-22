import { describe, expect, it } from "vitest";
import { replaceHits, replacementFor } from "./replace";

const literal = (to: string) => (_h: unknown, found: string) => (found === "foo" ? to : null);

describe("replaceHits", () => {
  it("replaces several hits, also on one line", () => {
    const text = "foo bar foo\nbaz\nfoo";
    const hits = [
      { line: 1, col: 0, len: 3 },
      { line: 1, col: 8, len: 3 },
      { line: 3, col: 0, len: 3 },
    ];
    expect(replaceHits(text, hits, literal("qux"))).toEqual({ text: "qux bar qux\nbaz\nqux", replaced: 3, skipped: 0 });
  });

  it("skips hits whose text changed since the search", () => {
    const r = replaceHits("fob foo", [{ line: 1, col: 0, len: 3 }, { line: 1, col: 4, len: 3 }], literal("x"));
    expect(r).toEqual({ text: "fob x", replaced: 1, skipped: 1 });
  });

  it("skips hits past the end of a line", () => {
    expect(replaceHits("fo", [{ line: 1, col: 0, len: 3 }], literal("x")).skipped).toBe(1);
    expect(replaceHits("foo", [{ line: 5, col: 0, len: 3 }], literal("x")).skipped).toBe(1);
  });
});

describe("replacementFor", () => {
  it("returns the plain text without regex", () => {
    expect(replacementFor("abc", { text: "a(b)c", regex: false, caseSensitive: false }, "$1")).toBe("$1");
  });
  it("fills groups with regex", () => {
    expect(replacementFor("get_name", { text: "get_(\\w+)", regex: true, caseSensitive: true }, "read_$1")).toBe("read_name");
    expect(replacementFor("GET_x", { text: "get_(\\w)", regex: true, caseSensitive: false }, "$1!")).toBe("x!");
  });
});

import { describe, expect, it } from "vitest";
import { fillPrompt, foldersOf, insertMention, mentionQuery, nextPlaceholder } from "./slash";

describe("mentionQuery", () => {
  it("finds an @ token at the caret", () => {
    expect(mentionQuery("@", 1)).toEqual({ start: 0, query: "" });
    expect(mentionQuery("fix @src/ap", 11)).toEqual({ start: 4, query: "src/ap" });
  });
  it("ignores emails and finished tokens", () => {
    expect(mentionQuery("mail me@site.com", 16)).toBeNull();
    expect(mentionQuery("@src/app.ts then", 16)).toBeNull();
    expect(mentionQuery("no mention", 10)).toBeNull();
  });
});

describe("insertMention", () => {
  it("replaces the token and puts the caret after it", () => {
    const tok = mentionQuery("look at @ap please", 11)!;
    expect(insertMention("look at @ap please", tok, "src/app.ts")).toEqual({
      text: "look at @src/app.ts please",
      caret: 20,
    });
  });
});

describe("foldersOf", () => {
  it("lists every parent folder once", () => {
    expect(foldersOf(["a/b/c.ts", "a/d.ts", "e.ts", "a/b/f.ts"])).toEqual(["a", "a/b"]);
  });
});

describe("saved prompts", () => {
  it("fills known placeholders and keeps the rest", () => {
    expect(fillPrompt("Test {{file}} in {{ project }} for {{what}}", { file: "x.ts", project: "app" })).toBe(
      "Test x.ts in app for {{what}}",
    );
  });
  it("finds the next placeholder, wrapping around", () => {
    const text = "a {{one}} b {{two}}";
    expect(nextPlaceholder(text, 0)).toEqual({ start: 2, end: 9 });
    expect(nextPlaceholder(text, 9)).toEqual({ start: 12, end: 19 });
    expect(nextPlaceholder(text, 19)).toEqual({ start: 2, end: 9 });
    expect(nextPlaceholder("none", 0)).toBeNull();
  });
});

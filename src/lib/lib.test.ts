import { describe, expect, it } from "vitest";
import { SseParser } from "./opencode/events";
import { classify } from "./attachments";
import { compareVersions } from "./version";
import { loadLanguage, translate } from "@/i18n";
import { highlight, renderMarkdown } from "./markdown";
import { sanitize, DEFAULT_SETTINGS } from "@/store/settings";

describe("SseParser", () => {
  it("handles events split across chunks", () => {
    const p = new SseParser();
    const out: string[] = [];
    p.push('data: {"type":"a"}\n\ndata: {"ty', (d) => out.push(d));
    p.push('pe":"b"}\n\n', (d) => out.push(d));
    expect(out).toEqual(['{"type":"a"}', '{"type":"b"}']);
  });
  it("supports CRLF and ignores comments", () => {
    const p = new SseParser();
    const out: string[] = [];
    p.push(": ping\r\n\r\nevent: x\r\ndata: 1\r\n\r\n", (d) => out.push(d));
    expect(out).toEqual(["1"]);
  });
});

describe("classify", () => {
  it("accepts supported formats", () => {
    expect(classify("a.png", "image/png")?.kind).toBe("image");
    expect(classify("photo.JPG", "")?.mime).toBe("image/jpeg");
    expect(classify("doc.pdf", "application/pdf")?.kind).toBe("pdf");
    // Browsers report .ts as a video file
    expect(classify("main.ts", "video/mp2t")).toEqual({ kind: "text", mime: "text/plain" });
    expect(classify("README.md", "")?.mime).toBe("text/markdown");
    expect(classify("Dockerfile", "")?.kind).toBe("text");
  });
  it("rejects unsupported formats", () => {
    expect(classify("movie.mp4", "video/mp4")).toBeNull();
    expect(classify("archive.zip", "application/zip")).toBeNull();
    expect(classify("image.bmp", "image/bmp")).toBeNull();
  });
});

describe("compareVersions", () => {
  it("orders versions", () => {
    expect(compareVersions("2.10.0", "2.9.9")).toBe(1);
    expect(compareVersions("2.4.5", "2.4.5")).toBe(0);
    expect(compareVersions("2.5.0-beta.1", "2.5.0")).toBe(-1);
    expect(compareVersions("v3.0.0", "2.99.0")).toBe(1);
  });
});

describe("translate", () => {
  it("interpolates and pluralizes", async () => {
    await Promise.all([loadLanguage("ar"), loadLanguage("ja"), loadLanguage("ru")]);
    expect(translate("en", "chat.thoughtFor", { count: 1 })).toBe("Thought for 1 second");
    expect(translate("en", "chat.thoughtFor", { count: 3 })).toBe("Thought for 3 seconds");
    expect(translate("ar", "providers.modelsAvailable", { count: 2 })).toBe("نموذجان متاحان");
    expect(translate("ja", "common.save")).toBe("保存");
    // Russian has separate forms for 1, 2–4 and 5+.
    expect(translate("ru", "usage.days", { count: 1 })).toBe("1 день");
    expect(translate("ru", "usage.days", { count: 3 })).toBe("3 дня");
    expect(translate("ru", "usage.days", { count: 5 })).toBe("5 дней");
  });
  it("falls back to English, then to the key", () => {
    expect(translate("ja", "nonexistent.key")).toBe("nonexistent.key");
  });
});

describe("renderMarkdown", () => {
  it("sanitizes scripts and event handlers", () => {
    const html = renderMarkdown('<img src=x onerror="alert(1)"><script>alert(2)</script>**hi**');
    expect(html).not.toContain("onerror");
    expect(html).not.toContain("<script");
    expect(html).toContain("<strong>hi</strong>");
  });
  it("renders code blocks with a copy button and highlighting", () => {
    const html = renderMarkdown("```ts\nconst a = 1;\n```", "Copy");
    expect(html).toContain("data-copy-code");
    expect(html).toContain("hljs-keyword");
  });
  it("blocks remote images", () => {
    expect(renderMarkdown("![x](https://evil.example/track.png)")).not.toContain("evil.example");
  });
});

describe("settings sanitize", () => {
  it("drops values with the wrong type and unknown languages", () => {
    const s = sanitize({ language: "xx", theme: "neon", enterToSend: "yes", fontSize: "lg", projects: [{ path: 1 }] });
    expect(s.language).toBe("en");
    expect(s.theme).toBe("system");
    expect(s.enterToSend).toBe(DEFAULT_SETTINGS.enterToSend);
    expect(s.fontSize).toBe("lg");
    expect(s.projects).toEqual([]);
  });
});

import { filterItems, parseCommand, slashQuery } from "./slash";
import { fillTemplate } from "./presence";

describe("slash menu", () => {
  it("opens only while typing the leading /word", () => {
    expect(slashQuery("/", 1)).toBe("");
    expect(slashQuery("/rev", 4)).toBe("rev");
    expect(slashQuery("/review now", 11)).toBeNull();
    expect(slashQuery("hello /x", 8)).toBeNull();
  });
  it("parses known commands with their arguments", () => {
    expect(parseCommand("/review src/app.ts please", ["review"])).toEqual({ name: "review", args: "src/app.ts please" });
    expect(parseCommand("/review", ["review"])).toEqual({ name: "review", args: "" });
    expect(parseCommand("/unknown thing", ["review"])).toBeNull();
    expect(parseCommand("review", ["review"])).toBeNull();
  });
  it("ranks name prefix matches first", () => {
    const items = [{ name: "deploy", description: "ship it" }, { name: "review" }, { name: "pre-review" }];
    expect(filterItems(items, "rev").map((i) => i.name)).toEqual(["review", "pre-review"]);
    expect(filterItems(items, "ship").map((i) => i.name)).toEqual(["deploy"]);
  });
});

describe("presence templates", () => {
  it("fills placeholders", () => {
    expect(fillTemplate("Coding with {model}", { model: "GPT-5" })).toBe("Coding with GPT-5");
  });
  it("drops empty values and dangling separators", () => {
    expect(fillTemplate("{status} · {project}", { status: "Idle" })).toBe("Idle");
    expect(fillTemplate("{project} · {status}", { status: "Idle" })).toBe("Idle");
    expect(fillTemplate("{model} | {agent} | {project}", { model: "M", project: "P" })).toBe("M | P");
  });
  it("leaves unknown placeholders as typed", () => {
    expect(fillTemplate("Hi {friend}", {})).toBe("Hi {friend}");
  });
});

import { modelGlyph } from "@/components/ModelIcon";
import { RiOpenaiFill } from "react-icons/ri";
import { SiAnthropic, SiDeepseek, SiGooglegemini, SiOpencode, SiXiaomi } from "react-icons/si";

describe("model icons", () => {
  it("matches models to their brand", () => {
    expect(modelGlyph({ id: "claude-sonnet-5-5", providerID: "anthropic" })).toBe(SiAnthropic);
    expect(modelGlyph({ id: "gpt-5", providerID: "openrouter" })).toBe(RiOpenaiFill);
    expect(modelGlyph({ id: "o3", providerID: "openai" })).toBe(RiOpenaiFill);
    expect(modelGlyph({ id: "deepseek-v4.1-flash-free", providerID: "opencode" })).toBe(SiDeepseek);
    expect(modelGlyph({ id: "gemini-3-pro", providerID: "google" })).toBe(SiGooglegemini);
    expect(modelGlyph({ id: "mimo-v2.6-flash-free", providerID: "opencode" })).toBe(SiXiaomi);
  });
  it("falls back to the provider, then a generic icon", () => {
    expect(modelGlyph({ id: "big-pickle", providerID: "opencode" })).toBe(SiOpencode);
    expect(modelGlyph({ id: "solo-model", providerID: "someone" })).not.toBe(SiOpencode);
    // "pro" and "nemo" must not be mistaken for OpenAI's o-series
    expect(modelGlyph({ id: "foo-pro", providerID: "x-ai-lab" })).not.toBe(RiOpenaiFill);
  });
});

describe("code colors like VS Code", () => {
  it("marks control-flow keywords apart from the others", () => {
    const html = highlight(['import { a } from "b";', "if (x) return 1;", "const y = 2;"].join("\n"), "ts");
    for (const w of ["import", "from", "if", "return"]) expect(html).toContain(`<span class="hljs-keyword hljs-control">${w}</span>`);
    expect(html).toContain('<span class="hljs-keyword">const</span>');
  });
});

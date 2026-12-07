import { describe, expect, it } from "vitest";
import { SseParser } from "./opencode/events";
import { classify } from "./attachments";
import { compareVersions } from "./version";
import { translate } from "@/i18n";
import { renderMarkdown } from "./markdown";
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
  it("interpolates and pluralizes", () => {
    expect(translate("en", "chat.thoughtFor", { count: 1 })).toBe("Thought for 1 second");
    expect(translate("en", "chat.thoughtFor", { count: 3 })).toBe("Thought for 3 seconds");
    expect(translate("ar", "providers.modelsAvailable", { count: 2 })).toBe("نموذجان متاحان");
    expect(translate("ja", "common.save")).toBe("保存");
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

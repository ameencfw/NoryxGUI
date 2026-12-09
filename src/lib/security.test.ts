import { describe, expect, it } from "vitest";
import { hasSecrets, redactSecrets } from "./secrets";
import { checkLink } from "./links";
import { isLowEndDevice, liteActive } from "./lite";
import { isHostName, sanitize } from "@/store/settings";
import { renderMarkdown } from "./markdown";
import { conversationMarkdown, redactMessages } from "./exportChat";
import type { Message } from "./opencode/types";

// Fake secrets are split in two so the source never contains a whole token. Otherwise
// GitHub push protection and other secret scanners reject the file.
const fake = (a: string, b: string) => a + b;

describe("secret hiding", () => {
  const cases: [string, string][] = [
    [fake("sk-ant-", "api03-AAAAAAAAAAAAAAAAAAAAAAAAAAAA"), "AAAAAAAAAAAA"],
    [fake("sk-", "proj-abcdefghijklmnopqrstuvwxyz012345"), "abcdefghijklmnop"],
    [fake("gh", "p_0123456789abcdefghijklmnopqrstuvwxyz"), "0123456789abcdef"],
    [fake("github_", "pat_11AAAAAAA0123456789abcdefghij"), "0123456789abcdef"],
    [fake("AK", "IAIOSFODNN7EXAMPLE1234"), "IOSFODNN7EXAMPLE"],
    [fake("AI", "zaSyA-1234567890abcdefghijklmnopqrstu"), "1234567890abcdef"],
    [fake("xo", "xb-1234567890-abcdefghijklmn"), "abcdefghijklmn"],
    ["Authorization: Bearer abc.def.ghijklmnopqrstuvwxyz", "ghijklmnopqrstuvwxyz"],
    ["eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0In0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U", "dozjgNryP4J3jVmN"],
    ["postgres://admin:hunter2secret@db.example.com/app", "hunter2secret"],
    ['{"apiKey": "zzzzzzzzzzzz1234"}', "zzzzzzzzzzzz1234"],
    ["PASSWORD=correct-horse-battery", "correct-horse-battery"],
    ["-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEA\n-----END RSA PRIVATE KEY-----", "MIIEowIBAAKCAQEA"],
  ];

  it.each(cases)("hides %s", (input, secret) => {
    const out = redactSecrets(input);
    expect(out).not.toContain(secret);
    expect(out).toContain("••••••");
    expect(hasSecrets(input)).toBe(true);
  });

  it("leaves normal text alone", () => {
    for (const s of ["Fix the bug in sk-learn import", "The token count is 1234", "password reset flow", "see https://github.com/a/b"]) {
      expect(redactSecrets(s)).toBe(s);
    }
  });

  it("hides secrets everywhere in an export, including tool input", () => {
    const messages: Message[] = [
      { id: "1", type: "user", text: fake("my key is sk-ant-", "api03-SECRETSECRETSECRETSECRET"), time: { created: 1 } },
      {
        id: "2",
        type: "assistant",
        agent: "build",
        model: { id: "m", providerID: "p" },
        time: { created: 2 },
        content: [
          {
            type: "tool",
            id: "t",
            name: "bash",
            time: { created: 2 },
            state: { status: "completed", input: { command: fake("export TOKEN=gh", "p_SECRETSECRETSECRETSECRETSECRET") }, content: [{ type: "text", text: "ok" }] },
          },
        ],
      },
    ];
    const json = JSON.stringify(redactMessages(messages));
    expect(json).not.toContain("SECRETSECRET");
    const md = conversationMarkdown({
      session: { title: "t", cost: 0, tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } }, time: { created: 0, updated: 0 } },
      messages,
      options: { reasoning: true, tools: true, redact: true },
      labels: {
        you: "You", assistant: "AI", thinking: "T", tool: "Tool", input: "In", output: "Out", error: "E",
        attachments: "A", exported: "X", modelSwitched: (n) => n, compacted: "C", stopped: "S",
      },
      date: String,
      cost: String,
      appName: "N",
    });
    expect(md).not.toContain("SECRETSECRET");
  });
});

describe("link safety", () => {
  it("flags link text that names a different site", () => {
    expect(checkLink("https://evil.example/login", "github.com").mismatch).toBe(true);
    expect(checkLink("https://evil.example/login", "https://github.com/settings").mismatch).toBe(true);
    expect(checkLink("https://docs.github.com/x", "github.com").mismatch).toBe(false);
    expect(checkLink("https://www.github.com/x", "github.com").mismatch).toBe(false);
    expect(checkLink("https://github.com/x", "the docs").mismatch).toBe(false);
  });

  it("flags look-alike and unencrypted addresses", () => {
    expect(checkLink("https://xn--githb-9ra.com/").lookalike).toBe(true);
    expect(checkLink("http://example.com").insecure).toBe(true);
    expect(checkLink("http://127.0.0.1:3000").insecure).toBe(false);
  });

  it("refuses anything that isn't http(s)", () => {
    for (const href of ["javascript:alert(1)", "file:///C:/Windows", "data:text/html,x", "not a url"]) {
      expect(checkLink(href).host).toBeNull();
    }
  });

  it("only stores clean host names as trusted sites", () => {
    expect(isHostName("github.com")).toBe(true);
    expect(isHostName("https://github.com")).toBe(false);
    expect(isHostName("localhost")).toBe(false);
    expect(sanitize({ trustedHosts: ["GitHub.com", "bad host", "github.com", 5] }).trustedHosts).toEqual(["github.com"]);
  });
});

describe("rendering untrusted Markdown", () => {
  it("drops scripts, event handlers, remote images and dangerous links", () => {
    const html = renderMarkdown(
      [
        "<script>alert(1)</script>",
        '<img src="https://tracker.example/p.gif" onerror="alert(1)">',
        "[click](javascript:alert(1))",
        '<iframe src="https://evil.example"></iframe>',
        '<a href="https://ok.example" onclick="alert(1)">ok</a>',
        '<form action="https://evil.example"><input name="pw"></form>',
      ].join("\n\n"),
    );
    expect(html).not.toMatch(/<script|onerror|onclick|javascript:|<iframe|<form|<input|tracker\.example/i);
  });
});

describe("lite mode", () => {
  it("turns on for weak hardware only in auto", () => {
    expect(isLowEndDevice({ hardwareConcurrency: 2, deviceMemory: 8 })).toBe(true);
    expect(isLowEndDevice({ hardwareConcurrency: 8, deviceMemory: 4 })).toBe(true);
    expect(isLowEndDevice({ hardwareConcurrency: 8, deviceMemory: 8 })).toBe(false);
    expect(liteActive("auto", true)).toBe(true);
    expect(liteActive("auto", false)).toBe(false);
    expect(liteActive("on", false)).toBe(true);
    expect(liteActive("off", true)).toBe(false);
    expect(sanitize({ liteMode: "turbo" }).liteMode).toBe("auto");
  });
});

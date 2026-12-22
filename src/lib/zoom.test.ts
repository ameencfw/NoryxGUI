import { describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/webview", () => ({ getCurrentWebview: vi.fn() }));
const { zoomFactor, zoomKey } = await import("./zoom");

const k = (key: string, extra: Partial<KeyboardEvent> = {}) => ({ key, code: "", ctrlKey: true, metaKey: false, altKey: false, ...extra });

describe("zoom", () => {
  it("steps by 20% like VS Code", () => {
    expect(zoomFactor(0)).toBe(1);
    expect(zoomFactor(1)).toBe(1.2);
    expect(zoomFactor(-1)).toBe(0.833);
  });

  it("reads Ctrl+=, Ctrl++, Ctrl+-, Ctrl+0 and the number pad", () => {
    expect(zoomKey(k("="))).toBe("in");
    expect(zoomKey(k("+"))).toBe("in");
    expect(zoomKey(k("-"))).toBe("out");
    expect(zoomKey(k("0"))).toBe("reset");
    expect(zoomKey(k("x", { code: "NumpadAdd" }))).toBe("in");
    expect(zoomKey(k("=", { ctrlKey: false }))).toBeNull();
    expect(zoomKey(k("-", { altKey: true }))).toBeNull();
  });
});

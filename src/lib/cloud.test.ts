// @vitest-environment node
import { describe, expect, it } from "vitest";
import { fromBase64, isLocked, lock, pack, sha256Hex, toBase64, unlock, unpack, type BackupContents } from "./cloud";

const contents: BackupContents = {
  format: "noryxgui-cloud-backup",
  version: 1,
  app: "0.5.1",
  created: "2026-12-16T00:00:00.000Z",
  settings: { theme: "dark", prompts: [{ id: "p1", name: "Review", text: "Review {{file}}" }] },
  skills: [{ path: "my-skill/SKILL.md", data: toBase64(new TextEncoder().encode("# Skill")) }],
};

describe("cloud backup packing", () => {
  it("round-trips without a password", async () => {
    const bytes = await pack(contents, "");
    expect(isLocked(bytes)).toBe(false);
    expect(await unpack(bytes, "")).toEqual(contents);
  });

  it("round-trips with a password and refuses a wrong one", async () => {
    const bytes = await pack(contents, "correct horse");
    expect(isLocked(bytes)).toBe(true);
    expect(await unpack(bytes, "correct horse")).toEqual(contents);
    await expect(unpack(bytes, "wrong")).rejects.toThrow("wrong-password");
  }, 20_000);

  it("detects tampering", async () => {
    const locked = await lock(new Uint8Array([1, 2, 3]), "pw");
    locked[locked.length - 1] ^= 1;
    await expect(unlock(locked, "pw")).rejects.toThrow("wrong-password");
  }, 20_000);

  it("base64 and sha256 helpers", async () => {
    const b = new Uint8Array(70_000).map((_, i) => i % 251);
    expect(fromBase64(toBase64(b))).toEqual(b);
    expect(await sha256Hex(new TextEncoder().encode("abc"))).toBe("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  });
});

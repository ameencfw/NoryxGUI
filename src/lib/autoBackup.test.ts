import { describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

const { nextDue } = await import("./autoBackup");
const { bucketEdges } = await import("@/components/settings/ModelTrend");

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

describe("automatic Drive backups", () => {
  const now = Date.UTC(2026, 11, 18, 12);

  it("is never due when off", () => {
    expect(nextDue("off", null, null, now)).toBeNull();
  });

  it("is due at once the first time", () => {
    expect(nextDue("daily", null, null, now)).toBe(now);
  });

  it("waits about a day or a week after the last one", () => {
    expect(nextDue("daily", now, null, now)).toBe(now + DAY - HOUR);
    expect(nextDue("weekly", now, null, now)).toBe(now + 7 * DAY - HOUR);
  });

  it("waits an hour after a failure before trying again", () => {
    const last = now - 3 * DAY;
    expect(nextDue("daily", last, now, now)).toBe(now + HOUR);
  });
});

describe("usage chart buckets", () => {
  const now = new Date(2026, 11, 18, 15, 30);

  it("has one bucket per day, ending now", () => {
    const b = bucketEdges("7", now);
    expect(b).toHaveLength(7);
    expect(b[6].to).toBe(now.getTime());
    expect(new Date(b[6].from).getDate()).toBe(18);
    expect(new Date(b[0].from).getDate()).toBe(12);
    for (let i = 1; i < b.length; i++) expect(b[i].from).toBe(b[i - 1].to);
  });

  it("uses 26 weeks for all time", () => {
    const b = bucketEdges("all", now);
    expect(b).toHaveLength(26);
    expect(new Date(b[25].from).getDate()).toBe(12);
    for (let i = 1; i < b.length; i++) expect(b[i].from).toBe(b[i - 1].to);
  });
});

import { describe, expect, it } from "vitest";
import { NEW_FEATURES, NEW_FOR_MS, isNew, sinceFor } from "./newFeatures";

const DAY = 24 * 60 * 60 * 1000;

describe("new badges", () => {
  it("show for 7 days after the update", () => {
    const since = { version: "0.5.0", at: 1_000 };
    expect(isNew("ide", since, 1_000 + 6 * DAY)).toBe(true);
    expect(isNew("ide", since, 1_000 + NEW_FOR_MS)).toBe(false);
  });

  it("stay for a fix release, stop at the next feature release", () => {
    expect(isNew("ide", { version: "0.5.1", at: 1_000 }, 2_000)).toBe(true);
    expect(isNew("ide", { version: "0.6.0", at: 1_000 }, 2_000)).toBe(false);
  });

  it("keep the first launch date through fix releases, and restart it for a new one", () => {
    expect(sinceFor("0.5.0", 5_000, { version: "0.5.0", at: 1_000 })).toEqual({ version: "0.5.0", at: 1_000 });
    expect(sinceFor("0.5.1", 5_000, { version: "0.5.0", at: 1_000 })).toEqual({ version: "0.5.1", at: 1_000 });
    expect(sinceFor("0.6.0", 5_000, { version: "0.5.1", at: 1_000 })).toEqual({ version: "0.6.0", at: 5_000 });
    expect(sinceFor("0.5.0", 5_000, null)).toEqual({ version: "0.5.0", at: 5_000 });
    expect(sinceFor("0.5.0", 5_000, { version: "0.5.0", at: 9_000 })).toEqual({ version: "0.5.0", at: 5_000 });
  });

  it("all point at a real version", () => {
    for (const v of Object.values(NEW_FEATURES)) expect(v).toMatch(/^\d+\.\d+\.\d+$/);
  });
});

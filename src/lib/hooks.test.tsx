import { describe, expect, it } from "vitest";
import { act, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { useT } from "@/i18n";
import { cached } from "@/components/settings/ExtensionsShared";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("useT", () => {
  // An effect that depends on `t` and updates state must run once, not loop. A new `t`
  // on every render made the skill and plugin searches repeat until they were rate limited.
  it("returns the same function between renders, so effects don't loop", async () => {
    let runs = 0;
    function Probe() {
      const t = useT();
      const [, setN] = useState(0);
      useEffect(() => {
        runs++;
        setN((n) => n + 1);
      }, [t]);
      return null;
    }
    const el = document.createElement("div");
    const root = createRoot(el);
    await act(async () => root.render(<Probe />));
    await act(async () => new Promise((r) => setTimeout(r, 30)));
    expect(runs).toBe(1);
    await act(async () => root.unmount());
  });
});

describe("cached", () => {
  it("reuses results and retries after a failure", async () => {
    let calls = 0;
    let fail = true;
    const get = cached(async (k) => {
      calls++;
      if (fail) throw new Error("limited");
      return k.toUpperCase();
    });
    await expect(get("a")).rejects.toThrow();
    fail = false;
    expect(await get("a")).toBe("A");
    expect(await get("a")).toBe("A");
    expect(calls).toBe(2);
  });
});

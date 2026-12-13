// "Run" section at the bottom of the Explorer: the project's package.json scripts and, for
// Rust projects, cargo commands. Clicking one runs it in a new terminal.

import { useEffect, useState } from "react";
import { useT } from "@/i18n";
import { useEditor } from "@/store/editor";
import { useTerminal } from "@/store/terminal";
import { ws } from "@/lib/workspace";
import { cx } from "../ui";
import { ChevronRight } from "../icons";

interface Script {
  name: string;
  command: string;
  /** What the script does (the package.json line), shown on hover. */
  detail: string;
}

const OPEN_KEY = "noryx-ide-run-open";

/** npm, pnpm, yarn or bun, from the lock file in the project. */
export function packageManager(files: string[]): string {
  if (files.includes("pnpm-lock.yaml")) return "pnpm";
  if (files.includes("yarn.lock")) return "yarn";
  if (files.includes("bun.lockb") || files.includes("bun.lock")) return "bun";
  return "npm";
}

/** Scripts from package.json text (empty when it can't be read). */
export function npmScripts(text: string, pm: string): Script[] {
  try {
    const scripts = (JSON.parse(text) as { scripts?: Record<string, unknown> }).scripts ?? {};
    return Object.entries(scripts)
      .filter(([, v]) => typeof v === "string")
      .map(([name, v]) => ({ name, command: `${pm} run ${name}`, detail: String(v) }));
  } catch {
    return [];
  }
}

const CARGO: Script[] = ["run", "build", "test", "check"].map((c) => ({ name: `cargo ${c}`, command: `cargo ${c}`, detail: `cargo ${c}` }));

export default function RunScripts() {
  const t = useT();
  const root = useEditor((s) => s.root);
  const top = useEditor((s) => s.tree[""]);
  const [scripts, setScripts] = useState<Script[]>([]);
  const [open, setOpen] = useState(() => {
    try {
      return localStorage.getItem(OPEN_KEY) !== "0";
    } catch {
      return true;
    }
  });

  // Re-read when the project's top folder changes (package.json saved, Cargo.toml added).
  useEffect(() => {
    let live = true;
    const names = (top ?? []).map((e) => e.name);
    const list: Script[] = [];
    (async () => {
      if (names.includes("package.json")) {
        const f = await ws.read(root, "package.json").catch(() => null);
        if (f?.kind === "text") list.push(...npmScripts(f.text ?? "", packageManager(names)));
      }
      if (names.includes("Cargo.toml")) list.push(...CARGO);
      if (live) setScripts(list);
    })();
    return () => {
      live = false;
    };
  }, [root, top]);

  if (!scripts.length) return null;
  const toggle = () => {
    setOpen((v) => {
      try {
        localStorage.setItem(OPEN_KEY, v ? "0" : "1");
      } catch {
        // Not saved; it opens next time.
      }
      return !v;
    });
  };

  return (
    <div className={cx("ide-run shrink-0 border-t border-border", open && "max-h-[40%]", "flex flex-col")}>
      <button
        type="button"
        aria-expanded={open}
        onClick={toggle}
        className="flex h-[22px] shrink-0 items-center gap-1 ps-1 text-[11px] font-semibold tracking-wide uppercase"
      >
        <ChevronRight className={cx("size-4 shrink-0 rtl:-scale-x-100", open && "rotate-90 rtl:rotate-90")} />
        {t("run.title")}
      </button>
      {open && (
        <div className="min-h-0 overflow-y-auto pb-1" role="list">
          {scripts.map((s) => (
            <button
              key={s.name}
              type="button"
              role="listitem"
              title={`${t("run.run")}: ${s.command}\n${s.detail}`}
              onClick={() => void useTerminal.getState().add("", { name: s.name, command: s.command })}
              className="ide-row group flex h-[22px] w-full items-center gap-1.5 ps-6 pe-2 text-start text-[13px]"
            >
              <span className="ide-run-play shrink-0 text-[10px]" aria-hidden>
                {"▶"}
              </span>
              <span className="truncate">{s.name}</span>
              <span className="min-w-0 flex-1 truncate text-[12px] text-faint">{s.detail}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

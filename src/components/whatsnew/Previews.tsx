// Small drawn previews for the "What's new" tour. They're plain markup (no screenshots),
// so they follow the theme and the language, and weigh almost nothing. Decorative only:
// the text next to them says the same thing for screen readers.

import { createContext, useContext, useState, type ReactNode } from "react";
import { useAccount } from "@/lib/cloud";
import { useT as useAppT, type TFunction } from "@/i18n";
import type { NotePreview } from "@/lib/releaseNotes";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Check,
  ChevronRight,
  CloudIcon,
  Code,
  Columns,
  Cost,
  Copy,
  ExternalLink,
  FilePen,
  Flag,
  Folder,
  GitBranch,
  Layers,
  ListChecks,
  Magic,
  MonitorIcon,
  RefreshCw,
  RotateCcw,
  Search,
  Server,
  Share,
  ShieldCheck,
  X,
} from "@/components/icons";
import { cx } from "../ui";

/** The language the tour is being read in (it can differ from the app's). */
export const NotesT = createContext<TFunction | null>(null);

function useT(): TFunction {
  const app = useAppT();
  return useContext(NotesT) ?? app;
}

// ── Tiny highlighter for the code samples ──────────────────────────────────

const TOKEN =
  /(\/\/.*$)|("[^"]*"|'[^']*'|`[^`]*`)|\b(import|from|export|function|const|let|return|async|await|if|try|catch|throw|new)\b|\b(\d+)\b|([A-Za-z_]\w*)(?=\()|(<\/?[A-Za-z]+)/g;

function highlight(line: string): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  for (const m of line.matchAll(TOKEN)) {
    if (m.index > last) out.push(line.slice(last, m.index));
    const cls = m[1]
      ? "wn-cm"
      : m[2]
        ? "wn-str"
        : m[3]
          ? "wn-kw"
          : m[4]
            ? "wn-num"
            : m[5]
              ? "wn-fn"
              : "wn-tag";
    out.push(
      <span key={m.index} className={cls}>
        {m[0]}
      </span>,
    );
    last = m.index + m[0].length;
  }
  if (last < line.length) out.push(line.slice(last));
  return out;
}

function Code_({
  lines,
  start = 1,
  marks = {},
}: {
  lines: string[];
  start?: number;
  marks?: Record<number, "add" | "del" | "sel">;
}) {
  return (
    <div className="wn-stagger font-mono text-[11.5px] leading-[1.7]">
      {lines.map((l, i) => {
        const mark = marks[i];
        return (
          <div key={i} className={cx("flex", mark && `wn-line-${mark}`)}>
            <span className="w-8 shrink-0 pe-3 text-end text-faint/70 select-none">
              {start + i}
            </span>
            <span className="w-3 shrink-0 text-center select-none">
              {mark === "add" ? "+" : mark === "del" ? "-" : ""}
            </span>
            <span className="min-w-0 truncate whitespace-pre">
              {highlight(l)}
            </span>
          </div>
        );
      })}
    </div>
  );
}

// ── Shared pieces ──────────────────────────────────────────────────────────

function Window({
  title,
  children,
  className,
}: {
  title: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cx(
        "wn-window flex h-full flex-col overflow-hidden rounded-xl border border-border bg-panel",
        className,
      )}
    >
      <div className="flex h-8 shrink-0 items-center gap-2 border-b border-border px-3 font-mono text-[11px] text-faint">
        {title}
      </div>
      <div className="min-h-0 flex-1">{children}</div>
    </div>
  );
}

function Pill({
  children,
  tone = "plain",
}: {
  children: ReactNode;
  tone?: "plain" | "accent" | "danger" | "ghost";
}) {
  return (
    <span
      className={cx(
        "inline-flex h-6 items-center rounded-md px-2.5 text-[11px] font-medium whitespace-nowrap",
        tone === "accent" && "bg-accent text-accent-fg",
        tone === "danger" && "text-danger",
        tone === "plain" && "border border-border bg-subtle",
        tone === "ghost" && "text-muted",
      )}
    >
      {children}
    </span>
  );
}

function Git({ s }: { s: "M" | "U" | "A" }) {
  return (
    <span
      className={cx(
        "ms-auto w-3 text-center font-mono text-[10.5px] font-semibold",
        `wn-git-${s}`,
      )}
    >
      {s}
    </span>
  );
}

const APP_CODE = [
  'import { useState } from "react";',
  "",
  "export function Counter() {",
  "  const [count, setCount] = useState(0);",
  "  return (",
  "    <button onClick={() => setCount(count + 1)}>",
  "      Clicked {count} times",
  "    </button>",
  "  );",
  "}",
];

// ── Previews ───────────────────────────────────────────────────────────────

function IdePreview() {
  const tree: [string, number, ("M" | "U")?, boolean?][] = [
    ["src", 0],
    ["components", 1],
    ["Counter.tsx", 2, "M", true],
    ["main.tsx", 1],
    ["styles.css", 1, "U"],
    ["package.json", 0],
    ["README.md", 0],
  ];
  return (
    <Window title="my-app">
      <div className="flex h-full">
        <div className="wn-stagger flex w-9 shrink-0 flex-col items-center gap-3 border-e border-border pt-3 text-faint [&>svg]:size-4">
          <Copy className="text-fg" />
          <Search />
          <GitBranch />
          <Server />
        </div>
        <div className="wn-stagger w-40 shrink-0 border-e border-border py-2 text-[11.5px]">
          {tree.map(([name, depth, git, sel]) => (
            <div
              key={name}
              className={cx(
                "flex items-center gap-1.5 py-[3px] pe-2",
                sel && "bg-accent-soft",
              )}
              style={{ paddingInlineStart: 10 + depth * 12 }}
            >
              {name === "src" || name === "components" ? (
                <Folder className="size-3.5 text-faint" />
              ) : (
                <span className="size-3.5" />
              )}
              <span className={cx("truncate", git && `wn-git-${git}`)}>
                {name}
              </span>
              {git && <Git s={git} />}
            </div>
          ))}
        </div>
        <div className="flex min-w-0 flex-1 flex-col">
          <div className="flex h-8 shrink-0 border-b border-border text-[11px]">
            <span className="flex items-center gap-1.5 border-e border-border bg-bg px-3 wn-git-M">
              Counter.tsx
            </span>
            <span className="flex items-center px-3 text-faint">main.tsx</span>
          </div>
          <div className="min-h-0 flex-1 overflow-hidden bg-bg py-2">
            <Code_ lines={APP_CODE} />
          </div>
        </div>
      </div>
    </Window>
  );
}

function InlinePreview() {
  const t = useT();
  return (
    <Window title="Counter.tsx">
      <div className="relative h-full overflow-hidden bg-bg py-2">
        <Code_ lines={APP_CODE.slice(2, 4)} start={3} />
        <div className="mx-11 my-1.5 rounded-lg border border-accent bg-panel p-2 shadow-lg">
          <div className="flex items-center gap-2 text-[12px]">
            <Magic className="size-3.5 shrink-0 text-accent" />
            <span className="wn-type truncate">
              Reset the counter after 10 clicks
            </span>
            <span className="wn-caret" />
          </div>
        </div>
        <Code_
          lines={[
            "  const click = () => setCount(count === 9 ? 0 : count + 1);",
            "  return (",
            "    <button onClick={click}>",
          ]}
          start={5}
          marks={{ 0: "add", 2: "add" }}
        />
        <div className="wn-stagger wn-late ms-11 mt-2 flex gap-1.5">
          <Pill tone="accent">{t("ide.keepChunk")}</Pill>
          <Pill>{t("ide.undoChunk")}</Pill>
        </div>
      </div>
    </Window>
  );
}

function ReviewPreview() {
  const t = useT();
  return (
    <Window
      title={
        <>
          <span>src/api.ts</span>
          <span className="wn-add-text">+3</span>
          <span className="wn-del-text">-1</span>
        </>
      }
    >
      <div className="flex h-full flex-col bg-bg">
        <div className="min-h-0 flex-1 overflow-hidden py-2">
          <Code_
            start={12}
            lines={[
              "export async function load(id: string) {",
              "  const res = await fetch(`/api/items/${id}`);",
              "  return res.json();",
              "  if (!res.ok) throw new Error(`Load failed: ${res.status}`);",
              "  const data = await res.json();",
              "  return data;",
              "}",
            ]}
            marks={{ 2: "del", 3: "add", 4: "add", 5: "add" }}
          />
        </div>
        <div className="wn-stagger wn-late flex items-center gap-1.5 border-t border-border bg-panel px-3 py-2">
          <span className="me-auto truncate text-[11.5px] text-muted">
            {t("pending.title")}
          </span>
          <Pill tone="danger">{t("pending.reject")}</Pill>
          <Pill>{t("pending.always")}</Pill>
          <Pill tone="accent">{t("pending.allow")}</Pill>
        </div>
      </div>
    </Window>
  );
}

function GitPreview() {
  const t = useT();
  const files: [string, string, "M" | "U" | "A"][] = [
    ["Counter.tsx", "src/components", "M"],
    ["api.ts", "src", "M"],
    ["remote.rs", "src-tauri/src", "U"],
    ["CHANGELOG.md", "", "M"],
  ];
  return (
    <Window title={t("scm.title")}>
      <div className="flex h-full">
        <div className="wn-stagger flex w-64 shrink-0 flex-col gap-2 border-e border-border p-3">
          <div className="rounded-md border border-border bg-bg px-2.5 py-2 text-[11.5px] leading-snug">
            Add remote projects over SSH
            <div className="mt-1 flex items-center gap-1 text-[10.5px] text-accent">
              <Magic className="size-3" />
              AI
            </div>
          </div>
          <Pill tone="accent">{t("scm.commit")}</Pill>
          <div className="mt-1 text-[10.5px] font-medium tracking-wide text-faint uppercase">
            {t("scm.changes")}{" "}
            <span className="tabular-nums">{files.length}</span>
          </div>
          {files.map(([name, dir, s]) => (
            <div key={name} className="flex items-center gap-1.5 text-[11.5px]">
              <span className={`wn-git-${s} truncate`}>{name}</span>
              <span className="truncate text-[10.5px] text-faint">{dir}</span>
              <Git s={s} />
            </div>
          ))}
        </div>
        <div className="grid min-w-0 flex-1 grid-cols-2 bg-bg py-2">
          <div className="min-w-0 border-e border-border">
            <Code_
              lines={[
                "return (",
                "  <button onClick={inc}>",
                "    Clicked",
                "  </button>",
              ]}
              start={5}
              marks={{ 1: "del" }}
            />
          </div>
          <div className="min-w-0">
            <Code_
              lines={[
                "return (",
                "  <button onClick={click}>",
                "    Clicked",
                "  </button>",
              ]}
              start={5}
              marks={{ 1: "add" }}
            />
          </div>
        </div>
      </div>
    </Window>
  );
}

function RunPreview() {
  const t = useT();
  return (
    <Window title={t("terminal.title")}>
      <div className="flex h-full">
        <div className="wn-stagger w-36 shrink-0 border-e border-border p-2 text-[11.5px]">
          {["dev", "build", "test", "lint"].map((s, i) => (
            <div
              key={s}
              className={cx(
                "flex items-center gap-1.5 rounded px-2 py-1",
                i === 0 && "bg-accent-soft",
              )}
            >
              <ChevronRight className="size-3 text-success" />
              {s}
            </div>
          ))}
        </div>
        <div className="wn-stagger wn-slow min-w-0 flex-1 bg-bg p-3 font-mono text-[11.5px] leading-[1.7]">
          <div>
            <span className="text-success">$</span> npm run dev
          </div>
          <div className="text-muted"> VITE v7.1.4 ready in 412 ms</div>
          <div className="text-muted">
            {"  ➜  Local:   "}
            <span className="wn-fn">http://localhost:5173/</span>
          </div>
          <div className="wn-line-sel mt-1 -mx-1 truncate px-1 text-danger">
            src/api.ts:15:9 - error TS2339: Property 'items' does not exist
          </div>
          <div className="mt-2 inline-flex items-center gap-1.5 rounded-md border border-accent/50 bg-panel px-2 py-1 font-sans text-[11px]">
            <kbd className="font-mono text-accent">Ctrl+L</kbd>
            <span className="text-muted">{"→"}</span>
            <Magic className="size-3 text-accent" />
          </div>
        </div>
      </div>
    </Window>
  );
}

function RemotePreview() {
  return (
    <Window title="ssh://deploy@203.0.113.10/var/www/shop">
      <div className="flex h-full flex-col">
        <div className="flex min-h-0 flex-1">
          <div className="wn-stagger w-44 shrink-0 border-e border-border py-2 text-[11.5px]">
            {[
              ["shop", 0, true],
              ["public", 1, true],
              ["server.js", 1],
              ["package.json", 1],
              [".env.example", 1],
            ].map(([name, depth, dir]) => (
              <div
                key={String(name)}
                className="flex items-center gap-1.5 py-[3px]"
                style={{ paddingInlineStart: 10 + Number(depth) * 12 }}
              >
                {dir ? (
                  <Folder className="size-3.5 text-faint" />
                ) : (
                  <span className="size-3.5" />
                )}
                <span
                  className={cx("truncate", name === "server.js" && "text-fg")}
                >
                  {name}
                </span>
              </div>
            ))}
          </div>
          <div className="wn-stagger wn-slow min-w-0 flex-1 bg-bg p-3 font-mono text-[11.5px] leading-[1.7]">
            <div>
              <span className="text-success">deploy@shop</span>:
              <span className="wn-fn">~/shop</span>$ pm2 restart shop
            </div>
            <div className="text-muted">
              [PM2] Applying action restartProcessId on app [shop]
            </div>
            <div className="text-muted">
              [PM2] [shop](0) <span className="text-success">✓</span>
            </div>
          </div>
        </div>
        <div className="flex h-6 shrink-0 items-center border-t border-border bg-panel text-[10.5px]">
          <span className="wn-remote-badge flex h-full items-center gap-1 px-2">
            <Server className="size-3" />
            SSH: shop
          </span>
          <span className="px-2 text-faint">main</span>
        </div>
      </div>
    </Window>
  );
}

function PalettePreview() {
  const t = useT();
  const rows: [string, string, string][] = [
    [t("palette.groupRun"), "dev", ""],
    [t("palette.groupRun"), "build", ""],
    [t("palette.groupView"), t("terminal.title"), "Ctrl+`"],
    [t("palette.groupAi"), "Ctrl+K", "Ctrl+K"],
    [t("palette.groupFile"), t("palette.saveAll"), "Ctrl+Alt+S"],
  ];
  return (
    <div className="flex h-full items-start justify-center rounded-xl border border-border bg-bg/60 pt-6">
      <div className="wn-pop wn-stagger w-[78%] overflow-hidden rounded-lg border border-border-strong bg-panel shadow-xl">
        <div className="flex items-center gap-2 border-b border-border px-3 py-2 text-[12.5px]">
          <ChevronRight className="size-3.5 text-accent" />
          <span>run</span>
          <span className="wn-caret" />
          <span className="ms-auto truncate text-[11px] text-faint">
            {t("palette.placeholder")}
          </span>
        </div>
        {rows.map(([group, title, keys], i) => (
          <div
            key={i}
            className={cx(
              "flex items-center gap-2 px-3 py-1.5 text-[12px]",
              i === 0 && "bg-accent-soft",
            )}
          >
            <span className="text-faint">{group}:</span>
            <span className="truncate">{title}</span>
            {keys && (
              <kbd className="ms-auto rounded border border-border bg-subtle px-1.5 font-mono text-[10px] text-muted">
                {keys}
              </kbd>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

function ProfilesPreview() {
  const t = useT();
  return (
    <Window title={`${t("settings.title")} / ${t("settings.tab.general")}`}>
      <div className="h-full bg-bg p-4">
        <div className="mb-2 flex items-center gap-1.5 text-[10.5px] font-medium tracking-wide text-faint uppercase">
          <Layers className="size-3 text-accent" />
          {t("settings.profiles.title")}
        </div>
        <div className="wn-stagger divide-y divide-border rounded-lg border border-border bg-panel">
          {[
            ["Work", true],
            ["Light", false],
            ["Presentation", false],
          ].map(([name, active]) => (
            <div
              key={String(name)}
              className="flex items-center gap-2 px-3 py-2"
            >
              <div className="min-w-0 flex-1">
                <div className="text-[12.5px]">{name}</div>
                {active && (
                  <div className="text-[11px] text-accent">
                    {t("settings.profiles.inUse")}
                  </div>
                )}
              </div>
              {!active && (
                <Pill tone="ghost">{t("settings.profiles.apply")}</Pill>
              )}
            </div>
          ))}
        </div>
        <div className="wn-stagger wn-late mt-3 flex gap-2">
          <Pill>{t("settings.backup.exportButton")}</Pill>
          <Pill>{t("settings.backup.importButton")}</Pill>
          <span className="ms-auto self-center font-mono text-[10.5px] text-faint">
            noryx-settings.json
          </span>
        </div>
      </div>
    </Window>
  );
}

function LighterPreview() {
  // Shape of memory use: the IDE idles low, language servers stop when unused.
  const bars = [62, 64, 60, 38, 30, 28, 27, 26, 44, 31, 26, 25, 25, 24];
  return (
    <Window title="noryxgui.exe">
      <div className="flex h-full items-end gap-1.5 bg-bg px-5 pt-6 pb-5">
        {bars.map((h, i) => (
          <div
            key={i}
            className="wn-bar flex-1 rounded-t-sm bg-accent/70"
            style={{ height: `${h}%`, animationDelay: `${i * 40}ms` }}
          />
        ))}
      </div>
    </Window>
  );
}

function LinksPreview() {
  return (
    <div className="grid h-full grid-cols-[1fr_auto_1.25fr] items-center gap-3">
      <div className="wn-pop rounded-xl border border-border bg-panel p-3 text-[12px] leading-relaxed">
        <div className="mb-1.5 flex items-center gap-1.5 text-[10.5px] font-medium text-faint uppercase">
          <Magic className="size-3 text-accent" />
          AI
        </div>
        The click handler lives in{" "}
        <code className="wn-ref rounded bg-accent-soft px-1 font-mono text-[11px] text-accent underline decoration-dotted underline-offset-2">
          src/Counter.tsx:6
        </code>
        , so the reset goes there.
      </div>
      <ChevronRight className="wn-arrow size-5 text-accent rtl:-scale-x-100" />
      <Window title="Counter.tsx">
        <div className="h-full bg-bg py-2">
          <Code_ lines={APP_CODE.slice(2, 9)} start={3} marks={{ 3: "sel" }} />
        </div>
      </Window>
    </div>
  );
}

function IdeBgPreview() {
  return (
    <div className="wn-window relative h-full overflow-hidden rounded-xl border border-border">
      {/* A small drawn landscape stands in for the user's own picture. */}
      <div className="wn-scene absolute inset-0" />
      <div className="absolute inset-0 bg-bg/80" />
      <div className="relative flex h-full">
        <div className="wn-stagger w-36 shrink-0 border-e border-border/60 bg-panel/40 py-2 text-[11.5px]">
          {["src", "Counter.tsx", "main.tsx", "styles.css"].map((n, i) => (
            <div
              key={n}
              className={cx("py-[3px] ps-3", i === 1 && "bg-accent-soft")}
            >
              {n}
            </div>
          ))}
        </div>
        <div className="min-w-0 flex-1 py-2">
          <Code_ lines={APP_CODE.slice(0, 8)} />
        </div>
      </div>
    </div>
  );
}

function SpendingPreview() {
  const t = useT();
  return (
    <Window title="Counter.tsx">
      <div className="flex h-full flex-col bg-bg">
        <div className="min-h-0 flex-1 py-2">
          <Code_ lines={APP_CODE.slice(0, 6)} />
        </div>
        <div className="flex h-6 shrink-0 items-center gap-3 border-t border-border bg-panel px-2 text-[10.5px] text-muted">
          <span>0 errors</span>
          <span className="flex-1" />
          <span className="wn-spend flex h-full items-center gap-1 px-2">
            <Cost className="size-3" />
            {t("ideUsage.ofLimit", { spent: "$4.20", limit: "$5.00" })}
          </span>
          <span>Ln 6, Col 12</span>
          <span>UTF-8</span>
        </div>
      </div>
    </Window>
  );
}

// ── 0.6 ─────────────────────────────────────────────────────────────────────

function Box({ checked }: { checked: boolean }) {
  return (
    <span
      className={cx(
        "grid size-3.5 shrink-0 place-items-center rounded-[3px] border",
        checked ? "border-accent bg-accent text-accent-fg" : "border-border-strong",
      )}
    >
      {checked && <Check className="size-2.5" />}
    </span>
  );
}

/** Shown in the account preview when nobody is signed in (the app's author). */
const EXAMPLE_USER = { name: "Kaelen", username: "amtix", avatar: "/example-avatar.png" };

function AccountPreview() {
  const t = useT();
  // The signed-in user sees themselves; everyone else sees the example account.
  const signedIn = useAccount((s) => s.user);
  const [badPic, setBadPic] = useState(false);
  const user = signedIn ?? EXAMPLE_USER;
  const pic = badPic ? EXAMPLE_USER.avatar : (user.avatar ?? EXAMPLE_USER.avatar);
  return (
    <Window title={`${t("settings.title")} / ${t("account.title")}`}>
      <div className="wn-stagger h-full space-y-3 bg-bg p-4">
        <div className="flex items-center gap-3 rounded-lg border border-border bg-panel p-3">
          <img
            src={pic}
            alt=""
            referrerPolicy="no-referrer"
            onError={() => setBadPic(true)}
            className="size-10 shrink-0 rounded-full border border-border object-cover"
          />
          <div className="min-w-0">
            <div className="truncate text-[13px] font-semibold">{user.name}</div>
            <div className="truncate text-[11px] text-muted">@{user.username}</div>
          </div>
          <span className="ms-auto">
            <Pill tone="ghost">{t("account.signOut")}</Pill>
          </span>
        </div>
        <div className="rounded-lg border border-border bg-panel p-3">
          <div className="mb-2 flex items-center gap-1.5 text-[11px] font-medium text-faint uppercase">
            <CloudIcon className="size-3.5 text-accent" />
            {t("backup.title")}
          </div>
          {(["settings", "skills", "conversations"] as const).map((k) => (
            <div key={k} className="flex items-center gap-2 py-1 text-[12px]">
              <Box checked />
              {t(`backup.include.${k}`)}
            </div>
          ))}
          <div className="mt-2 flex items-center gap-2">
            <span className="flex h-6 flex-1 items-center gap-1.5 rounded-md border border-border bg-subtle px-2 font-mono text-[11px] text-faint">
              <ShieldCheck className="size-3 text-success" />
              ••••••••••
            </span>
            <Pill tone="accent">{t("backup.create")}</Pill>
          </div>
        </div>
      </div>
    </Window>
  );
}

function CheckpointPreview() {
  const t = useT();
  return (
    <div className="wn-stagger flex h-full flex-col justify-center gap-3 rounded-xl border border-border bg-bg/60 p-5">
      <div className="ms-auto max-w-[75%] rounded-2xl rounded-ee-md bg-subtle px-3.5 py-2 text-[12.5px]">
        Add a dark mode switch to the settings page
      </div>
      <div className="ms-auto flex items-center gap-2 text-[11px] text-muted">
        <Flag className="size-3 text-accent" />
        {t("checkpoint.label")}
        <span className="text-faint">{t("checkpoint.files", { count: 3 })}</span>
        <span className="wn-pop inline-flex h-6 items-center gap-1 rounded-md bg-accent px-2 font-medium text-accent-fg">
          <RotateCcw className="size-3" />
          {t("checkpoint.restore")}
        </span>
      </div>
      <div className="max-w-[80%] space-y-1 rounded-lg border border-border bg-panel p-2.5 font-mono text-[11px]">
        {[
          ["src/Settings.tsx", "+24", "-3"],
          ["src/theme.ts", "+11", "-0"],
          ["styles.css", "+8", "-2"],
        ].map(([f, a, d]) => (
          <div key={f} className="flex items-center gap-2">
            <FilePen className="size-3 text-faint" />
            <span className="truncate">{f}</span>
            <span className="ms-auto text-success">{a}</span>
            <span className="text-danger">{d}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function Composer({ text, children }: { text: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex h-full flex-col justify-end rounded-xl border border-border bg-bg/60 p-4">
      {children}
      <div className="flex items-center gap-1 rounded-xl border border-border-strong bg-panel px-3 py-2.5 text-[12.5px]">
        {text}
        <span className="wn-caret" />
      </div>
    </div>
  );
}

function MenuGroup({ title, rows, sel }: { title: string; rows: [ReactNode, string][]; sel?: number }) {
  return (
    <>
      <div className="px-3 pt-2 pb-1 text-[10px] font-medium tracking-wide text-faint uppercase">{title}</div>
      {rows.map(([icon, name], i) => (
        <div
          key={name}
          className={cx("flex items-center gap-2 px-3 py-1 text-[12px] [&>svg]:size-3.5 [&>svg]:text-faint", i === sel && "bg-accent-soft")}
        >
          {icon}
          <span className="truncate font-mono text-[11.5px]">{name}</span>
        </div>
      ))}
    </>
  );
}

function MentionsPreview() {
  const t = useT();
  return (
    <Composer
      text={
        <>
          <span>Why does this render twice?</span>
          <span className="text-accent">@Coun</span>
        </>
      }
    >
      <div className="wn-pop mb-2 w-[70%] overflow-hidden rounded-lg border border-border-strong bg-panel pb-1.5 shadow-xl">
        <MenuGroup
          title={t("mention.files")}
          rows={[
            [<Code key="c" />, "src/components/Counter.tsx"],
            [<Code key="d" />, "src/CounterList.tsx"],
          ]}
          sel={0}
        />
        <MenuGroup title={t("mention.folders")} rows={[[<Folder key="f" />, "src/components/"]]} />
        <MenuGroup title={t("mention.git")} rows={[[<GitBranch key="g" />, "git diff"]]} />
      </div>
    </Composer>
  );
}

function PromptsPreview() {
  const t = useT();
  return (
    <Composer text={<span className="text-accent">/review</span>}>
      <div className="wn-pop mb-2 w-[72%] overflow-hidden rounded-lg border border-border-strong bg-panel pb-1.5 shadow-xl">
        <div className="px-3 pt-2 pb-1 text-[10px] font-medium tracking-wide text-faint uppercase">{t("prompts.title")}</div>
        {[
          ["Review my changes", "Look over {{file}} for bugs"],
          ["Write tests", "Write tests for {{selection}}"],
          ["Explain", "Explain {{selection}} simply"],
        ].map(([name, body], i) => (
          <div key={name} className={cx("px-3 py-1.5", i === 0 && "bg-accent-soft")}>
            <div className="text-[12px] font-medium">{name}</div>
            <div className="truncate font-mono text-[10.5px] text-muted">
              {body.split(/(\{\{\w+\}\})/).map((p, j) =>
                p.startsWith("{{") ? (
                  <span key={j} className="rounded bg-accent-soft px-0.5 text-accent">
                    {p}
                  </span>
                ) : (
                  p
                ),
              )}
            </div>
          </div>
        ))}
      </div>
    </Composer>
  );
}

const MAIN_CODE = [
  'import { createRoot } from "react-dom/client";',
  'import { Counter } from "./components/Counter";',
  "",
  'createRoot(document.getElementById("root"))',
  "  .render(<Counter />);",
];

function SplitPane({ name, lines, active }: { name: string; lines: string[]; active: boolean }) {
  return (
    <div className={cx("flex min-w-0 flex-1 flex-col", !active && "border-s border-border")}>
      <div className="flex h-7 shrink-0 items-center border-b border-border bg-panel">
        <span className={cx("flex h-full items-center px-3 text-[11px]", active ? "border-b-2 border-accent text-fg" : "text-muted")}>
          {name}
        </span>
      </div>
      <div className="min-h-0 flex-1 overflow-hidden py-2">
        <Code_ lines={lines} />
      </div>
    </div>
  );
}

function SplitPreview() {
  return (
    <Window
      title={
        <>
          my-app
          <span className="ms-auto flex items-center gap-1 text-accent">
            <Columns className="size-3.5" />
            {"Ctrl+\\"}
          </span>
        </>
      }
    >
      <div className="flex h-full bg-bg">
        <SplitPane name="Counter.tsx" lines={APP_CODE.slice(0, 7)} active />
        <SplitPane name="main.tsx" lines={MAIN_CODE} active={false} />
      </div>
    </Window>
  );
}

function ReplacePreview() {
  const t = useT();
  const hits: [number, string, string, boolean][] = [
    [4, "const [", ", setCount] = useState(0);", true],
    [6, "<button onClick={() => setCount(", " + 1)}>", true],
    [7, "Clicked {", "} times", false],
  ];
  return (
    <Window title={t("find.title")}>
      <div className="wn-stagger h-full space-y-1.5 bg-bg p-3 text-[12px]">
        <div className="flex h-6 items-center rounded border border-border bg-panel px-2 font-mono text-[11.5px]">count</div>
        <div className="flex items-center gap-1.5">
          <div className="flex h-6 flex-1 items-center rounded border border-accent bg-panel px-2 font-mono text-[11.5px]">
            total
            <span className="wn-caret" />
          </div>
          <Pill tone="accent">{t("replace.allCount", { count: 2 })}</Pill>
        </div>
        <div className="flex items-center gap-1.5 pt-1.5 text-[11.5px] font-medium">
          <Box checked />
          <Code className="size-3.5 text-faint" />
          Counter.tsx
          <span className="ms-auto rounded-full bg-subtle px-1.5 text-[10px] text-muted">3</span>
        </div>
        {hits.map(([line, before, after, on]) => (
          <div key={line} className={cx("flex items-center gap-1.5 ps-4 font-mono text-[11px]", !on && "opacity-55")}>
            <Box checked={on} />
            <span className="truncate whitespace-pre">
              <span className="text-muted">{before}</span>
              <span className={on ? "ide-replace-old" : ""}>count</span>
              {on && <span className="ide-replace-new">total</span>}
              <span className="text-muted">{after}</span>
            </span>
          </div>
        ))}
      </div>
    </Window>
  );
}

function TasksPreview() {
  const t = useT();
  const tasks: [string, number, boolean][] = [
    ["dark-mode", 4, true],
    ["fix-login", 1, false],
  ];
  return (
    <Window title={t("scm.title")}>
      <div className="h-full bg-bg p-3">
        <div className="mb-2 flex items-center gap-1.5 text-[10.5px] font-medium tracking-wide text-faint uppercase">
          <ListChecks className="size-3.5 text-accent" />
          {t("tasks.title")}
          <span className="ms-auto normal-case">
            <Pill>+ {t("tasks.new")}</Pill>
          </span>
        </div>
        <div className="wn-stagger divide-y divide-border rounded-lg border border-border bg-panel">
          {tasks.map(([name, changes, active]) => (
            <div key={name} className={cx("flex items-center gap-2 px-3 py-2", active && "bg-accent-soft")}>
              <GitBranch className="size-3.5 shrink-0 text-faint" />
              <div className="min-w-0">
                <div className="text-[12px] font-medium">{name}</div>
                <div className="font-mono text-[10.5px] text-muted">
                  task/{name} · {changes} M
                </div>
              </div>
              <span className="ms-auto flex gap-1">
                <Pill tone="danger">{t("tasks.discard")}</Pill>
                <Pill tone="accent">{t("tasks.merge")}</Pill>
              </span>
            </div>
          ))}
        </div>
        <div className="mt-3 font-mono text-[10.5px] leading-relaxed text-faint">
          <div>main</div>
          <div className="text-accent">├─ task/dark-mode</div>
          <div>└─ task/fix-login</div>
        </div>
      </div>
    </Window>
  );
}

function LimitsPreview() {
  const t = useT();
  return (
    <Window title={`${t("settings.title")} / ${t("settings.tab.usage")}`}>
      <div className="wn-stagger h-full space-y-3 bg-bg p-4 text-[12px]">
        <div className="flex items-center gap-2">
          <Cost className="size-4 text-accent" />
          <span className="font-semibold">{t("budget.title")}</span>
        </div>
        <div className="flex items-center justify-between rounded-lg border border-border bg-panel px-3 py-2">
          {t("budget.monthLimit")}
          <span className="rounded border border-border bg-subtle px-2 font-mono text-[11.5px]">$20.00</span>
        </div>
        <div className="flex items-center justify-between rounded-lg border border-border bg-panel px-3 py-2">
          {t("budget.block")}
          <span className="flex h-4 w-7 items-center justify-end rounded-full bg-accent p-0.5">
            <span className="size-3 rounded-full bg-white" />
          </span>
        </div>
        <div className="rounded-lg border border-border bg-panel px-3 py-2">
          <div className="mb-1.5 flex justify-between text-[11px] text-muted">
            {t("budget.thisMonth")}
            <span>{t("budget.ofLimit", { spent: "$16.40", limit: "$20.00" })}</span>
          </div>
          <div className="h-1.5 overflow-hidden rounded-full bg-subtle">
            <div className="h-full w-[82%] rounded-full bg-warning" />
          </div>
        </div>
      </div>
    </Window>
  );
}

function SharePreview() {
  const t = useT();
  return (
    <div className="flex h-full items-center justify-center rounded-xl border border-border bg-bg/60">
      <div className="wn-pop wn-stagger w-[78%] space-y-3 rounded-lg border border-border-strong bg-panel p-4 shadow-xl">
        <div className="flex items-center gap-2 text-[13px] font-semibold">
          <Share className="size-4 text-accent" />
          {t("export.title")}
        </div>
        <div className="flex gap-1.5">
          <Pill>Markdown</Pill>
          <Pill tone="accent">{t("export.webPage")}</Pill>
          <Pill>PDF</Pill>
        </div>
        <div className="flex items-center gap-2 text-[11.5px] text-muted">
          <Box checked />
          {t("export.redact")}
        </div>
        <div className="flex justify-end gap-1.5">
          <Pill>{t("export.copy")}</Pill>
          <span className="inline-flex h-6 items-center gap-1 rounded-md bg-accent px-2.5 text-[11px] font-medium text-accent-fg">
            <ExternalLink className="size-3" />
            {t("export.openBrowser")}
          </span>
        </div>
      </div>
    </div>
  );
}

// The editor's colors live on the IDE window, so the previews spell them out.
const GUTTER = { added: "#2ea043", modified: "#0078d4" };
const CONFLICT_BG = {
  marker: "color-mix(in srgb, var(--faint) 22%, transparent)",
  ours: "color-mix(in srgb, #2ea043 16%, transparent)",
  theirs: "color-mix(in srgb, #3794ff 16%, transparent)",
};

function PushPreview() {
  const t = useT();
  return (
    <Window title={t("scm.title")}>
      <div className="wn-stagger h-full space-y-2 bg-bg p-3 text-[12px]">
        <div className="rounded-md border border-border bg-panel px-2.5 py-2 text-[11.5px]">Fix the login redirect</div>
        <div className="flex gap-1.5">
          <span className="flex-1">
            <Pill tone="accent">
              <Check className="me-1 size-3" />
              {t("scm.commit")}
            </Pill>
          </span>
          <Pill tone="accent">
            <ArrowUp className="size-3" />
          </Pill>
        </div>
        <div className="flex items-center gap-1.5">
          <span className="flex h-7 flex-1 items-center justify-center gap-1 rounded-md border border-border text-[11.5px] text-muted">
            <ArrowDown className="size-3" />
            {t("scm.pull")} <span className="tabular-nums">2</span>
          </span>
          <span className="flex h-7 flex-1 items-center justify-center gap-1 rounded-md bg-accent text-[11.5px] font-medium text-accent-fg">
            <ArrowUp className="size-3" />
            {t("scm.push")} <span className="tabular-nums">3</span>
          </span>
          <RefreshCw className="size-3.5 text-faint" />
        </div>
        <div className="mt-2 flex items-center gap-2 rounded-lg border border-border bg-panel px-3 py-2 text-[11.5px]">
          <Check className="size-3.5 text-success" />
          {t("scm.pushed", { remote: "origin" })}
        </div>
      </div>
    </Window>
  );
}

function HistoryPreview() {
  const t = useT();
  const commits: [string, string, string, string[]][] = [
    ["Add settings sync", "Kaelen", "2h", ["main", "origin/main"]],
    ["Fix the login redirect", "Kaelen", "1d", []],
    ["Drive backups", "Mira", "3d", ["v0.6.0"]],
  ];
  return (
    <Window title={t("scm.title")}>
      <div className="flex h-full flex-col bg-bg text-[11.5px]">
        <div className="wn-stagger flex-1 p-2">
          <div className="mb-1 ps-1 text-[10.5px] font-medium tracking-wide text-faint uppercase">{t("history.title")}</div>
          {commits.map(([subject, author, when, refs], i) => (
            <div key={subject}>
              <div className={cx("flex items-center gap-1.5 rounded px-1 py-[3px]", i === 0 && "bg-accent-soft")}>
                <ChevronRight className={cx("size-3 shrink-0 text-faint", i === 0 && "rotate-90")} />
                <span className="truncate">{subject}</span>
                {refs.map((r) => (
                  <span key={r} className="ide-history-ref shrink-0 rounded px-1 text-[10px]">
                    {r}
                  </span>
                ))}
                <span className="ms-auto shrink-0 text-faint">
                  {author} · {when}
                </span>
              </div>
              {i === 0 && (
                <div className="ps-6">
                  {[
                    ["settingsSync.ts", "A"],
                    ["AccountTab.tsx", "M"],
                  ].map(([f, s]) => (
                    <div key={f} className="flex items-center gap-1.5 py-[2px]">
                      <span className={`wn-git-${s === "A" ? "A" : "M"}`}>{f}</span>
                      <Git s={s as "M" | "A"} />
                    </div>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
        <div className="flex h-6 shrink-0 items-center gap-3 border-t border-border bg-panel px-2 font-mono text-[10.5px] text-muted">
          <span className="flex items-center gap-1 rounded bg-accent-soft px-1 text-accent">
            <GitBranch className="size-3" />
            main
          </span>
          <span className="ms-auto">Kaelen, 2 hours ago</span>
          <span>Ln 12, Col 4</span>
        </div>
      </div>
    </Window>
  );
}

function ConflictsPreview() {
  const t = useT();
  const row = (text: string, kind: keyof typeof CONFLICT_BG | "") => (
    <div
      className={cx("truncate px-3 font-mono text-[11.5px] leading-[1.7] whitespace-pre", kind === "marker" && "text-muted")}
      style={{ background: kind ? CONFLICT_BG[kind] : undefined }}
    >
      {text}
    </div>
  );
  return (
    <Window title="Login.tsx">
      <div className="flex h-full flex-col bg-bg py-2">
        {row("export function Login() {", "")}
        <div className="flex gap-1 px-3 pt-1 text-[10.5px] text-muted">
          <span className="text-accent underline">{t("merge.keepOurs")}</span>|<span>{t("merge.keepTheirs")}</span>|<span>{t("merge.keepBoth")}</span>
          <span className="ms-2 text-faint">{t("merge.conflictOf", { n: 1, total: 2 })}</span>
        </div>
        {row("<<<<<<< HEAD", "marker")}
        {row('  const next = "/home";', "ours")}
        {row("=======", "marker")}
        {row('  const next = params.get("next") ?? "/";', "theirs")}
        {row(">>>>>>> origin/main", "marker")}
        {row("  return <Form next={next} />;", "")}
        <div className="mt-auto flex items-center gap-2 border-t border-border px-3 pt-2 text-[11px]">
          <AlertTriangle className="size-3.5 text-warning" />
          <span className="flex-1 truncate text-muted">{t("merge.banner.merge", { count: 1 })}</span>
          <Pill>{t("merge.abort")}</Pill>
        </div>
      </div>
    </Window>
  );
}

function PeekPreview() {
  const t = useT();
  const line = (n: number, text: string, mark?: "added" | "modified") => (
    <div className="flex font-mono text-[11.5px] leading-[1.7]">
      <span className="w-1 shrink-0" style={{ background: mark ? GUTTER[mark] : undefined }} />
      <span className="w-8 shrink-0 pe-3 text-end text-faint/70">{n}</span>
      <span className="truncate whitespace-pre">{highlight(text)}</span>
    </div>
  );
  return (
    <Window title="Counter.tsx">
      <div className="h-full bg-bg py-2">
        {line(4, "export function Counter() {")}
        {line(5, "  const [count, setCount] = useState(0);", "modified")}
        <div className="my-1 border-y border-[#0078d4] bg-panel">
          <div className="flex items-center gap-2 px-3 py-1 text-[11px] text-muted">
            <span className="font-semibold text-fg">{t("peek.count", { n: 1, total: 3 })}</span>
            {t("peek.modified")}
            <span className="ms-auto">↑ ↓</span>
            <Pill tone="accent">{t("peek.revert")}</Pill>
            <X className="size-3" />
          </div>
          <div className="px-3 pb-1.5 font-mono text-[11.5px] leading-[1.7] whitespace-pre" style={{ background: "color-mix(in srgb, #f85149 14%, transparent)" }}>
            {"  let count = 0;"}
          </div>
        </div>
        {line(6, "  return (")}
        {line(7, "    <button onClick={() => setCount(count + 1)}>", "added")}
      </div>
    </Window>
  );
}

function DrivePreview() {
  const t = useT();
  return (
    <Window title={`${t("settings.title")} / ${t("settings.tab.account")}`}>
      <div className="wn-stagger h-full space-y-2.5 bg-bg p-4 text-[12px]">
        <div className="grid grid-cols-3 gap-1 rounded-lg border border-border p-1 text-center text-[11px]">
          <span className="rounded-md py-1 text-muted">{t("backup.where.cloud")}</span>
          <span className="rounded-md bg-accent py-1 font-medium text-accent-fg">{t("backup.where.drive")}</span>
          <span className="rounded-md py-1 text-muted">{t("backup.where.file")}</span>
        </div>
        <div className="flex items-center justify-between rounded-lg border border-border bg-panel px-3 py-2">
          {t("backup.auto")}
          <Pill>{t("backup.autoDaily")}</Pill>
        </div>
        <div className="flex items-center justify-between rounded-lg border border-border bg-panel px-3 py-2">
          {t("backup.autoKeep")}
          <Pill>{t("backup.autoKeepN", { count: 5 })}</Pill>
        </div>
        <div className="divide-y divide-border rounded-lg border border-border bg-panel text-[11.5px]">
          {["Dec 18, 09:12", "Dec 17, 09:05", "Dec 16, 10:40"].map((d) => (
            <div key={d} className="flex items-center gap-2 px-3 py-1.5">
              <Folder className="size-3.5 text-faint" />
              {d}
              <span className="ms-auto text-faint">2.4 MB</span>
              <span className="text-accent">{t("backup.restore")}</span>
            </div>
          ))}
        </div>
      </div>
    </Window>
  );
}

function SyncPreview() {
  const t = useT();
  const pc = (name: string, accent: boolean) => (
    <div className="wn-pop w-[42%] rounded-lg border border-border bg-panel p-3 text-[11.5px]">
      <div className="mb-2 flex items-center gap-1.5 font-medium">
        <MonitorIcon className="size-3.5 text-accent" />
        {name}
      </div>
      <div className="space-y-1.5 text-muted">
        <div className="flex justify-between">
          {t("settings.theme")}
          <span className="text-fg">{t("settings.themeDark")}</span>
        </div>
        <div className="flex justify-between">
          {t("customize.palette")}
          <span className="text-fg">VS Code 2026</span>
        </div>
        <div className="flex justify-between">
          {t("prompts.title")}
          <span className={cx("text-fg", accent && "text-accent")}>12</span>
        </div>
      </div>
    </div>
  );
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 rounded-xl border border-border bg-bg/60">
      <div className="flex w-full items-center justify-center gap-3">
        {pc("Desktop", false)}
        <RefreshCw className="size-5 shrink-0 text-accent" />
        {pc("Laptop", true)}
      </div>
      <div className="flex items-center gap-1.5 text-[11.5px] text-muted">
        <Check className="size-3.5 text-success" />
        {t("sync.synced", { when: "just now" })}
      </div>
    </div>
  );
}

function TrendPreview() {
  const t = useT();
  const days = [
    [0.4, 0.2, 0.1],
    [0.9, 0.3, 0],
    [0.5, 0.5, 0.2],
    [0, 0, 0],
    [1.2, 0.4, 0.3],
    [0.8, 0.6, 0.1],
    [1.5, 0.3, 0.4],
    [0.6, 0.2, 0.2],
    [1.1, 0.7, 0.2],
    [1.7, 0.5, 0.3],
  ];
  const max = Math.max(...days.map((d) => d[0] + d[1] + d[2]));
  const colors = ["var(--series-1)", "var(--series-2)", "var(--series-3)"];
  return (
    <Window title={`${t("settings.title")} / ${t("settings.tab.usage")}`}>
      <div className="flex h-full flex-col bg-bg p-4 text-[12px]">
        <div className="mb-3 flex items-center gap-2">
          <span className="font-semibold">{t("usage.trend")}</span>
          <span className="ms-auto flex rounded-lg border border-border p-0.5 text-[11px]">
            <span className="rounded-md bg-subtle px-2">{t("usage.cost")}</span>
            <span className="px-2 text-muted">{t("usage.tokens")}</span>
          </span>
        </div>
        <div className="flex min-h-0 flex-1 items-end gap-[3px]">
          {days.map((d, i) => {
            const total = d[0] + d[1] + d[2];
            return (
              <div key={i} className="flex h-full flex-1 flex-col justify-end">
                {total === 0 ? (
                  <div className="h-[2px] rounded-full bg-subtle" />
                ) : (
                  <div className="flex flex-col-reverse gap-[2px]" style={{ height: `${(total / max) * 100}%` }}>
                    {d.map((v, j) =>
                      v ? <div key={j} className="last:rounded-t-[4px]" style={{ flexGrow: v, flexBasis: 0, background: colors[j] }} /> : null,
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
        <div className="mt-2 flex gap-3 text-[11px] text-muted">
          {["Claude Sonnet", "GPT-5", "Gemini"].map((n, i) => (
            <span key={n} className="flex items-center gap-1">
              <span className="size-2 rounded-[2px]" style={{ background: colors[i] }} />
              {n}
            </span>
          ))}
        </div>
      </div>
    </Window>
  );
}

function ColorsPreview() {
  const t = useT();
  const swatches: [string, string, string, string][] = [
    ["noryx", "#0f0f12", "#8b5cf6", "#c4b5fd"],
    ["modern", "#181818", "#0078d4", "#9cdcfe"],
    ["vscode2026", "#1f1f1f", "#3994bc", "#ce9178"],
  ];
  return (
    <Window title={`${t("settings.title")} / ${t("settings.tab.customize")}`}>
      <div className="wn-stagger h-full space-y-2 bg-bg p-4 text-[12px]">
        <div className="font-semibold">{t("customize.palette")}</div>
        {swatches.map(([id, bg, accent, code], i) => (
          <div key={id} className={cx("flex items-center gap-2.5 rounded-lg border bg-panel px-3 py-2", i === 2 ? "border-accent" : "border-border")}>
            <span className="flex overflow-hidden rounded-md border border-border">
              <span className="size-5" style={{ background: bg }} />
              <span className="size-5" style={{ background: accent }} />
              <span className="size-5" style={{ background: code }} />
            </span>
            {t(`customize.paletteName.${id}`)}
            {i === 2 && <Check className="ms-auto size-3.5 text-accent" />}
          </div>
        ))}
        <div className="rounded-lg border border-border bg-[#1f1f1f] px-3 py-2 font-mono text-[11px] leading-[1.7]">
          <span style={{ color: "#c586c0" }}>import</span> <span style={{ color: "#9cdcfe" }}>{"{ useState }"}</span>{" "}
          <span style={{ color: "#c586c0" }}>from</span> <span style={{ color: "#ce9178" }}>"react"</span>;
          <br />
          <span style={{ color: "#569cd6" }}>const</span> <span style={{ color: "#4fc1ff" }}>MAX</span> <span style={{ color: "#d4d4d4" }}>=</span>{" "}
          <span style={{ color: "#b5cea8" }}>10</span>;
        </div>
      </div>
    </Window>
  );
}

const PREVIEWS: Record<NotePreview, () => ReactNode> = {
  ide: IdePreview,
  inline: InlinePreview,
  review: ReviewPreview,
  git: GitPreview,
  run: RunPreview,
  remote: RemotePreview,
  palette: PalettePreview,
  profiles: ProfilesPreview,
  lighter: LighterPreview,
  links: LinksPreview,
  ideBg: IdeBgPreview,
  spending: SpendingPreview,
  account: AccountPreview,
  checkpoint: CheckpointPreview,
  mentions: MentionsPreview,
  prompts: PromptsPreview,
  split: SplitPreview,
  replace: ReplacePreview,
  tasks: TasksPreview,
  limits: LimitsPreview,
  share: SharePreview,
  push: PushPreview,
  history: HistoryPreview,
  conflicts: ConflictsPreview,
  peek: PeekPreview,
  drive: DrivePreview,
  sync: SyncPreview,
  trend: TrendPreview,
  colors: ColorsPreview,
};

/** The drawing for a feature, or a quiet placeholder for older notes without one. */
export function FeaturePreview({
  kind,
  icon,
}: {
  kind?: NotePreview;
  icon: ReactNode;
}) {
  const Preview = kind ? PREVIEWS[kind] : null;
  return (
    // Code and file paths read left to right in every language.
    <div className="wn-preview h-full" dir="ltr" aria-hidden>
      {Preview ? (
        <Preview />
      ) : (
        <div className="flex h-full items-center justify-center rounded-xl border border-border bg-panel text-accent [&_svg]:size-10">
          {icon ?? <Code />}
        </div>
      )}
    </div>
  );
}

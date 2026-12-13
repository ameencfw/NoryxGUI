// Small drawn previews for the "What's new" tour. They're plain markup (no screenshots),
// so they follow the theme and the language, and weigh almost nothing. Decorative only:
// the text next to them says the same thing for screen readers.

import { createContext, useContext, type ReactNode } from "react";
import { useT as useAppT, type TFunction } from "@/i18n";
import type { NotePreview } from "@/lib/releaseNotes";
import {
  ChevronRight,
  Code,
  Cost,
  Copy,
  Folder,
  GitBranch,
  Layers,
  Magic,
  Search,
  Server,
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

// The Problems tab of the bottom panel (Ctrl+Shift+M): every error and warning the
// language servers found in open files. Click one to go there, or send it to the AI.

import { useMemo, useState } from "react";
import { useT } from "@/i18n";
import { useEditor } from "@/store/editor";
import { useTerminal } from "@/store/terminal";
import { baseName, parentOf } from "@/lib/workspace";
import { IconButton, cx } from "../ui";
import { AlertCircle, AlertTriangle, ChevronRight, Info, Sparkles, X } from "../icons";
import { FileIcon } from "./FileIcon";
import { useLsp, type Problem } from "./lsp";
import { askToFix } from "./ask";

/** "PROBLEMS" and "TERMINAL" titles at the top of the bottom panel, like VS Code. */
export function PanelTabs() {
  const t = useT();
  const tab = useTerminal((s) => s.tab);
  const counts = useLsp((s) => s.counts);
  const total = Object.values(counts).reduce((n, c) => n + c.errors + c.warnings, 0);
  const pick = (next: "terminal" | "problems") => {
    const st = useTerminal.getState();
    if (next === "problems") st.showProblems();
    else if (st.terms.length) useTerminal.setState({ tab: "terminal" });
    else void st.add("");
  };
  return (
    <div role="tablist" className="flex h-full items-center gap-4">
      {(["problems", "terminal"] as const).map((id) => (
        <button
          key={id}
          type="button"
          role="tab"
          aria-selected={tab === id}
          onClick={() => pick(id)}
          className={cx(
            "flex h-full items-center gap-1.5 text-[11px] tracking-wide uppercase",
            tab === id ? "ide-panel-title" : "text-muted hover:text-fg",
          )}
        >
          {id === "problems" ? t("ide.problemsTitle") : t("terminal.title")}
          {id === "problems" && total > 0 && <span className="ide-search-count rounded-full px-1.5 text-[10px]">{total}</span>}
        </button>
      ))}
    </div>
  );
}

const ICON = {
  error: <AlertCircle className="size-3.5 shrink-0 text-danger" />,
  warning: <AlertTriangle className="size-3.5 shrink-0 text-warning" />,
  info: <Info className="size-3.5 shrink-0 text-accent" />,
  hint: <Info className="size-3.5 shrink-0 text-muted" />,
};
const RANK = { error: 0, warning: 1, info: 2, hint: 3 };

export default function ProblemsPanel() {
  const t = useT();
  const problems = useLsp((s) => s.problems);
  const [closed, setClosed] = useState<Set<string>>(new Set());
  const files = useMemo(
    () =>
      Object.entries(problems)
        .filter(([, list]) => list.length)
        .map(([path, list]) => [path, [...list].sort((a, b) => RANK[a.severity] - RANK[b.severity] || a.line - b.line)] as const)
        .sort(([a], [b]) => a.localeCompare(b)),
    [problems],
  );
  const go = (path: string, p: Problem) =>
    void useEditor
      .getState()
      .open(path, p.line, p.col - 1, 0)
      .catch(() => {});

  return (
    <div className="ide-panel flex h-full min-h-0 flex-col">
      <div className="flex h-[35px] shrink-0 items-center gap-1 ps-4 pe-2">
        <PanelTabs />
        <span className="flex-1" />
        <IconButton size="sm" label={t("terminal.hide")} onClick={() => useTerminal.setState({ open: false })}>
          <X className="size-3.5" />
        </IconButton>
      </div>
      <div className="ide-tree min-h-0 flex-1 overflow-y-auto pb-1 text-[13px]" role="tree" aria-label={t("ide.problemsTitle")}>
        {files.length === 0 && <p className="px-4 py-1 text-muted">{t("ide.noProblems")}</p>}
        {files.map(([path, list]) => {
          const open = !closed.has(path);
          return (
            <div key={path} role="treeitem" aria-expanded={open}>
              <div
                className="ide-row group flex h-[22px] cursor-pointer items-center gap-1.5 ps-2 pe-2 select-none"
                onClick={() =>
                  setClosed((c) => {
                    const n = new Set(c);
                    if (n.has(path)) n.delete(path);
                    else n.add(path);
                    return n;
                  })
                }
              >
                <ChevronRight className={cx("size-4 shrink-0 opacity-80 rtl:-scale-x-100", open && "rotate-90 rtl:rotate-90")} />
                <FileIcon name={baseName(path)} />
                <span className="truncate">{baseName(path)}</span>
                <span className="min-w-0 flex-1 truncate text-[12px] text-faint">{parentOf(path)}</span>
                <button
                  type="button"
                  title={t("ide.fixAllAi")}
                  aria-label={t("ide.fixAllAi")}
                  className="invisible grid size-5 place-items-center rounded group-hover:visible hover:bg-hover"
                  onClick={(e) => {
                    e.stopPropagation();
                    askToFix(path, list);
                  }}
                >
                  <Sparkles className="size-3.5" />
                </button>
                <span className="ide-search-count shrink-0 rounded-full px-1.5 text-[11px]">{list.length}</span>
              </div>
              {open &&
                list.map((p, i) => (
                  <div
                    key={i}
                    role="treeitem"
                    className="ide-row group flex h-[22px] cursor-pointer items-center gap-1.5 ps-9 pe-2 select-none"
                    onClick={() => go(path, p)}
                    title={p.message}
                  >
                    {ICON[p.severity]}
                    <span className="min-w-0 truncate">{p.message.split("\n")[0]}</span>
                    {p.source && <span className="shrink-0 text-faint">{p.source}</span>}
                    <span className="shrink-0 text-faint">
                      [{p.line}, {p.col}]
                    </span>
                    <span className="flex-1" />
                    <button
                      type="button"
                      title={t("ide.fixAi")}
                      aria-label={t("ide.fixAi")}
                      className="invisible grid size-5 shrink-0 place-items-center rounded group-hover:visible hover:bg-hover"
                      onClick={(e) => {
                        e.stopPropagation();
                        askToFix(path, [p]);
                      }}
                    >
                      <Sparkles className="size-3.5" />
                    </button>
                  </div>
                ))}
            </div>
          );
        })}
      </div>
    </div>
  );
}

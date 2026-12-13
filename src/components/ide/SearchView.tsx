// Search in files (Ctrl+Shift+F), in the side bar like VS Code's search view. The search
// itself runs in Rust; results are grouped by file and open at the match.

import { useEffect, useMemo, useRef, useState } from "react";
import { create } from "zustand";
import { useT } from "@/i18n";
import { useEditor } from "@/store/editor";
import { useSettings } from "@/store/settings";
import { ws, baseName, parentOf, type SearchResults } from "@/lib/workspace";
import { Spinner, cx } from "../ui";
import { ChevronRight, MoreHorizontal, X } from "../icons";
import { FileIcon } from "./FileIcon";

/** Lets Ctrl+Shift+F focus the box (and fill it with the selected text). */
export const useSearchFocus = create<{ nonce: number; seed: string }>(() => ({ nonce: 0, seed: "" }));
export function focusSearch(seed = "") {
  useSearchFocus.setState((s) => ({ nonce: s.nonce + 1, seed }));
}

function Toggle({ on, label, onClick, children }: { on: boolean; label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-pressed={on}
      onClick={onClick}
      className={cx("ide-search-toggle grid h-5 min-w-5 place-items-center rounded px-0.5 text-[12px] leading-none", on && "ide-search-toggle-on")}
    >
      {children}
    </button>
  );
}

export default function SearchView() {
  const t = useT();
  const root = useEditor((s) => s.root);
  const hidden = useSettings((s) => s.editorHiddenFiles);
  const focus = useSearchFocus();
  const input = useRef<HTMLInputElement>(null);
  const [text, setText] = useState("");
  const [caseSensitive, setCase] = useState(false);
  const [wholeWord, setWord] = useState(false);
  const [regex, setRegex] = useState(false);
  const [details, setDetails] = useState(false);
  const [include, setInclude] = useState("");
  const [exclude, setExclude] = useState("");
  const [results, setResults] = useState<SearchResults | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const run = useRef(0);

  useEffect(() => {
    if (focus.seed) setText(focus.seed);
    input.current?.focus();
    input.current?.select();
  }, [focus.nonce, focus.seed]);

  // Search after a short pause in typing; older answers are ignored.
  useEffect(() => {
    const id = ++run.current;
    if (!text || !root) {
      setResults(null);
      setError("");
      setBusy(false);
      return;
    }
    setBusy(true);
    const timer = setTimeout(() => {
      // Hidden files are skipped unless they're shown in the Explorer.
      const ex = hidden ? exclude : [exclude, ".*"].filter(Boolean).join(",");
      ws.search(root, { text, caseSensitive, wholeWord, regex, include, exclude: ex })
        .then((r) => {
          if (run.current !== id) return;
          setResults(r);
          setError("");
          setCollapsed(new Set());
        })
        .catch((e) => {
          if (run.current !== id) return;
          setResults(null);
          setError(String(e).startsWith("bad-regex") ? t("find.badRegex") : String(e));
        })
        .finally(() => run.current === id && setBusy(false));
    }, 300);
    return () => clearTimeout(timer);
  }, [text, caseSensitive, wholeWord, regex, include, exclude, root, hidden, t]);

  const fileCount = results?.files.length ?? 0;
  const summary = useMemo(() => {
    if (!results) return "";
    if (!results.total) return t("find.none");
    return t("find.summary", { count: results.total, files: fileCount });
  }, [results, fileCount, t]);

  const toggleFile = (path: string) =>
    setCollapsed((c) => {
      const n = new Set(c);
      if (n.has(path)) n.delete(path);
      else n.add(path);
      return n;
    });

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-[35px] shrink-0 items-center ps-5 pe-2 text-[11px] tracking-wide uppercase">
        <span className="flex-1">{t("find.title")}</span>
        {text && (
          <button
            type="button"
            title={t("find.clear")}
            aria-label={t("find.clear")}
            className="grid size-6 place-items-center rounded hover:bg-hover"
            onClick={() => {
              setText("");
              input.current?.focus();
            }}
          >
            <X className="size-3.5" />
          </button>
        )}
      </div>
      <div className="shrink-0 space-y-1.5 px-3 pb-2">
        <div className="ide-search-box flex items-center gap-0.5 rounded-sm pe-1">
          <input
            ref={input}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => e.key === "Escape" && setText("")}
            placeholder={t("find.placeholder")}
            aria-label={t("find.title")}
            spellCheck={false}
            className="h-6 min-w-0 flex-1 bg-transparent px-1.5 text-[13px] outline-none"
          />
          <Toggle on={caseSensitive} label={t("find.matchCase")} onClick={() => setCase((v) => !v)}>
            Aa
          </Toggle>
          <Toggle on={wholeWord} label={t("find.wholeWord")} onClick={() => setWord((v) => !v)}>
            <span className="underline underline-offset-2">ab</span>
          </Toggle>
          <Toggle on={regex} label={t("find.regex")} onClick={() => setRegex((v) => !v)}>
            .*
          </Toggle>
        </div>
        <div className="flex justify-end">
          <button
            type="button"
            title={t("find.details")}
            aria-label={t("find.details")}
            aria-expanded={details}
            className="grid h-4 w-6 place-items-center rounded hover:bg-hover"
            onClick={() => setDetails((v) => !v)}
          >
            <MoreHorizontal className="size-3.5" />
          </button>
        </div>
        {details && (
          <>
            <label className="block text-[11px] text-muted">
              {t("find.include")}
              <input
                value={include}
                onChange={(e) => setInclude(e.target.value)}
                placeholder="src/**, *.ts"
                spellCheck={false}
                className="ide-search-box mt-0.5 block h-6 w-full rounded-sm px-1.5 text-[13px] text-fg outline-none"
              />
            </label>
            <label className="block text-[11px] text-muted">
              {t("find.exclude")}
              <input
                value={exclude}
                onChange={(e) => setExclude(e.target.value)}
                placeholder="*.min.js, tests"
                spellCheck={false}
                className="ide-search-box mt-0.5 block h-6 w-full rounded-sm px-1.5 text-[13px] text-fg outline-none"
              />
            </label>
          </>
        )}
        {(summary || error || busy) && (
          <p className={cx("flex items-center gap-1.5 text-[12px]", error ? "text-danger" : "text-muted")}>
            {busy && <Spinner className="size-3" />}
            {error || summary}
            {results?.truncated && ` ${t("find.truncated")}`}
          </p>
        )}
      </div>
      <div className="ide-tree min-h-0 flex-1 overflow-y-auto pb-2" role="tree" aria-label={t("find.title")}>
        {results?.files.map((f) => {
          const open = !collapsed.has(f.path);
          const dir = parentOf(f.path);
          return (
            <div key={f.path} role="treeitem" aria-expanded={open}>
              <div
                className="ide-row flex h-[22px] cursor-pointer items-center gap-1.5 ps-2 pe-2 select-none"
                onClick={() => toggleFile(f.path)}
                title={f.path}
              >
                <ChevronRight className={cx("size-4 shrink-0 opacity-80 rtl:-scale-x-100", open && "rotate-90 rtl:rotate-90")} />
                <FileIcon name={baseName(f.path)} />
                <span className="truncate">{baseName(f.path)}</span>
                {dir && <span className="min-w-0 flex-1 truncate text-[12px] text-faint">{dir}</span>}
                {!dir && <span className="flex-1" />}
                <span className="ide-search-count shrink-0 rounded-full px-1.5 text-[11px]">{f.hits.length}</span>
              </div>
              {open &&
                f.hits.map((h, i) => (
                  <div
                    key={i}
                    role="treeitem"
                    title={`${f.path}:${h.line}`}
                    className="ide-row flex h-[22px] cursor-pointer items-center ps-10 pe-2 select-none"
                    onClick={() =>
                      void useEditor
                        .getState()
                        .open(f.path, h.line, h.col, h.len)
                        .catch(() => {})
                    }
                  >
                    <span className="min-w-0 truncate whitespace-pre text-[13px]">
                      {h.preview.slice(0, h.start)}
                      <mark className="ide-search-match">{h.preview.slice(h.start, h.end)}</mark>
                      {h.preview.slice(h.end)}
                    </span>
                  </div>
                ))}
            </div>
          );
        })}
      </div>
    </div>
  );
}

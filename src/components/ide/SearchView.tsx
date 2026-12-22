// Search in files (Ctrl+Shift+F), in the side bar like VS Code's search view. The search
// itself runs in Rust; results are grouped by file and open at the match.

import { useEffect, useMemo, useRef, useState } from "react";
import { create } from "zustand";
import { useT } from "@/i18n";
import { applyAiEdit, docText, hasDocument, isReviewing, useEditor } from "@/store/editor";
import { useSettings } from "@/store/settings";
import { ws, baseName, parentOf, type SearchHit, type SearchResults } from "@/lib/workspace";
import { Spinner, cx } from "../ui";
import { ChevronRight, MoreHorizontal, X } from "../icons";
import { confirmDialog, toast } from "../feedback";
import { FileIcon } from "./FileIcon";
import { hitKey, replaceHits, replacementFor } from "./replace";
import { ideTrack } from "@/lib/ideTrack";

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
  const [replaceOpen, setReplaceOpen] = useState(false);
  const [replace, setReplace] = useState("");
  // Matches the user unticked, so "Replace all" leaves them alone.
  const [skipped, setSkipped] = useState<Set<string>>(new Set());
  const [replacing, setReplacing] = useState(false);
  const [rerun, setRerun] = useState(0);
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
          setSkipped(new Set());
        })
        .catch((e) => {
          if (run.current !== id) return;
          setResults(null);
          setError(String(e).startsWith("bad-regex") ? t("find.badRegex") : String(e));
        })
        .finally(() => run.current === id && setBusy(false));
    }, 300);
    return () => clearTimeout(timer);
  }, [text, caseSensitive, wholeWord, regex, include, exclude, root, hidden, t, rerun]);

  const fileCount = results?.files.length ?? 0;
  const summary = useMemo(() => {
    if (!results) return "";
    if (!results.total) return t("find.none");
    return t("find.summary", { count: results.total, files: fileCount });
  }, [results, fileCount, t]);

  const query = { text, caseSensitive, wholeWord, regex, include, exclude };
  const showReplace = replaceOpen && !!results?.total;
  const chosen = (path: string, hits: SearchHit[]) => hits.filter((h) => !skipped.has(hitKey(path, h)));
  const chosenCount = results ? results.files.reduce((n, f) => n + chosen(f.path, f.hits).length, 0) : 0;

  const toggleSkip = (keys: string[], skip: boolean) =>
    setSkipped((cur) => {
      const n = new Set(cur);
      for (const k of keys) {
        if (skip) n.add(k);
        else n.delete(k);
      }
      return n;
    });

  // Every chosen match is checked against the file again before it's replaced, so a file
  // that changed since the search only loses the matches that are still there.
  const replaceAll = async () => {
    if (!results || !root || replacing) return;
    const files = results.files.map((f) => ({ path: f.path, hits: chosen(f.path, f.hits) })).filter((f) => f.hits.length);
    const total = files.reduce((n, f) => n + f.hits.length, 0);
    if (!total) return;
    const { ok } = await confirmDialog({
      title: t("replace.confirmTitle"),
      body: t("replace.confirmBody", { count: total, files: files.length, text, replace }),
      confirmLabel: t("replace.all"),
    });
    if (!ok) return;
    ideTrack("replace");
    setReplacing(true);
    const check = (_h: unknown, found: string) => {
      // The text must still be a match; with regex, test it against the pattern.
      if (regex) {
        try {
          const re = new RegExp(`^(?:${text})$`, caseSensitive ? "u" : "iu");
          return re.test(found) ? replacementFor(found, query, replace) : null;
        } catch {
          return null;
        }
      }
      const same = caseSensitive ? found === text : found.toLowerCase() === text.toLowerCase();
      return same ? replace : null;
    };
    let done = 0;
    let missed = 0;
    let review = 0;
    const failed: string[] = [];
    for (const f of files) {
      try {
        // Only files the editor has a document for can show the change for review; a tab
        // that was never shown yet is changed on disk like a closed file.
        const open = hasDocument(f.path) ? docText(f.path) : null;
        if (open !== null) {
          if (isReviewing(f.path)) {
            missed += f.hits.length;
            continue;
          }
          const r = replaceHits(open, f.hits, check);
          if (r.replaced) {
            // Open files show the change with Keep and Undo, like an AI edit.
            applyAiEdit(f.path, 0, open.length, r.text);
            review++;
          }
          done += r.replaced;
          missed += r.skipped;
        } else {
          const file = await ws.read(root, f.path);
          if (file.kind !== "text" || file.text === undefined || file.lossy) {
            missed += f.hits.length;
            continue;
          }
          const r = replaceHits(file.text, f.hits, check);
          if (r.replaced) await ws.write(root, f.path, r.text, file.mtime, file.crlf, file.bom);
          done += r.replaced;
          missed += r.skipped;
        }
      } catch {
        failed.push(f.path);
        missed += f.hits.length;
      }
    }
    setReplacing(false);
    if (done) toast(t("replace.done", { count: done, files: files.length - failed.length }), "success");
    if (review) toast(t("replace.review", { count: review }), "info");
    if (missed) toast(t("replace.skipped", { count: missed }), failed.length ? "error" : "info");
    // Search again so the list shows what's left.
    setRerun((n) => n + 1);
  };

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
        <div className="flex items-start gap-1">
        <button
          type="button"
          title={t("replace.toggle")}
          aria-label={t("replace.toggle")}
          aria-expanded={replaceOpen}
          onClick={() => setReplaceOpen((v) => !v)}
          className="grid h-6 w-4 shrink-0 place-items-center rounded hover:bg-hover"
        >
          <ChevronRight className={cx("size-3.5 rtl:-scale-x-100", replaceOpen && "rotate-90 rtl:rotate-90")} />
        </button>
        <div className="min-w-0 flex-1 space-y-1.5">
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
        {replaceOpen && (
          <div className="flex items-center gap-1">
            <input
              value={replace}
              onChange={(e) => setReplace(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) void replaceAll();
              }}
              placeholder={t("replace.placeholder")}
              aria-label={t("replace.placeholder")}
              spellCheck={false}
              className="ide-search-box h-6 min-w-0 flex-1 rounded-sm px-1.5 text-[13px] outline-none"
            />
            <button
              type="button"
              disabled={!chosenCount || replacing}
              title={`${t("replace.all")} (Ctrl+Enter)`}
              onClick={() => void replaceAll()}
              className="ide-search-toggle flex h-6 shrink-0 items-center gap-1 rounded-sm px-2 text-[12px] disabled:opacity-40"
            >
              {replacing && <Spinner className="size-3" />}
              {t("replace.allCount", { count: chosenCount })}
            </button>
          </div>
        )}
        </div>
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
                {showReplace && (
                  <input
                    type="checkbox"
                    aria-label={t("replace.includeFile", { name: f.path })}
                    checked={f.hits.some((h) => !skipped.has(hitKey(f.path, h)))}
                    onClick={(e) => e.stopPropagation()}
                    onChange={(e) => toggleSkip(f.hits.map((h) => hitKey(f.path, h)), !e.target.checked)}
                    className="size-3.5 shrink-0 accent-[var(--color-accent)]"
                  />
                )}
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
                    <span className={cx("min-w-0 flex-1 truncate whitespace-pre text-[13px]", showReplace && skipped.has(hitKey(f.path, h)) && "opacity-50")}>
                      {h.preview.slice(0, h.start)}
                      {showReplace && !skipped.has(hitKey(f.path, h)) ? (
                        <>
                          <del className="ide-replace-old">{h.preview.slice(h.start, h.end)}</del>
                          <ins className="ide-replace-new">{replacementFor(h.preview.slice(h.start, h.end), query, replace)}</ins>
                        </>
                      ) : (
                        <mark className="ide-search-match">{h.preview.slice(h.start, h.end)}</mark>
                      )}
                      {h.preview.slice(h.end)}
                    </span>
                    {showReplace && (
                      <input
                        type="checkbox"
                        aria-label={t("replace.includeMatch", { line: h.line })}
                        checked={!skipped.has(hitKey(f.path, h))}
                        onClick={(e) => e.stopPropagation()}
                        onChange={(e) => toggleSkip([hitKey(f.path, h)], !e.target.checked)}
                        className="size-3.5 shrink-0 accent-[var(--color-accent)]"
                      />
                    )}
                  </div>
                ))}
            </div>
          );
        })}
      </div>
    </div>
  );
}

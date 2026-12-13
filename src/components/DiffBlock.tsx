// A file change shown the way code review tools do: removed lines in red with "-", added
// lines in green with "+", and line numbers on the left. Used in the chat (edit tool calls
// and permission requests) and in the IDE (edits waiting for approval).

import { useMemo, useState } from "react";
import { useT } from "@/i18n";
import { cx } from "./ui";
import { ChevronRight } from "./icons";

export interface FileDiff {
  /** Path as the AI gave it (relative or absolute). */
  file: string;
  status?: string;
  /** Unified diff text ("@@ -1,3 +1,4 @@" hunks with " ", "-" and "+" lines). */
  patch: string;
  additions?: number;
  deletions?: number;
}

interface Line {
  kind: "add" | "del" | "ctx" | "hunk";
  text: string;
  oldNo?: number;
  newNo?: number;
}

/** Splits a unified diff into display lines with old and new line numbers. */
export function parsePatch(patch: string): Line[] {
  const out: Line[] = [];
  let oldNo = 0;
  let newNo = 0;
  for (const raw of patch.replace(/\r\n/g, "\n").split("\n")) {
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/.exec(raw);
    if (hunk) {
      oldNo = Number(hunk[1]);
      newNo = Number(hunk[2]);
      out.push({ kind: "hunk", text: raw });
      continue;
    }
    if (/^(diff |index |--- |\+\+\+ |\\ No newline)/.test(raw)) continue;
    if (raw.startsWith("+")) out.push({ kind: "add", text: raw.slice(1), newNo: newNo++ });
    else if (raw.startsWith("-")) out.push({ kind: "del", text: raw.slice(1), oldNo: oldNo++ });
    else if (raw.startsWith(" ") || (raw === "" && out.length)) out.push({ kind: "ctx", text: raw.slice(1), oldNo: oldNo++, newNo: newNo++ });
  }
  // A trailing empty context line comes from the final newline, not from the file.
  while (out.length && out[out.length - 1].kind === "ctx" && out[out.length - 1].text === "") out.pop();
  return out;
}

export function countChanges(d: FileDiff): { add: number; del: number } {
  if (typeof d.additions === "number" && typeof d.deletions === "number") return { add: d.additions, del: d.deletions };
  let add = 0;
  let del = 0;
  for (const l of parsePatch(d.patch)) {
    if (l.kind === "add") add++;
    else if (l.kind === "del") del++;
  }
  return { add, del };
}

/** File changes from a tool call's or permission request's metadata (`files: [...]`). */
export function filesFromMetadata(meta: unknown): FileDiff[] {
  const files = (meta as { files?: unknown } | undefined)?.files;
  if (!Array.isArray(files)) return [];
  return files
    .filter((f): f is Record<string, unknown> => !!f && typeof f === "object")
    .map((f) => ({
      file: String(f.file ?? f.path ?? f.filePath ?? ""),
      status: typeof f.status === "string" ? f.status : undefined,
      patch: typeof f.patch === "string" ? f.patch : typeof f.diff === "string" ? f.diff : "",
      additions: typeof f.additions === "number" ? f.additions : undefined,
      deletions: typeof f.deletions === "number" ? f.deletions : undefined,
    }))
    .filter((f) => f.file && f.patch);
}

/** A diff built from an edit tool's input, for when there's no metadata yet (still running). */
export function diffFromInput(input: unknown): FileDiff | null {
  if (!input || typeof input !== "object") return null;
  const i = input as Record<string, unknown>;
  const file = String(i.filePath ?? i.path ?? i.file ?? "");
  if (!file) return null;
  const lines = (s: string, sign: string) => (s ? s.replace(/\r\n/g, "\n").replace(/\n$/, "").split("\n").map((l) => sign + l) : []);
  if (typeof i.oldString === "string" && typeof i.newString === "string") {
    const del = lines(i.oldString, "-");
    const add = lines(i.newString, "+");
    return { file, patch: [`@@ -1,${del.length} +1,${add.length} @@`, ...del, ...add].join("\n") };
  }
  if (typeof i.content === "string") {
    const add = lines(i.content, "+");
    return { file, status: "added", patch: [`@@ -0,0 +1,${add.length} @@`, ...add].join("\n") };
  }
  return null;
}

/** Splits a path into folder and file name for display. */
function splitPath(path: string): [string, string] {
  const p = path.replace(/\\/g, "/");
  const i = p.lastIndexOf("/");
  return i < 0 ? ["", p] : [p.slice(0, i), p.slice(i + 1)];
}

export function DiffBlock({
  diff,
  maxLines = 40,
  defaultOpen = true,
  onOpenFile,
}: {
  diff: FileDiff;
  /** Longer diffs show this many lines until "show all" is clicked. */
  maxLines?: number;
  defaultOpen?: boolean;
  onOpenFile?: () => void;
}) {
  const t = useT();
  const [open, setOpen] = useState(defaultOpen);
  const [all, setAll] = useState(false);
  const lines = useMemo(() => parsePatch(diff.patch), [diff.patch]);
  const { add, del } = useMemo(() => countChanges(diff), [diff]);
  const [dir, name] = splitPath(diff.file);
  const shown = all ? lines : lines.slice(0, maxLines);
  const width = String(lines.reduce((m, l) => Math.max(m, l.oldNo ?? 0, l.newNo ?? 0), 0)).length;

  return (
    <div className="diff-block overflow-hidden rounded-lg border border-border text-[12px]" dir="ltr">
      <div className="flex items-center gap-2 bg-panel/80 px-2.5 py-1.5">
        <button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)} className="flex min-w-0 flex-1 items-center gap-1.5 text-start">
          <ChevronRight className={cx("size-3.5 shrink-0 text-faint transition-transform", open && "rotate-90")} />
          <span className="truncate font-medium">{name}</span>
          {dir && <span className="min-w-0 truncate text-faint">{dir}</span>}
        </button>
        {onOpenFile && (
          <button type="button" onClick={onOpenFile} className="shrink-0 text-[11.5px] text-accent hover:underline">
            {t("diff.open")}
          </button>
        )}
        <span className="shrink-0 font-mono">
          <span className="diff-sign-add">+{add}</span> <span className="diff-sign-del">-{del}</span>
        </span>
      </div>
      {open && (
        <div className="selectable max-h-[28rem] overflow-auto border-t border-border bg-code font-mono leading-[1.55]">
          <table className="w-full border-collapse">
            <tbody>
              {shown.map((l, i) =>
                l.kind === "hunk" ? (
                  <tr key={i} className="diff-hunk">
                    <td colSpan={4} className="px-2.5 py-0.5 text-faint">
                      {l.text}
                    </td>
                  </tr>
                ) : (
                  <tr key={i} className={l.kind === "add" ? "diff-add" : l.kind === "del" ? "diff-del" : undefined}>
                    <td className="diff-num select-none" style={{ width: `${width + 1}ch` }}>
                      {l.oldNo ?? ""}
                    </td>
                    <td className="diff-num select-none" style={{ width: `${width + 1}ch` }}>
                      {l.newNo ?? ""}
                    </td>
                    <td className="diff-sign w-[2ch] select-none text-center">{l.kind === "add" ? "+" : l.kind === "del" ? "-" : " "}</td>
                    <td className="pe-3 whitespace-pre">{l.text || " "}</td>
                  </tr>
                ),
              )}
            </tbody>
          </table>
          {!all && lines.length > maxLines && (
            <button type="button" onClick={() => setAll(true)} className="w-full border-t border-border py-1 text-[11.5px] text-accent hover:bg-hover/50">
              {t("diff.showAll", { count: lines.length })}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

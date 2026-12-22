import { memo, useState } from "react";
import {
  AlertTriangle,
  Bot,
  Check,
  ChevronRight,
  FilePen,
  FileText,
  Globe,
  ListChecks,
  Search,
  Terminal,
  Wrench,
} from "@/components/icons";
import { useT } from "@/i18n";
import { useSettings } from "@/store/settings";
import type { ToolBlock } from "@/lib/opencode/types";
import { Spinner, cx } from "../ui";
import { DiffBlock, diffFromInput, filesFromMetadata, type FileDiff } from "../DiffBlock";
import { firstChangedLine, openInIde } from "@/lib/ideLink";
import { isNative } from "@/lib/native";

const EDIT_TOOL = /(edit|write|patch|apply)/i;

/** What an edit tool changed: from its result, or from its input while it runs. */
/** Names of the files an edit tool changed (cheap: no diff is built). */
export function editedFiles(tool: ToolBlock): string[] {
  if (!EDIT_TOOL.test(tool.name) || tool.state.status === "streaming" || tool.state.status === "error") return [];
  const files = (tool.state.metadata as { files?: unknown } | undefined)?.files;
  if (Array.isArray(files)) {
    const names = files
      .map((f) => (f && typeof f === "object" ? (f as Record<string, unknown>) : {}))
      .map((f) => String(f.file ?? f.path ?? f.filePath ?? ""))
      .filter(Boolean);
    if (names.length) return names;
  }
  const i = tool.state.input as Record<string, unknown>;
  const one = String(i?.filePath ?? i?.path ?? i?.file ?? "");
  return one ? [one] : [];
}

function editDiffs(tool: ToolBlock): FileDiff[] {
  if (!EDIT_TOOL.test(tool.name) || tool.state.status === "streaming" || tool.state.status === "error") return [];
  const fromMeta = filesFromMetadata(tool.state.metadata);
  if (fromMeta.length) return fromMeta;
  const one = diffFromInput(tool.state.input);
  return one ? [one] : [];
}

function iconFor(name: string) {
  const n = name.toLowerCase();
  if (/(bash|shell|exec|command|terminal)/.test(n)) return Terminal;
  if (/(edit|write|patch|apply)/.test(n)) return FilePen;
  if (/(read|view|cat|file)/.test(n)) return FileText;
  if (/(grep|glob|search|find|list|ls)/.test(n)) return Search;
  if (/(fetch|web|http|browser)/.test(n)) return Globe;
  if (/(task|agent)/.test(n)) return Bot;
  if (/todo/.test(n)) return ListChecks;
  return Wrench;
}

const SUMMARY_KEYS = ["description", "command", "filePath", "path", "file", "pattern", "query", "url", "prompt", "name"];

function summarize(input: unknown): string {
  if (!input || typeof input !== "object") return typeof input === "string" ? input.slice(0, 160) : "";
  const obj = input as Record<string, unknown>;
  for (const key of SUMMARY_KEYS) {
    const v = obj[key];
    if (typeof v === "string" && v.trim()) return v.trim().split("\n")[0].slice(0, 160);
  }
  return "";
}

const MAX_OUTPUT = 6000;

export const ToolCall = memo(function ToolCall({ tool }: { tool: ToolBlock }) {
  const t = useT();
  const showDetails = useSettings((s) => s.showToolDetails);
  const [open, setOpen] = useState(false);
  const [full, setFull] = useState(false);
  const Icon = iconFor(tool.name);
  const state = tool.state;
  const input = state.status === "streaming" ? state.input : state.input;
  const summary = summarize(state.status === "streaming" ? undefined : state.input);

  const output =
    state.status === "completed" || state.status === "error"
      ? (state.content ?? [])
          .map((c) => (c.type === "text" ? c.text : `[${c.mime}] ${c.name ?? c.uri.slice(0, 80)}`))
          .join("\n")
      : "";
  const shown = full ? output : output.slice(0, MAX_OUTPUT);
  const diffs = editDiffs(tool);

  const statusLabel =
    state.status === "streaming"
      ? t("tool.preparing")
      : state.status === "running"
        ? t("tool.running")
        : state.status === "completed"
          ? t("tool.done")
          : t("tool.failed");

  return (
    <div className="my-2 overflow-hidden rounded-xl border border-border bg-panel/60">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        disabled={!showDetails}
        className="flex w-full items-center gap-2.5 px-3 py-2 text-start text-[13px] hover:bg-hover/50 disabled:cursor-default"
      >
        <Icon className="size-4 shrink-0 text-muted" />
        <span className="shrink-0 font-medium">{tool.name}</span>
        {summary && (
          <span className="min-w-0 flex-1 truncate font-mono text-[12px] text-muted" dir="ltr">
            {summary}
          </span>
        )}
        {!summary && <span className="flex-1" />}
        <span className="flex shrink-0 items-center gap-1.5 text-[12px] text-faint">
          {(state.status === "running" || state.status === "streaming") && <Spinner className="size-3.5 text-accent" />}
          {state.status === "completed" && <Check className="size-3.5 text-success" />}
          {state.status === "error" && <AlertTriangle className="size-3.5 text-danger" />}
          <span className="sr-only sm:not-sr-only">{statusLabel}</span>
        </span>
        {showDetails && (
          <ChevronRight className={cx("size-3.5 shrink-0 text-faint transition-transform rtl:-scale-x-100", open && "rotate-90")} />
        )}
      </button>
      {state.status === "error" && (
        <div className="selectable border-t border-border px-3 py-2 text-[12px] text-danger">{state.error.message}</div>
      )}
      {diffs.length > 0 && (
        <div className="space-y-2 border-t border-border p-2">
          {diffs.map((d, i) => (
            <DiffBlock
              key={`${d.file}:${i}`}
              diff={d}
              maxLines={30}
              onOpenFile={isNative ? () => void openInIde({ path: d.file, line: firstChangedLine(d.patch) }) : undefined}
            />
          ))}
        </div>
      )}
      {open && showDetails && (
        <div className="anim-pop space-y-2 border-t border-border px-3 py-2.5" dir="ltr">
          <div>
            <div className="mb-1 text-[11px] font-medium text-faint uppercase">{t("tool.input")}</div>
            <pre className="selectable max-h-60 overflow-auto rounded-lg bg-code p-2.5 font-mono text-[12px] whitespace-pre-wrap">
              {typeof input === "string" ? input : JSON.stringify(input, null, 2)}
            </pre>
          </div>
          {output && (
            <div>
              <div className="mb-1 text-[11px] font-medium text-faint uppercase">{t("tool.output")}</div>
              <pre className="selectable max-h-80 overflow-auto rounded-lg bg-code p-2.5 font-mono text-[12px] whitespace-pre-wrap">
                {shown}
              </pre>
              {output.length > MAX_OUTPUT && !full && (
                <button type="button" className="mt-1 text-[12px] text-accent" onClick={() => setFull(true)}>
                  {t("tool.showAll", { count: output.length })}
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
});

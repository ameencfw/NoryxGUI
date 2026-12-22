import { useEffect, useState } from "react";
import { create } from "zustand";
import { Copy, Download, ExternalLink, FileText, Globe, ScrollText } from "@/components/icons";
import { useT, useLanguage, langMeta, type TFunction } from "@/i18n";
import { useChat } from "@/store/chat";
import { useConnection } from "@/store/connection";
import { useSettings } from "@/store/settings";
import { native } from "@/lib/native";
import { formatCost, formatDateTime } from "@/lib/format";
import { BRAND } from "@/config/brand";
import type { Message, SessionInfo } from "@/lib/opencode/types";
import type { OpenCodeClient } from "@/lib/opencode/client";
import {
  conversationHtml,
  conversationMarkdown,
  exportFileName,
  type ExportInput,
  type ExportOptions,
} from "@/lib/exportChat";
import { Button, Dialog, Spinner, Switch, cx } from "../ui";
import { toast } from "../feedback";

type Format = "md" | "html" | "pdf";

const useExport = create<{ sessionId: string | null }>(() => ({ sessionId: null }));

/** Opens the export dialog for a conversation. */
export function openExport(sessionId: string) {
  useExport.setState({ sessionId });
}

/** Every message in a conversation, oldest first (the chat view only keeps recent pages). */
export async function fetchAllMessages(client: OpenCodeClient, id: string): Promise<Message[]> {
  const all: Message[] = [];
  const seen = new Set<string>();
  let cursor: string | undefined;
  for (let page = 0; page < 200; page++) {
    const res = await client.listMessages(id, { limit: 200, cursor });
    for (const m of res.data) {
      if (!seen.has(m.id)) {
        seen.add(m.id);
        all.push(m);
      }
    }
    cursor = res.cursor.next ?? undefined;
    if (!cursor || res.data.length === 0) break;
  }
  return all.reverse();
}

export function exportLabels(t: TFunction): ExportInput["labels"] {
  return {
    you: t("export.you"),
    assistant: t("export.assistant"),
    thinking: t("chat.thoughts"),
    tool: t("export.tool"),
    input: t("tool.input"),
    output: t("tool.output"),
    error: t("export.error"),
    attachments: t("attachments.label"),
    exported: t("export.exportedFrom"),
    modelSwitched: (name) => t("chat.modelSwitched", { name }),
    compacted: t("chat.compacted"),
    stopped: t("chat.interrupted"),
  };
}

/** Prints an HTML document from a hidden frame, so the system dialog can save it as PDF. */
function printHtml(html: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const frame = document.createElement("iframe");
    frame.setAttribute("aria-hidden", "true");
    frame.style.cssText = "position:fixed;width:0;height:0;border:0;right:0;bottom:0;visibility:hidden";
    frame.onload = () => {
      try {
        frame.contentWindow?.focus();
        frame.contentWindow?.print();
        resolve();
      } catch (e) {
        reject(e);
      } finally {
        // Keep the frame until the print dialog has read it.
        setTimeout(() => frame.remove(), 60_000);
      }
    };
    frame.srcdoc = html;
    document.body.appendChild(frame);
  });
}

export function ExportHost() {
  const sessionId = useExport((s) => s.sessionId);
  if (!sessionId) return null;
  return <ExportDialog sessionId={sessionId} onClose={() => useExport.setState({ sessionId: null })} />;
}

function ExportDialog({ sessionId, onClose }: { sessionId: string; onClose: () => void }) {
  const t = useT();
  const lang = useLanguage((s) => s.lang);
  const client = useConnection((s) => s.client);
  const session = useChat(
    (s) => s.sessions.find((x) => x.id === sessionId) ?? s.archived.find((x) => x.id === sessionId),
  ) as SessionInfo | undefined;
  const [format, setFormat] = useState<Format>("md");
  const [options, setOptions] = useState<ExportOptions>(() => ({
    reasoning: false,
    tools: false,
    redact: useSettings.getState().exportRedact,
  }));
  const [messages, setMessages] = useState<Message[] | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!client) return;
    let alive = true;
    fetchAllMessages(client, sessionId)
      .then((m) => alive && setMessages(m))
      .catch((e) => alive && setError(String((e as Error)?.message ?? e)));
    return () => {
      alive = false;
    };
  }, [client, sessionId]);

  const input = (): ExportInput | null =>
    session && messages
      ? {
          session,
          messages,
          labels: exportLabels(t),
          options,
          date: formatDateTime,
          cost: formatCost,
          appName: BRAND.name,
        }
      : null;

  const run = async (fn: (i: ExportInput) => Promise<void>) => {
    const i = input();
    if (!i) return;
    setBusy(true);
    try {
      await fn(i);
    } catch (e) {
      toast(t("export.failed", { error: String((e as Error)?.message ?? e) }), "error");
    } finally {
      setBusy(false);
    }
  };

  const save = () =>
    run(async (i) => {
      if (format === "pdf") {
        await printHtml(conversationHtml(i, lang, langMeta(lang).dir));
        onClose();
        return;
      }
      const contents = format === "md" ? conversationMarkdown(i) : conversationHtml(i, lang, langMeta(lang).dir);
      const saved = await native.saveExport(format, exportFileName(session?.title, format), contents);
      if (!saved) return;
      toast(t("export.saved"), "success");
      onClose();
    });

  const copy = () =>
    run(async (i) => {
      await navigator.clipboard.writeText(conversationMarkdown(i));
      toast(t("export.copied"), "success");
    });

  // Opens the conversation as a web page in the browser, ready to look at, print or send on.
  const preview = () =>
    run(async (i) => {
      await native.previewExport(conversationHtml(i, lang, langMeta(lang).dir));
    });

  const formats: { id: Format; icon: React.ReactNode; label: string; hint: string }[] = [
    { id: "md", icon: <FileText />, label: "Markdown", hint: t("export.mdHint") },
    { id: "html", icon: <Globe />, label: t("export.webPage"), hint: t("export.htmlHint") },
    { id: "pdf", icon: <ScrollText />, label: "PDF", hint: t("export.pdfHint") },
  ];

  const count = messages?.filter((m) => m.type === "user" || m.type === "assistant").length ?? 0;

  return (
    <Dialog
      open
      onClose={onClose}
      title={t("export.title")}
      footer={
        <>
          <Button variant="ghost" onClick={() => void copy()} disabled={!messages || busy} className="me-auto">
            <Copy className="size-4" />
            {t("export.copy")}
          </Button>
          <Button variant="ghost" onClick={() => void preview()} disabled={!messages || busy}>
            <ExternalLink className="size-4" />
            {t("export.openBrowser")}
          </Button>
          <Button onClick={onClose}>{t("common.cancel")}</Button>
          <Button variant="primary" onClick={() => void save()} loading={busy} disabled={!messages}>
            <Download className="size-4" />
            {format === "pdf" ? t("export.print") : t("export.save")}
          </Button>
        </>
      }
    >
      <div className="space-y-5 px-5 py-4">
        <p className="truncate text-[13px] text-muted">
          {session?.title || t("chat.untitled")}
          {messages && ` · ${t("export.messages", { count })}`}
        </p>
        {error && <p className="selectable text-[13px] text-danger">{error}</p>}
        {!messages && !error && (
          <div className="flex justify-center py-2">
            <Spinner />
          </div>
        )}

        <div role="radiogroup" aria-label={t("export.format")} className="grid grid-cols-3 gap-2">
          {formats.map((f) => (
            <button
              key={f.id}
              type="button"
              role="radio"
              aria-checked={format === f.id}
              onClick={() => setFormat(f.id)}
              className={cx(
                "flex flex-col items-center gap-1 rounded-xl border px-2 py-3 text-[13px] font-medium transition-colors [&>svg]:size-5",
                format === f.id ? "border-accent bg-accent-soft text-accent" : "border-border text-muted hover:text-fg",
              )}
            >
              {f.icon}
              {f.label}
            </button>
          ))}
        </div>
        <p className="text-[12px] text-faint">{formats.find((f) => f.id === format)?.hint}</p>

        <div className="space-y-3">
          <label className="flex items-center justify-between gap-3 text-[13px]">
            {t("export.includeReasoning")}
            <Switch
              label={t("export.includeReasoning")}
              checked={options.reasoning}
              onChange={(v) => setOptions((o) => ({ ...o, reasoning: v }))}
            />
          </label>
          <label className="flex items-center justify-between gap-3 text-[13px]">
            <span>
              {t("export.redact")}
              <span className="block text-[12px] text-faint">{t("export.redactHint")}</span>
            </span>
            <Switch
              label={t("export.redact")}
              checked={!!options.redact}
              onChange={(v) => setOptions((o) => ({ ...o, redact: v }))}
            />
          </label>
          <label className="flex items-center justify-between gap-3 text-[13px]">
            {t("export.includeTools")}
            <Switch
              label={t("export.includeTools")}
              checked={options.tools}
              onChange={(v) => setOptions((o) => ({ ...o, tools: v }))}
            />
          </label>
        </div>
      </div>
    </Dialog>
  );
}

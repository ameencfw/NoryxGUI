import { forwardRef, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from "react";
import { ArrowUp, FileText, Folder, Paperclip, Square, X } from "@/components/icons";
import { useT } from "@/i18n";
import { useChat, type OutgoingAttachment } from "@/store/chat";
import { folderName, useSettings } from "@/store/settings";
import { modKey } from "@/store/ui";
import { prepareFiles, isImage, type AttachmentError } from "@/lib/attachments";
import { formatBytes } from "@/lib/format";
import { IconButton, cx } from "../ui";
import { toast } from "../feedback";
import { AgentPicker, ModelPicker, useCurrentModel } from "./Pickers";

export interface ComposerHandle {
  addFiles: (files: File[]) => void;
  focus: () => void;
}

function describeError(e: AttachmentError, t: ReturnType<typeof useT>) {
  switch (e.reason) {
    case "unsupported":
      return t("attachments.unsupported", { name: e.name });
    case "too-large":
      return t("attachments.tooLarge", { name: e.name, limit: e.limitMB });
    case "no-image-support":
      return t("attachments.noImageSupport", { name: e.name });
    case "no-pdf-support":
      return t("attachments.noPdfSupport", { name: e.name });
    default:
      return t("attachments.readFailed", { name: e.name });
  }
}

const ACCEPT =
  "image/png,image/jpeg,image/gif,image/webp,application/pdf,text/*,.md,.markdown,.json,.yaml,.yml,.toml,.ts,.tsx,.js,.jsx,.mjs,.cjs,.py,.rs,.go,.java,.kt,.c,.h,.cpp,.hpp,.cs,.rb,.php,.swift,.sh,.ps1,.sql,.css,.scss,.html,.xml,.vue,.svelte,.lua,.dart,.r,.ini,.cfg,.env,.log,.csv";

export const Composer = forwardRef<ComposerHandle, { busy: boolean; disabledReason?: string }>(function Composer(
  { busy, disabledReason },
  ref,
) {
  const t = useT();
  const [text, setText] = useState("");
  const [attachments, setAttachments] = useState<OutgoingAttachment[]>([]);
  const [sending, setSending] = useState(false);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const enterToSend = useSettings((s) => s.enterToSend);
  const maxMB = useSettings((s) => s.maxAttachmentMB);
  const activeProject = useSettings((s) => s.activeProject);
  const seed = useChat((s) => s.composerSeed);
  const activeId = useChat((s) => s.activeId);
  const { info: model } = useCurrentModel();

  const addFiles = useCallback(
    async (files: File[]) => {
      if (!files.length) return;
      const inputs = model?.capabilities.input ?? [];
      const { ok, errors } = await prepareFiles(files, maxMB, {
        image: inputs.includes("image"),
        pdf: inputs.includes("pdf"),
      });
      if (ok.length) setAttachments((a) => [...a, ...ok]);
      errors.forEach((e) => toast(describeError(e, t), "error"));
    },
    [model, maxMB, t],
  );

  useImperativeHandle(ref, () => ({ addFiles: (f) => void addFiles(f), focus: () => inputRef.current?.focus() }), [addFiles]);

  // Edit & resend: load the message into the composer.
  useEffect(() => {
    if (!seed) return;
    setText(seed.text);
    setAttachments(seed.attachments);
    requestAnimationFrame(() => inputRef.current?.focus());
  }, [seed]);

  // Focus the input when switching conversations.
  useEffect(() => {
    inputRef.current?.focus();
  }, [activeId]);

  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, 280)}px`;
  }, [text]);

  const canSend = (text.trim().length > 0 || attachments.length > 0) && !busy && !sending && !disabledReason;

  const send = async () => {
    if (!canSend) return;
    if (!activeId && !activeProject) {
      toast(t("composer.needProject"), "error");
      return;
    }
    const body = text.trim();
    const files = attachments;
    setSending(true);
    setText("");
    setAttachments([]);
    try {
      await useChat.getState().send(body, files);
    } catch (e) {
      setText(body);
      setAttachments(files);
      toast(`${t("composer.sendFailed")}: ${String((e as Error).message ?? e)}`, "error");
    } finally {
      setSending(false);
      inputRef.current?.focus();
    }
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing) return; // IME (Japanese input) composition
    const mod = e.ctrlKey || e.metaKey;
    if (e.key === "Enter" && (mod || (enterToSend && !e.shiftKey))) {
      e.preventDefault();
      void send();
    } else if (e.key === "Escape" && busy) {
      e.preventDefault();
      void useChat.getState().cancel();
    }
  };

  const onPaste = (e: React.ClipboardEvent) => {
    const files = Array.from(e.clipboardData.files);
    if (files.length) {
      e.preventDefault();
      void addFiles(files);
    }
  };

  return (
    <div className="mx-auto w-full max-w-3xl px-5 pb-4">
      <div className="rounded-2xl border border-border bg-elevated shadow-sm transition-colors focus-within:border-border-strong">
        {attachments.length > 0 && (
          <div className="flex flex-wrap gap-2 px-3 pt-3" aria-label={t("attachments.label")}>
            {attachments.map((a, i) => (
              <div key={i} className="group relative">
                {isImage(a.mime) ? (
                  <img src={a.dataUrl} alt={a.name} className="size-16 rounded-lg border border-border object-cover" />
                ) : (
                  <div className="flex h-16 w-44 items-center gap-2 rounded-lg border border-border bg-subtle px-2.5">
                    <FileText className="size-5 shrink-0 text-muted" />
                    <div className="min-w-0">
                      <div className="truncate text-[12px] font-medium">{a.name}</div>
                      <div className="text-[11px] text-faint">{formatBytes(a.size)}</div>
                    </div>
                  </div>
                )}
                <button
                  type="button"
                  aria-label={t("attachments.remove", { name: a.name })}
                  onClick={() => setAttachments((list) => list.filter((_, k) => k !== i))}
                  className="absolute -top-1.5 -end-1.5 flex size-5 items-center justify-center rounded-full border border-border bg-elevated text-muted shadow hover:text-fg"
                >
                  <X className="size-3" />
                </button>
              </div>
            ))}
          </div>
        )}
        <textarea
          id="composer-input"
          ref={inputRef}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
          rows={1}
          dir="auto"
          placeholder={disabledReason ?? (activeId ? t("composer.placeholderReply") : t("composer.placeholder"))}
          aria-label={t("composer.label")}
          className="block max-h-[280px] min-h-[52px] w-full resize-none bg-transparent px-4 pt-3.5 pb-1 text-[length:var(--chat-font)] leading-relaxed outline-none placeholder:text-faint"
        />
        <div className="flex items-center gap-1 px-2 pb-2">
          <input
            ref={fileRef}
            type="file"
            multiple
            accept={ACCEPT}
            className="hidden"
            onChange={(e) => {
              void addFiles(Array.from(e.target.files ?? []));
              e.target.value = "";
            }}
          />
          <IconButton label={t("composer.attach")} onClick={() => fileRef.current?.click()} disabled={!!disabledReason}>
            <Paperclip className="size-4" />
          </IconButton>
          <AgentPicker disabled={busy} />
          <ModelPicker disabled={busy} />
          <span className="flex-1" />
          <span className="hidden text-[11px] text-faint md:inline">
            {enterToSend ? t("composer.hintEnter") : t("composer.hintMod", { mod: modKey })}
          </span>
          {busy ? (
            <button
              type="button"
              onClick={() => void useChat.getState().cancel()}
              aria-label={t("composer.stop")}
              title={`${t("composer.stop")} (Esc)`}
              className="ms-1 flex size-8 items-center justify-center rounded-lg bg-fg text-bg hover:opacity-85"
            >
              <Square className="size-3.5" />
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void send()}
              disabled={!canSend}
              aria-label={t("composer.send")}
              title={t("composer.send")}
              className={cx(
                "ms-1 flex size-8 items-center justify-center rounded-lg transition-colors",
                canSend ? "bg-accent text-accent-fg hover:opacity-90" : "bg-subtle text-faint",
              )}
            >
              <ArrowUp className="size-4" />
            </button>
          )}
        </div>
      </div>
      <div className="mt-1.5 flex items-center justify-center gap-1.5 text-[11px] text-faint">
        <Folder className="size-3" />
        <span className="truncate" dir="ltr" title={activeProject}>
          {activeProject ? `${folderName(activeProject)} — ${activeProject}` : t("projects.none")}
        </span>
      </div>
    </div>
  );
});

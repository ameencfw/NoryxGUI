import { memo, useState } from "react";
import {
  AlertCircle,
  agentIcon,
  Brain,
  Check,
  ChevronRight,
  Clock,
  Copy,
  FileText,
  Flag,
  Pencil,
  RotateCcw,
  Terminal,
  Sparkles,
  Timer,
  Tokens,
} from "@/components/icons";
import { useT } from "@/i18n";
import { useSettings } from "@/store/settings";
import { useConnection } from "@/store/connection";
import type { AssistantMessage, Message, ReasoningBlock, ShellMessage, StoredFile, UserMessage } from "@/lib/opencode/types";
import { formatBytes, formatDuration, formatNumber, formatTime } from "@/lib/format";
import { isImage } from "@/lib/attachments";
import { IconButton, Spinner, cx } from "../ui";
import { Markdown, copyText } from "./Markdown";
import { ModelIcon } from "../ModelIcon";
import { ToolCall } from "./ToolCall";

function CopyButton({ text }: { text: string }) {
  const t = useT();
  const [done, setDone] = useState(false);
  return (
    <IconButton
      size="sm"
      label={done ? t("common.copied") : t("common.copy")}
      onClick={() =>
        void copyText(text).then((ok) => {
          if (!ok) return;
          setDone(true);
          setTimeout(() => setDone(false), 1500);
        })
      }
    >
      {done ? <Check className="size-3.5 text-success" /> : <Copy className="size-3.5" />}
    </IconButton>
  );
}

function SkillChip({ id }: { id: string }) {
  const skill = useConnection((s) => s.skills.find((x) => x.id === id));
  return (
    <span
      className="inline-flex items-center gap-1.5 rounded-lg bg-warning-soft px-2 py-1 text-[12px] font-medium text-warning"
      title={skill?.description}
    >
      <Sparkles className="size-3.5" />
      {skill?.name ?? id}
    </span>
  );
}

export function Attachment({ file, onOpen }: { file: StoredFile; onOpen?: (src: string) => void }) {
  const src = `data:${file.mime};base64,${file.data}`;
  if (isImage(file.mime)) {
    return (
      <button
        type="button"
        onClick={() => onOpen?.(src)}
        className="overflow-hidden rounded-xl border border-border bg-subtle"
        title={file.name}
      >
        <img src={src} alt={file.name ?? ""} className="h-28 max-w-56 object-cover" loading="lazy" decoding="async" />
      </button>
    );
  }
  return (
    <div className="flex max-w-56 items-center gap-2 rounded-xl border border-border bg-elevated px-3 py-2">
      <FileText className="size-4 shrink-0 text-muted" />
      <div className="min-w-0">
        <div className="truncate text-[12px] font-medium">{file.name ?? file.mime}</div>
        <div className="text-[11px] text-faint">{formatBytes(Math.floor((file.data.length * 3) / 4))}</div>
      </div>
    </div>
  );
}

const UserBubble = memo(function UserBubble({
  msg,
  canEdit,
  onEdit,
  checkpoint,
  onRestore,
  onImage,
}: {
  msg: UserMessage;
  canEdit: boolean;
  onEdit: (m: UserMessage) => void;
  checkpoint?: string[];
  onRestore: (m: UserMessage, files: string[]) => void;
  onImage: (src: string) => void;
}) {
  const t = useT();
  const pending = !!msg.metadata?.pending;
  return (
    <div className="group flex flex-col items-end gap-1.5">
      {!!msg.files?.length && (
        <div className="flex max-w-[85%] flex-wrap justify-end gap-2">
          {msg.files.map((f, i) => (
            <Attachment key={i} file={f} onOpen={onImage} />
          ))}
        </div>
      )}
      {!!msg.skills?.length && (
        <div className="flex max-w-[85%] flex-wrap justify-end gap-1.5">
          {msg.skills.map((sk) => (
            <SkillChip key={sk.id} id={sk.id} />
          ))}
        </div>
      )}
      {msg.text && (
        <div
          className={cx(
            "selectable max-w-[85%] rounded-2xl rounded-ee-md bg-subtle px-4 py-2.5 text-[length:var(--chat-font)] leading-relaxed whitespace-pre-wrap",
            pending && "opacity-70",
          )}
        >
          {msg.text}
        </div>
      )}
      <div className="flex h-7 items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
        <span className="me-1 flex items-center gap-1 text-[11px] text-faint">
          <Clock className="size-3" />
          {formatTime(msg.time.created)}
        </span>
        <CopyButton text={msg.text} />
        {canEdit && !pending && (
          <IconButton size="sm" label={t("chat.edit")} onClick={() => onEdit(msg)}>
            <Pencil className="size-3.5" />
          </IconButton>
        )}
      </div>
      {checkpoint && !pending && (
        <button
          type="button"
          disabled={!canEdit}
          onClick={() => onRestore(msg, checkpoint)}
          title={t("checkpoint.hint", { count: checkpoint.length })}
          className="-mt-1 flex items-center gap-1.5 rounded-full border border-border px-2.5 py-0.5 text-[11px] text-faint transition-colors hover:border-accent hover:text-accent disabled:pointer-events-none disabled:opacity-50"
        >
          <Flag className="size-3" />
          {t("checkpoint.label")}
          <span aria-hidden>·</span>
          {t("checkpoint.files", { count: checkpoint.length })}
          <span aria-hidden>·</span>
          <span className="font-medium">{t("checkpoint.restore")}</span>
        </button>
      )}
    </div>
  );
});

function Reasoning({ block, live }: { block: ReasoningBlock; live: boolean }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  if (!block.text.trim() && !live) return null;
  const seconds =
    block.time?.completed && block.time.created ? Math.max(1, Math.round((block.time.completed - block.time.created) / 1000)) : 0;
  return (
    <div className="my-1.5">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="flex items-center gap-1.5 text-[13px] text-muted hover:text-fg"
      >
        <Brain className="size-3.5" />
        {live ? <span className="shimmer-text">{t("chat.thinking")}</span> : seconds ? t("chat.thoughtFor", { count: seconds }) : t("chat.thoughts")}
        <ChevronRight className={cx("size-3.5 transition-transform rtl:-scale-x-100", open && "rotate-90")} />
      </button>
      {open && (
        <div className="anim-pop selectable mt-1.5 border-s-2 border-border ps-3 text-[13px] leading-relaxed whitespace-pre-wrap text-muted">
          {block.text}
        </div>
      )}
    </div>
  );
}

const AssistantBody = memo(function AssistantBody({
  msg,
  live,
  showHeader,
}: {
  msg: AssistantMessage;
  live: boolean;
  showHeader: boolean;
}) {
  const t = useT();
  const showReasoning = useSettings((s) => s.showReasoning);
  const liveMarkdown = useSettings((s) => s.liveMarkdown);
  const models = useConnection((s) => s.models);
  const modelName = models.find((m) => m.id === msg.model.id && m.providerID === msg.model.providerID)?.name ?? msg.model.id;
  const lastIdx = msg.content.length - 1;
  const AgentIcon = agentIcon(msg.agent);

  return (
    <div className="min-w-0">
      {showHeader && (
        <div className="mb-1.5 flex items-center gap-3 text-[12px] text-faint">
          <span className="flex items-center gap-1 font-medium text-muted capitalize">
            <AgentIcon className="size-3.5 text-accent" />
            {msg.agent}
          </span>
          {modelName && (
            <span className="flex items-center gap-1">
              <ModelIcon model={{ ...msg.model, name: modelName }} className="size-3.5" />
              {modelName}
            </span>
          )}
        </div>
      )}
      {msg.content.map((block, i) => {
        if (block.type === "text") {
          if (!block.text) return null;
          const streamingThis = live && i === lastIdx;
          return streamingThis && !liveMarkdown ? (
            <div key={i} className="selectable prose-chat whitespace-pre-wrap caret">
              {block.text}
            </div>
          ) : (
            <Markdown key={i} text={block.text} streaming={streamingThis} />
          );
        }
        if (block.type === "reasoning")
          return showReasoning ? <Reasoning key={i} block={block} live={live && i === lastIdx} /> : null;
        return <ToolCall key={block.id} tool={block} />;
      })}
      {live && msg.content.length === 0 && (
        <div className="flex items-center gap-2 py-1 text-[13px] text-muted">
          <span className="typing-dots text-accent" aria-hidden>
            <span />
            <span />
            <span />
          </span>
          {t("chat.working")}
        </div>
      )}
      {msg.retry && (
        <div className="mt-2 flex items-center gap-2 rounded-lg bg-warning-soft px-3 py-2 text-[12px] text-warning">
          <RotateCcw className="size-3.5" />
          {t("chat.retrying", { count: msg.retry.attempt })}: {msg.retry.error.message}
        </div>
      )}
      {msg.error && (
        <div className="selectable mt-2 flex items-start gap-2 rounded-lg bg-danger-soft px-3 py-2 text-[13px] text-danger">
          <AlertCircle className="mt-0.5 size-4 shrink-0" />
          <span>{msg.error.message || msg.error.type}</span>
        </div>
      )}
    </div>
  );
});

function ShellBlock({ msg }: { msg: ShellMessage }) {
  return (
    <div className="overflow-hidden rounded-xl border border-border" dir="ltr">
      <div className="flex items-center gap-2 border-b border-border bg-panel px-3 py-1.5 font-mono text-[12px]">
        <Terminal className="size-3.5 text-muted" />
        <span className="min-w-0 flex-1 truncate">{msg.command}</span>
        {msg.status === "running" ? <Spinner className="size-3.5" /> : <span className="text-faint">{String(msg.exit ?? msg.status)}</span>}
      </div>
      {msg.output?.output && (
        <pre className="selectable max-h-72 overflow-auto bg-code p-3 font-mono text-[12px] whitespace-pre-wrap">{msg.output.output}</pre>
      )}
    </div>
  );
}

export interface RowProps {
  msg: Message;
  prev?: Message;
  isLast: boolean;
  busy: boolean;
  /** Text of the whole assistant turn ending at this row (for the copy button). */
  turnText?: string;
  onEdit: (m: UserMessage) => void;
  /** Files changed after this user message, when it is a checkpoint. */
  checkpoint?: string[];
  onRestore: (m: UserMessage, files: string[]) => void;
  onRetry: () => void;
  onImage: (src: string) => void;
}

export const MessageRow = memo(function MessageRow({
  msg,
  prev,
  isLast,
  busy,
  turnText,
  onEdit,
  checkpoint,
  onRestore,
  onRetry,
  onImage,
}: RowProps) {
  const t = useT();
  const compact = useSettings((s) => s.compactMessages);
  // Only freshly created messages animate, so scrolling through history stays calm.
  const fresh = Date.now() - msg.time.created < 4000;
  const pad = cx(compact ? "py-1.5" : "py-3", fresh && "anim-message");

  switch (msg.type) {
    case "user":
      return (
        <div className={pad}>
          <UserBubble msg={msg} canEdit={!busy} onEdit={onEdit} checkpoint={checkpoint} onRestore={onRestore} onImage={onImage} />
        </div>
      );
    case "assistant": {
      const live = busy && isLast && !msg.time.completed;
      const endsTurn = turnText !== undefined;
      return (
        <div className={cx(prev?.type === "assistant" ? "pt-0 pb-1" : pad, "group")}>
          <AssistantBody msg={msg} live={live} showHeader={prev?.type !== "assistant"} />
          {endsTurn && !live && (
            <div className="mt-1 flex h-7 items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
              {turnText && <CopyButton text={turnText} />}
              {isLast && !busy && (
                <IconButton size="sm" label={t("chat.retry")} onClick={onRetry}>
                  <RotateCcw className="size-3.5" />
                </IconButton>
              )}
              {msg.tokens && msg.tokens.output + msg.tokens.reasoning > 0 && (
                <span
                  className="ms-1 flex items-center gap-1 text-[11px] text-faint"
                  title={t("chat.replyTokens")}
                >
                  <Tokens className="size-3" />
                  {formatNumber(msg.tokens.output + msg.tokens.reasoning)}
                </span>
              )}
              {msg.time.completed && msg.time.created && (
                <span className="ms-2 flex items-center gap-1 text-[11px] text-faint" title={t("chat.replyTime")}>
                  <Timer className="size-3" />
                  {formatDuration(msg.time.completed - msg.time.created)}
                </span>
              )}
              {msg.time.completed && (
                <span className="ms-2 flex items-center gap-1 text-[11px] text-faint">
                  <Clock className="size-3" />
                  {formatTime(msg.time.completed)}
                </span>
              )}
            </div>
          )}
        </div>
      );
    }
    case "shell":
      return (
        <div className={pad}>
          <ShellBlock msg={msg} />
        </div>
      );
    case "idle":
      if (msg.outcome === "succeeded") return null;
      return (
        <div className="py-2">
          <div
            className={cx(
              "flex items-center gap-2 rounded-lg px-3 py-2 text-[13px]",
              msg.outcome === "failed" ? "bg-danger-soft text-danger" : "bg-subtle text-muted",
            )}
          >
            <AlertCircle className="size-4 shrink-0" />
            <span className="selectable">
              {msg.outcome === "interrupted" ? t("chat.interrupted") : msg.error?.message || t("chat.failed")}
            </span>
            {isLast && !busy && (
              <button type="button" className="ms-auto text-[12px] font-medium underline" onClick={onRetry}>
                {t("chat.retry")}
              </button>
            )}
          </div>
        </div>
      );
    case "compaction":
    case "model-switched":
    case "agent-switched": {
      const label =
        msg.type === "compaction"
          ? t("chat.compacted")
          : msg.type === "model-switched"
            ? t("chat.modelSwitched", { name: msg.model?.id ?? "" })
            : t("chat.agentSwitched", { name: msg.agent ?? "" });
      return (
        <div className="flex items-center gap-3 py-2 text-[11px] text-faint">
          <span className="h-px flex-1 bg-border" />
          {label}
          <span className="h-px flex-1 bg-border" />
        </div>
      );
    }
    default:
      return null;
  }
});

/** Messages that produce no visible output are filtered out before virtualization. */
export function isVisible(m: Message) {
  if (m.type === "idle") return m.outcome !== "succeeded";
  return ["user", "assistant", "shell", "compaction", "model-switched", "agent-switched"].includes(m.type);
}

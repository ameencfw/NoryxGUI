import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { draftKey, loadDraft, saveDraft } from "@/lib/drafts";
import { pinnedAttachments, pinnedFor } from "@/lib/pinned";
import { PinnedDialog } from "./PinnedDialog";
import { matchesCombo, shortcutFor } from "@/lib/shortcuts";
import {
  ArrowUp,
  AtSign,
  Bot,
  FileText,
  Folder,
  GitBranch,
  NoteIcon,
  Paperclip,
  Pin,
  Sparkles,
  Square,
  X,
} from "@/components/icons";
import { useT } from "@/i18n";
import { useChat, type OutgoingAttachment } from "@/store/chat";
import { useConnection } from "@/store/connection";
import {
  fillPrompt,
  filterItems,
  foldersOf,
  insertMention,
  mentionQuery,
  nextPlaceholder,
  parseCommand,
  slashQuery,
} from "@/lib/slash";
import { fuzzyScore, git, isRemote, textAttachment, ws } from "@/lib/workspace";
import { isNative } from "@/lib/native";
import { folderName, useSettings } from "@/store/settings";
import { modKey } from "@/store/ui";
import { prepareFiles, isImage, type AttachmentError } from "@/lib/attachments";
import { formatBytes, formatCost } from "@/lib/format";
import { IconButton, cx } from "../ui";
import { confirmDialog, toast } from "../feedback";
import { trackFeature } from "@/lib/usageStats";
import { blockingLimit, refreshToday, useBudget } from "@/store/budget";
import {
  AgentPicker,
  ModelPicker,
  VariantPicker,
  useCurrentModel,
} from "./Pickers";
import { ClaudeBadge } from "./ClaudeBadge";
import { LocalSlowHint, OfflineHint } from "./OfflineHint";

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

type SlashItem = {
  kind: "command" | "skill" | "prompt" | "diff" | "folder" | "file";
  id: string;
  name: string;
  description?: string;
};

const KIND_LABEL: Record<SlashItem["kind"], string> = {
  command: "slash.commands",
  skill: "slash.skills",
  prompt: "slash.prompts",
  diff: "mention.git",
  folder: "mention.folders",
  file: "mention.files",
};

function KindIcon({ kind }: { kind: SlashItem["kind"] }) {
  const cls = "mt-0.5 size-4 shrink-0";
  switch (kind) {
    case "command":
      return <Bot className={cx(cls, "text-accent")} />;
    case "skill":
      return <Sparkles className={cx(cls, "text-warning")} />;
    case "prompt":
      return <NoteIcon className={cx(cls, "text-success")} />;
    case "diff":
      return <GitBranch className={cx(cls, "text-accent")} />;
    case "folder":
      return <Folder className={cx(cls, "text-muted")} />;
    default:
      return <FileText className={cx(cls, "text-muted")} />;
  }
}

/** Most files listed in the @ menu at once. */
const MENTION_LIMIT = 40;

function SlashMenu({
  items,
  index,
  onPick,
  onHover,
}: {
  items: SlashItem[];
  index: number;
  onPick: (item: SlashItem) => void;
  onHover: (i: number) => void;
}) {
  const t = useT();
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    listRef.current
      ?.querySelector(`[data-i="${index}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [index]);
  return (
    <div
      ref={listRef}
      id="slash-menu"
      role="listbox"
      aria-label={t("slash.label")}
      className="absolute inset-x-0 bottom-full z-20 mb-2 max-h-72 overflow-y-auto rounded-xl border border-border bg-elevated p-1 shadow-xl animate-in"
    >
      {items.map((item, i) => {
        const header = i === 0 || items[i - 1].kind !== item.kind;
        return (
          <div key={item.kind + item.id}>
            {header && (
              <div className="px-2.5 pt-2 pb-1 text-[11px] font-medium text-faint">
                {t(KIND_LABEL[item.kind])}
              </div>
            )}
            <button
              type="button"
              role="option"
              data-i={i}
              id={`slash-item-${i}`}
              aria-selected={i === index}
              onMouseDown={(e) => e.preventDefault()}
              onMouseMove={() => onHover(i)}
              onClick={() => onPick(item)}
              className={cx(
                "flex w-full items-start gap-2.5 rounded-lg px-2.5 py-1.5 text-start",
                i === index && "bg-hover",
              )}
            >
              <KindIcon kind={item.kind} />
              <span className="min-w-0 flex-1">
                <span
                  className={cx("block text-[13px] font-medium", (item.kind === "file" || item.kind === "folder") && "truncate font-mono text-[12px]")}
                  dir={item.kind === "prompt" ? "auto" : "ltr"}
                >
                  {item.kind === "command" ? `/${item.name}` : item.name}
                </span>
                {item.description && (
                  <span className="line-clamp-2 block text-[12px] text-muted">
                    {item.description}
                  </span>
                )}
              </span>
            </button>
          </div>
        );
      })}
    </div>
  );
}

export const Composer = forwardRef<
  ComposerHandle,
  { busy: boolean; disabledReason?: string }
>(function Composer({ busy, disabledReason }, ref) {
  const t = useT();
  const [text, setText] = useState("");
  const [attachments, setAttachments] = useState<OutgoingAttachment[]>([]);
  const [skills, setSkills] = useState<string[]>([]);
  const [caret, setCaret] = useState(0);
  const [slashIndex, setSlashIndex] = useState(0);
  const [slashDismissed, setSlashDismissed] = useState(false);
  const [sending, setSending] = useState(false);
  const [pinOpen, setPinOpen] = useState(false);
  const commands = useConnection((s) => s.commands);
  const allSkills = useConnection((s) => s.skills);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const enterToSend = useSettings((s) => s.enterToSend);
  const prompts = useSettings((s) => s.prompts);
  // Re-render when the pinned context changes (the pin button shows whether it's on).
  useSettings((s) => s.pinned);
  // Project files for the @ menu, read the first time it opens.
  const [projectFiles, setProjectFiles] = useState<{ root: string; list: string[] } | null>(null);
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

  useImperativeHandle(
    ref,
    () => ({
      addFiles: (f) => void addFiles(f),
      focus: () => inputRef.current?.focus(),
    }),
    [addFiles],
  );

  // Drafts: each conversation (or a new chat in a project) keeps its unsent text, also
  // across a crash or restart.
  const draft = draftKey(activeId, activeProject);
  const draftRef = useRef(draft);
  const textRef = useRef(text);
  textRef.current = text;
  useEffect(() => {
    draftRef.current = draft;
    setText(loadDraft(draft));
    return () => saveDraft(draft, textRef.current);
  }, [draft]);
  useEffect(() => {
    const id = setTimeout(() => saveDraft(draftRef.current, text), 300);
    return () => clearTimeout(id);
  }, [text]);

  // Edit & resend: load the message into the composer.
  useEffect(() => {
    if (!seed) return;
    if (seed.append) {
      setText((cur) => (cur.trim() ? `${cur.replace(/\s+$/, "")}\n\n${seed.text}` : seed.text));
      setAttachments((cur) => [...cur, ...seed.attachments]);
    } else {
      setText(seed.text);
      setAttachments(seed.attachments);
      setSkills(seed.skills ?? []);
    }
    requestAnimationFrame(() => inputRef.current?.focus());
  }, [seed]);

  // "/" menu: commands, saved prompts and skills matching what was typed after the slash.
  // "@" menu: git changes, folders and files of the project.
  const query = slashQuery(text, caret);
  const mention = query === null ? mentionQuery(text, caret) : null;
  const canMention = isNative && !!activeProject && !isRemote(activeProject);
  const mentionOn = !!mention && canMention;

  useEffect(() => {
    if (!mentionOn || !activeProject || projectFiles?.root === activeProject) return;
    let live = true;
    ws.files(activeProject)
      .then((list) => live && setProjectFiles({ root: activeProject, list }))
      .catch(() => live && setProjectFiles({ root: activeProject, list: [] }));
    return () => {
      live = false;
    };
  }, [mentionOn, activeProject, projectFiles?.root]);

  const mentionText = mentionOn && mention ? mention.query : null;
  const mentionItems = useMemo<SlashItem[]>(() => {
    if (mentionText === null) return [];
    const q = mentionText;
    const list = projectFiles?.root === activeProject ? projectFiles.list : [];
    const rank = (paths: string[], max: number) =>
      paths
        .map((p) => ({ p, s: fuzzyScore(p, q) }))
        .filter((x) => x.s > 0)
        .sort((a, b) => b.s - a.s || a.p.length - b.p.length)
        .slice(0, max)
        .map((x) => x.p);
    const out: SlashItem[] = [];
    if (!q || "diff changes git".includes(q.toLowerCase()))
      out.push({ kind: "diff", id: "diff", name: "diff", description: t("mention.gitHint") });
    for (const d of rank(foldersOf(list), q ? 6 : 4)) out.push({ kind: "folder", id: d, name: `${d}/` });
    for (const f of rank(list, MENTION_LIMIT)) out.push({ kind: "file", id: f, name: f });
    return out;
  }, [mentionText, projectFiles, activeProject, t]);

  const slashItems = useMemo<SlashItem[]>(() => {
    if (query === null) return mentionItems;
    const saved = filterItems(prompts, query).map((p) => ({
      kind: "prompt" as const,
      id: p.id,
      name: p.name,
      description: p.text.length > 120 ? `${p.text.slice(0, 120)}…` : p.text,
    }));
    const cmds = filterItems(commands, query).map((c) => ({
      kind: "command" as const,
      id: c.name,
      ...c,
    }));
    const sks = filterItems(
      allSkills.filter((s) => !skills.includes(s.id)),
      query,
    ).map((s) => ({
      kind: "skill" as const,
      id: s.id,
      name: s.name,
      description: s.description,
    }));
    return [...saved, ...cmds, ...sks];
  }, [query, commands, allSkills, skills, prompts, mentionItems]);
  const slashOpen = slashItems.length > 0 && !slashDismissed;
  const activeCommand = parseCommand(
    text,
    commands.map((c) => c.name),
  );

  useEffect(() => {
    setSlashIndex(0);
  }, [query, mention?.query]);

  const placeCaret = (start: number, end = start) =>
    requestAnimationFrame(() => {
      const el = inputRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(start, end);
      setCaret(end);
    });

  /** Attaches what an @ mention points to. */
  const attachMention = async (item: SlashItem) => {
    if (!activeProject) return;
    trackFeature(`mention.${item.kind}`);
    const limit = maxMB * 1024 * 1024;
    try {
      if (item.kind === "diff") {
        const diff = await git.diff(activeProject);
        if (!diff.trim()) {
          toast(t("mention.noChanges"), "info");
          return;
        }
        setAttachments((a) => [...a, textAttachment("git-diff.patch", diff)]);
      } else if (item.kind === "folder") {
        const dir = item.id;
        const inside = (projectFiles?.list ?? []).filter((f) => f.startsWith(dir + "/")).sort();
        const listing = `${t("mention.folderListing", { name: dir, count: inside.length })}\n\n${inside.slice(0, 1000).join("\n")}`;
        setAttachments((a) => [...a, textAttachment(`${dir}/`, listing)]);
      } else {
        const file = await ws.read(activeProject, item.id);
        if (file.size > limit) {
          toast(t("attachments.tooLarge", { name: item.id, limit: maxMB }), "error");
        } else if (file.kind === "text" && file.text !== undefined) {
          setAttachments((a) => [...a, textAttachment(item.id, file.text!)]);
        } else if (file.kind === "image" && file.dataUrl) {
          const mime = /^data:([^;,]+)/.exec(file.dataUrl)?.[1] ?? "image/png";
          setAttachments((a) => [...a, { name: item.id, mime, dataUrl: file.dataUrl!, size: file.size }]);
        } else {
          toast(t("mention.notText", { name: item.id }), "error");
        }
      }
    } catch (e) {
      toast(`${t("mention.failed", { name: item.name })}: ${String((e as Error).message ?? e)}`, "error");
    }
  };

  const pickSlash = (item: SlashItem) => {
    if (item.kind === "diff" || item.kind === "folder" || item.kind === "file") {
      if (!mention) return;
      const next = insertMention(text, mention, item.kind === "diff" ? "diff" : item.id + (item.kind === "folder" ? "/" : ""));
      setText(next.text);
      placeCaret(next.caret);
      void attachMention(item);
      return;
    }
    if (item.kind === "prompt") {
      const saved = prompts.find((p) => p.id === item.id);
      if (!saved) return;
      trackFeature("prompt.chat");
      const rest = text.slice(text.search(/\s|$/)).trim();
      const filled = fillPrompt(saved.text, {
        project: activeProject ? folderName(activeProject) : undefined,
        date: new Date().toLocaleDateString(),
        input: rest || undefined,
      });
      setText(filled);
      setSlashDismissed(false);
      const hole = nextPlaceholder(filled, 0);
      if (hole) placeCaret(hole.start, hole.end);
      else placeCaret(filled.length);
      return;
    }
    if (item.kind === "command") {
      const rest = text.slice(text.search(/\s|$/)).trimStart();
      const next = `/${item.name} ${rest}`;
      setText(next);
      setCaret(next.length);
    } else {
      setSkills((list) => [...list, item.id]);
      const next = text.slice(text.search(/\s|$/)).trimStart();
      setText(next);
      setCaret(0);
    }
    setSlashDismissed(false);
    requestAnimationFrame(() => {
      const el = inputRef.current;
      if (!el) return;
      el.focus();
      const end = el.value.length;
      el.setSelectionRange(
        item.kind === "command" ? end : 0,
        item.kind === "command" ? end : 0,
      );
    });
  };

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

  const canSend =
    (text.trim().length > 0 || attachments.length > 0 || skills.length > 0) &&
    !busy &&
    !sending &&
    !disabledReason;

  const send = async () => {
    if (!canSend) return;
    if (!activeId && !activeProject) {
      toast(t("composer.needProject"), "error");
      return;
    }
    // Limit used up and "ask before sending" on: confirm first.
    const settings = useSettings.getState();
    if (settings.budgetBlock) {
      await refreshToday();
      const spent = useBudget.getState();
      const hit = blockingLimit(spent, settings);
      if (hit) {
        const limit = hit === "day" ? settings.budgetDay : settings.budgetMonth;
        const used = (hit === "day" ? spent.today : spent.month) ?? 0;
        const { ok } = await confirmDialog({
          title: t(`budget.stop.${hit}Title`),
          body: t("budget.stop.body", { spent: formatCost(used), limit: formatCost(limit) }),
          confirmLabel: t("budget.stop.send"),
        });
        if (!ok) return;
      }
    }
    const body = text.trim();
    let files = attachments;
    // A new conversation starts with the project's pinned files and note.
    if (!activeId && activeProject && pinnedFor(activeProject)) {
      const pin = await pinnedAttachments(activeProject, maxMB * 1024 * 1024);
      if (pin.skipped.length) toast(t("pinned.skipped", { names: pin.skipped.join(", ") }), "info");
      files = [...attachments, ...pin.files];
    }
    const chosenSkills = skills;
    setSending(true);
    setText("");
    setAttachments([]);
    setSkills([]);
    try {
      await useChat.getState().send(body, files, chosenSkills);
    } catch (e) {
      setText(body);
      setAttachments(attachments);
      setSkills(chosenSkills);
      toast(
        `${t("composer.sendFailed")}: ${String((e as Error).message ?? e)}`,
        "error",
      );
    } finally {
      setSending(false);
      inputRef.current?.focus();
    }
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing) return; // IME (Japanese input) composition
    // Tab moves between the {{placeholders}} of a saved prompt.
    if (!slashOpen && e.key === "Tab" && !e.shiftKey && !e.ctrlKey && !e.altKey) {
      const el = e.currentTarget;
      const hole = nextPlaceholder(text, el.selectionEnd ?? 0);
      if (hole) {
        e.preventDefault();
        el.setSelectionRange(hole.start, hole.end);
        setCaret(hole.end);
        return;
      }
    }
    if (slashOpen) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        const step = e.key === "ArrowDown" ? 1 : -1;
        setSlashIndex(
          (i) => (i + step + slashItems.length) % slashItems.length,
        );
        return;
      }
      if ((e.key === "Enter" && !e.shiftKey) || e.key === "Tab") {
        e.preventDefault();
        pickSlash(slashItems[Math.min(slashIndex, slashItems.length - 1)]);
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        setSlashDismissed(true);
        return;
      }
    }
    const plainEnter =
      e.key === "Enter" && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey;
    if (
      matchesCombo(
        e.nativeEvent,
        shortcutFor("send", useSettings.getState().shortcuts),
      ) ||
      (enterToSend && plainEnter)
    ) {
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
    <>
      <OfflineHint />
      <LocalSlowHint />
      <div className="mx-auto w-full max-w-3xl px-5 pb-4">
        <div className="relative rounded-2xl border border-border bg-elevated shadow-sm transition-colors focus-within:border-border-strong">
          {slashOpen && (
            <SlashMenu
              items={slashItems}
              index={slashIndex}
              onHover={setSlashIndex}
              onPick={pickSlash}
            />
          )}
          {(skills.length > 0 || activeCommand) && (
            <div className="flex flex-wrap gap-1.5 px-3 pt-3">
              {activeCommand && (
                <span className="inline-flex items-center gap-1.5 rounded-lg bg-accent-soft px-2 py-1 text-[12px] font-medium text-accent">
                  <Bot className="size-3.5" />
                  {t("slash.runsCommand", { name: activeCommand.name })}
                </span>
              )}
              {skills.map((id) => {
                const skill = allSkills.find((s) => s.id === id);
                return (
                  <span
                    key={id}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-warning-soft py-1 ps-2 pe-1 text-[12px] font-medium text-warning"
                    title={skill?.description}
                  >
                    <Sparkles className="size-3.5" />
                    {skill?.name ?? id}
                    <button
                      type="button"
                      aria-label={t("slash.removeSkill", {
                        name: skill?.name ?? id,
                      })}
                      onClick={() =>
                        setSkills((list) => list.filter((s) => s !== id))
                      }
                      className="rounded p-0.5 hover:bg-hover"
                    >
                      <X className="size-3" />
                    </button>
                  </span>
                );
              })}
            </div>
          )}
          {attachments.length > 0 && (
            <div
              className="flex flex-wrap gap-2 px-3 pt-3"
              aria-label={t("attachments.label")}
            >
              {attachments.map((a, i) => (
                <div key={i} className="group relative">
                  {isImage(a.mime) ? (
                    <img
                      src={a.dataUrl}
                      alt={a.name}
                      className="size-16 rounded-lg border border-border object-cover"
                    />
                  ) : (
                    <div className="flex h-16 w-44 items-center gap-2 rounded-lg border border-border bg-subtle px-2.5">
                      <FileText className="size-5 shrink-0 text-muted" />
                      <div className="min-w-0">
                        <div className="truncate text-[12px] font-medium">
                          {a.name}
                        </div>
                        <div className="text-[11px] text-faint">
                          {formatBytes(a.size)}
                        </div>
                      </div>
                    </div>
                  )}
                  <button
                    type="button"
                    aria-label={t("attachments.remove", { name: a.name })}
                    onClick={() =>
                      setAttachments((list) => list.filter((_, k) => k !== i))
                    }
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
            onChange={(e) => {
              setText(e.target.value);
              setCaret(e.target.selectionStart ?? e.target.value.length);
              setSlashDismissed(false);
            }}
            onSelect={(e) => setCaret(e.currentTarget.selectionStart ?? 0)}
            onKeyDown={onKeyDown}
            role="combobox"
            aria-expanded={slashOpen}
            aria-controls={slashOpen ? "slash-menu" : undefined}
            aria-activedescendant={
              slashOpen ? `slash-item-${slashIndex}` : undefined
            }
            aria-autocomplete="list"
            onPaste={onPaste}
            rows={1}
            dir="auto"
            placeholder={
              disabledReason ??
              (activeId
                ? t("composer.placeholderReply")
                : t("composer.placeholder"))
            }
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
            {activeProject && (
              <IconButton
                label={pinnedFor(activeProject) ? t("pinned.buttonOn") : t("pinned.button")}
                onClick={() => setPinOpen(true)}
                disabled={!!disabledReason}
              >
                <Pin className={cx("size-4", pinnedFor(activeProject) && "text-accent")} />
              </IconButton>
            )}
            {activeProject && <PinnedDialog project={activeProject} open={pinOpen} onClose={() => setPinOpen(false)} />}
            <IconButton
              label={t("composer.attach")}
              onClick={() => fileRef.current?.click()}
              disabled={!!disabledReason}
            >
              <Paperclip className="size-4" />
            </IconButton>
            {canMention && (
              <IconButton
                label={t("mention.button")}
                disabled={!!disabledReason}
                onClick={() => {
                  const el = inputRef.current;
                  const at = el?.selectionStart ?? text.length;
                  const pre = at > 0 && !/\s/.test(text[at - 1]) ? " @" : "@";
                  const next = text.slice(0, at) + pre + text.slice(at);
                  setText(next);
                  setSlashDismissed(false);
                  placeCaret(at + pre.length);
                }}
              >
                <AtSign className="size-4" />
              </IconButton>
            )}
            <IconButton
              label={t("slash.open")}
              disabled={!!disabledReason}
              onClick={() => {
                const next = text.startsWith("/") ? text : `/${text}`;
                setText(next);
                setCaret(1);
                setSlashDismissed(false);
                requestAnimationFrame(() => {
                  inputRef.current?.focus();
                  inputRef.current?.setSelectionRange(1, 1);
                });
              }}
            >
              <Sparkles className="size-4" />
            </IconButton>
            <AgentPicker disabled={busy} />
            <ModelPicker disabled={busy} />
            <VariantPicker disabled={busy} />
            <ClaudeBadge />
            <span className="flex-1" />
            <span className="hidden text-[11px] text-faint md:inline">
              {enterToSend
                ? t("composer.hintEnter")
                : t("composer.hintMod", { mod: modKey })}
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
                  canSend
                    ? "bg-accent text-accent-fg hover:opacity-90"
                    : "bg-subtle text-faint",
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
            {activeProject
              ? `${folderName(activeProject)} · ${activeProject}`
              : t("projects.none")}
          </span>
        </div>
      </div>
    </>
  );
});

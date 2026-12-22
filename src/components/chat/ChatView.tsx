import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  Brush,
  ChatText,
  Code,
  Share,
  Gauge,
  Layers,
  Magic,
  RefreshCw,
  ShieldCheck,
  Terminal,
  Tree,
  Book,
  Cost,
  FileSearch,
  FileText,
  FolderPlus,
  ImagePlus,
  ListChecks,
  PanelLeftOpen,
  RotateCcw,
  Tokens,
  WifiOff,
  type Icon,
} from "@/components/icons";
import { useT } from "@/i18n";
import { useChat } from "@/store/chat";
import { useConnection } from "@/store/connection";
import { folderName, useSettings } from "@/store/settings";
import { modKey, useUi } from "@/store/ui";
import { formatCost, formatNumber } from "@/lib/format";
import { pickIdeas, pickTitle, type IdeaIcon } from "@/lib/welcome";
import { projectStack } from "@/lib/suggestions";
import type { UserMessage } from "@/lib/opencode/types";
import { Button, IconButton, Spinner, cx } from "../ui";
import { confirmDialog, toast } from "../feedback";
import { Logo } from "../Logo";
import { addProjectFlow } from "../Sidebar";
import { Composer, type ComposerHandle } from "./Composer";
import { MessageList } from "./MessageList";
import { Approvals } from "./Approvals";
import { openExport } from "./ExportDialog";
import { budgetLevel } from "@/store/budget";
import { trackFeature } from "@/lib/usageStats";

const IDEA_ICONS: Record<IdeaIcon, Icon> = {
  book: Book,
  search: FileSearch,
  check: ListChecks,
  file: FileText,
  code: Code,
  gauge: Gauge,
  shield: ShieldCheck,
  tree: Tree,
  brush: Brush,
  terminal: Terminal,
  layers: Layers,
  magic: Magic,
};

function Welcome({ onPick }: { onPick: (text: string) => void }) {
  const t = useT();
  const activeProject = useSettings((s) => s.activeProject);
  const [stacks, setStacks] = useState<string[]>([]);
  const [title, setTitle] = useState(() => pickTitle(!!activeProject, new Date().getHours()));
  const [ideas, setIdeas] = useState(() => pickIdeas([]));
  const [spin, setSpin] = useState(0);

  // New headline and ideas whenever the project changes, with ideas for what it's built with.
  useEffect(() => {
    let alive = true;
    setStacks([]);
    setTitle(pickTitle(!!activeProject, new Date().getHours()));
    setIdeas(pickIdeas([]));
    if (activeProject) {
      void projectStack(activeProject).then((s) => {
        if (!alive) return;
        setStacks(s);
        setIdeas(pickIdeas(s));
      });
    }
    return () => {
      alive = false;
    };
  }, [activeProject]);

  const reshuffle = () => {
    setTitle((prev) => {
      let next = prev;
      for (let i = 0; i < 5 && next === prev; i++) next = pickTitle(!!activeProject, new Date().getHours());
      return next;
    });
    setIdeas(pickIdeas(stacks));
    setSpin((n) => n + 1);
  };

  const name = activeProject ? folderName(activeProject) : "";
  return (
    <div className="flex min-h-0 flex-1 flex-col items-center justify-center overflow-y-auto px-6 py-10">
      <Logo className="mb-5 size-11" />
      <h1 key={title} className="animate-in text-center text-xl font-semibold tracking-tight">
        {t(`welcome.titles.${title}`, { name })}
      </h1>
      {activeProject ? (
        <p className="mt-2 text-center text-sm text-muted">{t("welcome.inProject", { name })}</p>
      ) : (
        <div className="mt-4 flex flex-col items-center gap-3">
          <p className="text-center text-sm text-muted">{t("welcome.noProject")}</p>
          <Button variant="primary" onClick={() => void addProjectFlow(t)}>
            <FolderPlus className="size-4" />
            {t("projects.add")}
          </Button>
        </div>
      )}
      {activeProject && (
        <>
          <div key={spin} className="animate-in mt-7 grid w-full max-w-xl grid-cols-1 gap-2 sm:grid-cols-2">
            {ideas.map(([key, icon]) => {
              const IdeaIconC = IDEA_ICONS[icon];
              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => onPick(t(`welcome.ideas.${key}`))}
                  className="flex items-start gap-2.5 rounded-xl border border-border bg-elevated px-3.5 py-3 text-start text-[13px] text-muted hover:border-border-strong hover:text-fg"
                >
                  <IdeaIconC className="mt-0.5 size-4 shrink-0 text-accent" variant="Bulk" />
                  {t(`welcome.ideas.${key}`)}
                </button>
              );
            })}
          </div>
          <Button size="sm" variant="ghost" className="mt-3" onClick={reshuffle}>
            <RefreshCw className="size-3.5" />
            {t("welcome.shuffle")}
          </Button>
        </>
      )}
      <p className="mt-6 text-center text-[12px] text-faint">{t("welcome.tip", { mod: modKey })}</p>
    </div>
  );
}

function Header() {
  const t = useT();
  const sidebarOpen = useUi((s) => s.sidebarOpen);
  const session = useChat((s) => s.sessions.find((x) => x.id === s.activeId) ?? s.archived.find((x) => x.id === s.activeId));
  const busy = useChat((s) => (s.activeId ? !!s.busy[s.activeId] : false));
  const stream = useConnection((s) => s.stream);
  const tokens = session ? session.tokens.input + session.tokens.output + session.tokens.reasoning : 0;
  const budgetChat = useSettings((s) => s.budgetChat);
  const overBudget = session ? budgetLevel(session.cost, budgetChat) : null;

  return (
    <header className="flex h-12 shrink-0 items-center gap-2 border-b border-border px-3">
      {!sidebarOpen && (
        <IconButton className="anim-pop" label={t("sidebar.show")} onClick={() => useUi.getState().toggleSidebar()}>
          <PanelLeftOpen className="size-4 rtl:-scale-x-100" />
        </IconButton>
      )}
      <div className="min-w-0 flex-1 px-1">
        <div className="flex min-w-0 items-center gap-2 text-[14px] font-medium">
          <ChatText className="size-4 shrink-0 text-accent" />
          <span className="truncate">{session ? session.title || t("chat.untitled") : t("chat.newConversation")}</span>
        </div>
      </div>
      {stream !== "open" && (
        <span className="flex items-center gap-1.5 rounded-md bg-warning-soft px-2 py-1 text-[12px] text-warning" role="status">
          <WifiOff className="size-3.5" />
          {t(`connection.stream.${stream}`)}
        </span>
      )}
      {busy && (
        <span className="flex items-center gap-1.5 text-[12px] text-muted" role="status">
          <Spinner className="size-3.5 text-accent" />
          {t("chat.working")}
        </span>
      )}
      {session && tokens > 0 && (
        <div className="hidden items-center gap-1 md:flex" aria-label={t("chat.usageHint")}>
          <span
            className="flex items-center gap-1.5 rounded-md bg-subtle px-2 py-1 text-[12px] text-muted"
            title={t("chat.tokenBreakdown", {
              input: formatNumber(session.tokens.input),
              output: formatNumber(session.tokens.output),
              reasoning: formatNumber(session.tokens.reasoning),
              cache: formatNumber(session.tokens.cache.read),
            })}
          >
            <Tokens className="size-3.5 text-accent" />
            {t("chat.tokens", { count: formatNumber(tokens) })}
          </span>
          <span
            className={cx(
              "flex items-center gap-1.5 rounded-md px-2 py-1 text-[12px]",
              overBudget === "over"
                ? "bg-danger-soft text-danger"
                : overBudget === "near"
                  ? "bg-warning-soft text-warning"
                  : "bg-subtle text-muted",
            )}
            title={
              budgetChat > 0
                ? `${t("chat.costHint")} · ${t("budget.ofLimit", { spent: formatCost(session.cost), limit: formatCost(budgetChat) })}`
                : t("chat.costHint")
            }
          >
            <Cost className="size-3.5 text-warning" />
            {session.cost > 0 ? formatCost(session.cost) : t("chat.free")}
          </span>
        </div>
      )}
      {session && (
        <IconButton label={t("export.title")} title={t("export.title")} onClick={() => openExport(session.id)}>
          <Share className="size-4" />
        </IconButton>
      )}
    </header>
  );
}

export function ChatView() {
  const t = useT();
  const activeId = useChat((s) => s.activeId);
  const thread = useChat((s) => (s.activeId ? s.threads[s.activeId] : undefined));
  const busy = useChat((s) => (s.activeId ? !!s.busy[s.activeId] : false));
  const failed = useChat((s) => (s.activeId ? s.failed[s.activeId] : undefined));
  const retryStatus = useChat((s) => (s.activeId ? s.retryStatus[s.activeId] : undefined));
  const models = useConnection((s) => s.models);
  const composer = useRef<ComposerHandle>(null);
  const [dragging, setDragging] = useState(false);
  const dragDepth = useRef(0);

  const onEdit = useCallback(
    async (msg: UserMessage) => {
      const { ok, checked } = await confirmDialog({
        title: t("chat.editTitle"),
        body: t("chat.editBody"),
        confirmLabel: t("chat.edit"),
        checkbox: t("chat.editUndoFiles"),
      });
      if (!ok) return;
      useChat
        .getState()
        .editMessage(msg, checked)
        .catch((e) => toast(`${t("chat.editFailed")}: ${String((e as Error).message ?? e)}`, "error"));
    },
    [t],
  );

  const onRestore = useCallback(
    async (msg: UserMessage, files: string[]) => {
      const shown = files.slice(0, 8).join("\n");
      const more = files.length > 8 ? `\n${t("checkpoint.more", { count: files.length - 8 })}` : "";
      const { ok } = await confirmDialog({
        title: t("checkpoint.title"),
        body: `${t("checkpoint.body", { count: files.length })}\n\n${shown}${more}`,
        confirmLabel: t("checkpoint.restore"),
        danger: true,
      });
      if (!ok) return;
      useChat
        .getState()
        .editMessage(msg, true)
        .then(() => {
          trackFeature("checkpoint.restore");
          toast(t("checkpoint.done"), "success");
        })
        .catch((e) => toast(`${t("chat.editFailed")}: ${String((e as Error).message ?? e)}`, "error"));
    },
    [t],
  );

  const onRetry = useCallback(() => {
    useChat
      .getState()
      .retryLast()
      .catch((e) => toast(String((e as Error).message ?? e), "error"));
  }, []);

  const pick = (text: string) => {
    useChat.setState({ composerSeed: { text, attachments: [], nonce: Date.now() } });
  };

  const noModels = models.length === 0;

  return (
    <div
      className="relative flex min-h-0 flex-1 flex-col"
      onDragEnter={(e) => {
        if (!e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        dragDepth.current++;
        setDragging(true);
      }}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes("Files")) e.preventDefault();
      }}
      onDragLeave={() => {
        dragDepth.current = Math.max(0, dragDepth.current - 1);
        if (dragDepth.current === 0) setDragging(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        dragDepth.current = 0;
        setDragging(false);
        composer.current?.addFiles(Array.from(e.dataTransfer.files));
      }}
    >
      <Header />
      {!activeId ? (
        <Welcome onPick={pick} />
      ) : thread?.error && !thread.loaded ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
          <AlertCircle className="size-6 text-danger" />
          <div className="text-sm text-muted">{t("chat.loadError")}</div>
          <div className="selectable max-w-md text-[12px] text-faint">{thread.error}</div>
          <Button onClick={() => void useChat.getState().reloadThread(activeId)}>
            <RotateCcw className="size-3.5" />
            {t("common.retry")}
          </Button>
        </div>
      ) : !thread?.loaded ? (
        <div className="flex flex-1 items-center justify-center">
          <Spinner className="size-5" />
        </div>
      ) : (
        <MessageList
          sessionKey={activeId}
          messages={thread.messages}
          busy={busy}
          hasOlder={!!thread.olderCursor}
          loadingOlder={thread.loading && thread.loaded}
          onLoadOlder={() => void useChat.getState().loadOlder(activeId)}
          onEdit={onEdit}
          onRestore={onRestore}
          onRetry={onRetry}
          footer={
            <>
              {retryStatus && (
                <div className="mb-3 flex items-center gap-2 rounded-lg bg-warning-soft px-3 py-2 text-[12px] text-warning">
                  <RotateCcw className="size-3.5" />
                  {t("chat.retrying", { count: retryStatus.attempt })}: {retryStatus.message}
                </div>
              )}
              {failed && (
                <div className="mb-3 flex items-center gap-2 rounded-lg bg-danger-soft px-3 py-2 text-[13px] text-danger" role="alert">
                  <AlertCircle className="size-4 shrink-0" />
                  <span className="selectable min-w-0 flex-1">
                    {t("chat.sendFailed")}: {failed.error}
                  </span>
                  <Button size="sm" onClick={() => void useChat.getState().retryFailed(activeId)}>
                    <RotateCcw className="size-3.5" />
                    {t("common.retry")}
                  </Button>
                </div>
              )}
              <Approvals />
            </>
          }
        />
      )}
      {!activeId && <div className="mx-auto w-full max-w-3xl px-5"><Approvals /></div>}
      <Composer
        ref={composer}
        busy={busy}
        disabledReason={noModels ? t("composer.noModelsHint") : undefined}
      />
      {dragging && (
        <div className="pointer-events-none absolute inset-2 z-10 flex flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-accent bg-accent-soft/80 text-accent">
          <ImagePlus className="size-7" />
          <div className="text-sm font-medium">{t("attachments.drop")}</div>
        </div>
      )}
    </div>
  );
}

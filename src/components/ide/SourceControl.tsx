// Source control in the side bar (Ctrl+Shift+G), like VS Code's: staged and unstaged
// changes, stage or unstage, discard, see a diff, commit with a message the AI can write,
// and push or pull (ahead/behind counts from a quiet fetch when the view opens).

import { useEffect, useRef, useState } from "react";
import { emitTo, listen } from "@tauri-apps/api/event";
import { useT } from "@/i18n";
import { useEditor } from "@/store/editor";
import { git, baseName, parentOf, type GitCode, type GitMergeState, type GitSync } from "@/lib/workspace";
import { native } from "@/lib/native";
import { confirmDialog, toast } from "../feedback";
import { Button, Spinner, cx } from "../ui";
import { AlertTriangle, Archive, ShieldCheck, ArrowDown, ArrowUp, Check, ChevronRight, FilePen, Plus, RefreshCw, RotateCcw, Sparkles, X } from "../icons";
import { TasksSection } from "./TasksSection";
import { HistorySection } from "./HistorySection";
import { StashSection } from "./StashSection";
import { ReviewDialog } from "./ReviewDialog";
import { FileIcon } from "./FileIcon";

type Entry = { path: string; code: GitCode };
type Action = "stage" | "unstage" | "discard" | "open" | "ours" | "theirs";

function Row({
  entry,
  staged,
  busy,
  onAction,
}: {
  entry: Entry;
  staged: boolean;
  busy: boolean;
  onAction: (what: Action, e: Entry) => void;
}) {
  const t = useT();
  const diff = useEditor((s) => s.diff);
  const active = diff?.path === entry.path && diff.staged === staged;
  const dir = parentOf(entry.path);
  const showDiff = () => {
    // Deleted and new files have nothing to compare; open them (or nothing) instead.
    if (entry.code === "D") return;
    // A conflicted file opens in the editor, where each conflict has Keep buttons.
    if (entry.code === "U" || entry.code === "C" || (entry.code === "A" && !staged)) onAction("open", entry);
    else useEditor.setState({ diff: { path: entry.path, staged } });
  };
  const btn = (label: string, icon: React.ReactNode, what: Action) => (
    <button
      type="button"
      title={label}
      aria-label={label}
      disabled={busy}
      className="grid size-5 place-items-center rounded hover:bg-hover disabled:opacity-40"
      onClick={(e) => {
        e.stopPropagation();
        onAction(what, entry);
      }}
    >
      {icon}
    </button>
  );
  const side = (what: "ours" | "theirs") => (
    <button
      type="button"
      disabled={busy}
      className="rounded px-1 text-[11px] hover:bg-hover disabled:opacity-40"
      title={t(what === "ours" ? "merge.oursHint" : "merge.theirsHint")}
      onClick={(e) => {
        e.stopPropagation();
        onAction(what, entry);
      }}
    >
      {t(what === "ours" ? "merge.ours" : "merge.theirs")}
    </button>
  );
  return (
    <div
      role="treeitem"
      title={entry.path}
      className={cx("ide-row group flex h-[22px] cursor-pointer items-center gap-1.5 ps-6 pe-2 select-none", active && "ide-row-selected")}
      onClick={showDiff}
    >
      <FileIcon name={baseName(entry.path)} />
      <span className={cx("truncate", `ide-git-${entry.code}`)}>{baseName(entry.path)}</span>
      <span className="min-w-0 flex-1 truncate text-[12px] text-faint">{dir}</span>
      <span className="hidden items-center gap-0.5 group-hover:flex">
        {entry.code === "C" ? (
          <>
            {btn(t("scm.openFile"), <FilePen className="size-3.5" />, "open")}
            {side("ours")}
            {side("theirs")}
            {btn(t("merge.resolved"), <Check className="size-3.5" />, "stage")}
          </>
        ) : (
          <>
            {entry.code !== "D" && btn(t("scm.openFile"), <FilePen className="size-3.5" />, "open")}
            {!staged && btn(t("scm.discard"), <RotateCcw className="size-3.5" />, "discard")}
            {staged ? btn(t("scm.unstage"), <X className="size-3.5" />, "unstage") : btn(t("scm.stage"), <Plus className="size-3.5" />, "stage")}
          </>
        )}
      </span>
      <span className={cx("ide-git-badge shrink-0 text-[11px] font-medium", `ide-git-${entry.code}`)}>{entry.code}</span>
    </div>
  );
}

/** Asks the main window's AI for a commit message; it answers with an "ide-commit-result" event. */
function requestCommitMessage(root: string, kind: "message" | "review" = "message"): Promise<string> {
  const id = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return new Promise((resolve, reject) => {
    let done = false;
    let off: (() => void) | undefined;
    const finish = (fn: () => void) => {
      if (done) return;
      done = true;
      off?.();
      clearTimeout(timer);
      fn();
    };
    const timer = setTimeout(() => finish(() => reject(new Error("timeout"))), 125_000);
    void listen<{ id: string; text?: string; error?: string }>("ide-commit-result", (e) => {
      if (e.payload?.id !== id) return;
      finish(() => (e.payload.error ? reject(new Error(e.payload.error)) : resolve(e.payload.text ?? "")));
    }).then((u) => {
      off = u;
      if (done) u();
      void emitTo("main", "ide-commit-message", { id, root, kind }).catch((err) => finish(() => reject(err)));
    });
  });
}

export default function SourceControl() {
  const t = useT();
  const root = useEditor((s) => s.root);
  const scm = useEditor((s) => s.scm);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [writing, setWriting] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const [review, setReview] = useState<string | null>(null);
  const [closed, setClosed] = useState<Set<string>>(new Set());
  const [sync, setSync] = useState<GitSync | null>(null);
  const [syncing, setSyncing] = useState<"push" | "pull" | "fetch" | null>(null);
  const [merge, setMerge] = useState<GitMergeState>({ kind: "", message: "" });
  const box = useRef<HTMLTextAreaElement>(null);

  const loadSync = () => git.sync(root).then(setSync);

  // This view needs the full status; load it when it opens, then quietly check the remote.
  useEffect(() => {
    let live = true;
    void useEditor.getState().refreshGit();
    void git.sync(root).then((s) => {
      if (!live) return;
      setSync(s);
      if (s?.upstream) {
        void git
          .fetch(root)
          .then(() => git.sync(root))
          .then((n) => live && setSync(n))
          .catch(() => {});
      }
    });
    return () => {
      live = false;
    };
  }, [root]);

  // Counts change after commits made here or in the terminal.
  useEffect(() => {
    void git.sync(root).then(setSync);
    void git.mergeState(root).then(setMerge);
  }, [root, scm]);

  const refresh = () => useEditor.getState().refreshGit();

  const gitError = (err: unknown) => {
    const code = String((err as Error)?.message ?? err);
    const known = ["auth", "behind", "conflict", "dirty", "offline", "no-remote", "detached", "timeout", "no-upstream", "no-git"];
    return known.includes(code) ? t(`scm.err.${code}`) : t("scm.failed", { error: code });
  };

  const remoteName = sync?.upstream?.split("/")[0] ?? sync?.remotes[0] ?? "origin";

  const doSync = async (what: "push" | "pull" | "fetch"): Promise<boolean> => {
    setSyncing(what);
    try {
      await git[what](root);
      if (what === "push") toast(t("scm.pushed", { remote: remoteName }), "success");
      if (what === "pull") toast(t("scm.pulled"), "success");
      return true;
    } catch (err) {
      toast(gitError(err), "error");
      return false;
    } finally {
      setSyncing(null);
      await loadSync();
      await refresh();
    }
  };

  /** Pull first when the remote is ahead, then push what's here. */
  const syncBoth = async () => {
    if (sync?.behind && !(await doSync("pull"))) return;
    const now = await git.sync(root);
    if (!now?.upstream || now.ahead > 0) await doSync("push");
  };

  const act = async (what: Action, e: Entry) => {
    if (what === "ours" || what === "theirs") {
      const { ok } = await confirmDialog({
        title: t(what === "ours" ? "merge.oursTitle" : "merge.theirsTitle", { name: baseName(e.path) }),
        body: t("merge.sideBody"),
        confirmLabel: t(what === "ours" ? "merge.ours" : "merge.theirs"),
      });
      if (!ok) return;
      setBusy(true);
      try {
        await git.takeSide(root, [e.path], what);
        await useEditor.getState().changed([e.path]);
      } catch (err) {
        toast(t("scm.failed", { error: String(err) }), "error");
      } finally {
        setBusy(false);
        await refresh();
      }
      return;
    }
    if (what === "open") {
      void useEditor
        .getState()
        .open(e.path)
        .catch((err) => toast(String(err), "error"));
      return;
    }
    await run(what, [e]);
  };

  const run = async (what: "stage" | "unstage" | "discard", list: Entry[]) => {
    if (!list.length) return;
    if (what === "discard") {
      const { ok } = await confirmDialog({
        title: list.length === 1 ? t("scm.discardOne", { name: baseName(list[0].path) }) : t("scm.discardMany", { count: list.length }),
        body: t("scm.discardBody"),
        confirmLabel: t("scm.discard"),
        danger: true,
      });
      if (!ok) return;
    }
    setBusy(true);
    try {
      const paths = list.map((e) => e.path);
      if (what === "stage") await git.stage(root, paths);
      else if (what === "unstage") await git.unstage(root, paths);
      else {
        const untracked = list.filter((e) => e.code === "U").map((e) => e.path);
        const tracked = list.filter((e) => e.code !== "U").map((e) => e.path);
        await git.discard(root, tracked, untracked);
      }
    } catch (err) {
      toast(t("scm.failed", { error: String(err) }), "error");
    } finally {
      setBusy(false);
      await refresh();
    }
  };

  const commit = async (andPush = false) => {
    if (!message.trim() || busy) return;
    let staged = scm?.staged ?? [];
    // Nothing staged: commit every change, like VS Code's "smart commit".
    if (!staged.length && scm?.unstaged.length) {
      const { ok } = await confirmDialog({
        title: t("scm.stageAllTitle"),
        body: t("scm.stageAllBody"),
        confirmLabel: t("scm.commit"),
      });
      if (!ok) return;
      await run("stage", scm.unstaged);
      staged = scm.unstaged;
    }
    if (!staged.length) return;
    setBusy(true);
    try {
      await git.commit(root, message);
      setMessage("");
      if (!andPush) toast(t("scm.committed"), "success");
    } catch (err) {
      toast(t("scm.failed", { error: String(err) }), "error");
      andPush = false;
    } finally {
      setBusy(false);
      await refresh();
    }
    if (andPush) await syncBoth();
  };

  const finishMerge = async (how: "continue" | "abort") => {
    if (how === "abort") {
      const { ok } = await confirmDialog({
        title: t(`merge.abortTitle.${merge.kind}`),
        body: t("merge.abortBody"),
        confirmLabel: t("merge.abort"),
        danger: true,
      });
      if (!ok) return;
    }
    setBusy(true);
    try {
      if (how === "abort") await git.mergeAbort(root);
      else await git.mergeContinue(root);
      toast(t(how === "abort" ? "merge.aborted" : "merge.done"), "success");
    } catch (err) {
      toast(gitError(err), "error");
    } finally {
      setBusy(false);
      await refresh();
      await useEditor.getState().changed(["*"]);
      await loadSync();
    }
  };

  /** Puts every change aside; the commit box text (if any) names the stash. */
  const stashAll = async () => {
    setBusy(true);
    try {
      await git.stash(root, message.trim().split("\n")[0]);
      toast(t("stash.done"), "success");
      await useEditor.getState().changed(["*"]);
    } catch (err) {
      const code = String((err as Error)?.message ?? err);
      toast(code === "nothing" ? t("stash.nothing") : t("scm.failed", { error: code }), "error");
    } finally {
      setBusy(false);
      await refresh();
    }
  };

  const runReview = async () => {
    setReviewing(true);
    try {
      setReview(await requestCommitMessage(root, "review"));
    } catch (err) {
      toast(t("review.failed", { error: String((err as Error)?.message ?? err) }), "error");
    } finally {
      setReviewing(false);
    }
  };

  const writeMessage = async () => {
    setWriting(true);
    try {
      const text = await requestCommitMessage(root);
      if (text.trim()) {
        setMessage(text.trim());
        box.current?.focus();
      }
    } catch (err) {
      toast(t("scm.aiFailed", { error: String(err) }), "error");
    } finally {
      setWriting(false);
    }
  };

  const section = (id: string, title: string, list: Entry[], staged: boolean) => {
    if (!list.length) return null;
    const open = !closed.has(id);
    return (
      <div role="treeitem" aria-expanded={open}>
        <div
          className="ide-row group flex h-[22px] cursor-pointer items-center gap-1 ps-1 pe-2 text-[11px] font-semibold tracking-wide uppercase select-none"
          onClick={() =>
            setClosed((c) => {
              const n = new Set(c);
              if (n.has(id)) n.delete(id);
              else n.add(id);
              return n;
            })
          }
        >
          <ChevronRight className={cx("size-4 shrink-0 rtl:-scale-x-100", open && "rotate-90 rtl:rotate-90")} />
          <span className="flex-1 truncate">{title}</span>
          <span className="hidden items-center gap-0.5 normal-case group-hover:flex">
            {!staged && (
              <button
                type="button"
                title={t("scm.discardAll")}
                aria-label={t("scm.discardAll")}
                disabled={busy}
                className="grid size-5 place-items-center rounded hover:bg-hover"
                onClick={(e) => {
                  e.stopPropagation();
                  void run("discard", list);
                }}
              >
                <RotateCcw className="size-3.5" />
              </button>
            )}
            <button
              type="button"
              title={staged ? t("scm.unstageAll") : t("scm.stageAll")}
              aria-label={staged ? t("scm.unstageAll") : t("scm.stageAll")}
              disabled={busy}
              className="grid size-5 place-items-center rounded hover:bg-hover"
              onClick={(e) => {
                e.stopPropagation();
                void run(staged ? "unstage" : "stage", list);
              }}
            >
              {staged ? <X className="size-3.5" /> : <Plus className="size-3.5" />}
            </button>
          </span>
          <span className="ide-search-count rounded-full px-1.5 text-[10px] font-normal">{list.length}</span>
        </div>
        {open && list.map((e) => <Row key={`${id}:${e.path}`} entry={e} staged={staged} busy={busy} onAction={(w, x) => void act(w, x)} />)}
      </div>
    );
  };

  const header = (
    <div className="flex h-[35px] shrink-0 items-center ps-5 pe-2 text-[11px] tracking-wide uppercase">
      <span className="flex-1 truncate">{t("scm.title")}</span>
      {busy && <Spinner className="me-1 size-3" />}
      {!!scm?.repo && (
        <button
          type="button"
          title={t("stash.push")}
          aria-label={t("stash.push")}
          disabled={busy || !(scm.staged.length + scm.unstaged.length) || !!merge.kind}
          className="grid size-6 place-items-center rounded hover:bg-hover disabled:opacity-40"
          onClick={() => void stashAll()}
        >
          <Archive className="size-3.5" />
        </button>
      )}
      <button
        type="button"
        title={t("ide.refresh")}
        aria-label={t("ide.refresh")}
        className="grid size-6 place-items-center rounded hover:bg-hover"
        onClick={() => void refresh()}
      >
        <RefreshCw className="size-3.5" />
      </button>
    </div>
  );

  if (!scm) {
    return (
      <div className="flex h-full flex-col">
        {header}
        <div className="grid flex-1 place-items-center">
          <Spinner className="size-4" />
        </div>
      </div>
    );
  }

  if (!scm.repo) {
    return (
      <div className="flex h-full flex-col">
        {header}
        <p className="px-5 py-2 text-[13px] text-muted">{t("scm.noRepo")}</p>
        <div className="px-5">
          <Button size="sm" variant="ghost" onClick={() => void native.openUrl("https://git-scm.com/downloads").catch(() => {})}>
            {t("scm.getGit")}
          </Button>
        </div>
      </div>
    );
  }

  const total = scm.staged.length + scm.unstaged.length;
  const conflicts = scm.unstaged.filter((e) => e.code === "C");
  const changes = scm.unstaged.filter((e) => e.code !== "C");
  return (
    <div className="flex h-full min-h-0 flex-col">
      {header}
      <div className="shrink-0 space-y-1.5 px-3 pb-2">
        <div className="ide-search-box relative rounded-sm">
          <textarea
            ref={box}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
                e.preventDefault();
                void commit(e.shiftKey);
              }
            }}
            rows={Math.min(6, Math.max(1, message.split("\n").length))}
            placeholder={t("scm.messagePlaceholder", { branch: scm.branch || "HEAD" })}
            aria-label={t("scm.message")}
            spellCheck={false}
            className="block w-full resize-none bg-transparent py-1 ps-2 pe-7 text-[13px] outline-none"
          />
          <button
            type="button"
            title={t("scm.writeMessage")}
            aria-label={t("scm.writeMessage")}
            disabled={writing || total === 0}
            onClick={() => void writeMessage()}
            className="absolute end-1 top-1 grid size-5 place-items-center rounded hover:bg-hover disabled:opacity-40"
          >
            {writing ? <Spinner className="size-3" /> : <Sparkles className="size-3.5" />}
          </button>
        </div>
        <div className="flex gap-1">
          <Button size="sm" className="min-w-0 flex-1 justify-center" disabled={busy || !!syncing || !message.trim() || total === 0} onClick={() => void commit()}>
            <Check className="size-3.5" />
            {scm.staged.length ? t("scm.commit") : t("scm.commitAll")}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            title={t("review.button")}
            aria-label={t("review.button")}
            disabled={reviewing || total === 0}
            onClick={() => void runReview()}
          >
            {reviewing ? <Spinner className="size-3" /> : <ShieldCheck className="size-3.5" />}
          </Button>
          {!!sync?.remotes.length && (
            <Button
              size="sm"
              title={`${t("scm.commitPush")} (Ctrl+Shift+Enter)`}
              aria-label={t("scm.commitPush")}
              disabled={busy || !!syncing || !message.trim() || total === 0}
              onClick={() => void commit(true)}
            >
              <ArrowUp className="size-3.5" />
            </Button>
          )}
        </div>
        {sync && !sync.remotes.length ? (
          <p className="px-0.5 text-[12px] text-faint">{t("scm.noRemote")}</p>
        ) : sync && sync.on_branch ? (
          <div className="flex items-center gap-1">
            {!sync.upstream ? (
              <Button size="sm" className="flex-1 justify-center" disabled={busy || !!syncing} loading={syncing === "push"} onClick={() => void doSync("push")}>
                <ArrowUp className="size-3.5" />
                {t("scm.publish", { remote: remoteName })}
              </Button>
            ) : (
              <>
                <Button
                  size="sm"
                  variant="ghost"
                  className="flex-1 justify-center"
                  title={t("scm.pullHint", { count: sync.behind, remote: sync.upstream })}
                  disabled={busy || !!syncing || !sync.behind}
                  loading={syncing === "pull"}
                  onClick={() => void doSync("pull")}
                >
                  <ArrowDown className="size-3.5" />
                  {t("scm.pull")}
                  <span className="tabular-nums">{sync.behind}</span>
                </Button>
                <Button
                  size="sm"
                  variant={sync.ahead ? "primary" : "ghost"}
                  className="flex-1 justify-center"
                  title={t("scm.pushHint", { count: sync.ahead, remote: sync.upstream })}
                  disabled={busy || !!syncing || !sync.ahead}
                  loading={syncing === "push"}
                  onClick={() => void (sync.behind ? syncBoth() : doSync("push"))}
                >
                  <ArrowUp className="size-3.5" />
                  {t("scm.push")}
                  <span className="tabular-nums">{sync.ahead}</span>
                </Button>
                <button
                  type="button"
                  title={t("scm.fetch")}
                  aria-label={t("scm.fetch")}
                  disabled={!!syncing}
                  className="grid size-7 shrink-0 place-items-center rounded hover:bg-hover disabled:opacity-40"
                  onClick={() => void doSync("fetch")}
                >
                  {syncing === "fetch" ? <Spinner className="size-3" /> : <RefreshCw className="size-3.5" />}
                </button>
              </>
            )}
          </div>
        ) : null}
      </div>
      <ReviewDialog text={review} onClose={() => setReview(null)} />
      {merge.kind && (
        <div className="mx-3 mb-2 shrink-0 rounded border border-[var(--ide-gutter-modified)] px-2.5 py-2 text-[12px]" role="status">
          <div className="flex items-start gap-1.5">
            <AlertTriangle className="mt-px size-3.5 shrink-0 text-[var(--ide-gutter-modified)]" />
            <span>{conflicts.length ? t(`merge.banner.${merge.kind}`, { count: conflicts.length }) : t("merge.ready")}</span>
          </div>
          <div className="mt-2 flex gap-1">
            <Button size="sm" className="flex-1 justify-center" disabled={busy || conflicts.length > 0} onClick={() => void finishMerge("continue")}>
              <Check className="size-3.5" />
              {t(`merge.continue.${merge.kind}`)}
            </Button>
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => void finishMerge("abort")}>
              {t("merge.abort")}
            </Button>
          </div>
        </div>
      )}
      <div className="ide-tree min-h-0 flex-1 overflow-y-auto pb-2 text-[13px]" role="tree" aria-label={t("scm.title")}>
        <TasksSection />
        {total === 0 && <p className="px-5 py-1 text-muted">{t("scm.clean")}</p>}
        {section("conflicts", t("merge.conflicts"), conflicts, false)}
        {section("staged", t("scm.staged"), scm.staged, true)}
        {section("changes", t("scm.changes"), changes, false)}
        <StashSection />
        <HistorySection />
      </div>
    </div>
  );
}

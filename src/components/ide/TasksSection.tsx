// Tasks in the source control view: each task is its own git branch in its own folder
// (a worktree), so the AI can work on it without touching the main checkout. Finishing a
// task merges it back or throws it away.

import { useCallback, useEffect, useState } from "react";
import { create } from "zustand";
import { emit } from "@tauri-apps/api/event";
import { useT } from "@/i18n";
import { useEditor } from "@/store/editor";
import { tasks as taskApi, type TaskInfo, type TaskList } from "@/lib/workspace";
import { Button, Spinner, cx } from "../ui";
import { Check, ChevronRight, FolderOpen, GitBranch, Plus, Trash2 } from "../icons";
import { confirmDialog, toast } from "../feedback";
import { ideTrack } from "@/lib/ideTrack";

/** Asks the main window to open a project (and forget a finished task's folder). */
function switchProject(open: string, forget?: string) {
  void emit("ide-task-switch", { open, forget }).catch(() => {});
}

const errorText = (e: unknown) => String((e as Error)?.message ?? e);

/**
 * Bumped when a task starts or ends. Finishing a task switches the project, which mounts a
 * new panel; this makes that panel read the list again once the task is really gone.
 */
const useTasksEpoch = create<{ n: number }>(() => ({ n: 0 }));
const bumpTasks = () => useTasksEpoch.setState((s) => ({ n: s.n + 1 }));

export function TasksSection() {
  const t = useT();
  const root = useEditor((s) => s.root);
  const gitEpoch = useEditor((s) => s.gitEpoch);
  const tasksEpoch = useTasksEpoch((s) => s.n);
  const [list, setList] = useState<TaskList | null>(null);
  const [open, setOpen] = useState(true);
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState<string | null>(null);

  const refresh = useCallback(() => {
    if (!root) return;
    void taskApi.list(root).then(setList);
  }, [root]);

  useEffect(() => {
    refresh();
  }, [refresh, gitEpoch, tasksEpoch]);

  if (!list?.repo) return null;

  const create = async () => {
    const n = name.trim();
    if (!n || busy) return;
    setBusy("new");
    try {
      const task = await taskApi.create(root, n);
      ideTrack("task.create");
      setNaming(false);
      setName("");
      toast(t("tasks.created", { name: task.name, branch: task.branch }), "success");
      switchProject(task.path);
      bumpTasks();
    } catch (e) {
      const msg = errorText(e);
      toast(
        msg === "exists" ? t("tasks.exists") : msg === "bad-name" ? t("tasks.badName") : t("tasks.failed", { error: msg }),
        "error",
      );
    } finally {
      setBusy(null);
    }
  };

  const finish = async (task: TaskInfo, merge: boolean) => {
    const { ok } = await confirmDialog(
      merge
        ? {
            title: t("tasks.mergeTitle", { name: task.name }),
            body: t("tasks.mergeBody", { branch: task.branch, changes: task.changes }),
            confirmLabel: t("tasks.merge"),
          }
        : {
            title: t("tasks.discardTitle", { name: task.name }),
            body: t("tasks.discardBody", { branch: task.branch }),
            confirmLabel: t("tasks.discard"),
            danger: true,
          },
    );
    if (!ok) return;
    setBusy(task.name);
    // Inside the task's own folder: go back to the main project first, so nothing here
    // still has the folder open when it's removed.
    const inside = list.current === task.name;
    if (inside) {
      switchProject(list.main, task.path);
      await new Promise((r) => setTimeout(r, 1200));
    }
    try {
      await taskApi.finish(inside ? list.main : root, task.name, merge, t("tasks.commitMessage", { name: task.name }));
      if (!inside) switchProject(root, task.path);
      ideTrack(merge ? "task.merge" : "task.discard");
      toast(merge ? t("tasks.merged", { name: task.name }) : t("tasks.discarded", { name: task.name }), "success");
    } catch (e) {
      const msg = errorText(e);
      if (msg.startsWith("merge-failed")) toast(t("tasks.conflict", { name: task.name }), "error");
      else if (msg.startsWith("merged-remove-failed")) toast(t("tasks.mergedNotRemoved", { name: task.name }), "info");
      else toast(t("tasks.failed", { error: msg }), "error");
      // A failed merge leaves the task as it was: go back to it.
      if (inside && msg.startsWith("merge-failed")) switchProject(task.path);
    } finally {
      setBusy(null);
      bumpTasks();
    }
  };

  const current = list.tasks.find((x) => x.name === list.current);

  return (
    <div className="mb-1">
      <div className="ide-row group flex h-[22px] items-center gap-1 ps-1 pe-2 text-[11px] font-semibold tracking-wide uppercase">
        <button type="button" className="flex min-w-0 flex-1 items-center gap-0.5" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
          <ChevronRight className={cx("size-4 shrink-0 rtl:-scale-x-100", open && "rotate-90 rtl:rotate-90")} />
          <span className="truncate">{t("tasks.title")}</span>
          {list.tasks.length > 0 && <span className="ide-search-count ms-1 rounded-full px-1.5 font-normal normal-case">{list.tasks.length}</span>}
        </button>
        <button
          type="button"
          title={t("tasks.new")}
          aria-label={t("tasks.new")}
          onClick={() => {
            setOpen(true);
            setNaming(true);
          }}
          className="grid size-5 place-items-center rounded hover:bg-hover"
        >
          <Plus className="size-3.5" />
        </button>
      </div>
      {open && (
        <div className="space-y-1 px-3 pt-1 pb-2">
          {current && (
            <div className="rounded-md border border-accent/40 bg-accent-soft px-2 py-1.5 text-[12px]">
              <div className="flex items-center gap-1.5 font-medium text-accent">
                <GitBranch className="size-3.5 shrink-0" />
                <span className="truncate">{t("tasks.inTask", { name: current.name })}</span>
              </div>
              <div className="mt-1.5 flex gap-1.5">
                <Button size="sm" className="h-6 flex-1 px-2 text-[12px]" disabled={!!busy} onClick={() => void finish(current, true)}>
                  {busy === current.name ? <Spinner className="size-3" /> : <Check className="size-3.5" />}
                  {t("tasks.merge")}
                </Button>
                <Button size="sm" variant="ghost" className="h-6 px-2 text-[12px]" disabled={!!busy} onClick={() => void finish(current, false)}>
                  <Trash2 className="size-3.5" />
                  {t("tasks.discard")}
                </Button>
              </div>
            </div>
          )}
          {naming && (
            <div className="flex items-center gap-1">
              <input
                autoFocus
                value={name}
                onChange={(e) => setName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") void create();
                  if (e.key === "Escape") {
                    setNaming(false);
                    setName("");
                  }
                }}
                placeholder={t("tasks.namePlaceholder")}
                aria-label={t("tasks.name")}
                spellCheck={false}
                className="ide-search-box h-6 min-w-0 flex-1 rounded-sm px-1.5 text-[13px] outline-none"
              />
              <Button size="sm" className="h-6 px-2 text-[12px]" disabled={!name.trim() || !!busy} onClick={() => void create()}>
                {busy === "new" ? <Spinner className="size-3" /> : t("tasks.start")}
              </Button>
            </div>
          )}
          {!list.tasks.length && !naming && <p className="text-[12px] text-muted">{t("tasks.empty")}</p>}
          {list.tasks
            .filter((x) => x.name !== list.current)
            .map((task) => (
              <div key={task.name} className="group flex items-center gap-1.5 text-[13px]">
                <GitBranch className="size-3.5 shrink-0 opacity-70" />
                <div className="min-w-0 flex-1">
                  <div className="truncate" title={task.branch}>
                    {task.name}
                  </div>
                  <div className="truncate text-[11px] text-faint">
                    {t("tasks.status", { changes: task.changes, commits: task.ahead })}
                  </div>
                </div>
                {busy === task.name ? (
                  <Spinner className="size-3.5" />
                ) : (
                  <div className="flex shrink-0 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
                    <button type="button" title={t("tasks.open")} aria-label={t("tasks.open")} onClick={() => switchProject(task.path)} className="grid size-6 place-items-center rounded hover:bg-hover">
                      <FolderOpen className="size-3.5" />
                    </button>
                    <button type="button" title={t("tasks.merge")} aria-label={t("tasks.merge")} disabled={!!busy} onClick={() => void finish(task, true)} className="grid size-6 place-items-center rounded hover:bg-hover">
                      <Check className="size-3.5" />
                    </button>
                    <button type="button" title={t("tasks.discard")} aria-label={t("tasks.discard")} disabled={!!busy} onClick={() => void finish(task, false)} className="grid size-6 place-items-center rounded hover:bg-hover">
                      <Trash2 className="size-3.5" />
                    </button>
                  </div>
                )}
              </div>
            ))}
          {list.current && (
            <button type="button" className="text-[12px] text-accent hover:underline" onClick={() => switchProject(list.main)}>
              {t("tasks.backToMain")}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

// Source control → Stashes: changes put aside with "Stash changes" (or before switching
// branches). Open one to see its files and diffs; apply it, pop it (apply and remove) or drop it.

import { useCallback, useEffect, useState } from "react";
import { useT } from "@/i18n";
import { useEditor } from "@/store/editor";
import { git, type GitStash } from "@/lib/workspace";
import { formatDateTime, formatRelative } from "@/lib/format";
import { Spinner, cx } from "../ui";
import { confirmDialog, toast } from "../feedback";
import { ArchiveRestore, ChevronRight, Download, Trash2 } from "../icons";
import { CommitFiles } from "./HistorySection";

/** "On main: fix login" / "WIP on main: abc123 subject" → { branch: "main", text: "fix login" } */
export function stashLabel(message: string): { branch: string; text: string } {
  const m = /^(?:WIP on|On) ([^:]+): (.*)$/.exec(message);
  if (!m) return { branch: "", text: message };
  // Git's automatic message starts with the short hash of the commit it was made on.
  const text = message.startsWith("WIP on") ? m[2].replace(/^[0-9a-f]{7,40} /, "") : m[2];
  return { branch: m[1], text };
}

function StashRow({ s, root, busy, onAction }: { s: GitStash; root: string; busy: boolean; onAction: (what: "apply" | "pop" | "drop", s: GitStash) => void }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const { branch, text } = stashLabel(s.message);
  const when = s.time * 1000;
  const btn = (label: string, icon: React.ReactNode, what: "apply" | "pop" | "drop") => (
    <button
      type="button"
      title={label}
      aria-label={label}
      disabled={busy}
      className="grid size-5 place-items-center rounded hover:bg-hover disabled:opacity-40"
      onClick={(e) => {
        e.stopPropagation();
        onAction(what, s);
      }}
    >
      {icon}
    </button>
  );
  return (
    <div role="treeitem" aria-expanded={open}>
      <div
        className="ide-row group flex h-[22px] cursor-pointer items-center gap-1.5 ps-4 pe-2 select-none"
        title={`${s.message}\n${formatDateTime(when)}`}
        onClick={() => setOpen((o) => !o)}
      >
        <ChevronRight className={cx("size-3.5 shrink-0 text-faint rtl:-scale-x-100", open && "rotate-90 rtl:rotate-90")} />
        <span className="min-w-0 truncate">{text || t("stash.untitled")}</span>
        {branch && <span className="ide-history-ref shrink-0 rounded px-1 text-[10.5px]">{branch}</span>}
        <span className="flex-1" />
        <span className="hidden items-center gap-0.5 group-hover:flex">
          {btn(t("stash.apply"), <Download className="size-3.5" />, "apply")}
          {btn(t("stash.pop"), <ArchiveRestore className="size-3.5" />, "pop")}
          {btn(t("stash.drop"), <Trash2 className="size-3.5" />, "drop")}
        </span>
        <span className="shrink-0 text-[11.5px] text-faint group-hover:hidden">{formatRelative(when)}</span>
      </div>
      {open && <CommitFiles root={root} hash={s.hash} short={`stash@{${s.index}}`} subject={text} />}
    </div>
  );
}

export function StashSection() {
  const t = useT();
  const root = useEditor((s) => s.root);
  const scm = useEditor((s) => s.scm);
  const [open, setOpen] = useState(true);
  const [list, setList] = useState<GitStash[]>([]);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => git.stashes(root).then(setList), [root]);

  // Stashes change with stash, pop and branch switches, which all change the status too.
  useEffect(() => {
    void load();
  }, [load, scm]);

  const act = async (what: "apply" | "pop" | "drop", s: GitStash) => {
    if (what === "drop") {
      const { ok } = await confirmDialog({
        title: t("stash.dropTitle"),
        body: t("stash.dropBody", { name: stashLabel(s.message).text || t("stash.untitled") }),
        confirmLabel: t("stash.drop"),
        danger: true,
      });
      if (!ok) return;
    }
    setBusy(true);
    try {
      if (what === "drop") await git.stashDrop(root, s.index);
      else await git.stashApply(root, s.index, what === "pop");
      if (what !== "drop") toast(t(what === "pop" ? "stash.popped" : "stash.applied"), "success");
    } catch (e) {
      const code = String((e as Error)?.message ?? e);
      // A pop that hit conflicts keeps the stash; the conflicts show under Merge conflicts.
      if (code === "conflict") toast(t("stash.conflict"), "error");
      else if (code === "dirty") toast(t("stash.dirty"), "error");
      else toast(t("scm.failed", { error: code }), "error");
    } finally {
      setBusy(false);
      await useEditor.getState().refreshGit();
      await useEditor.getState().changed(["*"]);
      await load();
    }
  };

  if (!list.length) return null;
  return (
    <div role="treeitem" aria-expanded={open}>
      <div
        className="ide-row flex h-[22px] cursor-pointer items-center gap-1 ps-1 pe-2 text-[11px] font-semibold tracking-wide uppercase select-none"
        onClick={() => setOpen((o) => !o)}
      >
        <ChevronRight className={cx("size-4 shrink-0 rtl:-scale-x-100", open && "rotate-90 rtl:rotate-90")} />
        <span className="flex-1 truncate">{t("stash.title")}</span>
        {busy && <Spinner className="me-1 size-3" />}
        <span className="ide-search-count rounded-full px-1.5 text-[10px] font-normal">{list.length}</span>
      </div>
      {open && list.map((s) => <StashRow key={s.hash} s={s} root={root} busy={busy} onAction={(w, x) => void act(w, x)} />)}
    </div>
  );
}

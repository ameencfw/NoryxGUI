// Git in the status bar: the current branch (click to switch or create one) and who last
// changed the line under the cursor (click to see that commit's change to this file).

import { useEffect, useMemo, useRef, useState } from "react";
import { useT } from "@/i18n";
import { useEditor, type Tab } from "@/store/editor";
import { git, type GitBlame, type GitBranch as Branch } from "@/lib/workspace";
import { formatDateTime, formatRelative } from "@/lib/format";
import { Spinner, cx } from "../ui";
import { confirmDialog, toast } from "../feedback";
import { Check, GitBranch, Plus } from "../icons";

const item = "flex h-full items-center gap-1 px-[5px] hover:bg-hover";

function branchError(t: ReturnType<typeof useT>, e: unknown): string {
  const code = String((e as Error)?.message ?? e);
  if (code === "bad-branch") return t("branch.badName");
  if (code === "dirty") return t("branch.dirty");
  return t("scm.failed", { error: code });
}

function BranchPicker({ onClose }: { onClose: () => void }) {
  const t = useT();
  const root = useEditor((s) => s.root);
  const [list, setList] = useState<Branch[] | null>(null);
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    git
      .branches(root)
      .then(setList)
      .catch((e) => {
        toast(String(e), "error");
        onClose();
      });
  }, [root, onClose]);

  // Close on a click outside.
  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) onClose();
    };
    window.addEventListener("mousedown", onDown);
    return () => window.removeEventListener("mousedown", onDown);
  }, [onClose]);

  const q = query.trim();
  const shown = useMemo(() => (list ?? []).filter((b) => b.name.toLowerCase().includes(q.toLowerCase())), [list, q]);
  const canCreate = !!q && !(list ?? []).some((b) => !b.remote && b.name === q);
  const rows: ({ kind: "create" } | { kind: "branch"; b: Branch })[] = [
    ...(canCreate ? [{ kind: "create" as const }] : []),
    ...shown.map((b) => ({ kind: "branch" as const, b })),
  ];

  const after = async () => {
    await useEditor.getState().refreshGit();
    await useEditor.getState().changed(["*"]);
  };

  const pick = async (row: (typeof rows)[number] | undefined) => {
    if (!row || busy) return;
    if (row.kind === "branch" && row.b.current) return onClose();
    setBusy(true);
    try {
      if (row.kind === "create") {
        await git.createBranch(root, q);
        toast(t("branch.created", { name: q }), "success");
      } else {
        await git.switchBranch(root, row.b.name, row.b.remote);
        toast(t("branch.switched", { name: row.b.remote ? row.b.name.split("/").slice(1).join("/") : row.b.name }), "success");
      }
      onClose();
      await after();
    } catch (e) {
      const code = String((e as Error)?.message ?? e);
      if (code === "dirty" && row.kind === "branch") await stashAndSwitch(row.b);
      else toast(branchError(t, e), "error");
    } finally {
      setBusy(false);
    }
  };

  /** Your changes would be overwritten: offer to put them aside (Source Control → Stashes) first. */
  const stashAndSwitch = async (b: Branch) => {
    const name = b.remote ? b.name.split("/").slice(1).join("/") : b.name;
    const { ok } = await confirmDialog({
      title: t("stash.switchTitle", { name }),
      body: t("stash.switchBody"),
      confirmLabel: t("stash.switchConfirm"),
    });
    if (!ok) return;
    try {
      await git.stash(root, t("stash.autoMessage", { name }));
      await git.switchBranch(root, b.name, b.remote);
      toast(t("stash.switched", { name }), "success");
      onClose();
      await after();
    } catch (e) {
      toast(branchError(t, e), "error");
      await after();
    }
  };

  return (
    <div
      ref={box}
      role="dialog"
      aria-label={t("branch.title")}
      className="fixed bottom-7 start-2 z-50 w-80 overflow-hidden rounded-lg border border-border-strong bg-elevated text-[13px] shadow-xl"
    >
      <div className="flex items-center gap-2 border-b border-border px-3 py-2">
        <GitBranch className="size-3.5 text-faint" />
        <input
          autoFocus
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setIndex(0);
          }}
          onKeyDown={(e) => {
            if (e.key === "Escape") onClose();
            else if (e.key === "ArrowDown") setIndex((i) => Math.min(rows.length - 1, i + 1));
            else if (e.key === "ArrowUp") setIndex((i) => Math.max(0, i - 1));
            else if (e.key === "Enter") void pick(rows[index]);
            else return;
            e.preventDefault();
          }}
          placeholder={t("branch.placeholder")}
          aria-label={t("branch.placeholder")}
          spellCheck={false}
          className="min-w-0 flex-1 bg-transparent outline-none"
        />
        {busy && <Spinner className="size-3" />}
      </div>
      <div className="max-h-72 overflow-y-auto py-1" role="listbox">
        {list === null && (
          <div className="grid h-10 place-items-center">
            <Spinner className="size-3.5" />
          </div>
        )}
        {rows.map((row, i) => (
          <button
            key={row.kind === "create" ? "+create" : `${row.b.remote}:${row.b.name}`}
            type="button"
            role="option"
            aria-selected={i === index}
            onMouseEnter={() => setIndex(i)}
            onClick={() => void pick(row)}
            className={cx("flex w-full items-center gap-2 px-3 py-1.5 text-start", i === index && "bg-hover")}
          >
            {row.kind === "create" ? (
              <>
                <Plus className="size-3.5 text-accent" />
                <span className="truncate">{t("branch.create", { name: q })}</span>
              </>
            ) : (
              <>
                {row.b.current ? <Check className="size-3.5 text-accent" /> : <GitBranch className="size-3.5 text-faint" />}
                <span className="min-w-0 flex-1 truncate font-mono text-[12.5px]">{row.b.name}</span>
                {row.b.remote && <span className="shrink-0 text-[11px] text-faint">{t("branch.remote")}</span>}
                <span className="shrink-0 text-[11px] text-faint">{formatRelative(row.b.time * 1000)}</span>
              </>
            )}
          </button>
        ))}
        {list && !rows.length && <p className="px-3 py-2 text-muted">{t("branch.none")}</p>}
      </div>
    </div>
  );
}

/** "⎇ main" at the left of the status bar. */
export function BranchStatus() {
  const t = useT();
  const scm = useEditor((s) => s.scm);
  const [open, setOpen] = useState(false);
  if (!scm?.repo) return null;
  return (
    <>
      <button type="button" className={item} title={t("branch.title")} onClick={() => setOpen((o) => !o)}>
        <GitBranch className="size-3.5" />
        <span className="max-w-48 truncate">{scm.branch || t("branch.detached")}</span>
      </button>
      {open && <BranchPicker onClose={() => setOpen(false)} />}
    </>
  );
}

/** "Ameen, 3 days ago" for the line under the cursor (saved files only). */
export function BlameStatus({ tab }: { tab: Tab }) {
  const t = useT();
  const root = useEditor((s) => s.root);
  const line = useEditor((s) => s.cursor.line);
  const repo = useEditor((s) => !!s.scm?.repo);
  const [blame, setBlame] = useState<GitBlame | null>(null);

  useEffect(() => {
    setBlame(null);
    if (!repo || tab.dirty || tab.kind !== "text") return;
    let live = true;
    const timer = setTimeout(() => {
      void git.blame(root, tab.path, line).then((b) => live && setBlame(b));
    }, 450);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [root, tab.path, tab.dirty, tab.kind, tab.mtime, line, repo]);

  if (!blame) return null;
  if (blame.uncommitted) return <span className={cx(item, "text-faint")}>{t("blame.uncommitted")}</span>;
  const when = blame.time * 1000;
  return (
    <button
      type="button"
      className={item}
      title={`${blame.subject}\n${blame.author} · ${formatDateTime(when)}\n${blame.hash.slice(0, 10)}\n\n${t("blame.open")}`}
      onClick={() =>
        useEditor.setState({ diff: { path: tab.path, staged: false, commit: { hash: blame.hash, short: blame.hash.slice(0, 7), subject: blame.subject } } })
      }
    >
      <span className="max-w-56 truncate">{t("blame.by", { author: blame.author, when: formatRelative(when) })}</span>
    </button>
  );
}

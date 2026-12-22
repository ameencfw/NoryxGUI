// Source control → History: the project's commits, newest first. Open a commit to see the
// files it changed; click a file for a side-by-side diff of that commit.

import { useCallback, useEffect, useState } from "react";
import { useT } from "@/i18n";
import { useEditor } from "@/store/editor";
import { git, baseName, parentOf, type GitCommit, type GitCommitFile } from "@/lib/workspace";
import { formatDateTime, formatRelative } from "@/lib/format";
import { Spinner, cx } from "../ui";
import { toast } from "../feedback";
import { ChevronRight, Copy } from "../icons";
import { FileIcon } from "./FileIcon";
import { NewBadge } from "../NewBadge";

const PAGE = 50;

/** "HEAD -> main, origin/main, tag: v1" → ["main", "origin/main", "v1"] */
function refNames(refs: string): string[] {
  return refs
    .split(",")
    .map((r) => r.trim().replace(/^HEAD -> /, "").replace(/^tag: /, ""))
    .filter((r) => r && r !== "HEAD" && !r.endsWith("/HEAD"));
}

/** The files a commit (or stash) changed; click one for its diff. Loads when shown. */
export function CommitFiles({ root, hash, short, subject }: { root: string; hash: string; short: string; subject: string }) {
  const t = useT();
  const diff = useEditor((s) => s.diff);
  const [files, setFiles] = useState<GitCommitFile[] | null>(null);

  useEffect(() => {
    let live = true;
    git
      .commitFiles(root, hash)
      .then((f) => live && setFiles(f))
      .catch((e) => {
        if (!live) return;
        setFiles([]);
        toast(String(e), "error");
      });
    return () => {
      live = false;
    };
  }, [root, hash]);

  if (files === null)
    return (
      <div className="flex h-[22px] items-center ps-10">
        <Spinner className="size-3" />
      </div>
    );
  if (!files.length) return <p className="ps-10 pe-2 text-[12px] text-faint">{t("history.noFiles")}</p>;
  return (
    <>
      {files.map((f) => {
        const active = diff?.commit?.hash === hash && diff.path === f.path;
        return (
          <div
            key={f.path}
            role="treeitem"
            title={f.old ? `${f.old} → ${f.path}` : f.path}
            className={cx("ide-row flex h-[22px] cursor-pointer items-center gap-1.5 ps-10 pe-2 select-none", active && "ide-row-selected")}
            onClick={() => useEditor.setState({ diff: { path: f.path, staged: false, commit: { hash, short, subject, old: f.old } } })}
          >
            <FileIcon name={baseName(f.path)} />
            <span className={cx("truncate", `ide-git-${f.code}`)}>{baseName(f.path)}</span>
            <span className="min-w-0 flex-1 truncate text-[12px] text-faint">{parentOf(f.path)}</span>
            <span className={cx("ide-git-badge shrink-0 text-[11px] font-medium", `ide-git-${f.code}`)}>{f.code}</span>
          </div>
        );
      })}
    </>
  );
}

function CommitRow({ c, root }: { c: GitCommit; root: string }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const toggle = () => setOpen((o) => !o);

  const copy = (e: React.MouseEvent) => {
    e.stopPropagation();
    void navigator.clipboard.writeText(c.hash).then(() => toast(t("history.copied", { hash: c.short }), "success"));
  };

  const when = c.time * 1000;
  return (
    <div role="treeitem" aria-expanded={open}>
      <div
        className="ide-row group flex h-[22px] cursor-pointer items-center gap-1.5 ps-4 pe-2 select-none"
        title={`${c.subject}\n${c.author} · ${formatDateTime(when)}\n${c.hash}`}
        onClick={toggle}
      >
        <ChevronRight className={cx("size-3.5 shrink-0 text-faint rtl:-scale-x-100", open && "rotate-90 rtl:rotate-90")} />
        <span className="min-w-0 truncate">{c.subject}</span>
        {refNames(c.refs).map((r) => (
          <span key={r} className="ide-history-ref shrink-0 rounded px-1 text-[10.5px]">
            {r}
          </span>
        ))}
        <span className="min-w-0 flex-1 truncate text-[12px] text-faint">{c.author}</span>
        <button
          type="button"
          title={t("history.copy")}
          aria-label={t("history.copy")}
          onClick={copy}
          className="hidden size-5 shrink-0 place-items-center rounded hover:bg-hover group-hover:grid"
        >
          <Copy className="size-3.5" />
        </button>
        <span className="shrink-0 text-[11.5px] text-faint group-hover:hidden">{formatRelative(when)}</span>
      </div>
      {open && <CommitFiles root={root} hash={c.hash} short={c.short} subject={c.subject} />}
    </div>
  );
}

export function HistorySection() {
  const t = useT();
  const root = useEditor((s) => s.root);
  const scm = useEditor((s) => s.scm);
  const [open, setOpen] = useState(false);
  const [commits, setCommits] = useState<GitCommit[] | null>(null);
  const [more, setMore] = useState(false);
  const [loading, setLoading] = useState(false);

  const load = useCallback(
    async (skip: number) => {
      setLoading(true);
      try {
        const page = await git.log(root, skip, PAGE);
        setCommits((c) => (skip ? [...(c ?? []), ...page] : page));
        setMore(page.length === PAGE);
      } catch {
        setCommits([]);
      } finally {
        setLoading(false);
      }
    },
    [root],
  );

  // Fresh list when the section opens, and after commits, pulls or a branch switch.
  useEffect(() => {
    if (open) void load(0);
  }, [open, load, scm?.branch, scm?.staged.length, scm?.unstaged.length]);

  return (
    <div role="treeitem" aria-expanded={open}>
      <div
        className="ide-row flex h-[22px] cursor-pointer items-center gap-1 ps-1 pe-2 text-[11px] font-semibold tracking-wide uppercase select-none"
        onClick={() => setOpen((o) => !o)}
      >
        <ChevronRight className={cx("size-4 shrink-0 rtl:-scale-x-100", open && "rotate-90 rtl:rotate-90")} />
        <span className="truncate">{t("history.title")}</span>
        <NewBadge id="ide.history" />
        <span className="flex-1" />
        {loading && <Spinner className="size-3" />}
      </div>
      {open && commits?.length === 0 && <p className="ps-6 pe-2 py-1 text-[12px] text-muted">{t("history.empty")}</p>}
      {open && commits?.map((c) => <CommitRow key={c.hash} c={c} root={root} />)}
      {open && more && (
        <button
          type="button"
          disabled={loading}
          onClick={() => void load(commits?.length ?? 0)}
          className="ide-row h-[22px] w-full ps-6 text-start text-[12px] text-accent hover:underline disabled:opacity-50"
        >
          {t("history.more")}
        </button>
      )}
    </div>
  );
}

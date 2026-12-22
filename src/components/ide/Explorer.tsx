// Project files in the sidebar (Code mode): open, create, rename, move by dragging,
// delete to the Recycle Bin, and send a file to the chat. Large folders are virtualized.

import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { useVirtualizer } from "@tanstack/react-virtual";
import { useT } from "@/i18n";
import { useEditor } from "@/store/editor";
import { useSettings } from "@/store/settings";
import { baseName, joinRel, parentOf, isWithin, isRemote, remote, ws } from "@/lib/workspace";
import { confirmDialog, toast } from "../feedback";
import { Spinner, cx } from "../ui";
import {
  ChevronRight,
  Columns,
  Copy,
  ExternalLink,
  FilePen,
  FileText,
  FolderPlus,
  MessageSquare,
  Pencil,
  RefreshCw,
  Rows,
  Trash2,
  Download,
  Upload,
} from "../icons";
import { open as openDialog, save as saveDialog } from "@tauri-apps/plugin-dialog";
import { FileIcon, FolderIcon } from "./FileIcon";
import { attachFile } from "./ask";
import RunScripts from "./RunScripts";

interface Row {
  path: string;
  name: string;
  dir: boolean;
  depth: number;
  /** Inline input row for a new file or folder. */
  input?: "file" | "folder";
}

const ROW = 22;
/** Space before the first level and per level, as in VS Code's tree. */
const INDENT_START = 4;
const INDENT = 8;

function useRows(): Row[] {
  const tree = useEditor((s) => s.tree);
  const expanded = useEditor((s) => s.expanded);
  const creating = useEditor((s) => s.creating);
  const hidden = useSettings((s) => s.editorHiddenFiles);
  return useMemo(() => {
    const open = new Set(expanded);
    const rows: Row[] = [];
    const walk = (dir: string, depth: number) => {
      if (creating && creating.dir === dir)
        rows.push({
          path: dir,
          name: "",
          dir: creating.folder,
          depth,
          input: creating.folder ? "folder" : "file",
        });
      for (const e of tree[dir] ?? []) {
        if (!hidden && e.name.startsWith(".")) continue;
        const path = joinRel(dir, e.name);
        rows.push({ path, name: e.name, dir: e.dir, depth });
        if (e.dir && open.has(path)) walk(path, depth + 1);
      }
    };
    walk("", 0);
    return rows;
  }, [tree, expanded, creating, hidden]);
}

function NameInput({ initial, onDone }: { initial: string; onDone: (name: string | null) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  useEffect(() => {
    const el = ref.current!;
    el.focus();
    // Select the name without the extension, like most editors.
    const dot = initial.lastIndexOf(".");
    el.setSelectionRange(0, dot > 0 ? dot : initial.length);
  }, [initial]);
  const finish = (v: string | null) => {
    if (done.current) return;
    done.current = true;
    onDone(v);
  };
  return (
    <input
      ref={ref}
      defaultValue={initial}
      spellCheck={false}
      className="h-[20px] min-w-0 flex-1 border border-accent bg-bg px-1 text-[13px] outline-none"
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Enter") finish(e.currentTarget.value.trim() || null);
        if (e.key === "Escape") finish(null);
      }}
      onBlur={(e) => finish(e.currentTarget.value.trim() || null)}
    />
  );
}

/** Folder new items go into: the selected folder, or the selected file's folder. */
function targetDir(): string {
  const { selected, tree } = useEditor.getState();
  if (!selected) return "";
  const parent = parentOf(selected);
  const isDir = tree[parent]?.find((e) => e.name === baseName(selected))?.dir;
  return isDir ? selected : parent;
}

export function startCreate(folder: boolean) {
  const dir = targetDir();
  if (dir) useEditor.getState().toggleDir(dir, true);
  useEditor.setState({ creating: { dir, folder }, renaming: null });
}

/** Picks files on this computer and copies them into a folder on the server. */
async function uploadInto(dir: string, t: ReturnType<typeof useT>) {
  const picked = await openDialog({ multiple: true, directory: false }).catch(() => null);
  const sources = Array.isArray(picked) ? picked : typeof picked === "string" ? [picked] : [];
  if (!sources.length) return;
  const root = useEditor.getState().root;
  try {
    toast(t("remote.uploading", { count: sources.length }), "info");
    const names = await remote.upload(root, dir, sources);
    if (dir) useEditor.getState().toggleDir(dir, true);
    await useEditor.getState().loadDir(dir);
    toast(t("remote.uploaded", { names: names.join(", ") }), "success");
  } catch (e) {
    toast(t("remote.failed", { error: String(e) }), "error");
  }
}

/** Copies a file from the server to a place the user picks on this computer. */
async function downloadFile(path: string, t: ReturnType<typeof useT>) {
  const dest = await saveDialog({ defaultPath: baseName(path) }).catch(() => null);
  if (!dest) return;
  try {
    await remote.download(useEditor.getState().root, path, dest);
    toast(t("remote.downloaded", { name: baseName(path) }), "success");
  } catch (e) {
    toast(t("remote.failed", { error: String(e) }), "error");
  }
}

async function removePath(path: string, t: ReturnType<typeof useT>) {
  // A server has no Recycle Bin, so deleting there always asks, and says it's for good.
  const onServer = isRemote(useEditor.getState().root);
  if (onServer || useSettings.getState().editorConfirmDelete) {
    const { ok } = await confirmDialog({
      title: t("ide.deleteTitle", { name: baseName(path) }),
      body: onServer ? t("remote.deleteBody") : t("ide.deleteBody"),
      confirmLabel: t("ide.delete"),
      danger: true,
    });
    if (!ok) return;
  }
  try {
    await useEditor.getState().remove(path);
  } catch (e) {
    toast(t("ide.failed", { error: String(e) }), "error");
  }
}

interface Menu {
  x: number;
  y: number;
  row: Row | null;
}

function ContextMenu({ menu, onClose }: { menu: Menu; onClose: () => void }) {
  const t = useT();
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: menu.x, top: menu.y });
  useEffect(() => {
    const r = ref.current!.getBoundingClientRect();
    setPos({
      left: Math.min(menu.x, window.innerWidth - r.width - 8),
      top: Math.min(menu.y, window.innerHeight - r.height - 8),
    });
    const down = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && onClose();
    const key = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("mousedown", down);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("mousedown", down);
      document.removeEventListener("keydown", key);
    };
  }, [menu, onClose]);

  const row = menu.row;
  const root = useEditor.getState().root;
  const onServer = isRemote(root);
  const item = (icon: React.ReactNode, label: string, run: () => void, danger = false, hint?: string) => (
    <button
      type="button"
      role="menuitem"
      onClick={() => {
        onClose();
        run();
      }}
      className={cx(
        "flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-start text-[13px] hover:bg-hover",
        danger && "text-danger",
      )}
    >
      <span className="text-muted [&>svg]:size-3.5">{icon}</span>
      <span className="flex-1">{label}</span>
      {hint && <kbd className="text-[11px] text-faint">{hint}</kbd>}
    </button>
  );
  const sep = <div className="my-1 h-px bg-border" />;
  const fullPath = (rel: string) =>
    `${root}${root.includes("\\") ? "\\" : "/"}${rel.replaceAll("/", root.includes("\\") ? "\\" : "/")}`;

  return createPortal(
    <div
      ref={ref}
      role="menu"
      style={pos}
      className="anim-pop fixed z-50 w-56 rounded-xl border border-border bg-elevated p-1 shadow-xl"
      onContextMenu={(e) => e.preventDefault()}
    >
      {item(<FilePen />, t("ide.newFile"), () => startCreate(false))}
      {item(<FolderPlus />, t("ide.newFolder"), () => startCreate(true))}
      {row && (
        <>
          {sep}
          {!row.dir && item(<Columns />, t("split.openToSide"), () => void useEditor.getState().openToSide(row.path).catch((e) => toast(String(e), "error")))}
          {!row.dir && item(<MessageSquare />, t("ide.addToChat"), () => void attachFile(row.path))}
          {item(<Pencil />, t("ide.rename"), () => useEditor.setState({ renaming: row.path, creating: null }), false, "F2")}
          {item(<Copy />, t("ide.copyPath"), () => void navigator.clipboard.writeText(fullPath(row.path)))}
          {item(<FileText />, t("ide.copyRelative"), () => void navigator.clipboard.writeText(row.path))}
          {!onServer && item(<ExternalLink />, t("ide.reveal"), () => void ws.reveal(root, row.path).catch((e) => toast(String(e), "error")))}
          {onServer && row.dir && item(<Upload />, t("remote.upload"), () => void uploadInto(row.path, t))}
          {onServer && !row.dir && item(<Download />, t("remote.download"), () => void downloadFile(row.path, t))}
          {sep}
          {item(<Trash2 />, t("ide.delete"), () => void removePath(row.path, t), true, "Del")}
        </>
      )}
      {!row && (
        <>
          {sep}
          {onServer
            ? item(<Upload />, t("remote.upload"), () => void uploadInto("", t))
            : item(<ExternalLink />, t("ide.reveal"), () => void ws.reveal(root, "").catch((e) => toast(String(e), "error")))}
        </>
      )}
    </div>,
    document.body,
  );
}

export function Explorer() {
  const t = useT();
  const root = useEditor((s) => s.root);
  const loaded = useEditor((s) => "" in s.tree);
  const treeError = useEditor((s) => s.treeError);
  const selected = useEditor((s) => s.selected);
  const expanded = useEditor((s) => s.expanded);
  const renaming = useEditor((s) => s.renaming);
  const dirtyPaths = useEditor((s) =>
    s.tabs
      .filter((x) => x.dirty)
      .map((x) => x.path)
      .join("\n"),
  );
  const project = useSettings((s) => s.projects.find((p) => p.path === s.activeProject));
  const rows = useRows();
  const scroller = useRef<HTMLDivElement>(null);
  const [menu, setMenu] = useState<Menu | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const [sectionOpen, setSectionOpen] = useState(true);

  const virtual = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scroller.current,
    estimateSize: () => ROW,
    overscan: 12,
  });

  // Keep the selected row in view (e.g. after opening from quick open).
  useEffect(() => {
    const i = rows.findIndex((r) => r.path === selected && !r.input);
    if (i >= 0) virtual.scrollToIndex(i, { align: "auto" });
    // rows changes often; only follow the selection.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected]);

  const ed = useEditor.getState;
  const dirty = useMemo(() => new Set(dirtyPaths ? dirtyPaths.split("\n") : []), [dirtyPaths]);
  const gitStatus = useEditor((s) => s.git);
  // Folders take the color of the most important change inside them, like VS Code.
  const gitFolders = useMemo(() => {
    const rank: Record<string, number> = { C: 5, D: 4, M: 3, R: 2, A: 2, U: 1 };
    const out = new Map<string, string>();
    for (const [path, code] of Object.entries(gitStatus)) {
      let dir = parentOf(path);
      while (dir) {
        const cur = out.get(dir);
        if (!cur || rank[code] > rank[cur]) out.set(dir, code);
        dir = parentOf(dir);
      }
    }
    return out;
  }, [gitStatus]);

  const activate = (row: Row) => {
    useEditor.setState({ selected: row.path });
    if (row.dir) ed().toggleDir(row.path);
    else
      void ed()
        .open(row.path)
        .catch((e) => toast(t("ide.failed", { error: String(e) }), "error"));
  };

  const onKey = (e: ReactKeyboardEvent) => {
    const i = rows.findIndex((r) => r.path === selected && !r.input);
    const row = rows[i];
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const next = rows[Math.min(rows.length - 1, Math.max(0, i + (e.key === "ArrowDown" ? 1 : -1)))];
      if (next && !next.input) useEditor.setState({ selected: next.path });
    } else if (!row) {
      return;
    } else if (e.key === "Enter") {
      e.preventDefault();
      activate(row);
    } else if (e.key === "ArrowRight" && row.dir) {
      ed().toggleDir(row.path, true);
    } else if (e.key === "ArrowLeft") {
      if (row.dir && expanded.includes(row.path)) ed().toggleDir(row.path, false);
      else if (parentOf(row.path)) useEditor.setState({ selected: parentOf(row.path) });
    } else if (e.key === "F2") {
      e.preventDefault();
      useEditor.setState({ renaming: row.path, creating: null });
    } else if (e.key === "Delete") {
      e.preventDefault();
      void removePath(row.path, t);
    }
  };

  const move = async (from: string, toDir: string) => {
    const to = joinRel(toDir, baseName(from));
    if (from === to || isWithin(toDir, from)) return;
    try {
      await ed().rename(from, to);
    } catch (e) {
      toast(
        t(String(e).includes("exists") ? "ide.exists" : "ide.failed", {
          name: baseName(from),
          error: String(e),
        }),
        "error",
      );
    }
  };

  const finishCreate = async (name: string | null) => {
    const c = ed().creating;
    useEditor.setState({ creating: null });
    if (!name || !c) return;
    try {
      await ed().create(c.dir, name, c.folder);
    } catch (e) {
      toast(
        t(String(e).includes("exists") ? "ide.exists" : "ide.failed", {
          name,
          error: String(e),
        }),
        "error",
      );
    }
  };

  const finishRename = async (path: string, name: string | null) => {
    useEditor.setState({ renaming: null });
    if (!name || name === baseName(path)) return;
    try {
      await ed().rename(path, joinRel(parentOf(path), name));
    } catch (e) {
      toast(
        t(String(e).includes("exists") ? "ide.exists" : "ide.failed", {
          name,
          error: String(e),
        }),
        "error",
      );
    }
  };

  const server = useEditor((s) => s.remote);
  const title = server ? `${server.name} [SSH]` : (project?.name ?? baseName(root.replaceAll("\\", "/")));
  const action = (label: string, icon: React.ReactNode, run: () => void) => (
    <button
      type="button"
      title={label}
      aria-label={label}
      disabled={!root}
      onClick={(e) => {
        e.stopPropagation();
        run();
      }}
      className="grid size-[22px] place-items-center rounded-[5px] text-muted hover:bg-hover hover:text-fg disabled:opacity-40 [&>svg]:size-4"
    >
      {icon}
    </button>
  );

  return (
    <div className="group/explorer flex min-h-0 flex-1 flex-col text-[13px]">
      <div className="flex h-[35px] shrink-0 items-center ps-5 pe-2 text-[11px] text-fg uppercase">
        <span className="flex-1">{t("ide.explorer")}</span>
      </div>

      <div
        role="button"
        tabIndex={0}
        onClick={() => setSectionOpen((v) => !v)}
        onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && setSectionOpen((v) => !v)}
        className="flex h-[22px] shrink-0 cursor-pointer items-center ps-0.5 pe-2 text-[11px] font-bold text-fg uppercase outline-none select-none focus-visible:outline-1 focus-visible:-outline-offset-1 focus-visible:outline-accent"
        title={root}
      >
        <ChevronRight className={cx("mx-0.5 size-4 shrink-0 transition-transform rtl:-scale-x-100", sectionOpen && "rotate-90 rtl:rotate-90")} />
        <span className="min-w-0 flex-1 truncate">{title}</span>
        <span className="hidden items-center gap-0.5 group-hover/explorer:flex">
          {action(t("ide.newFile"), <FilePen />, () => {
            setSectionOpen(true);
            startCreate(false);
          })}
          {action(t("ide.newFolder"), <FolderPlus />, () => {
            setSectionOpen(true);
            startCreate(true);
          })}
          {action(t("ide.refresh"), <RefreshCw />, () => {
            for (const dir of Object.keys(ed().tree)) void ed().loadDir(dir);
          })}
          {action(t("ide.collapse"), <Rows />, () => ed().collapseAll())}
        </span>
      </div>

      {!sectionOpen ? null : !root ? (
        <p className="px-5 py-3 text-[13px] text-muted">{t("ide.noProject")}</p>
      ) : treeError ? (
        <p className="px-5 py-3 text-[13px] text-danger">{treeError}</p>
      ) : !loaded ? (
        <div className="flex justify-center py-6">
          <Spinner className="size-4" />
        </div>
      ) : (
        <div
          ref={scroller}
          tabIndex={0}
          role="tree"
          aria-label={t("ide.files")}
          onKeyDown={onKey}
          className={cx("ide-tree min-h-0 flex-1 overflow-y-auto pb-2 outline-none", dropTarget === "" && "bg-accent-soft/40")}
          onContextMenu={(e) => {
            if (e.target === e.currentTarget || (e.target as HTMLElement).dataset.spacer) {
              e.preventDefault();
              setMenu({ x: e.clientX, y: e.clientY, row: null });
            }
          }}
          onDragOver={(e) => {
            if (!e.dataTransfer.types.includes("application/x-noryx-path")) return;
            e.preventDefault();
            if (e.target === e.currentTarget) setDropTarget("");
          }}
          onDragLeave={(e) => e.target === e.currentTarget && setDropTarget(null)}
          onDrop={(e) => {
            const from = e.dataTransfer.getData("application/x-noryx-path");
            setDropTarget(null);
            if (from && e.target === e.currentTarget) void move(from, "");
          }}
        >
          {rows.length === 0 && <p className="px-5 py-2 text-[13px] text-faint">{t("ide.emptyFolder")}</p>}
          <div data-spacer="1" style={{ height: virtual.getTotalSize(), position: "relative" }}>
            {virtual.getVirtualItems().map((v) => {
              const row = rows[v.index];
              const pad = { paddingInlineStart: INDENT_START + row.depth * INDENT };
              const style = {
                position: "absolute" as const,
                top: 0,
                insetInline: 0,
                height: ROW,
                transform: `translateY(${v.start}px)`,
              };
              // Indent guides, like VS Code's tree.
              const guides = Array.from({ length: row.depth }, (_, d) => (
                <span
                  key={d}
                  aria-hidden
                  className="ide-guide absolute top-0 bottom-0 w-px"
                  style={{ insetInlineStart: INDENT_START + d * INDENT + 7 }}
                />
              ));
              if (row.input) {
                return (
                  <div key={`new:${row.path}`} style={{ ...style, ...pad }} className="flex items-center gap-1.5 pe-2">
                    {guides}
                    <span className="w-4 shrink-0" />
                    {row.input === "folder" ? <FolderIcon name="" /> : <FileText className="size-4 text-faint" />}
                    <NameInput initial="" onDone={(n) => void finishCreate(n)} />
                  </div>
                );
              }
              const open = row.dir && expanded.includes(row.path);
              const isSel = selected === row.path;
              return (
                <div
                  key={row.path}
                  role="treeitem"
                  aria-expanded={row.dir ? open : undefined}
                  aria-selected={isSel}
                  title={row.path}
                  draggable={renaming !== row.path}
                  style={{ ...style, ...pad }}
                  className={cx(
                    "ide-row flex cursor-pointer items-center gap-1.5 pe-2 select-none",
                    isSel && "ide-row-selected",
                    dropTarget === row.path && "ide-row-drop",
                  )}
                  onClick={() => activate(row)}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    useEditor.setState({ selected: row.path });
                    setMenu({ x: e.clientX, y: e.clientY, row });
                  }}
                  onDragStart={(e) => {
                    e.dataTransfer.setData("application/x-noryx-path", row.path);
                    e.dataTransfer.effectAllowed = "move";
                  }}
                  onDragOver={(e) => {
                    if (!e.dataTransfer.types.includes("application/x-noryx-path")) return;
                    e.preventDefault();
                    e.stopPropagation();
                    setDropTarget(row.dir ? row.path : parentOf(row.path));
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    const from = e.dataTransfer.getData("application/x-noryx-path");
                    setDropTarget(null);
                    if (from) void move(from, row.dir ? row.path : parentOf(row.path));
                  }}
                >
                  {guides}
                  {row.dir ? (
                    <ChevronRight className={cx("size-4 shrink-0 opacity-80 rtl:-scale-x-100", open && "rotate-90 rtl:rotate-90")} />
                  ) : (
                    <span className="w-4 shrink-0" />
                  )}
                  {row.dir ? <FolderIcon name={row.name} /> : <FileIcon name={row.name} />}
                  {renaming === row.path ? (
                    <NameInput initial={row.name} onDone={(n) => void finishRename(row.path, n)} />
                  ) : (
                    (() => {
                      // An untracked folder is listed by itself; folders with changes inside get a dot.
                      const own = gitStatus[row.path];
                      const code = own ?? (row.dir ? gitFolders.get(row.path) : undefined);
                      return (
                        <>
                          <span className={cx("min-w-0 flex-1 truncate", code && `ide-git-${code}`)} dir="auto">
                            {row.name}
                          </span>
                          {dirty.has(row.path) && <span className="size-2 shrink-0 rounded-full bg-fg/70" aria-label={t("ide.unsaved")} />}
                          {code && (
                            <span className={cx("ide-git-badge shrink-0 text-[11px] font-medium", `ide-git-${code}`)} title={t(`ide.git${code}`)}>
                              {own && !row.dir ? code : "\u25CF"}
                            </span>
                          )}
                        </>
                      );
                    })()
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
      <RunScripts />
      {menu && <ContextMenu menu={menu} onClose={() => setMenu(null)} />}
    </div>
  );
}

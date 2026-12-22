// Code editor state: open tabs, the file tree and saving. The text being edited lives in
// CodeMirror (loaded only when the editor opens); it talks to this store through `docBridge`.

import { create } from "zustand";
import { ws, git, isRemote, parentOf, baseName, joinRel, isWithin, type Entry, type GitCode, type GitChanges } from "@/lib/workspace";
import { useSettings } from "./settings";

export interface Tab {
  path: string;
  kind: "text" | "image" | "binary" | "large";
  size: number;
  mtime: number;
  crlf: boolean;
  bom: boolean;
  /** Not valid UTF-8: opened read-only so saving can't damage it. */
  readOnly: boolean;
  dataUrl?: string;
  dirty: boolean;
  /** Changed on disk while there were unsaved edits (or a save hit a newer version). */
  diskChanged: boolean;
  /** Deleted or moved away on disk. */
  missing: boolean;
  saving: boolean;
  /** Changed outside the editor (by the AI or another program): shown as a diff to keep or undo. */
  review: boolean;
  /** "ai": an edit made with Ctrl+K (unsaved; Undo just puts the old text back). */
  reviewKind?: "outside" | "ai";
}

/** Connects the store to the CodeMirror documents (set by the editor module when it loads). */
export interface DocBridge {
  getText(path: string): string | null;
  /** Replaces the text and marks it as saved. */
  reset(path: string, text: string): void;
  /** Marks the current text as saved. */
  markSaved(path: string): void;
  rename(from: string, to: string): void;
  drop(path: string): void;
  /** Cleans the text before saving (trailing spaces, final newline) when those settings are on. */
  beforeSave?(path: string): void;
  /** Shows the changes against `original` (the text before the outside change). */
  review?(path: string, original: string): void;
  /** Stops showing the changes and keeps the text. */
  endReview?(path: string): void;
  /** Puts the original text back (as an edit, so it can be undone) and stops showing changes. */
  revertReview?(path: string): void;
  /** Selected text in the editor that's showing. */
  selection?(): string;
  /** Replaces a range with the AI's code and shows the change for review. */
  aiReplace?(path: string, from: number, to: number, text: string): void;
}

/** Text read from disk, waiting for the editor to create its document. */
export const pendingText = new Map<string, string>();
let bridge: DocBridge | null = null;
export function setDocBridge(b: DocBridge | null) {
  bridge = b;
}

/** The current text of an open file (unsaved edits included), or null. */
export function docText(path: string): string | null {
  return textOf(path);
}

/** The editor has a live document for this file (it was shown at least once). */
export function hasDocument(path: string): boolean {
  return bridge?.getText(path) != null;
}

/** Files whose next outside change was already approved (path: until when). */
const trusted = new Map<string, number>();
/** The next change to these files was approved in the IDE, so it isn't shown for review again. */
export function trustNextChange(paths: string[]) {
  const until = Date.now() + 120_000;
  for (const p of paths) trusted.set(p, until);
}
function takeTrust(path: string): boolean {
  const until = trusted.get(path);
  if (until === undefined) return false;
  trusted.delete(path);
  return until > Date.now();
}

/** Applies an edit made with Ctrl+K and shows it as a diff with Keep and Undo. */
export function applyAiEdit(path: string, from: number, to: number, text: string) {
  bridge?.aiReplace?.(path, from, to, text);
  useEditor.setState((s) => ({
    tabs: s.tabs.map((t) => (t.path === path ? { ...t, review: true, reviewKind: "ai" } : t)),
  }));
}

export function isReviewing(path: string): boolean {
  return !!useEditor.getState().tabs.find((t) => t.path === path)?.review;
}

export function selectedText(): string {
  return bridge?.selection?.() ?? "";
}

function textOf(path: string): string | null {
  return bridge?.getText(path) ?? pendingText.get(path) ?? null;
}

function resetText(path: string, text: string) {
  if (bridge?.getText(path) != null) bridge.reset(path, text);
  else pendingText.set(path, text);
}

interface EditorStore {
  root: string;
  tabs: Tab[];
  active: string | null;
  /** The text file shown in the right half of a split editor (never the same as `active`). */
  split: string | null;
  /** Loaded folders: "" is the project folder. */
  tree: Record<string, Entry[]>;
  expanded: string[];
  treeError: string;
  selected: string | null;
  /** Inline "new file / new folder" row in the tree. */
  creating: { dir: string; folder: boolean } | null;
  renaming: string | null;
  quickOpen: boolean;
  /** Where to jump once a file opens (quick open "file:12", search results, go to definition). */
  goto: { path: string; line: number; col?: number; len?: number } | null;
  /** Git status by path ("" when the project isn't in git). */
  git: Record<string, GitCode>;
  /** Bumped after each git refresh, so the editor reloads the committed text. */
  gitEpoch: number;
  /** Staged and unstaged changes, for the source control view (null until loaded). */
  scm: GitChanges | null;
  /** A diff shown in place of the editor (from the source control view). */
  /** A diff in the editor area: working tree / staged, or one file of a commit. */
  diff: { path: string; staged: boolean; commit?: { hash: string; short: string; subject: string; old?: string | null } } | null;
  /** Which view the side bar shows. */
  sideView: "explorer" | "search" | "scm" | "remote" | null;
  /** The server this IDE is connected to, while the project is on it. */
  remote: { id: string; name: string } | null;
  /** Cursor of the open text file, for the status bar. */
  cursor: { line: number; col: number; selected: number };
  /** Indent of the open text file: spaces per level, or "tab". */
  indent: number | "tab";

  setRoot(root: string): void;
  loadDir(dir: string): Promise<void>;
  toggleDir(dir: string, open?: boolean): void;
  collapseAll(): void;
  open(path: string, line?: number, col?: number, len?: number, background?: boolean): Promise<void>;
  /** Shows a file in the right half of the editor, next to the active one. */
  openToSide(path: string): Promise<void>;
  closeSplit(): void;
  refreshGit(): Promise<void>;
  keepChanges(path: string): void;
  undoChanges(path: string): Promise<void>;
  activate(path: string): void;
  close(path: string): void;
  closeOthers(path: string): void;
  setDirty(path: string, dirty: boolean): void;
  /** Saves a tab. `force` overwrites a newer version on disk. */
  save(path: string, force?: boolean): Promise<boolean>;
  saveAll(): Promise<void>;
  reload(path: string): Promise<void>;
  create(dir: string, name: string, folder: boolean): Promise<string>;
  rename(from: string, to: string): Promise<void>;
  remove(path: string): Promise<void>;
  changed(paths: string[]): Promise<void>;
}

const NO_TABS = { tabs: [] as Tab[], active: null, split: null, goto: null };

/**
 * Making `path` the active tab: if it is the one on the right of a split, the two sides
 * swap, so a file is never shown twice.
 */
function withActive(s: { active: string | null; split: string | null; tabs: Tab[] }, path: string) {
  if (s.split !== path) return { active: path };
  const back = s.active && s.active !== path && s.tabs.some((t) => t.path === s.active && t.kind === "text") ? s.active : null;
  return { active: path, split: back };
}

export const useEditor = create<EditorStore>((set, get) => ({
  root: "",
  ...NO_TABS,
  tree: {},
  expanded: [],
  treeError: "",
  selected: null,
  creating: null,
  renaming: null,
  quickOpen: false,
  git: {},
  gitEpoch: 0,
  scm: null,
  diff: null,
  sideView: "explorer",
  remote: null,
  cursor: { line: 1, col: 1, selected: 0 },
  indent: 2,

  setRoot(root) {
    if (root === get().root) return;
    for (const t of get().tabs) bridge?.drop(t.path);
    pendingText.clear();
    set({
      root,
      ...NO_TABS,
      tree: {},
      expanded: [],
      treeError: "",
      selected: null,
      creating: null,
      renaming: null,
      git: {},
      scm: null,
      diff: null,
    });
    if (!root) {
      void ws.unwatch();
      return;
    }
    void ws.watch(root).catch(() => {});
    void get().loadDir("");
    void get().refreshGit();
  },

  async loadDir(dir) {
    const root = get().root;
    if (!root) return;
    try {
      const items = await ws.list(root, dir);
      if (get().root !== root) return;
      set((s) => ({
        tree: { ...s.tree, [dir]: items },
        treeError: dir ? s.treeError : "",
      }));
    } catch (e) {
      if (get().root !== root) return;
      if (!dir) set({ treeError: String(e) });
      else
        set((s) => {
          // The folder is gone: forget it and everything under it.
          const tree = { ...s.tree };
          for (const k of Object.keys(tree)) if (isWithin(k, dir)) delete tree[k];
          return {
            tree,
            expanded: s.expanded.filter((d) => !isWithin(d, dir)),
          };
        });
    }
  },

  toggleDir(dir, open) {
    const isOpen = get().expanded.includes(dir);
    const next = open ?? !isOpen;
    if (next === isOpen) return;
    set((s) => ({
      expanded: next ? [...s.expanded, dir] : s.expanded.filter((d) => d !== dir),
    }));
    if (next) void get().loadDir(dir);
  },

  collapseAll: () => set({ expanded: [] }),

  async open(path, line, col, len, background) {
    const root = get().root;
    if (!background) set({ selected: path, goto: line ? { path, line, col, len } : get().goto, diff: null });
    if (get().tabs.some((t) => t.path === path)) {
      if (!background) set((s) => withActive(s, path));
      return;
    }
    const f = await ws.read(root, path);
    if (get().root !== root) return;
    if (f.kind === "text") pendingText.set(path, f.text ?? "");
    const tab: Tab = {
      path,
      kind: f.kind,
      size: f.size,
      mtime: f.mtime,
      crlf: f.crlf,
      bom: f.bom,
      readOnly: f.lossy,
      dataUrl: f.dataUrl,
      dirty: false,
      diskChanged: false,
      missing: false,
      saving: false,
      review: false,
    };
    set((s) => {
      // Another click may have opened it while reading.
      if (s.tabs.some((t) => t.path === path)) return background ? {} : withActive(s, path);
      const at = s.active ? s.tabs.findIndex((t) => t.path === s.active) + 1 : s.tabs.length;
      const tabs = [...s.tabs];
      tabs.splice(at, 0, tab);
      return background && s.active ? { tabs } : { tabs, active: path };
    });
    if (background) return;
    // Show the file in the tree.
    let dir = parentOf(path);
    const dirs: string[] = [];
    while (dir) {
      dirs.unshift(dir);
      dir = parentOf(dir);
    }
    for (const d of dirs) get().toggleDir(d, true);
  },

  activate: (path) => set((s) => ({ ...withActive(s, path), selected: path, diff: null })),

  async openToSide(path) {
    const s = get();
    // Already on the left: move it right and show another file on the left.
    if (s.active === path) {
      const other = s.tabs.find((t) => t.path !== path && t.kind === "text" && t.path !== s.split)?.path;
      if (!other) return;
      set({ active: other, split: path, diff: null });
      return;
    }
    await get().open(path, undefined, undefined, undefined, true);
    const tab = get().tabs.find((t) => t.path === path);
    if (!tab) return;
    if (tab.kind !== "text" || !get().active || get().active === path) {
      get().activate(path);
      return;
    }
    set({ split: path });
  },

  closeSplit: () => set({ split: null }),

  close(path) {
    bridge?.drop(path);
    pendingText.delete(path);
    set((s) => {
      const i = s.tabs.findIndex((t) => t.path === path);
      const tabs = s.tabs.filter((t) => t.path !== path);
      let active = s.active === path ? ((tabs[i] ?? tabs[i - 1] ?? null)?.path ?? null) : s.active;
      let split = s.split === path ? null : s.split;
      // The right side's file takes over the left when nothing else is open.
      if (active === split) split = null;
      if (!active && split) [active, split] = [split, null];
      return { tabs, active, split };
    });
  },

  closeOthers(path) {
    for (const t of get().tabs) if (t.path !== path && !t.dirty) get().close(t.path);
  },

  setDirty(path, dirty) {
    const tab = get().tabs.find((t) => t.path === path);
    if (tab && tab.dirty !== dirty)
      set((s) => ({
        tabs: s.tabs.map((t) => (t.path === path ? { ...t, dirty } : t)),
      }));
  },

  async save(path, force = false) {
    const { root } = get();
    const tab = get().tabs.find((t) => t.path === path);
    if (tab && tab.kind === "text" && !tab.readOnly && !tab.saving) bridge?.beforeSave?.(path);
    const text = textOf(path);
    if (!tab || tab.kind !== "text" || tab.readOnly || text == null || tab.saving) return false;
    const patch = (p: Partial<Tab>) =>
      set((s) => ({
        tabs: s.tabs.map((t) => (t.path === path ? { ...t, ...p } : t)),
      }));
    patch({ saving: true });
    try {
      const mtime = await ws.write(root, path, text, force || tab.missing ? null : tab.mtime, tab.crlf, tab.bom);
      // Edits typed while saving stay unsaved.
      const now = textOf(path);
      if (now === text) bridge?.markSaved(path);
      patch({
        mtime,
        saving: false,
        dirty: now !== text,
        diskChanged: false,
        missing: false,
      });
      return true;
    } catch (e) {
      patch({
        saving: false,
        diskChanged: String(e).includes("conflict") || tab.diskChanged,
      });
      throw e;
    }
  },

  async saveAll() {
    for (const t of get().tabs) if (t.dirty) await get().save(t.path);
  },

  async reload(path) {
    const { root } = get();
    try {
      const f = await ws.read(root, path);
      if (f.kind === "text") resetText(path, f.text ?? "");
      set((s) => ({
        tabs: s.tabs.map((t) =>
          t.path === path
            ? {
                ...t,
                kind: f.kind,
                size: f.size,
                mtime: f.mtime,
                crlf: f.crlf,
                bom: f.bom,
                readOnly: f.lossy,
                dataUrl: f.dataUrl,
                dirty: false,
                diskChanged: false,
                missing: false,
              }
            : t,
        ),
      }));
    } catch {
      set((s) => ({
        tabs: s.tabs.map((t) => (t.path === path ? { ...t, missing: true } : t)),
      }));
    }
  },

  async create(dir, name, folder) {
    const path = joinRel(dir, name.trim());
    await ws.create(get().root, path, folder);
    await get().loadDir(dir);
    if (folder) get().toggleDir(path, true);
    else await get().open(path);
    set({ selected: path });
    return path;
  },

  async rename(from, to) {
    if (from === to) return;
    await ws.rename(get().root, from, to);
    // Open tabs follow the file (or everything in a moved folder).
    const moved = (p: string) => (isWithin(p, from) ? to + p.slice(from.length) : p);
    for (const t of get().tabs) if (isWithin(t.path, from)) bridge?.rename(t.path, moved(t.path));
    for (const [p, text] of [...pendingText]) {
      if (isWithin(p, from)) {
        pendingText.delete(p);
        pendingText.set(moved(p), text);
      }
    }
    set((s) => ({
      tabs: s.tabs.map((t) => ({ ...t, path: moved(t.path) })),
      active: s.active && moved(s.active),
      split: s.split && moved(s.split),
      selected: to,
      expanded: s.expanded.map(moved),
    }));
    await Promise.all([get().loadDir(parentOf(from)), get().loadDir(parentOf(to))]);
  },

  async remove(path) {
    await ws.remove(get().root, path);
    for (const t of get().tabs) if (isWithin(t.path, path) && !t.dirty) get().close(t.path);
    set((s) => ({
      tabs: s.tabs.map((t) => (isWithin(t.path, path) ? { ...t, missing: true } : t)),
      selected: s.selected && isWithin(s.selected, path) ? null : s.selected,
    }));
    await get().loadDir(parentOf(path));
  },

  async refreshGit() {
    const root = get().root;
    const colors = useSettings.getState().editorGitDecorations;
    // Git runs on this computer, so a project on a server has no git info here.
    if (isRemote(root)) {
      if (Object.keys(get().git).length || get().scm?.repo !== false) set({ git: {}, scm: { repo: false, branch: "", staged: [], unstaged: [] } });
      return;
    }
    // One `git status` serves both the Explorer colors and the source control view.
    if (!root || (!colors && get().sideView !== "scm")) {
      if (Object.keys(get().git).length) set({ git: {} });
      return;
    }
    const changes = await git.changes(root);
    if (get().root !== root) return;
    const next: Record<string, GitCode> = {};
    if (colors) {
      for (const s of changes.staged) next[s.path] = s.code;
      // The working tree state wins (it's what the file looks like now).
      for (const s of changes.unstaged) next[s.path] = s.code;
    }
    const prev = get().git;
    const keys = Object.keys(next);
    const same = Object.keys(prev).length === keys.length && keys.every((k) => prev[k] === next[k]);
    const prevScm = get().scm;
    const scmSame = prevScm != null && JSON.stringify(prevScm) === JSON.stringify(changes);
    if (!same) set({ git: next, gitEpoch: get().gitEpoch + 1 });
    if (!scmSame) set({ scm: changes });
  },

  keepChanges(path) {
    bridge?.endReview?.(path);
    set((s) => ({ tabs: s.tabs.map((t) => (t.path === path ? { ...t, review: false, reviewKind: undefined } : t)) }));
  },

  async undoChanges(path) {
    const kind = get().tabs.find((t) => t.path === path)?.reviewKind;
    bridge?.revertReview?.(path);
    set((s) => ({ tabs: s.tabs.map((t) => (t.path === path ? { ...t, review: false, reviewKind: undefined } : t)) }));
    // An outside change is on disk, so undoing it saves the old text back. A Ctrl+K edit
    // was never saved, so putting the old text back in the editor is enough.
    if (kind !== "ai") await get().save(path);
  },

  async changed(paths) {
    const { tree, tabs } = get();
    const all = paths.includes("*");
    // Refresh the folders that are shown and contain a change.
    const dirs = new Set<string>();
    for (const dir of Object.keys(tree)) {
      if (all || paths.some((p) => parentOf(p) === dir || (p === dir && dir !== ""))) dirs.add(dir);
    }
    await Promise.all([...dirs].map((d) => get().loadDir(d)));

    // Open files: reload if unchanged here, otherwise offer to reload.
    for (const tab of tabs) {
      if (!all && !paths.includes(tab.path)) continue;
      const root = get().root;
      try {
        const f = await ws.read(root, tab.path);
        const cur = get().tabs.find((t) => t.path === tab.path);
        if (!cur || f.mtime === cur.mtime) continue;
        if (cur.dirty) {
          set((s) => ({
            tabs: s.tabs.map((t) => (t.path === tab.path ? { ...t, diskChanged: true, missing: false } : t)),
          }));
        } else {
          let review = cur.review;
          if (f.kind === "text") {
            const before = textOf(tab.path);
            const next = f.text ?? "";
            resetText(tab.path, next);
            // Show what changed, so changes made by the AI are easy to check.
            const approved = takeTrust(tab.path);
            if (!approved && before != null && before !== next && useSettings.getState().editorReviewChanges && bridge?.review) {
              bridge.review(tab.path, before);
              review = true;
              set((s) => ({ tabs: s.tabs.map((t) => (t.path === tab.path ? { ...t, reviewKind: "outside" } : t)) }));
            }
          }
          set((s) => ({
            tabs: s.tabs.map((t) =>
              t.path === tab.path
                ? {
                    ...t,
                    kind: f.kind,
                    size: f.size,
                    mtime: f.mtime,
                    crlf: f.crlf,
                    bom: f.bom,
                    dataUrl: f.dataUrl,
                    missing: false,
                    review,
                  }
                : t,
            ),
          }));
        }
      } catch {
        set((s) => ({
          tabs: s.tabs.map((t) => (t.path === tab.path ? { ...t, missing: true } : t)),
        }));
      }
    }
  },
}));

export const tabName = (path: string) => baseName(path);

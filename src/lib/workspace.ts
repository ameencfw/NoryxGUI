// Bridge to the Rust file commands used by the code editor (src-tauri/src/workspace.rs).
// Paths are relative to the open project and use "/" on every OS.

import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { isNative } from "./native";

export interface Entry {
  name: string;
  dir: boolean;
  size: number;
}

export interface FileContent {
  kind: "text" | "image" | "binary" | "large";
  text?: string;
  dataUrl?: string;
  size: number;
  mtime: number;
  crlf: boolean;
  bom: boolean;
  lossy: boolean;
}

export interface SearchQuery {
  text: string;
  caseSensitive: boolean;
  wholeWord: boolean;
  regex: boolean;
  include: string;
  exclude: string;
}

export interface SearchHit {
  line: number;
  /** Start and length in the full line (UTF-16, as the editor counts). */
  col: number;
  len: number;
  preview: string;
  /** The match inside `preview`. */
  start: number;
  end: number;
}

export interface SearchResults {
  files: { path: string; hits: SearchHit[] }[];
  total: number;
  truncated: boolean;
}

export type GitCode = "M" | "A" | "D" | "U" | "R" | "C";

/** A project on a server, opened over SSH: "ssh://user@host:port/path". */
export const isRemote = (root: string) => root.startsWith("ssh://");

/** A server saved in the IDE (no password or passphrase: those are asked each time). */
export interface RemoteServer {
  key: string;
  name: string;
  host: string;
  port: number;
  user: string;
  auth: "password" | "key";
  keyPath: string;
  /** Folder to open; empty opens the home folder. */
  path: string;
}

export type ConnectResult =
  | { kind: "connected"; id: string; home: string }
  | { kind: "unknown"; fingerprint: string }
  | { kind: "changed"; fingerprint: string; expected: string };

export const remote = {
  connect: (args: {
    host: string;
    port: number;
    user: string;
    password?: string;
    keyPath?: string;
    passphrase?: string;
    trust?: string;
  }) => need(() => invoke<ConnectResult>("remote_connect", { args })),
  disconnect: (id: string) => (isNative ? invoke<void>("remote_disconnect", { id }).catch(() => {}) : Promise.resolve()),
  /** Copies local files (picked by the user) into a folder of the remote project. */
  upload: (root: string, dir: string, sources: string[]) => need(() => invoke<string[]>("remote_upload", { root, dir, sources })),
  /** Copies a remote file to a local path the user picked. */
  download: (root: string, rel: string, dest: string) => need(() => invoke<void>("remote_download", { root, rel, dest })),
};

export interface GitChanges {
  repo: boolean;
  branch: string;
  staged: { path: string; code: GitCode }[];
  unstaged: { path: string; code: GitCode }[];
}

const NO_REPO: GitChanges = { repo: false, branch: "", staged: [], unstaged: [] };

/** A task with its own branch and folder (a git worktree). */
export interface TaskInfo {
  name: string;
  branch: string;
  /** The task's project folder. */
  path: string;
  /** Changed files not committed yet. */
  changes: number;
  /** Commits the main branch doesn't have yet. */
  ahead: number;
}

export interface TaskList {
  repo: boolean;
  /** The main project folder. */
  main: string;
  /** The task this project is, if it is one. */
  current: string | null;
  tasks: TaskInfo[];
}

export const tasks = {
  list: (root: string) =>
    isNative
      ? invoke<TaskList>("task_list", { root }).catch(() => null)
      : Promise.resolve(null),
  create: (root: string, name: string) => need(() => invoke<TaskInfo>("task_create", { root, name })),
  /** Merges (or throws away) a task and removes its folder. Returns the main project folder. */
  finish: (root: string, name: string, merge: boolean, message: string) =>
    need(() => invoke<string>("task_finish", { root, name, merge, message })),
};

export interface GitCommit {
  hash: string;
  short: string;
  subject: string;
  author: string;
  /** Seconds since 1970. */
  time: number;
  refs: string;
}

export interface GitCommitFile {
  path: string;
  code: "A" | "M" | "D" | "R";
  old: string | null;
}

export interface GitBlame {
  hash: string;
  author: string;
  time: number;
  subject: string;
  uncommitted: boolean;
}

export interface GitBranch {
  name: string;
  remote: boolean;
  current: boolean;
  time: number;
}

export interface GitSync {
  upstream: string | null;
  ahead: number;
  behind: number;
  remotes: string[];
  on_branch: boolean;
}

export interface GitMergeState {
  /** "merge", "rebase", "cherry-pick", "revert", or "" when nothing is in progress. */
  kind: "" | "merge" | "rebase" | "cherry-pick" | "revert";
  message: string;
}

export interface GitStash {
  index: number;
  hash: string;
  message: string;
  /** Seconds since 1970. */
  time: number;
}

export const git = {
  changes: (root: string) =>
    isNative ? invoke<GitChanges>("git_changes", { root }).catch(() => NO_REPO) : Promise.resolve(NO_REPO),
  stage: (root: string, paths: string[]) => need(() => invoke<void>("git_stage", { root, paths })),
  unstage: (root: string, paths: string[]) => need(() => invoke<void>("git_unstage", { root, paths })),
  /** Tracked files go back to their committed text; untracked ones go to the Recycle Bin. */
  discard: (root: string, paths: string[], untracked: string[]) =>
    need(() => invoke<void>("git_discard", { root, paths, untracked })),
  commit: (root: string, message: string) => need(() => invoke<string>("git_commit", { root, message })),
  /** Ahead/behind against the remote (from the last fetch), or null outside a repository. */
  sync: (root: string) => (isNative ? invoke<GitSync>("git_sync_status", { root }).catch(() => null) : Promise.resolve(null)),
  fetch: (root: string) => need(() => invoke<void>("git_fetch", { root })),
  /** Pushes; the first push of a branch also links it to the remote. */
  push: (root: string) => need(() => invoke<void>("git_push", { root })),
  pull: (root: string) => need(() => invoke<void>("git_pull", { root })),
  /** Commits that touched the project, newest first. */
  log: (root: string, skip = 0, limit = 50) => need(() => invoke<GitCommit[]>("git_log", { root, skip, limit })),
  commitFiles: (root: string, rev: string) => need(() => invoke<GitCommitFile[]>("git_commit_files", { root, rev })),
  /** A file's text in a commit ("<hash>") or just before it ("<hash>^"). */
  showAt: (root: string, rev: string, rel: string) =>
    isNative ? invoke<string | null>("git_show_at", { root, rev, rel }).catch(() => null) : Promise.resolve(null),
  blame: (root: string, rel: string, line: number) =>
    isNative ? invoke<GitBlame | null>("git_blame", { root, rel, line }).catch(() => null) : Promise.resolve(null),
  branches: (root: string) => need(() => invoke<GitBranch[]>("git_branches", { root })),
  switchBranch: (root: string, name: string, remote: boolean) => need(() => invoke<void>("git_switch_branch", { root, name, remote })),
  createBranch: (root: string, name: string) => need(() => invoke<void>("git_create_branch", { root, name })),
  mergeState: (root: string) =>
    isNative
      ? invoke<GitMergeState>("git_merge_state", { root }).catch(() => ({ kind: "" as const, message: "" }))
      : Promise.resolve({ kind: "" as const, message: "" }),
  mergeAbort: (root: string) => need(() => invoke<void>("git_merge_abort", { root })),
  /** Finishes a merge, rebase, cherry-pick or revert once all conflicts are staged. */
  mergeContinue: (root: string) => need(() => invoke<void>("git_merge_continue", { root })),
  /** Resolves whole files with one side: "ours" (this branch) or "theirs" (incoming). */
  takeSide: (root: string, paths: string[], side: "ours" | "theirs") => need(() => invoke<void>("git_take_side", { root, paths, side })),
  stashes: (root: string) => (isNative ? invoke<GitStash[]>("git_stash_list", { root }).catch(() => []) : Promise.resolve([])),
  /** Rejects with "nothing" when there are no changes to put aside. */
  stash: (root: string, message = "") => need(() => invoke<void>("git_stash_push", { root, message })),
  stashApply: (root: string, index: number, pop: boolean) => need(() => invoke<void>("git_stash_apply", { root, index, pop })),
  stashDrop: (root: string, index: number) => need(() => invoke<void>("git_stash_drop", { root, index })),
  diff: (root: string) => need(() => invoke<string>("git_diff", { root })),
  /** The staged text of a file. */
  index: (root: string, rel: string) =>
    isNative ? invoke<string | null>("git_index", { root, rel }).catch(() => null) : Promise.resolve(null),
  /** Git's own files changed (stage, commit, checkout, pull). */
  onChanged: (cb: () => void): Promise<UnlistenFn> =>
    isNative ? listen("git-changed", () => cb()) : Promise.resolve(() => {}),
  head: (root: string, rel: string) =>
    isNative ? invoke<string | null>("git_head", { root, rel }).catch(() => null) : Promise.resolve(null),
};

const need = <T>(fn: () => Promise<T>): Promise<T> =>
  isNative ? fn() : Promise.reject(new Error("The code editor needs the desktop app."));

export const ws = {
  list: (root: string, rel: string) => need(() => invoke<Entry[]>("ws_list", { root, rel })),
  read: (root: string, rel: string) => need(() => invoke<FileContent>("ws_read", { root, rel })),
  /** Returns the new modified time. Rejects with "conflict" if the file changed on disk since `expected`. */
  write: (root: string, rel: string, text: string, expected: number | null, crlf: boolean, bom: boolean) =>
    need(() => invoke<number>("ws_write", { root, rel, text, expected, crlf, bom })),
  create: (root: string, rel: string, dir: boolean) => need(() => invoke<void>("ws_create", { root, rel, dir })),
  rename: (root: string, from: string, to: string) => need(() => invoke<void>("ws_rename", { root, from, to })),
  /** Moves to the Recycle Bin / Trash. */
  remove: (root: string, rel: string) => need(() => invoke<void>("ws_delete", { root, rel })),
  files: (root: string) => need(() => invoke<string[]>("ws_files", { root })),
  reveal: (root: string, rel: string) => need(() => invoke<void>("ws_reveal", { root, rel })),
  watch: (root: string) => (isNative ? invoke<void>("ws_watch", { root }) : Promise.resolve()),
  unwatch: () => (isNative ? invoke<void>("ws_unwatch") : Promise.resolve()),
  search: (root: string, query: SearchQuery) => need(() => invoke<SearchResults>("ws_search", { root, query })),
  /** Changed paths, or ["*"] when too much changed at once. */
  onChanged: (cb: (paths: string[]) => void): Promise<UnlistenFn> =>
    isNative ? listen<string[]>("workspace-changed", (e) => cb(e.payload)) : Promise.resolve(() => {}),
};

export const parentOf = (rel: string) => (rel.includes("/") ? rel.slice(0, rel.lastIndexOf("/")) : "");
export const baseName = (rel: string) => rel.slice(rel.lastIndexOf("/") + 1);
export const joinRel = (dir: string, name: string) => (dir ? `${dir}/${name}` : name);

/** True if `rel` is `dir` or inside it. */
export const isWithin = (rel: string, dir: string) => !dir || rel === dir || rel.startsWith(dir + "/");

/**
 * Fuzzy match for quick open: every typed character must appear in order. Matches in the
 * file name, at the start of a word and next to each other score higher.
 */
export function fuzzyScore(path: string, query: string): number {
  const q = query.toLowerCase().replace(/\s+/g, "");
  if (!q) return 1;
  const p = path.toLowerCase();
  const nameStart = p.lastIndexOf("/") + 1;
  let score = 0;
  let pos = 0;
  let prev = -2;
  for (const ch of q) {
    const i = p.indexOf(ch, pos);
    if (i < 0) return 0;
    score += 1;
    if (i === prev + 1) score += 3;
    if (i >= nameStart) score += 2;
    if (i === 0 || "/._- ".includes(p[i - 1])) score += 2;
    prev = i;
    pos = i + 1;
  }
  // Shorter paths win ties.
  return score - p.length / 1000;
}

/** Turns a file read as text into a chat attachment. */
export function textAttachment(name: string, text: string) {
  const bytes = new TextEncoder().encode(text);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return {
    name,
    mime: "text/plain",
    dataUrl: `data:text/plain;base64,${btoa(bin)}`,
    size: bytes.length,
  };
}

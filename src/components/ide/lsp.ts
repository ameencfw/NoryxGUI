// A small Language Server Protocol client for the IDE: errors and warnings, hover info,
// go to definition and completions. Rust starts the server (from a fixed list) and moves
// the messages; everything else happens here. One server per language, started the first
// time a file of that language opens.

import { create } from "zustand";
import { Channel, invoke } from "@tauri-apps/api/core";
import { isNative } from "@/lib/native";
import { useSettings } from "@/store/settings";

export type ServerId = "typescript" | "rust" | "python" | "go" | "c" | "css" | "html" | "json";

/** File extension: server and LSP language id. */
const EXT: Record<string, [ServerId, string]> = {
  ts: ["typescript", "typescript"],
  mts: ["typescript", "typescript"],
  cts: ["typescript", "typescript"],
  tsx: ["typescript", "typescriptreact"],
  js: ["typescript", "javascript"],
  mjs: ["typescript", "javascript"],
  cjs: ["typescript", "javascript"],
  jsx: ["typescript", "javascriptreact"],
  rs: ["rust", "rust"],
  py: ["python", "python"],
  pyi: ["python", "python"],
  go: ["go", "go"],
  c: ["c", "c"],
  h: ["c", "c"],
  cc: ["c", "cpp"],
  cpp: ["c", "cpp"],
  cxx: ["c", "cpp"],
  hpp: ["c", "cpp"],
  css: ["css", "css"],
  scss: ["css", "scss"],
  less: ["css", "less"],
  html: ["html", "html"],
  htm: ["html", "html"],
  json: ["json", "json"],
  jsonc: ["json", "jsonc"],
};

export function languageOf(path: string): [ServerId, string] | null {
  const ext = path.slice(path.lastIndexOf(".") + 1).toLowerCase();
  return EXT[ext] ?? null;
}

export interface LspPosition {
  line: number;
  character: number;
}
export interface LspRange {
  start: LspPosition;
  end: LspPosition;
}
export interface LspDiagnostic {
  range: LspRange;
  severity?: 1 | 2 | 3 | 4;
  message: string;
  source?: string;
  code?: string | number;
}
export interface LspCompletionItem {
  label: string;
  kind?: number;
  detail?: string;
  documentation?: string | { kind: string; value: string };
  insertText?: string;
  filterText?: string;
  sortText?: string;
  textEdit?: { newText: string; range?: LspRange; insert?: LspRange };
}

type ServerState = "starting" | "ready" | "missing" | "failed";

/** One error or warning, for the Problems panel (1-based line and column). */
export interface Problem {
  line: number;
  col: number;
  severity: "error" | "warning" | "info" | "hint";
  message: string;
  source?: string;
}

interface LspStore {
  /** State of each server that a file needed. */
  servers: Partial<Record<ServerId, { name: string; state: ServerState; install?: string }>>;
  /** Errors and warnings per open file. */
  counts: Record<string, { errors: number; warnings: number }>;
  problems: Record<string, Problem[]>;
}

export const useLsp = create<LspStore>(() => ({ servers: {}, counts: {}, problems: {} }));

/** A server with no open files is stopped after this long, so it doesn't hold memory. */
const IDLE_STOP_MS = 90_000;
const idleTimers = new Map<ServerId, ReturnType<typeof setTimeout>>();

// ── paths and URIs ──

let root = "";
const isWindows = typeof navigator !== "undefined" && /Windows/i.test(navigator.userAgent);
/** "/" separators, no trailing "/", and an upper-case drive letter (servers send either case). */
const slash = (p: string) =>
  p
    .replaceAll("\\", "/")
    .replace(/\/+$/, "")
    .replace(/^([a-z]):/, (_m, d: string) => d.toUpperCase() + ":");

function toUri(rel: string): string {
  const abs = rel ? `${slash(root)}/${rel}` : slash(root);
  const parts = abs.split("/").map((seg, i) => (i === 0 && /^[a-zA-Z]:$/.test(seg) ? seg : encodeURIComponent(seg)));
  const path = parts.join("/");
  return path.startsWith("/") ? `file://${path}` : `file:///${path}`;
}

/** The project path of a file URI, or null when it's outside the project. */
export function fromUri(uri: string): string | null {
  if (!uri.startsWith("file://")) return null;
  let path = decodeURIComponent(uri.slice("file://".length));
  if (/^\/[a-zA-Z]:/.test(path)) path = path.slice(1);
  path = slash(path);
  const base = slash(root);
  const a = isWindows ? path.toLowerCase() : path;
  const b = isWindows ? base.toLowerCase() : base;
  if (a === b) return "";
  return a.startsWith(b + "/") ? path.slice(base.length + 1) : null;
}

// ── one server ──

type Pending = { resolve: (v: unknown) => void; reject: (e: unknown) => void };
type LspEvent = { kind: "message"; data: string } | { kind: "exit" };

class Client {
  pid: number | null = null;
  seq = 0;
  pending = new Map<number, Pending>();
  ready: Promise<boolean>;
  alive = true;
  /** What the server can do, from its initialize answer. */
  caps: Record<string, unknown> = {};

  constructor(
    readonly id: ServerId,
    readonly forRoot: string,
  ) {
    this.ready = this.start();
  }

  private async start(): Promise<boolean> {
    const channel = new Channel<LspEvent>();
    channel.onmessage = (ev) => {
      if (ev.kind === "exit") this.died();
      else this.receive(ev.data);
    };
    try {
      this.pid = await invoke<number>("lsp_start", { root: this.forRoot, server: this.id, onEvent: channel });
    } catch (e) {
      this.alive = false;
      setState(this.id, String(e).includes("not-installed") ? "missing" : "failed");
      return false;
    }
    try {
      const res = (await this.request(
        "initialize",
        {
          processId: null,
          rootUri: toUri(""),
          rootPath: this.forRoot,
          workspaceFolders: [{ uri: toUri(""), name: slash(this.forRoot).split("/").pop() }],
          capabilities: {
            general: { positionEncodings: ["utf-16"] },
            textDocument: {
              synchronization: { didSave: true, dynamicRegistration: false },
              publishDiagnostics: { relatedInformation: false },
              hover: { contentFormat: ["markdown", "plaintext"] },
              definition: { linkSupport: true },
              completion: {
                completionItem: { snippetSupport: false, documentationFormat: ["markdown", "plaintext"] },
              },
            },
            workspace: { workspaceFolders: true, configuration: true },
            window: { workDoneProgress: false },
          },
        },
        60_000,
      )) as { capabilities?: Record<string, unknown> };
      this.caps = res?.capabilities ?? {};
      this.notify("initialized", {});
      setState(this.id, "ready");
      return true;
    } catch {
      setState(this.id, "failed");
      this.stop();
      return false;
    }
  }

  private receive(data: string) {
    let msg: { id?: number | string; method?: string; params?: unknown; result?: unknown; error?: { message: string } };
    try {
      msg = JSON.parse(data);
    } catch {
      return;
    }
    if (msg.method && msg.id != null) {
      // A request from the server: answer what we can, null for the rest.
      let result: unknown = null;
      if (msg.method === "workspace/configuration") {
        const items = (msg.params as { items?: unknown[] })?.items ?? [];
        result = items.map(() => null);
      } else if (msg.method === "workspace/workspaceFolders") {
        result = [{ uri: toUri(""), name: slash(this.forRoot).split("/").pop() }];
      }
      this.send({ jsonrpc: "2.0", id: msg.id, result });
    } else if (msg.method) {
      if (msg.method === "textDocument/publishDiagnostics") {
        const p = msg.params as { uri: string; diagnostics: LspDiagnostic[] };
        const path = fromUri(p.uri);
        if (path != null && opened.has(path)) diagnosticsHandler?.(path, p.diagnostics ?? []);
      }
    } else if (typeof msg.id === "number") {
      const wait = this.pending.get(msg.id);
      if (!wait) return;
      this.pending.delete(msg.id);
      if (msg.error) wait.reject(new Error(msg.error.message));
      else wait.resolve(msg.result);
    }
  }

  private send(msg: object) {
    if (this.pid == null || !this.alive) return;
    void invoke("lsp_send", { id: this.pid, json: JSON.stringify(msg) }).catch(() => this.died());
  }

  request(method: string, params: unknown, timeout = 10_000): Promise<unknown> {
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.send({ jsonrpc: "2.0", id, method, params });
      setTimeout(() => {
        if (this.pending.delete(id)) reject(new Error("timeout"));
      }, timeout);
    });
  }

  notify(method: string, params: unknown) {
    this.send({ jsonrpc: "2.0", method, params });
  }

  private died() {
    if (!this.alive) return;
    this.alive = false;
    for (const p of this.pending.values()) p.reject(new Error("server stopped"));
    this.pending.clear();
    if (clients.get(this.id) === this) {
      clients.delete(this.id);
      setState(this.id, "failed");
    }
  }

  stop() {
    this.alive = false;
    if (this.pid != null) void invoke("lsp_stop", { id: this.pid }).catch(() => {});
    this.pid = null;
  }
}

// ── manager ──

const clients = new Map<ServerId, Client>();
const NAMES: Record<ServerId, string> = {
  typescript: "TypeScript",
  rust: "Rust",
  python: "Python",
  go: "Go",
  c: "C/C++",
  css: "CSS",
  html: "HTML",
  json: "JSON",
};
let installHints: Partial<Record<ServerId, string>> | null = null;

function setState(id: ServerId, state: ServerState) {
  useLsp.setState((s) => ({
    servers: { ...s.servers, [id]: { name: NAMES[id], state, install: installHints?.[id] } },
  }));
}

interface Doc {
  client: Client;
  version: number;
  timer?: ReturnType<typeof setTimeout>;
}
const opened = new Map<string, Doc>();

let diagnosticsHandler: ((path: string, list: LspDiagnostic[]) => void) | null = null;
/** Set by the editor: shows a file's diagnostics. */
export function onDiagnostics(fn: (path: string, list: LspDiagnostic[]) => void) {
  diagnosticsHandler = fn;
}

/** Ends every server (project changed or the setting was turned off). */
export function resetLsp(nextRoot: string) {
  for (const c of clients.values()) c.stop();
  clients.clear();
  for (const d of opened.values()) clearTimeout(d.timer);
  opened.clear();
  root = nextRoot;
  installHints = null;
  for (const t of idleTimers.values()) clearTimeout(t);
  idleTimers.clear();
  useLsp.setState({ servers: {}, counts: {}, problems: {} });
}

async function clientFor(id: ServerId): Promise<Client | null> {
  let c = clients.get(id);
  if (!c) {
    if (!installHints) {
      const list = await invoke<{ id: ServerId; install: string }[]>("lsp_servers", { root }).catch(() => []);
      installHints = Object.fromEntries(list.map((s) => [s.id, s.install]));
    }
    c = clients.get(id);
    if (!c) {
      setState(id, "starting");
      c = new Client(id, root);
      clients.set(id, c);
    }
  }
  return (await c.ready) && c.alive ? c : null;
}

export async function lspOpen(path: string, text: string) {
  // Language servers run on this computer; they can't read a project on a server.
  if (!isNative || !root || root.startsWith("ssh://") || !useSettings.getState().editorLanguageServers || opened.has(path)) return;
  const lang = languageOf(path);
  if (!lang) return;
  clearTimeout(idleTimers.get(lang[0]));
  idleTimers.delete(lang[0]);
  const client = await clientFor(lang[0]);
  if (!client || opened.has(path)) return;
  opened.set(path, { client, version: 1 });
  client.notify("textDocument/didOpen", { textDocument: { uri: toUri(path), languageId: lang[1], version: 1, text } });
}

/** The text changed; sent after a short pause so typing doesn't flood the server. */
export function lspChange(path: string, text: () => string) {
  const doc = opened.get(path);
  if (!doc) return;
  clearTimeout(doc.timer);
  doc.timer = setTimeout(() => {
    doc.version++;
    doc.client.notify("textDocument/didChange", {
      textDocument: { uri: toUri(path), version: doc.version },
      contentChanges: [{ text: text() }],
    });
  }, 250);
}

/** Sends a pending change right away (before asking the server something). */
function flush(path: string, text: () => string) {
  const doc = opened.get(path);
  if (doc?.timer) {
    clearTimeout(doc.timer);
    doc.timer = undefined;
    doc.version++;
    doc.client.notify("textDocument/didChange", {
      textDocument: { uri: toUri(path), version: doc.version },
      contentChanges: [{ text: text() }],
    });
  }
  return doc;
}

export function lspSaved(path: string) {
  opened.get(path)?.client.notify("textDocument/didSave", { textDocument: { uri: toUri(path) } });
}

export function lspClose(path: string) {
  const doc = opened.get(path);
  if (!doc) return;
  clearTimeout(doc.timer);
  opened.delete(path);
  doc.client.notify("textDocument/didClose", { textDocument: { uri: toUri(path) } });
  useLsp.setState((s) => {
    const counts = { ...s.counts };
    const problems = { ...s.problems };
    delete counts[path];
    delete problems[path];
    return { counts, problems };
  });
  // Last file of this language closed: stop the server after a while.
  const client = doc.client;
  if ([...opened.values()].some((d) => d.client === client)) return;
  clearTimeout(idleTimers.get(client.id));
  idleTimers.set(
    client.id,
    setTimeout(() => {
      idleTimers.delete(client.id);
      if ([...opened.values()].some((d) => d.client === client) || clients.get(client.id) !== client) return;
      client.stop();
      clients.delete(client.id);
      useLsp.setState((s) => {
        const servers = { ...s.servers };
        delete servers[client.id];
        return { servers };
      });
    }, IDLE_STOP_MS),
  );
}

export function setProblems(path: string, list: Problem[]) {
  const errors = list.filter((p) => p.severity === "error").length;
  const warnings = list.filter((p) => p.severity === "warning").length;
  useLsp.setState((s) => ({
    counts: { ...s.counts, [path]: { errors, warnings } },
    problems: { ...s.problems, [path]: list },
  }));
}

/** Hover text as Markdown, or null. */
export async function lspHover(path: string, pos: LspPosition, text: () => string): Promise<string | null> {
  const doc = flush(path, text);
  if (!doc || !doc.client.caps.hoverProvider) return null;
  const res = (await doc.client
    .request("textDocument/hover", { textDocument: { uri: toUri(path) }, position: pos })
    .catch(() => null)) as { contents?: unknown } | null;
  if (!res?.contents) return null;
  const part = (c: unknown): string => {
    if (typeof c === "string") return c;
    if (c && typeof c === "object" && "value" in c) {
      const v = c as { value: string; language?: string; kind?: string };
      return v.language ? "```" + v.language + "\n" + v.value + "\n```" : v.value;
    }
    return "";
  };
  const md = (Array.isArray(res.contents) ? res.contents.map(part) : [part(res.contents)]).filter(Boolean).join("\n\n---\n\n");
  return md.trim() || null;
}

export interface Location {
  /** Project path, or null when the target is outside the project. */
  path: string | null;
  uri: string;
  range: LspRange;
}

export async function lspDefinition(path: string, pos: LspPosition, text: () => string): Promise<Location[]> {
  const doc = flush(path, text);
  if (!doc || !doc.client.caps.definitionProvider) return [];
  const res = await doc.client
    .request("textDocument/definition", { textDocument: { uri: toUri(path) }, position: pos })
    .catch(() => null);
  const list = (Array.isArray(res) ? res : res ? [res] : []) as {
    uri?: string;
    range?: LspRange;
    targetUri?: string;
    targetSelectionRange?: LspRange;
    targetRange?: LspRange;
  }[];
  return list
    .map((l) => {
      const uri = l.targetUri ?? l.uri ?? "";
      const range = l.targetSelectionRange ?? l.targetRange ?? l.range;
      return range ? { uri, path: fromUri(uri), range } : null;
    })
    .filter((l): l is Location => l !== null);
}

export async function lspComplete(
  path: string,
  pos: LspPosition,
  text: () => string,
  trigger?: string,
): Promise<{ items: LspCompletionItem[]; incomplete: boolean } | null> {
  const doc = flush(path, text);
  if (!doc || !doc.client.caps.completionProvider) return null;
  const res = (await doc.client
    .request("textDocument/completion", {
      textDocument: { uri: toUri(path) },
      position: pos,
      context: trigger ? { triggerKind: 2, triggerCharacter: trigger } : { triggerKind: 1 },
    })
    .catch(() => null)) as LspCompletionItem[] | { items: LspCompletionItem[]; isIncomplete?: boolean } | null;
  if (!res) return null;
  if (Array.isArray(res)) return { items: res, incomplete: false };
  return { items: res.items ?? [], incomplete: !!res.isIncomplete };
}

/** Characters that ask the server for completions (like "." in TypeScript). */
export function triggerCharacters(path: string): string[] {
  const doc = opened.get(path);
  const cp = doc?.client.caps.completionProvider as { triggerCharacters?: string[] } | undefined;
  return cp?.triggerCharacters ?? [];
}

export function lspRename(from: string, to: string, text: string) {
  if (!opened.has(from)) return;
  lspClose(from);
  void lspOpen(to, text);
}

// ── Installing and restarting servers ──

/** Install commands that can run in a terminal (the others are instructions to read). */
export function runnableInstall(command: string | undefined): boolean {
  return !!command && /^(npm|pnpm|yarn|bun|rustup|go|pip|pipx|cargo)\s/.test(command);
}

/** Stops a language server (if running) and opens its files again, starting it fresh. */
export async function restartLanguage(id: ServerId, paths: string[], textOf: (p: string) => string | null) {
  const old = clients.get(id);
  old?.stop();
  clients.delete(id);
  installHints = null;
  clearTimeout(idleTimers.get(id));
  idleTimers.delete(id);
  for (const p of paths) {
    const d = opened.get(p);
    if (d) clearTimeout(d.timer);
    opened.delete(p);
  }
  useLsp.setState((s) => {
    const servers = { ...s.servers };
    delete servers[id];
    return { servers };
  });
  for (const p of paths) {
    const text = textOf(p);
    if (text != null) await lspOpen(p, text);
  }
}

/** Whether the server is installed now (checked again from disk). */
export async function serverFound(id: ServerId): Promise<boolean> {
  const list = await invoke<{ id: ServerId; found: boolean }[]>("lsp_servers", { root }).catch(() => []);
  return !!list.find((s) => s.id === id)?.found;
}

export function installHint(id: ServerId): string | undefined {
  return useLsp.getState().servers[id]?.install ?? installHints?.[id];
}

/** The install command from Rust's fixed list of servers (never from anywhere else). */
export async function fetchInstallHint(id: ServerId): Promise<string | undefined> {
  const list = await invoke<{ id: ServerId; install: string }[]>("lsp_servers", { root }).catch(() => []);
  return list.find((s) => s.id === id)?.install;
}

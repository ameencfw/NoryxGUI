// NoryxGUI account: Discord sign-in, the one cloud backup per account, and the API calls
// behind them. The sign-in token is kept by the desktop side (Rust); this page only asks it
// to make calls. Backups are packed, gzip-compressed and, with a backup password, encrypted
// here before upload (AES-256-GCM, key from PBKDF2-SHA256), so not even the server can
// read them. Without a password the server's own encryption still applies.

import { invoke } from "@tauri-apps/api/core";
import { create } from "zustand";
import { isNative } from "./native";

export interface CloudUser {
  id: string;
  name: string;
  username: string;
  /** The verified email from Discord (required to sign in). */
  email: string | null;
  avatar: string | null;
  /** Others can see this user's stats with /user in the NoryxGUI Discord bot. */
  publicStats?: boolean;
}

export interface CloudBackup {
  id: string;
  status: "uploading" | "ready";
  size: number;
  chunks: number;
  sha256: string;
  meta: Record<string, string | number | boolean>;
  createdAt: string;
  readyAt: string | null;
  /** Set when the Essential role ended: the backup is deleted at this time. */
  deleteAt?: string | null;
}

export const useAccount = create<{
  user: CloudUser | null;
  admin: boolean;
  /** Has the Essential role in the NoryxGUI Discord server (cloud backup is for them). */
  premium: boolean;
  /** When the cloud backup will be deleted because the role ended (ISO date), or null. */
  backupDeleteAt: string | null;
  checked: boolean;
  busy: boolean;
}>(() => ({
  user: null,
  admin: false,
  premium: false,
  backupDeleteAt: null,
  checked: false,
  busy: false,
}));

const SIGNED_OUT = { user: null, admin: false, premium: false, backupDeleteAt: null };

type Action =
  | "me"
  | "logout"
  | "account-delete"
  | "backup"
  | "backup-delete"
  | "backup-begin"
  | "backup-commit"
  | "stats"
  | "stats-add"
  | "profile"
  | "sync"
  | "sync-put";

/** Called when the server ended a session that was signed in (set by the UI). */
let onSignedOut: (() => void) | null = null;
export function whenSignedOut(fn: () => void) {
  onSignedOut = fn;
}

export function call<T>(action: Action, body?: unknown, query?: string): Promise<T> {
  if (!isNative) return Promise.reject(new Error("desktop-only"));
  return invoke<T>("cloud_call", { action, body: body ?? null, query: query ?? null }).catch((e) => {
    if (String(e) === "signed-out") {
      const was = useAccount.getState().user;
      useAccount.setState(SIGNED_OUT);
      if (was) onSignedOut?.();
    }
    throw e;
  });
}

/** Reads who is signed in (once at start, or after signing in). */
export async function refreshAccount() {
  if (!isNative) {
    useAccount.setState({ checked: true });
    return;
  }
  try {
    if (!(await invoke<boolean>("cloud_has_account"))) {
      useAccount.setState({ ...SIGNED_OUT, checked: true });
      return;
    }
    const r = await call<{ user: CloudUser; admin: boolean; premium?: boolean; backupDeleteAt?: string | null }>("me");
    useAccount.setState({ user: r.user, admin: !!r.admin, premium: !!r.premium, backupDeleteAt: r.backupDeleteAt ?? null, checked: true });
  } catch {
    // Offline: keep whatever is known; signed-out errors already cleared the user.
    useAccount.setState({ checked: true });
  }
}

export async function signIn() {
  useAccount.setState({ busy: true });
  try {
    const r = await invoke<{ user: CloudUser; admin: boolean }>("cloud_login");
    useAccount.setState({ user: r.user, admin: !!r.admin, checked: true });
    // Premium role and backup state come from "me".
    await refreshAccount();
  } finally {
    useAccount.setState({ busy: false });
  }
}

export async function signOut(all = false) {
  try {
    await call("logout", { all });
  } catch {
    await invoke("cloud_forget");
  }
  useAccount.setState(SIGNED_OUT);
}

/** Shows or hides this account's stats from other people in the Discord bot. */
export async function setPublicStats(publicStats: boolean) {
  const r = await call<{ user: CloudUser }>("profile", { publicStats });
  useAccount.setState({ user: r.user });
}

export async function deleteAccount() {
  await call("account-delete");
  useAccount.setState(SIGNED_OUT);
}

// ── Bytes helpers ────────────────────────────────────────────────────────────

export function toBase64(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

export function fromBase64(text: string): Uint8Array {
  const bin = atob(text);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function pipe(bytes: Uint8Array, stream: CompressionStream | DecompressionStream): Promise<Uint8Array> {
  const out = new Response(new Blob([bytes as BlobPart]).stream().pipeThrough(stream));
  return new Uint8Array(await out.arrayBuffer());
}

export const gzip = (b: Uint8Array) => pipe(b, new CompressionStream("gzip"));
export const gunzip = (b: Uint8Array) => pipe(b, new DecompressionStream("gzip"));

export async function sha256Hex(b: Uint8Array): Promise<string> {
  const h = new Uint8Array(await crypto.subtle.digest("SHA-256", b as BufferSource));
  return [...h].map((x) => x.toString(16).padStart(2, "0")).join("");
}

// ── Backup password (client-side encryption) ────────────────────────────────

const MAGIC = new TextEncoder().encode("NRX1");
export const PBKDF2_ROUNDS = 600_000;

async function deriveKey(password: string, salt: Uint8Array) {
  const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", hash: "SHA-256", salt: salt as BufferSource, iterations: PBKDF2_ROUNDS },
    base,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

/** "NRX1" | salt(16) | iv(12) | AES-256-GCM(data). */
export async function lock(data: Uint8Array, password: string): Promise<Uint8Array> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveKey(password, salt);
  const enc = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: iv as BufferSource, additionalData: MAGIC as BufferSource }, key, data as BufferSource));
  const out = new Uint8Array(4 + 16 + 12 + enc.length);
  out.set(MAGIC, 0);
  out.set(salt, 4);
  out.set(iv, 20);
  out.set(enc, 32);
  return out;
}

export const isLocked = (b: Uint8Array) => b.length > 32 && MAGIC.every((x, i) => b[i] === x);

/** Throws "wrong-password" when the password doesn't open it. */
export async function unlock(data: Uint8Array, password: string): Promise<Uint8Array> {
  const key = await deriveKey(password, data.subarray(4, 20));
  try {
    return new Uint8Array(
      await crypto.subtle.decrypt({ name: "AES-GCM", iv: data.subarray(20, 32) as BufferSource, additionalData: MAGIC as BufferSource }, key, data.subarray(32) as BufferSource),
    );
  } catch {
    throw new Error("wrong-password");
  }
}

// ── Upload and download ─────────────────────────────────────────────────────

/** Part size for every destination (Rust uses the same, and Drive needs a 256 KiB multiple). */
export const CHUNK = 4 * 1024 * 1024;
export const MAX_BACKUP = 25 * CHUNK;

export const getBackup = () => call<{ backup: CloudBackup | null }>("backup").then((r) => r.backup);
export const deleteBackup = () => call("backup-delete");

/** Uploads the (already packed) backup. Fails with "exists" when one is already saved. */
export async function uploadBackup(
  bytes: Uint8Array,
  meta: Record<string, string | number | boolean>,
  progress: (done: number, total: number) => void,
): Promise<CloudBackup> {
  if (bytes.length > MAX_BACKUP) throw new Error("too-large");
  const chunks = Math.max(1, Math.ceil(bytes.length / CHUNK));
  const begin = await call<{ id: string }>("backup-begin", { chunks, size: bytes.length, sha256: await sha256Hex(bytes), meta });
  for (let i = 0; i < chunks; i++) {
    progress(i, chunks);
    const part = bytes.subarray(i * CHUNK, Math.min(bytes.length, (i + 1) * CHUNK));
    await invoke("cloud_put_chunk", { id: begin.id, i, data: toBase64(part) });
  }
  progress(chunks, chunks);
  const r = await call<{ backup: CloudBackup }>("backup-commit", { id: begin.id });
  return r.backup;
}

/** Downloads the backup and checks it is exactly what was uploaded. */
export async function downloadBackup(b: CloudBackup, progress: (done: number, total: number) => void): Promise<Uint8Array> {
  const out = new Uint8Array(b.size);
  let at = 0;
  for (let i = 0; i < b.chunks; i++) {
    progress(i, b.chunks);
    const part = fromBase64(await invoke<string>("cloud_get_chunk", { i }));
    if (at + part.length > out.length) throw new Error("corrupt");
    out.set(part, at);
    at += part.length;
  }
  progress(b.chunks, b.chunks);
  if (at !== b.size || (await sha256Hex(out)) !== b.sha256) throw new Error("corrupt");
  return out;
}

// ── A file on this PC ───────────────────────────────────────────────────────

/** Asks where to save, then writes the backup. False if the user cancelled. */
export async function saveBackupFile(bytes: Uint8Array, fileName: string, progress: (done: number, total: number) => void): Promise<boolean> {
  if (!(await invoke<boolean>("backup_file_save_pick", { fileName }))) return false;
  const chunks = Math.max(1, Math.ceil(bytes.length / CHUNK));
  for (let i = 0; i < chunks; i++) {
    progress(i, chunks);
    await invoke("backup_file_write", { i, data: toBase64(bytes.subarray(i * CHUNK, (i + 1) * CHUNK)) });
  }
  progress(chunks, chunks);
  return true;
}

/** Asks for a backup file and reads it. Null if the user cancelled. */
export async function openBackupFile(progress: (done: number, total: number) => void): Promise<Uint8Array | null> {
  const size = await invoke<number | null>("backup_file_open_pick");
  if (!size) return null;
  const out = new Uint8Array(size);
  const chunks = Math.ceil(size / CHUNK);
  let at = 0;
  for (let i = 0; i < chunks; i++) {
    progress(i, chunks);
    const part = fromBase64(await invoke<string>("backup_file_read", { i }));
    if (at + part.length > size) throw new Error("corrupt");
    out.set(part, at);
    at += part.length;
  }
  progress(chunks, chunks);
  if (at !== size) throw new Error("corrupt");
  return out;
}

// ── Google Drive ────────────────────────────────────────────────────────────

export interface DriveBackup {
  id: string;
  name?: string;
  size: string;
  modifiedTime: string;
  appProperties?: Record<string, string>;
}

/** The connected Google account's email, or null. */
export const driveStatus = () => (isNative ? invoke<string | null>("drive_status") : Promise.resolve(null));
export const driveConnect = () => invoke<{ email: string }>("drive_connect");
export const driveDisconnect = () => invoke("drive_disconnect");
export const driveInfo = () => invoke<DriveBackup | null>("drive_info");
export const driveDelete = (id: string) => invoke("drive_delete", { id });
/** Every NoryxGUI backup file in Drive, newest first (automatic ones have appProperties.auto). */
export const driveList = () => invoke<DriveBackup[]>("drive_list");
/** Deletes automatic backups beyond the newest `keep`. */
export const drivePrune = (keep: number) => invoke<number>("drive_prune", { keep });

/** Saves the backup to Drive: the manual one replaces itself, an automatic one is a new file. */
export async function uploadDrive(
  bytes: Uint8Array,
  meta: Record<string, string | number | boolean>,
  progress: (done: number, total: number) => void,
  auto = false,
): Promise<void> {
  if (bytes.length > MAX_BACKUP) throw new Error("too-large");
  await invoke("drive_begin", { size: bytes.length, meta: { ...meta, sha256: await sha256Hex(bytes) }, auto });
  const chunks = Math.max(1, Math.ceil(bytes.length / CHUNK));
  for (let i = 0; i < chunks; i++) {
    progress(i, chunks);
    await invoke("drive_put_chunk", { i, data: toBase64(bytes.subarray(i * CHUNK, (i + 1) * CHUNK)) });
  }
  progress(chunks, chunks);
}

/** Downloads NoryxGUI's backup from Drive and checks it against the saved SHA-256. */
export async function downloadDrive(b: DriveBackup, progress: (done: number, total: number) => void): Promise<Uint8Array> {
  const size = Number(b.size);
  if (!Number.isFinite(size) || size <= 0 || size > MAX_BACKUP) throw new Error("corrupt");
  const out = new Uint8Array(size);
  const chunks = Math.ceil(size / CHUNK);
  let at = 0;
  for (let i = 0; i < chunks; i++) {
    progress(i, chunks);
    const part = fromBase64(await invoke<string>("drive_get_chunk", { id: b.id, i }));
    if (at + part.length > size) throw new Error("corrupt");
    out.set(part, at);
    at += part.length;
  }
  progress(chunks, chunks);
  const want = b.appProperties?.sha256;
  if (at !== size || (want && (await sha256Hex(out)) !== want)) throw new Error("corrupt");
  return out;
}

// ── What a backup holds ─────────────────────────────────────────────────────

export interface BackupContents {
  format: "noryxgui-cloud-backup";
  version: 1;
  app: string;
  created: string;
  /** Portable settings (prompts and profiles included), as in a settings export. */
  settings?: Record<string, unknown>;
  skills?: { path: string; data: string }[];
  conversations?: { session: unknown; messages: unknown[] }[];
}

export async function pack(contents: BackupContents, password: string): Promise<Uint8Array> {
  const json = new TextEncoder().encode(JSON.stringify(contents));
  const packed = await gzip(json);
  return password ? lock(packed, password) : packed;
}

export async function unpack(bytes: Uint8Array, password: string): Promise<BackupContents> {
  const packed = isLocked(bytes) ? await unlock(bytes, password) : bytes;
  const data = JSON.parse(new TextDecoder().decode(await gunzip(packed)));
  if (!data || data.format !== "noryxgui-cloud-backup") throw new Error("corrupt");
  return data as BackupContents;
}

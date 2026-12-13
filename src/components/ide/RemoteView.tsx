// Remote view in the side bar: servers you saved, and connecting to one over SSH. Once
// connected, the IDE's files, search, quick open and terminal work on the server.

import { useState } from "react";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import { useT } from "@/i18n";
import { useEditor } from "@/store/editor";
import { useSettings } from "@/store/settings";
import { useTerminal } from "@/store/terminal";
import { remote, type RemoteServer } from "@/lib/workspace";
import { confirmDialog, toast } from "../feedback";
import { Button, Spinner, cx } from "../ui";
import { Pencil, Plus, Server, Trash2, X } from "../icons";

const KEY = "noryx-remote-servers";

function readServers(): RemoteServer[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(v) ? v.filter((s) => s && typeof s.host === "string" && typeof s.user === "string") : [];
  } catch {
    return [];
  }
}

function writeServers(list: RemoteServer[]) {
  try {
    localStorage.setItem(KEY, JSON.stringify(list));
  } catch {
    toast("Couldn't save the server list.", "error");
  }
}

const empty = (): RemoteServer => ({
  key: Math.random().toString(36).slice(2),
  name: "",
  host: "",
  port: 22,
  user: "root",
  auth: "password",
  keyPath: "",
  path: "",
});

/** Leaves the server and opens the main window's project again. */
export async function disconnectRemote() {
  const ed = useEditor.getState();
  const r = ed.remote;
  if (!r) return;
  for (const t of useTerminal.getState().terms) useTerminal.getState().remove(t.key);
  useEditor.setState({ remote: null });
  ed.setRoot(useSettings.getState().activeProject);
  await remote.disconnect(r.id);
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block text-[11.5px] text-muted">
      {label}
      <div className="mt-0.5">{children}</div>
    </label>
  );
}

const input = "ide-search-box block h-7 w-full rounded-sm px-2 text-[13px] text-fg outline-none";

function ServerForm({ initial, onDone }: { initial: RemoteServer; onDone: (s: RemoteServer | null) => void }) {
  const t = useT();
  const [s, setS] = useState(initial);
  const set = (patch: Partial<RemoteServer>) => setS((v) => ({ ...v, ...patch }));
  const valid = s.host.trim() && s.user.trim() && s.port > 0 && s.port < 65536 && (s.auth === "password" || s.keyPath.trim());
  return (
    <form
      className="space-y-2 px-3 py-2"
      onSubmit={(e) => {
        e.preventDefault();
        if (valid) onDone({ ...s, host: s.host.trim(), user: s.user.trim(), name: s.name.trim() || s.host.trim(), path: s.path.trim() });
      }}
    >
      <Field label={t("remote.name")}>
        <input className={input} value={s.name} onChange={(e) => set({ name: e.target.value })} placeholder="My VPS" />
      </Field>
      <div className="flex gap-2">
        <div className="flex-1">
          <Field label={t("remote.host")}>
            <input className={input} value={s.host} onChange={(e) => set({ host: e.target.value })} placeholder="203.0.113.10" spellCheck={false} />
          </Field>
        </div>
        <div className="w-16">
          <Field label={t("remote.port")}>
            <input className={input} type="number" value={s.port} onChange={(e) => set({ port: Number(e.target.value) || 22 })} />
          </Field>
        </div>
      </div>
      <Field label={t("remote.user")}>
        <input className={input} value={s.user} onChange={(e) => set({ user: e.target.value })} spellCheck={false} />
      </Field>
      <Field label={t("remote.auth")}>
        <div className="flex gap-1">
          {(["password", "key"] as const).map((a) => (
            <button
              key={a}
              type="button"
              onClick={() => set({ auth: a })}
              className={cx("ide-search-toggle h-7 flex-1 rounded-sm text-[12.5px]", s.auth === a && "ide-search-toggle-on")}
            >
              {a === "password" ? t("remote.password") : t("remote.sshKey")}
            </button>
          ))}
        </div>
      </Field>
      {s.auth === "key" && (
        <Field label={t("remote.keyFile")}>
          <div className="flex gap-1">
            <input className={input} value={s.keyPath} onChange={(e) => set({ keyPath: e.target.value })} placeholder="C:\\Users\\me\\.ssh\\id_ed25519" spellCheck={false} />
            <Button
              size="sm"
              variant="ghost"
              onClick={async () => {
                const picked = await openDialog({ multiple: false, directory: false }).catch(() => null);
                if (typeof picked === "string") set({ keyPath: picked });
              }}
            >
              {t("remote.browse")}
            </Button>
          </div>
        </Field>
      )}
      <Field label={t("remote.folder")}>
        <input className={input} value={s.path} onChange={(e) => set({ path: e.target.value })} placeholder={t("remote.folderHint")} spellCheck={false} />
      </Field>
      <p className="text-[11.5px] text-faint">{t("remote.noSecrets")}</p>
      <div className="flex justify-end gap-1.5 pt-1">
        <Button size="sm" variant="ghost" onClick={() => onDone(null)}>
          {t("common.cancel")}
        </Button>
        <Button size="sm" variant="primary" type="submit" disabled={!valid}>
          {t("remote.save")}
        </Button>
      </div>
    </form>
  );
}

/** Asks for the password (or the key's passphrase) right before connecting. */
function SecretPrompt({ server, onDone }: { server: RemoteServer; onDone: (secret: string | null) => void }) {
  const t = useT();
  const [value, setValue] = useState("");
  const key = server.auth === "key";
  return (
    <form
      className="space-y-2 border-y border-border px-3 py-2"
      onSubmit={(e) => {
        e.preventDefault();
        onDone(value);
      }}
    >
      <p className="text-[12.5px]">{t("remote.signIn", { user: server.user, host: server.host })}</p>
      <input
        autoFocus
        type="password"
        className={input}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        placeholder={key ? t("remote.passphrase") : t("remote.password")}
        onKeyDown={(e) => e.key === "Escape" && onDone(null)}
      />
      <div className="flex justify-end gap-1.5">
        <Button size="sm" variant="ghost" onClick={() => onDone(null)}>
          {t("common.cancel")}
        </Button>
        <Button size="sm" variant="primary" type="submit" disabled={!key && !value}>
          {t("remote.connect")}
        </Button>
      </div>
    </form>
  );
}

export default function RemoteView() {
  const t = useT();
  const current = useEditor((s) => s.remote);
  const [servers, setServers] = useState(readServers);
  const [editing, setEditing] = useState<RemoteServer | null>(null);
  const [asking, setAsking] = useState<RemoteServer | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const save = (list: RemoteServer[]) => {
    setServers(list);
    writeServers(list);
  };

  const connect = async (server: RemoteServer, secret: string) => {
    setBusy(server.key);
    const args = {
      host: server.host,
      port: server.port,
      user: server.user,
      password: server.auth === "password" ? secret : undefined,
      keyPath: server.auth === "key" ? server.keyPath : undefined,
      passphrase: server.auth === "key" ? secret || undefined : undefined,
    };
    try {
      let res = await remote.connect(args);
      if (res.kind === "unknown") {
        // First time with this server: the user checks its fingerprint before trusting it.
        const { ok } = await confirmDialog({
          title: t("remote.trustTitle", { host: server.host }),
          body: t("remote.trustBody", { fingerprint: res.fingerprint }),
          confirmLabel: t("remote.trust"),
        });
        if (!ok) return;
        res = await remote.connect({ ...args, trust: res.fingerprint });
      }
      if (res.kind === "changed") {
        await confirmDialog({
          title: t("remote.changedTitle", { host: server.host }),
          body: t("remote.changedBody", { fingerprint: res.fingerprint, expected: res.expected }),
          confirmLabel: t("common.close"),
          danger: true,
        });
        return;
      }
      if (res.kind !== "connected") return;
      // Leave the current project (closing its terminals) and open the server's folder.
      const ed = useEditor.getState();
      if (ed.tabs.some((x) => x.dirty)) {
        const { ok } = await confirmDialog({ title: t("ide.discardTitle", { count: ed.tabs.filter((x) => x.dirty).length }), body: t("ide.discardBody"), confirmLabel: t("ide.dontSave"), danger: true });
        if (!ok) {
          await remote.disconnect(res.id);
          return;
        }
      }
      for (const term of useTerminal.getState().terms) useTerminal.getState().remove(term.key);
      const folder = server.path ? (server.path.startsWith("/") ? server.path : `${res.home.replace(/\/$/, "")}/${server.path}`) : res.home;
      useEditor.setState({ remote: { id: res.id, name: server.name } });
      ed.setRoot(`ssh://${res.id}${folder.startsWith("/") ? folder : `/${folder}`}`);
      useEditor.setState({ sideView: "explorer" });
      toast(t("remote.connected", { name: server.name }), "success");
    } catch (e) {
      const msg = String((e as Error).message ?? e);
      toast(msg.includes("auth-failed") ? t("remote.authFailed") : t("remote.failed", { error: msg }), "error");
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-[35px] shrink-0 items-center ps-5 pe-2 text-[11px] tracking-wide uppercase">
        <span className="flex-1">{t("remote.title")}</span>
        <button
          type="button"
          title={t("remote.add")}
          aria-label={t("remote.add")}
          className="grid size-6 place-items-center rounded hover:bg-hover"
          onClick={() => setEditing(empty())}
        >
          <Plus className="size-3.5" />
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto pb-2 text-[13px]">
        {current && (
          <div className="mx-3 mb-2 rounded-md border border-border p-2.5">
            <div className="flex items-center gap-2">
              <span className="size-2 rounded-full bg-success" />
              <span className="min-w-0 flex-1 truncate font-medium">{current.name}</span>
            </div>
            <p className="mt-1 truncate text-[11.5px] text-muted" dir="ltr">
              {current.id}
            </p>
            <Button size="sm" variant="ghost" className="mt-2 w-full justify-center" onClick={() => void disconnectRemote()}>
              <X className="size-3.5" />
              {t("remote.disconnect")}
            </Button>
          </div>
        )}
        {editing && (
          <ServerForm
            initial={editing}
            onDone={(s) => {
              setEditing(null);
              if (s) save(servers.some((x) => x.key === s.key) ? servers.map((x) => (x.key === s.key ? s : x)) : [...servers, s]);
            }}
          />
        )}
        {!editing && servers.length === 0 && (
          <div className="px-5 py-2 text-muted">
            <p>{t("remote.empty")}</p>
            <Button size="sm" className="mt-2" onClick={() => setEditing(empty())}>
              <Plus className="size-3.5" />
              {t("remote.add")}
            </Button>
          </div>
        )}
        {!editing &&
          servers.map((s) => (
            <div key={s.key}>
              <div className="ide-row group flex h-[30px] items-center gap-2 ps-4 pe-2">
                <Server className="size-4 shrink-0 text-muted" />
                <div className="min-w-0 flex-1">
                  <div className="truncate leading-tight">{s.name}</div>
                  <div className="truncate text-[11px] leading-tight text-faint" dir="ltr">
                    {s.user}@{s.host}
                    {s.port !== 22 ? `:${s.port}` : ""}
                  </div>
                </div>
                <span className="hidden items-center gap-0.5 group-hover:flex">
                  <button type="button" aria-label={t("remote.edit")} title={t("remote.edit")} className="grid size-5 place-items-center rounded hover:bg-hover" onClick={() => setEditing(s)}>
                    <Pencil className="size-3.5" />
                  </button>
                  <button
                    type="button"
                    aria-label={t("remote.remove")}
                    title={t("remote.remove")}
                    className="grid size-5 place-items-center rounded hover:bg-hover"
                    onClick={() => save(servers.filter((x) => x.key !== s.key))}
                  >
                    <Trash2 className="size-3.5" />
                  </button>
                </span>
                {busy === s.key ? (
                  <Spinner className="size-3.5" />
                ) : (
                  <Button size="sm" variant="ghost" disabled={!!busy} onClick={() => setAsking(s)}>
                    {t("remote.connect")}
                  </Button>
                )}
              </div>
              {asking?.key === s.key && (
                <SecretPrompt
                  server={s}
                  onDone={(secret) => {
                    setAsking(null);
                    if (secret !== null) void connect(s, secret);
                  }}
                />
              )}
            </div>
          ))}
      </div>
    </div>
  );
}

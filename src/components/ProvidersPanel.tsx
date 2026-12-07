import { useEffect, useMemo, useRef, useState } from "react";
import { CheckCircle2, ExternalLink, KeyRound, LogIn, Search, Trash2 } from "@/components/icons";
import { useT } from "@/i18n";
import { useConnection } from "@/store/connection";
import { native } from "@/lib/native";
import type { FormValue, IntegrationInfo, IntegrationMethod, OAuthAttempt } from "@/lib/opencode/types";
import { Button, Dialog, Input, Spinner, cx } from "./ui";
import { FormFields } from "./chat/Approvals";
import { confirmDialog, toast } from "./feedback";

type Method = Exclude<IntegrationMethod, { type: "env" }>;

function methodLabel(m: Method, t: ReturnType<typeof useT>) {
  if (m.type === "key") return m.label || t("providers.apiKey");
  return m.label;
}

function ConnectDialog({
  integration,
  method,
  onClose,
}: {
  integration: IntegrationInfo;
  method: Method;
  onClose: () => void;
}) {
  const t = useT();
  const client = useConnection((s) => s.client);
  const [key, setKey] = useState("");
  const fields = "form" in method ? (method.form ?? []) : [];
  const [answers, setAnswers] = useState<Record<string, FormValue | undefined>>(() =>
    Object.fromEntries(fields.map((f) => [f.key, f.type === "external" ? undefined : f.default])),
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState<OAuthAttempt | null>(null);
  const [code, setCode] = useState("");
  const attemptRef = useRef<OAuthAttempt | null>(null);

  const answer = () => {
    const out: Record<string, FormValue> = {};
    for (const [k, v] of Object.entries(answers)) if (v !== undefined && v !== "") out[k] = v;
    return Object.keys(out).length ? out : undefined;
  };

  const done = () => {
    toast(t("providers.connected", { name: integration.name }), "success");
    void useConnection.getState().refreshCatalog();
    onClose();
  };

  // An automatic OAuth attempt finishes in the browser; OpenCode only exposes its
  // status through this endpoint, so it is checked every 2 s while the dialog is open.
  useEffect(() => {
    if (!attempt || attempt.mode !== "auto" || !client) return;
    let stop = false;
    const tick = async () => {
      if (stop) return;
      try {
        const s = await client.oauthStatus(integration.id, attempt.attemptID);
        if (s.status === "complete") return done();
        if (s.status === "failed") return setError(s.message);
        if (s.status === "expired") return setError(t("providers.expired"));
      } catch (e) {
        return setError(String((e as Error).message ?? e));
      }
      setTimeout(tick, 2000);
    };
    const id = setTimeout(tick, 2000);
    return () => {
      stop = true;
      clearTimeout(id);
    };
  }, [attempt, client]); // eslint-disable-line react-hooks/exhaustive-deps

  // Cancel an unfinished OAuth attempt when the dialog closes.
  useEffect(
    () => () => {
      const a = attemptRef.current;
      if (a) client?.cancelOAuth(integration.id, a.attemptID).catch(() => {});
    },
    [client, integration.id],
  );

  const submit = async () => {
    if (!client) return;
    setBusy(true);
    setError("");
    try {
      if (method.type === "key") {
        await client.connectKey(integration.id, key.trim(), answer());
        setKey("");
        done();
      } else if (method.type === "external") {
        await client.connectExternal(integration.id, method.id, answer());
        done();
      } else if (method.type === "oauth") {
        if (attempt) {
          await client.completeOAuth(integration.id, attempt.attemptID, code.trim() || null);
          attemptRef.current = null;
          if (attempt.mode === "code") done();
        } else {
          const a = await client.startOAuth(integration.id, method.id, answer());
          setAttempt(a);
          attemptRef.current = a;
          if (a.url) void native.openUrl(a.url);
        }
      }
    } catch (e) {
      setError(String((e as Error).message ?? e));
    } finally {
      setBusy(false);
    }
  };

  const disabled =
    (method.type === "key" && !key.trim()) || (method.type === "oauth" && attempt?.mode === "code" && !code.trim());

  return (
    <Dialog
      open
      onClose={onClose}
      title={t("providers.connectTitle", { name: integration.name })}
      size="md"
      footer={
        method.type !== "command" && (
          <>
            <Button onClick={onClose}>{t("common.cancel")}</Button>
            {!(method.type === "oauth" && attempt?.mode === "auto" && !attempt.paste) && (
              <Button variant="primary" loading={busy} disabled={disabled} onClick={() => void submit()}>
                {method.type === "oauth" && !attempt ? t("providers.signIn") : t("providers.connect")}
              </Button>
            )}
          </>
        )
      }
    >
      <div className="space-y-4 px-5 py-4">
        <p className="text-[13px] text-muted">{t("providers.connectNote")}</p>
        {method.type === "key" && (
          <div>
            <label className="mb-1.5 block text-[13px] font-medium" htmlFor="provider-key">
              {methodLabel(method, t)}
            </label>
            <Input
              id="provider-key"
              type="password"
              autoComplete="off"
              spellCheck={false}
              value={key}
              onChange={(e) => setKey(e.target.value)}
              placeholder={t("providers.keyPlaceholder")}
              data-autofocus
              dir="ltr"
            />
            <p className="mt-1.5 text-[12px] text-faint">{t("providers.keyStorage")}</p>
          </div>
        )}
        {method.type === "command" && <p className="text-[13px]">{t("providers.commandUnsupported", { label: method.label })}</p>}
        {fields.length > 0 && !attempt && (
          <FormFields fields={fields} values={answers} onChange={(k, v) => setAnswers((s) => ({ ...s, [k]: v }))} />
        )}
        {attempt && (
          <div className="space-y-3 rounded-xl border border-border bg-subtle p-3.5">
            {attempt.instructions && <p className="selectable text-[13px] whitespace-pre-line">{attempt.instructions}</p>}
            {attempt.url && (
              <Button size="sm" onClick={() => void native.openUrl(attempt.url)}>
                <ExternalLink className="size-3.5" />
                {t("providers.openBrowser")}
              </Button>
            )}
            {(attempt.mode === "code" || attempt.paste) && (
              <div>
                <label className="mb-1.5 block text-[13px] font-medium" htmlFor="oauth-code">
                  {attempt.mode === "code" ? t("providers.pasteCode") : t("providers.pasteRedirect")}
                </label>
                <Input id="oauth-code" value={code} onChange={(e) => setCode(e.target.value)} dir="ltr" />
              </div>
            )}
            {attempt.mode === "auto" && (
              <div className="flex items-center gap-2 text-[13px] text-muted">
                <Spinner />
                {t("providers.waiting")}
              </div>
            )}
          </div>
        )}
        {error && (
          <div className="selectable rounded-lg bg-danger-soft px-3 py-2 text-[13px] text-danger" role="alert">
            {error}
          </div>
        )}
      </div>
    </Dialog>
  );
}

export function ProvidersPanel({ compact }: { compact?: boolean }) {
  const t = useT();
  const client = useConnection((s) => s.client);
  const models = useConnection((s) => s.models);
  const [list, setList] = useState<IntegrationInfo[] | null>(null);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [connecting, setConnecting] = useState<{ integration: IntegrationInfo; method: Method } | null>(null);

  const load = async () => {
    if (!client) return;
    setError("");
    try {
      const data = await client.listIntegrations();
      setList(data.filter((i) => i.metadata?.source !== "mcp"));
    } catch (e) {
      setError(String((e as Error).message ?? e));
    }
  };

  useEffect(() => {
    void load();
  }, [client, models]); // eslint-disable-line react-hooks/exhaustive-deps

  const modelCount = useMemo(() => {
    const m = new Map<string, number>();
    for (const x of models) if (x.enabled) m.set(x.providerID, (m.get(x.providerID) ?? 0) + 1);
    return m;
  }, [models]);

  const filtered = useMemo(() => {
    if (!list) return [];
    const q = query.trim().toLowerCase();
    return list
      .filter((i) => !q || i.name.toLowerCase().includes(q) || i.id.includes(q))
      .sort((a, b) => {
        const ca = a.connections.length > 0 || modelCount.has(a.id) ? 1 : 0;
        const cb = b.connections.length > 0 || modelCount.has(b.id) ? 1 : 0;
        return cb - ca || a.name.localeCompare(b.name);
      });
  }, [list, query, modelCount]);

  const shown = compact && !query ? filtered.slice(0, 12) : filtered.slice(0, 120);

  return (
    <div>
      <div className="relative mb-3">
        <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-faint" />
        <Input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t("providers.search", { count: list?.length ?? 0 })}
          aria-label={t("providers.searchLabel")}
          className="ps-9"
        />
      </div>
      {!list && !error && (
        <div className="flex justify-center py-8">
          <Spinner />
        </div>
      )}
      {error && (
        <div className="rounded-lg bg-danger-soft px-3 py-2 text-[13px] text-danger">
          {error}{" "}
          <button type="button" className="underline" onClick={() => void load()}>
            {t("common.retry")}
          </button>
        </div>
      )}
      <div className="divide-y divide-border rounded-xl border border-border">
        {shown.map((i) => {
          const count = modelCount.get(i.id) ?? 0;
          const connected = i.connections.length > 0 || count > 0;
          const methods = i.methods.filter((m): m is Method => m.type !== "env");
          const env = i.methods.find((m) => m.type === "env") as { type: "env"; names: string[] } | undefined;
          return (
            <div key={i.id} className="flex items-center gap-3 px-3.5 py-2.5">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="truncate text-[13px] font-medium">{i.name}</span>
                  {connected && <CheckCircle2 className="size-3.5 shrink-0 text-success" aria-label={t("providers.isConnected")} />}
                </div>
                <div className="truncate text-[12px] text-faint">
                  {connected
                    ? t("providers.modelsAvailable", { count })
                    : env
                      ? t("providers.orEnv", { names: env.names.join(", ") })
                      : i.id}
                </div>
              </div>
              {i.connections
                .filter((c) => c.type === "credential")
                .map((c) => (
                  <Button
                    key={c.type === "credential" ? c.id : ""}
                    size="sm"
                    variant="ghost"
                    title={t("providers.disconnect")}
                    onClick={async () => {
                      if (c.type !== "credential" || !client) return;
                      const { ok } = await confirmDialog({
                        title: t("providers.disconnectTitle", { name: i.name }),
                        body: t("providers.disconnectBody"),
                        confirmLabel: t("providers.disconnect"),
                        danger: true,
                      });
                      if (!ok) return;
                      try {
                        await client.removeCredential(c.id);
                        void useConnection.getState().refreshCatalog();
                        void load();
                      } catch (e) {
                        toast(String((e as Error).message ?? e), "error");
                      }
                    }}
                  >
                    <Trash2 className="size-3.5" />
                  </Button>
                ))}
              <div className="flex shrink-0 gap-1.5">
                {methods.slice(0, 2).map((m, k) => (
                  <Button
                    key={k}
                    size="sm"
                    variant={k === 0 && !connected ? "primary" : "secondary"}
                    onClick={() => setConnecting({ integration: i, method: m })}
                    title={methodLabel(m, t)}
                  >
                    {m.type === "key" ? <KeyRound className="size-3.5" /> : <LogIn className="size-3.5" />}
                    <span className={cx("max-w-36 truncate", compact && "hidden sm:inline")}>
                      {m.type === "key" ? t("providers.apiKey") : m.label}
                    </span>
                  </Button>
                ))}
              </div>
            </div>
          );
        })}
        {list && shown.length === 0 && <div className="px-4 py-6 text-center text-[13px] text-faint">{t("providers.none")}</div>}
      </div>
      {compact && !query && filtered.length > shown.length && (
        <p className="mt-2 text-center text-[12px] text-faint">{t("providers.more", { count: filtered.length - shown.length })}</p>
      )}
      {connecting && <ConnectDialog {...connecting} onClose={() => setConnecting(null)} />}
    </div>
  );
}

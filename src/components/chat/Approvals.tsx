import { useState } from "react";
import { Check, ExternalLink, MessageCircleQuestion, SendIcon, ShieldCheck, ShieldQuestion, X } from "@/components/icons";
import { useT } from "@/i18n";
import { useChat } from "@/store/chat";
import { useConnection } from "@/store/connection";
import { native } from "@/lib/native";
import type { FormField, FormInfo, FormValue, PermissionRequest } from "@/lib/opencode/types";
import { Button, Input, Switch } from "../ui";
import { toast } from "../feedback";
import { DiffBlock, filesFromMetadata } from "../DiffBlock";
import { firstChangedLine, openInIde } from "@/lib/ideLink";
import { isNative } from "@/lib/native";

function PermissionCard({ req }: { req: PermissionRequest }) {
  const t = useT();
  const [busy, setBusy] = useState<string | null>(null);
  // An edit shows exactly what would change.
  const diffs = filesFromMetadata(req.metadata);
  const reply = async (decision: "once" | "always" | "reject") => {
    setBusy(decision);
    try {
      await useChat.getState().replyPermission(req, decision);
    } catch (e) {
      toast(String((e as Error).message ?? e), "error");
    } finally {
      setBusy(null);
    }
  };
  return (
    <div role="alertdialog" aria-label={t("permission.title")} className="rounded-xl border border-warning/40 bg-warning-soft p-3.5 animate-in">
      <div className="flex items-start gap-2.5">
        <ShieldQuestion className="mt-0.5 size-4 shrink-0 text-warning" />
        <div className="min-w-0 flex-1">
          <div className="text-[13px] font-medium">{t("permission.title")}</div>
          <div className="mt-0.5 text-[13px] text-muted">
            {req.message || t("permission.body", { action: req.action })}
          </div>
          {diffs.length > 0 && (
            <div className="mt-2 space-y-2">
              {diffs.map((d, i) => (
                <DiffBlock
                  key={`${d.file}:${i}`}
                  diff={d}
                  maxLines={30}
                  onOpenFile={isNative ? () => void openInIde({ path: d.file, line: firstChangedLine(d.patch) }) : undefined}
                />
              ))}
            </div>
          )}
          {req.resources.length > 0 && diffs.length === 0 && (
            <ul className="selectable mt-2 max-h-28 space-y-0.5 overflow-auto rounded-lg bg-elevated/70 p-2 font-mono text-[12px]" dir="ltr">
              {req.resources.map((r, i) => (
                <li key={i} className="break-all">
                  {r}
                </li>
              ))}
            </ul>
          )}
          <div className="mt-3 flex flex-wrap gap-2">
            <Button size="sm" variant="primary" loading={busy === "once"} onClick={() => void reply("once")}>
              <Check className="size-3.5" />
              {t("permission.once")}
            </Button>
            <Button size="sm" loading={busy === "always"} onClick={() => void reply("always")}>
              <ShieldCheck className="size-3.5" />
              {t("permission.always")}
            </Button>
            <Button size="sm" variant="ghost" loading={busy === "reject"} onClick={() => void reply("reject")}>
              <X className="size-3.5" />
              {t("permission.reject")}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}

function initialValue(f: FormField): FormValue | undefined {
  if (f.type === "external") return undefined;
  return f.default;
}

export function FormFields({
  fields,
  values,
  onChange,
}: {
  fields: FormField[];
  values: Record<string, FormValue | undefined>;
  onChange: (key: string, v: FormValue) => void;
}) {
  const t = useT();
  return (
    <div className="space-y-3">
      {fields
        .filter((f) => !f.hidden)
        .map((f) => {
          const label = f.title ?? f.key;
          return (
            <div key={f.key}>
              <div className="mb-1 text-[13px] font-medium">
                {label}
                {"required" in f && f.required && <span className="text-danger"> *</span>}
              </div>
              {f.description && <div className="mb-1.5 text-[12px] text-muted">{f.description}</div>}
              {f.type === "string" && f.options?.length ? (
                <div className="flex flex-col gap-1">
                  {f.options.map((o) => (
                    <label key={o.value} className="flex items-start gap-2 rounded-lg px-1 py-1 text-[13px] hover:bg-hover">
                      <input
                        type="radio"
                        name={f.key}
                        checked={values[f.key] === o.value}
                        onChange={() => onChange(f.key, o.value)}
                        className="mt-1 accent-[var(--accent)]"
                      />
                      <span>
                        {o.label ?? o.value}
                        {o.description && <span className="block text-[12px] text-muted">{o.description}</span>}
                      </span>
                    </label>
                  ))}
                  {f.custom && (
                    <Input
                      placeholder={t("form.other")}
                      value={typeof values[f.key] === "string" && !f.options.some((o) => o.value === values[f.key]) ? (values[f.key] as string) : ""}
                      onChange={(e) => onChange(f.key, e.target.value)}
                    />
                  )}
                </div>
              ) : f.type === "string" ? (
                <Input
                  value={(values[f.key] as string) ?? ""}
                  placeholder={f.placeholder}
                  onChange={(e) => onChange(f.key, e.target.value)}
                />
              ) : f.type === "number" || f.type === "integer" ? (
                <Input
                  type="number"
                  step={f.type === "integer" ? 1 : "any"}
                  value={values[f.key] === undefined ? "" : String(values[f.key])}
                  onChange={(e) => onChange(f.key, Number(e.target.value))}
                />
              ) : f.type === "boolean" ? (
                <Switch label={label} checked={!!values[f.key]} onChange={(v) => onChange(f.key, v)} />
              ) : f.type === "multiselect" ? (
                <div className="flex flex-col gap-1">
                  {f.options.map((o) => {
                    const cur = (values[f.key] as string[] | undefined) ?? [];
                    return (
                      <label key={o.value} className="flex items-center gap-2 text-[13px]">
                        <input
                          type="checkbox"
                          checked={cur.includes(o.value)}
                          onChange={(e) =>
                            onChange(f.key, e.target.checked ? [...cur, o.value] : cur.filter((x) => x !== o.value))
                          }
                          className="accent-[var(--accent)]"
                        />
                        {o.label ?? o.value}
                      </label>
                    );
                  })}
                </div>
              ) : f.type === "external" ? (
                <Button size="sm" onClick={() => void native.openUrl(f.url)}>
                  <ExternalLink className="size-3.5" />
                  {t("form.open")}
                </Button>
              ) : null}
            </div>
          );
        })}
    </div>
  );
}

function FormCard({ form }: { form: FormInfo }) {
  const t = useT();
  const [values, setValues] = useState<Record<string, FormValue | undefined>>(() =>
    Object.fromEntries(form.fields.map((f) => [f.key, initialValue(f)])),
  );
  const [busy, setBusy] = useState(false);
  const client = useConnection((s) => s.client);

  const submit = async () => {
    if (!client) return;
    const answer: Record<string, FormValue> = {};
    for (const [k, v] of Object.entries(values)) if (v !== undefined && v !== "") answer[k] = v;
    setBusy(true);
    try {
      await client.replyForm(form.sessionID, form.id, answer);
      useChat.getState().removeForm(form.id);
    } catch (e) {
      toast(String((e as Error).message ?? e), "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rounded-xl border border-accent/40 bg-accent-soft p-3.5 animate-in">
      <div className="flex items-start gap-2.5">
        <MessageCircleQuestion className="mt-0.5 size-4 shrink-0 text-accent" />
        <div className="min-w-0 flex-1">
          <div className="mb-3 text-[13px] font-medium">{form.title}</div>
          <FormFields fields={form.fields} values={values} onChange={(k, v) => setValues((s) => ({ ...s, [k]: v }))} />
          <div className="mt-3 flex gap-2">
            <Button size="sm" variant="primary" loading={busy} onClick={() => void submit()}>
              <SendIcon className="size-3.5" />
              {t("form.submit")}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                client?.cancelForm(form.sessionID, form.id).catch(() => {});
                useChat.getState().removeForm(form.id);
              }}
            >
              <X className="size-3.5" />
              {t("form.dismiss")}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}

/** Pending approvals and questions for the active conversation (and its sub-agents). */
export function Approvals() {
  const activeId = useChat((s) => s.activeId);
  const sessions = useChat((s) => s.sessions);
  const permissions = useChat((s) => s.permissions);
  const forms = useChat((s) => s.forms);
  // Sub-agent sessions are not listed as root sessions, so show their requests here too.
  const rootIds = new Set(sessions.map((s) => s.id));
  const relevant = (sid: string) => sid === activeId || !rootIds.has(sid);
  const perms = permissions.filter((p) => relevant(p.sessionID));
  const fs = forms.filter((f) => relevant(f.sessionID));
  if (!perms.length && !fs.length) return null;
  return (
    <div className="space-y-2 pb-3">
      {perms.map((p) => (
        <PermissionCard key={p.id} req={p} />
      ))}
      {fs.map((f) => (
        <FormCard key={f.id} form={f} />
      ))}
    </div>
  );
}

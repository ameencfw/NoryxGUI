import { useEffect, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Globe,
  LockIcon,
  Plug,
  ShieldCheck,
  Terminal,
  Trash2,
  FileText,
} from "@/components/icons";
import { useT } from "@/i18n";
import { useConnection } from "@/store/connection";
import { DEFAULT_SETTINGS, useSettings } from "@/store/settings";
import { useUi } from "@/store/ui";
import { native } from "@/lib/native";
import type { PluginInfo } from "@/lib/opencode/types";
import { Button, IconButton, Switch, cx } from "../ui";
import { confirmDialog, toast } from "../feedback";

function Check({ ok, text, hint, action }: { ok: boolean; text: string; hint?: string; action?: React.ReactNode }) {
  return (
    <div className="flex items-start gap-3 py-2.5">
      {ok ? (
        <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success" />
      ) : (
        <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning" />
      )}
      <div className="min-w-0 flex-1">
        <div className="text-[13px]">{text}</div>
        {hint && <p className="mt-0.5 text-[12px] break-words text-muted">{hint}</p>}
      </div>
      {action}
    </div>
  );
}

function Card({ icon, title, children }: { icon: React.ReactNode; title: string; children: React.ReactNode }) {
  return (
    <section className="mb-6 rounded-xl border border-border px-4 py-3">
      <div className="mb-1 flex items-center gap-2">
        <span className="text-accent [&>svg]:size-4">{icon}</span>
        <h3 className="text-[13px] font-semibold">{title}</h3>
      </div>
      {children}
    </section>
  );
}

function ToggleRow({ title, hint, checked, onChange }: { title: string; hint: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="flex items-center gap-4 py-2.5">
      <span className="min-w-0 flex-1">
        <span className="block text-[13px]">{title}</span>
        <span className="mt-0.5 block text-[12px] text-muted">{hint}</span>
      </span>
      <Switch label={title} checked={checked} onChange={onChange} />
    </label>
  );
}

/** Removes everything NoryxGUI stores on this computer. Conversations live in OpenCode and are kept. */
async function clearLocalData() {
  await Promise.all((["background", "font-ui", "font-code"] as const).map((slot) => native.removeAsset(slot).catch(() => {})));
  await native.forgetApprovals().catch(() => {});
  useSettings.getState().set({ ...DEFAULT_SETTINGS });
  try {
    localStorage.clear();
    sessionStorage.clear();
  } catch {
    /* storage unavailable */
  }
  // Let the settings save finish before reloading.
  setTimeout(() => window.location.reload(), 400);
}

export default function PrivacyTab() {
  const t = useT();
  const server = useConnection((s) => s.server);
  const installation = useConnection((s) => s.installation);
  const client = useConnection((s) => s.client);
  const s = useSettings();
  const [plugins, setPlugins] = useState<PluginInfo[] | null>(null);

  useEffect(() => {
    if (!client) return;
    let alive = true;
    client
      .listPlugins(s.activeProject || undefined)
      .then((p) => alive && setPlugins(p))
      .catch(() => alive && setPlugins([]));
    return () => {
      alive = false;
    };
  }, [client, s.activeProject]);

  const localOnly = !server || /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/?$/i.test(server.url);
  const packages = (plugins ?? []).filter((p) => p.source.type === "package");
  const failed = (plugins ?? []).filter((p) => p.state.status === "failed");

  const removeHost = (host: string) => s.set({ trustedHosts: s.trustedHosts.filter((h) => h !== host) });

  return (
    <>
      <p className="mb-5 text-[13px] text-muted">{t("privacy.intro")}</p>

      <Card icon={<ShieldCheck />} title={t("privacy.status")}>
        <div className="divide-y divide-border">
          <Check ok={localOnly} text={t("privacy.localOnly")} hint={server ? server.url : undefined} />
          <Check ok text={t("privacy.password")} />
          <Check ok text={t("privacy.signedUpdates")} />
          <Check ok text={t("privacy.nativeConfirm")} />
          <Check ok text={t("privacy.noTelemetry")} />
          <Check ok text={t("privacy.sanitized")} />
          {installation && (
            <Check
              ok={installation.supported}
              text={installation.supported ? t("privacy.opencodeOk", { version: installation.version }) : t("privacy.opencodeOld", { version: installation.version })}
              hint={`${t(`opencode.source.${installation.source}`)} · ${installation.path}`}
            />
          )}
          {plugins && (
            <Check
              ok={failed.length === 0}
              text={packages.length ? t("privacy.plugins", { count: packages.length }) : t("privacy.noPlugins")}
              hint={failed.length ? t("privacy.pluginsFailed", { names: failed.map((p) => p.id ?? "?").join(", ") }) : t("privacy.pluginsHint")}
              action={
                packages.length > 0 && (
                  <Button size="sm" variant="ghost" onClick={() => useUi.getState().openSettings("extensions")}>
                    <Plug className="size-3.5" />
                    {t("privacy.review")}
                  </Button>
                )
              }
            />
          )}
        </div>
      </Card>

      <Card icon={<Globe />} title={t("privacy.links")}>
        <ToggleRow
          title={t("privacy.linkCheck")}
          hint={t("privacy.linkCheckHint")}
          checked={s.linkCheck}
          onChange={(v) => s.set({ linkCheck: v })}
        />
        <div className="py-2.5">
          <div className="text-[13px]">{t("privacy.trustedSites")}</div>
          {s.trustedHosts.length === 0 ? (
            <p className="mt-0.5 text-[12px] text-muted">{t("privacy.noTrustedSites")}</p>
          ) : (
            <div className="mt-2 flex flex-wrap gap-1.5">
              {s.trustedHosts.map((h) => (
                <span key={h} className="inline-flex items-center gap-1 rounded-md bg-subtle py-0.5 ps-2 pe-0.5 text-[12px]" dir="ltr">
                  {h}
                  <IconButton size="sm" label={t("privacy.untrust", { host: h })} onClick={() => removeHost(h)} className="size-5">
                    <Trash2 className="size-3" />
                  </IconButton>
                </span>
              ))}
            </div>
          )}
        </div>
      </Card>

      <Card icon={<FileText />} title={t("privacy.exports")}>
        <ToggleRow
          title={t("export.redact")}
          hint={t("privacy.redactHint")}
          checked={s.exportRedact}
          onChange={(v) => s.set({ exportRedact: v })}
        />
      </Card>

      <Card icon={<Terminal />} title={t("privacy.whereData")}>
        <p className="py-2 text-[12.5px] leading-relaxed text-muted">{t("privacy.whereDataBody")}</p>
      </Card>

      <Card icon={<LockIcon />} title={t("privacy.clearTitle")}>
        <div className="flex items-center gap-4 py-2.5">
          <p className="min-w-0 flex-1 text-[12.5px] text-muted">{t("privacy.clearHint")}</p>
          <Button
            variant="danger"
            onClick={async () => {
              const { ok } = await confirmDialog({
                title: t("privacy.clearConfirmTitle"),
                body: t("privacy.clearConfirmBody"),
                confirmLabel: t("privacy.clear"),
                danger: true,
              });
              if (!ok) return;
              toast(t("privacy.cleared"), "success");
              await clearLocalData();
            }}
            className={cx("shrink-0")}
          >
            <Trash2 className="size-4" />
            {t("privacy.clear")}
          </Button>
        </div>
      </Card>
    </>
  );
}

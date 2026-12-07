import { useCallback, useEffect, useState } from "react";
import { Bot, ExternalLink, RefreshCw, Sparkles, Plug, Wrench } from "@/components/icons";
import { useT } from "@/i18n";
import { useConnection } from "@/store/connection";
import { useChat } from "@/store/chat";
import { useSettings } from "@/store/settings";
import { useUi } from "@/store/ui";
import { native } from "@/lib/native";
import { BRAND } from "@/config/brand";
import type { McpServer, PluginInfo } from "@/lib/opencode/types";
import { Button, Spinner, Switch, cx } from "../ui";
import { toast } from "../feedback";

function Block({
  icon,
  title,
  hint,
  action,
  children,
}: {
  icon: React.ReactNode;
  title: string;
  hint?: string;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="mb-7">
      <div className="mb-2 flex items-center gap-2">
        <span className="text-accent [&>svg]:size-4">{icon}</span>
        <h3 className="flex-1 text-[14px] font-semibold">{title}</h3>
        {action}
      </div>
      {hint && <p className="mb-3 text-[13px] text-muted">{hint}</p>}
      {children}
    </section>
  );
}

function Empty({ text }: { text: string }) {
  return <div className="rounded-xl border border-dashed border-border px-4 py-5 text-center text-[13px] text-faint">{text}</div>;
}

function pluginName(p: PluginInfo) {
  if (p.id) return p.id;
  if (p.source.type === "package") return p.source.target;
  if (p.source.type === "local") return p.source.path.split(/[\\/]/).pop() ?? p.source.path;
  return p.source.type;
}

function errorText(e: unknown) {
  return String((e as Error)?.message ?? e);
}

export default function ExtensionsTab() {
  const t = useT();
  const client = useConnection((s) => s.client);
  const commands = useConnection((s) => s.commands);
  const skills = useConnection((s) => s.skills);
  const dir = useSettings((s) => s.activeProject) || undefined;
  const [plugins, setPlugins] = useState<PluginInfo[] | null>(null);
  const [mcp, setMcp] = useState<McpServer[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!client) return;
    const [p, m] = await Promise.all([
      client.listPlugins(dir).catch(() => [] as PluginInfo[]),
      client.listMcp(dir).catch(() => [] as McpServer[]),
    ]);
    setPlugins(p);
    setMcp(m);
  }, [client, dir]);

  useEffect(() => {
    void load();
  }, [load]);

  const run = async (key: string, fn: () => Promise<unknown>) => {
    setBusy(key);
    try {
      await fn();
    } catch (e) {
      toast(errorText(e), "error");
    } finally {
      setBusy(null);
    }
  };

  const outdated = (plugins ?? []).flatMap((p) => (p.source.type === "package" && p.source.outdated ? [p.source.target] : []));

  const pickSkill = (id: string) => {
    useChat.setState({ composerSeed: { text: "", attachments: [], skills: [id], nonce: Date.now() } });
    useUi.getState().closeSettings();
  };

  const docs = (
    <Button size="sm" variant="ghost" onClick={() => void native.openUrl(BRAND.opencode.docs)}>
      <ExternalLink className="size-3.5" />
      {t("ext.howToAdd")}
    </Button>
  );

  return (
    <>
      <p className="mb-6 text-[13px] text-muted">{t("ext.intro")}</p>

      <Block icon={<Sparkles />} title={t("ext.skills")} hint={t("ext.skillsHint")} action={docs}>
        {skills.length === 0 ? (
          <Empty text={t("ext.noSkills")} />
        ) : (
          <div className="divide-y divide-border rounded-xl border border-border">
            {skills.map((s) => (
              <div key={s.id} className="flex items-start gap-3 px-3.5 py-3">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 text-[13px] font-medium">
                    {s.name}
                    {s.autoinvoke && (
                      <span className="rounded bg-accent-soft px-1.5 text-[10px] font-medium text-accent uppercase">
                        {t("ext.auto")}
                      </span>
                    )}
                  </div>
                  {s.description && <p className="mt-0.5 line-clamp-2 text-[12px] text-muted">{s.description}</p>}
                  <p className="mt-1 truncate font-mono text-[11px] text-faint" dir="ltr" title={s.path}>
                    {s.path}
                  </p>
                </div>
                <Button size="sm" onClick={() => pickSkill(s.id)}>
                  {t("ext.useSkill")}
                </Button>
              </div>
            ))}
          </div>
        )}
      </Block>

      <Block icon={<Bot />} title={t("ext.commands")} hint={t("ext.commandsHint")}>
        {commands.length === 0 ? (
          <Empty text={t("ext.noCommands")} />
        ) : (
          <div className="divide-y divide-border rounded-xl border border-border">
            {commands.map((c) => (
              <div key={c.name} className="px-3.5 py-2.5">
                <div className="font-mono text-[13px] font-medium" dir="ltr">
                  /{c.name}
                </div>
                {c.description && <p className="mt-0.5 text-[12px] text-muted">{c.description}</p>}
              </div>
            ))}
          </div>
        )}
      </Block>

      <Block
        icon={<Plug />}
        title={t("ext.plugins")}
        hint={t("ext.pluginsHint")}
        action={
          <div className="flex gap-1.5">
            <Button
              size="sm"
              loading={busy === "check"}
              onClick={() =>
                void run("check", async () => {
                  setPlugins(await client!.checkPlugins(dir));
                  toast(t("ext.checked"), "success");
                })
              }
              disabled={!client}
            >
              <RefreshCw className="size-3.5" />
              {t("ext.checkUpdates")}
            </Button>
            {outdated.length > 0 && (
              <Button
                size="sm"
                variant="primary"
                loading={busy === "update-all"}
                onClick={() =>
                  void run("update-all", async () => {
                    await client!.updatePlugins(outdated, dir);
                    await load();
                    toast(t("ext.updated"), "success");
                  })
                }
              >
                {t("ext.updateAll", { count: outdated.length })}
              </Button>
            )}
          </div>
        }
      >
        {plugins === null ? (
          <div className="flex justify-center py-4">
            <Spinner />
          </div>
        ) : plugins.length === 0 ? (
          <Empty text={t("ext.noPlugins")} />
        ) : (
          <div className="divide-y divide-border rounded-xl border border-border">
            {plugins.map((p, i) => {
              const name = pluginName(p);
              const pkg = p.source.type === "package" ? p.source : null;
              return (
                <div key={name + i} className="flex items-start gap-3 px-3.5 py-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2 text-[13px] font-medium">
                      <span className="truncate" dir="ltr">
                        {name}
                      </span>
                      {pkg?.version && <span className="text-[11px] text-faint">v{pkg.version}</span>}
                      <span className="rounded bg-subtle px-1.5 text-[10px] text-faint uppercase">{t(`ext.source.${p.source.type}`)}</span>
                      {pkg?.outdated && (
                        <span className="rounded bg-warning-soft px-1.5 text-[10px] font-medium text-warning uppercase">
                          {t("ext.updateAvailable")}
                        </span>
                      )}
                    </div>
                    {p.state.status === "failed" && (
                      <p className="selectable mt-1 text-[12px] text-danger">{p.state.error}</p>
                    )}
                  </div>
                  <span
                    className={cx(
                      "mt-1 size-2 shrink-0 rounded-full",
                      p.state.status === "active" ? "bg-success" : "bg-danger",
                    )}
                    title={t(`ext.state.${p.state.status}`)}
                  />
                  {pkg?.outdated && (
                    <Button
                      size="sm"
                      loading={busy === name}
                      onClick={() =>
                        void run(name, async () => {
                          await client!.updatePlugins([pkg.target], dir);
                          await load();
                        })
                      }
                    >
                      {t("ext.update")}
                    </Button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </Block>

      <Block icon={<Wrench />} title={t("ext.mcp")} hint={t("ext.mcpHint")}>
        {mcp === null ? (
          <div className="flex justify-center py-4">
            <Spinner />
          </div>
        ) : mcp.length === 0 ? (
          <Empty text={t("ext.noMcp")} />
        ) : (
          <div className="divide-y divide-border rounded-xl border border-border">
            {mcp.map((m) => {
              const st = m.status.status;
              const connected = st === "connected";
              return (
                <div key={m.name} className="flex items-start gap-3 px-3.5 py-3">
                  <div className="min-w-0 flex-1">
                    <div className="text-[13px] font-medium" dir="ltr">
                      {m.name}
                    </div>
                    <div
                      className={cx(
                        "text-[12px]",
                        st === "connected" ? "text-success" : st === "failed" || st === "needs_auth" ? "text-danger" : "text-muted",
                      )}
                    >
                      {t(`ext.mcpStatus.${st}`)}
                    </div>
                    {"error" in m.status && <p className="selectable mt-0.5 text-[12px] text-muted">{m.status.error}</p>}
                  </div>
                  {busy === m.name ? (
                    <Spinner className="mt-1 size-4" />
                  ) : (
                    <Switch
                      label={m.name}
                      checked={connected}
                      onChange={(on) =>
                        void run(m.name, async () => {
                          await client!.setMcpConnected(m.name, on, dir);
                          await load();
                        })
                      }
                    />
                  )}
                </div>
              );
            })}
          </div>
        )}
      </Block>
    </>
  );
}

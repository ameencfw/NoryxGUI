import { lazy, Suspense, useCallback, useEffect, useState } from "react";
import { Bot, ExternalLink, Plug, Sparkles, Wrench } from "@/components/icons";
import { useT } from "@/i18n";
import { useConnection } from "@/store/connection";
import { useSettings } from "@/store/settings";
import { native } from "@/lib/native";
import { BRAND } from "@/config/brand";
import type { McpServer } from "@/lib/opencode/types";
import { Button, Spinner, Switch, cx } from "../ui";
import { toast } from "../feedback";
import { Block, Empty, errorText } from "./ExtensionsShared";

const SkillsPanel = lazy(() => import("./SkillsPanel"));
const PluginsPanel = lazy(() => import("./PluginsPanel"));

type Section = "skills" | "plugins" | "mcp" | "commands";

let lastSection: Section = "skills";

function McpPanel() {
  const t = useT();
  const client = useConnection((s) => s.client);
  const dir = useSettings((s) => s.activeProject) || undefined;
  const [mcp, setMcp] = useState<McpServer[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!client) return;
    setMcp(await client.listMcp(dir).catch(() => [] as McpServer[]));
  }, [client, dir]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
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
                    checked={st === "connected"}
                    onChange={async (on) => {
                      setBusy(m.name);
                      try {
                        await client!.setMcpConnected(m.name, on, dir);
                        await load();
                      } catch (e) {
                        toast(errorText(e), "error");
                      } finally {
                        setBusy(null);
                      }
                    }}
                  />
                )}
              </div>
            );
          })}
        </div>
      )}
    </Block>
  );
}

function CommandsPanel() {
  const t = useT();
  const commands = useConnection((s) => s.commands);
  return (
    <Block
      icon={<Bot />}
      title={t("ext.commands")}
      hint={t("ext.commandsHint")}
      action={
        <Button size="sm" variant="ghost" onClick={() => void native.openUrl(BRAND.opencode.docs)}>
          <ExternalLink className="size-3.5" />
          {t("ext.howToAdd")}
        </Button>
      }
    >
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
  );
}

export default function ExtensionsTab() {
  const t = useT();
  const skills = useConnection((s) => s.skills.length);
  const commands = useConnection((s) => s.commands.length);
  const [section, setSection] = useState<Section>(lastSection);

  const choose = (s: Section) => {
    lastSection = s;
    setSection(s);
  };

  const tabs: { id: Section; icon: React.ReactNode; label: string; count?: number }[] = [
    { id: "skills", icon: <Sparkles />, label: t("ext.skills"), count: skills },
    { id: "plugins", icon: <Plug />, label: t("ext.plugins") },
    { id: "mcp", icon: <Wrench />, label: t("ext.mcpShort") },
    { id: "commands", icon: <Bot />, label: t("ext.commands"), count: commands },
  ];

  return (
    <>
      <p className="mb-4 text-[13px] text-muted">{t("ext.intro")}</p>
      <div role="tablist" aria-label={t("settings.tab.extensions")} className="mb-6 flex flex-wrap gap-1 rounded-xl bg-subtle p-1">
        {tabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={section === tab.id}
            onClick={() => choose(tab.id)}
            className={cx(
              "flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-[13px] font-medium whitespace-nowrap transition-colors [&>svg]:size-4",
              section === tab.id ? "bg-elevated text-fg shadow-sm" : "text-muted hover:text-fg",
            )}
          >
            {tab.icon}
            {tab.label}
            {!!tab.count && <span className="text-[11px] text-faint tabular-nums">{tab.count}</span>}
          </button>
        ))}
      </div>
      <Suspense
        fallback={
          <div className="flex justify-center py-8">
            <Spinner />
          </div>
        }
      >
        {section === "skills" && <SkillsPanel />}
        {section === "plugins" && <PluginsPanel />}
        {section === "mcp" && <McpPanel />}
        {section === "commands" && <CommandsPanel />}
      </Suspense>
    </>
  );
}

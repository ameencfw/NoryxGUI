import { useEffect, useState } from "react";
import {
  Code,
  Cpu,
  DiscordIcon,
  GitHubIcon,
  Globe,
  ExternalLink,
  Gauge,
  Info,
  Keyboard,
  MessageSquare,
  Plug,
  Settings2,
} from "@/components/icons";
import { LANGUAGES, useT } from "@/i18n";
import { useSettings, type Theme } from "@/store/settings";
import { useConnection } from "@/store/connection";
import { modKey, useUi, type SettingsTab } from "@/store/ui";
import { native, type ReleaseInfo } from "@/lib/native";
import { versionGt } from "@/lib/version";
import { BRAND } from "@/config/brand";
import { Button, Dialog, Field, IconLabel, Input, Kbd, Select, Switch, cx } from "../ui";
import { ProvidersPanel } from "../ProvidersPanel";
import { useInstaller } from "../setup/SetupScreen";
import { addProjectFlow } from "../Sidebar";
import { toast } from "../feedback";
import { Logo } from "../Logo";

const TABS: { id: SettingsTab; icon: typeof Settings2 }[] = [
  { id: "general", icon: Settings2 },
  { id: "opencode", icon: Cpu },
  { id: "providers", icon: Plug },
  { id: "chat", icon: MessageSquare },
  { id: "performance", icon: Gauge },
  { id: "shortcuts", icon: Keyboard },
  { id: "about", icon: Info },
];

function Section({ title, children }: { title?: string; children: React.ReactNode }) {
  return (
    <section className="mb-6">
      {title && <h3 className="mb-1 text-[12px] font-medium tracking-wide text-faint uppercase">{title}</h3>}
      <div className="divide-y divide-border">{children}</div>
    </section>
  );
}

function General() {
  const t = useT();
  const s = useSettings();
  const agents = useConnection((c) => c.agents);
  const models = useConnection((c) => c.models);
  const modelValue = s.defaultModel ? `${s.defaultModel.providerID}/${s.defaultModel.id}` : "";
  return (
    <>
      <Section title={t("settings.appearance")}>
        <Field label={t("settings.language")}>
          <Select
            label={t("settings.language")}
            value={s.language}
            onChange={(v) => s.set({ language: v })}
            options={LANGUAGES.map((l) => ({ value: l.code, label: l.name }))}
          />
        </Field>
        <Field label={t("settings.theme")}>
          <Select<Theme>
            label={t("settings.theme")}
            value={s.theme}
            onChange={(v) => s.set({ theme: v })}
            options={[
              { value: "system", label: t("settings.themeSystem") },
              { value: "light", label: t("settings.themeLight") },
              { value: "dark", label: t("settings.themeDark") },
            ]}
          />
        </Field>
      </Section>
      <Section title={t("settings.startup")}>
        <Field label={t("settings.autoStart")} hint={t("settings.autoStartHint")}>
          <Switch label={t("settings.autoStart")} checked={s.autoStartServer} onChange={(v) => s.set({ autoStartServer: v })} />
        </Field>
        <Field label={t("settings.restoreLast")}>
          <Switch label={t("settings.restoreLast")} checked={s.restoreLastSession} onChange={(v) => s.set({ restoreLastSession: v })} />
        </Field>
      </Section>
      <Section title={t("settings.defaults")}>
        <Field label={t("settings.defaultProject")} hint={<span dir="ltr">{s.defaultProjectDir || t("projects.none")}</span>}>
          <Button
            size="sm"
            onClick={async () => {
              const p = await addProjectFlow(t);
              if (p) s.set({ defaultProjectDir: p.path });
            }}
          >
            {t("common.change")}
          </Button>
        </Field>
        <Field label={t("settings.defaultModel")} hint={t("settings.defaultModelHint")}>
          <Select
            label={t("settings.defaultModel")}
            value={modelValue}
            onChange={(v) => {
              const m = models.find((x) => `${x.providerID}/${x.id}` === v);
              s.set({ defaultModel: m ? { id: m.id, providerID: m.providerID } : null });
            }}
            options={[
              { value: "", label: t("settings.serverDefault") },
              ...models.filter((m) => m.enabled).map((m) => ({ value: `${m.providerID}/${m.id}`, label: m.name })),
            ]}
            className="max-w-56"
          />
        </Field>
        <Field label={t("settings.defaultAgent")}>
          <Select
            label={t("settings.defaultAgent")}
            value={s.defaultAgent}
            onChange={(v) => s.set({ defaultAgent: v })}
            options={agents.filter((a) => !a.hidden && a.mode !== "subagent").map((a) => ({ value: a.id, label: a.name }))}
          />
        </Field>
      </Section>
    </>
  );
}

function OpenCodeTab() {
  const t = useT();
  const c = useConnection();
  const { install, progress, error, busy } = useInstaller();
  const [latest, setLatest] = useState<ReleaseInfo | null>(null);
  const [checking, setChecking] = useState(false);
  const [logs, setLogs] = useState<string[] | null>(null);
  const [customPath, setCustomPath] = useState(useSettings.getState().opencodePath);

  const check = async () => {
    setChecking(true);
    try {
      setLatest(await native.latestRelease());
    } catch (e) {
      toast(String((e as Error).message ?? e), "error");
    } finally {
      setChecking(false);
    }
  };

  const updateAvailable = latest && c.installation && versionGt(latest.version, c.installation.version);

  return (
    <>
      <Section title={t("opencode.installation")}>
        <Field label={t("opencode.version")}>
          <span className="text-[13px] text-muted">{c.installation?.version ?? "—"}</span>
        </Field>
        <Field label={t("opencode.executable")} hint={t(`opencode.source.${c.installation?.source ?? "none"}`)}>
          <span className="block max-w-72 truncate text-[12px] text-muted" dir="ltr" title={c.installation?.path}>
            {c.installation?.path ?? "—"}
          </span>
        </Field>
        <div className="py-3.5">
          <div className="mb-1.5 text-sm font-medium">{t("opencode.customPath")}</div>
          <div className="flex gap-2">
            <Input
              value={customPath}
              onChange={(e) => setCustomPath(e.target.value)}
              placeholder={t("opencode.customPathPlaceholder")}
              dir="ltr"
            />
            <Button
              onClick={async () => {
                const p = await native.pickFile(t("install.pickExe"));
                if (p) setCustomPath(p);
              }}
            >
              {t("common.browse")}
            </Button>
            <Button
              variant="primary"
              onClick={async () => {
                try {
                  if (!customPath.trim()) {
                    useSettings.getState().set({ opencodePath: "" });
                    await c.redetect();
                    await useConnection.getState().restart();
                    return;
                  }
                  const inst = await native.checkPath(customPath);
                  await useConnection.getState().useInstallation(inst);
                  toast(t("opencode.pathSaved"), "success");
                } catch (e) {
                  toast(`${t("install.invalidExe")}: ${String((e as Error).message ?? e)}`, "error");
                }
              }}
            >
              {t("common.apply")}
            </Button>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 py-3.5">
          <Button size="sm" onClick={() => void check()} loading={checking}>
            {t("opencode.checkUpdates")}
          </Button>
          {latest && (
            <span className="text-[13px] text-muted">
              {updateAvailable ? t("opencode.updateAvailable", { version: latest.version }) : t("opencode.upToDate", { version: latest.version })}
            </span>
          )}
          {(updateAvailable || !c.installation) && (
            <Button size="sm" variant="primary" onClick={() => void install()} loading={busy}>
              {c.installation ? t("opencode.installLatest") : t("install.button")}
            </Button>
          )}
          {progress && <span className="text-[13px] text-muted">{t(`install.phase.${progress.phase}`)}</span>}
          {error && <span className="selectable text-[13px] text-danger">{error}</span>}
        </div>
        {c.installation && c.installation.source !== "managed" && (
          <p className="pb-3 text-[12px] text-faint">{t("opencode.externalNote")}</p>
        )}
      </Section>

      <Section title={t("opencode.server")}>
        <Field label={t("opencode.status")}>
          <span className="flex items-center gap-2 text-[13px]">
            <span
              className={cx(
                "size-2 rounded-full",
                c.phase === "ready" && c.stream === "open" ? "bg-success" : c.phase === "ready" ? "bg-warning" : "bg-danger",
              )}
            />
            {t(`opencode.phase.${c.phase}`)}
          </span>
        </Field>
        {c.server && (
          <Field label={t("opencode.address")} hint={t("opencode.localOnly")}>
            <span className="text-[12px] text-muted" dir="ltr">
              {c.server.url} · PID {c.server.pid}
            </span>
          </Field>
        )}
        <Field label={t("opencode.events")}>
          <span className="text-[13px] text-muted">{t(`connection.stream.${c.stream}`)}</span>
        </Field>
        <div className="flex flex-wrap gap-2 py-3.5">
          {c.phase === "ready" ? (
            <>
              <Button size="sm" onClick={() => void useConnection.getState().restart()}>
                {t("opencode.restart")}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => void useConnection.getState().stop()}>
                {t("opencode.stop")}
              </Button>
            </>
          ) : (
            <Button size="sm" variant="primary" onClick={() => void useConnection.getState().start()}>
              {t("opencode.start")}
            </Button>
          )}
          <Button size="sm" variant="ghost" onClick={async () => setLogs(await native.serverLogs())}>
            {t("opencode.logs")}
          </Button>
        </div>
        {logs && (
          <pre className="selectable mb-3 max-h-64 overflow-auto rounded-lg bg-code p-3 font-mono text-[11px] whitespace-pre-wrap" dir="ltr">
            {logs.join("\n") || t("opencode.noLogs")}
          </pre>
        )}
      </Section>

      <Section title={t("opencode.troubleshooting")}>
        <ul className="list-disc space-y-1.5 py-3 ps-5 text-[13px] text-muted">
          <li>{t("opencode.tip1")}</li>
          <li>{t("opencode.tip2")}</li>
          <li>{t("opencode.tip3")}</li>
        </ul>
      </Section>
    </>
  );
}

function ChatTab() {
  const t = useT();
  const s = useSettings();
  return (
    <>
      <Section title={t("settings.messages")}>
        <Field label={t("settings.fontSize")}>
          <Select
            label={t("settings.fontSize")}
            value={s.fontSize}
            onChange={(v) => s.set({ fontSize: v })}
            options={[
              { value: "sm", label: t("settings.small") },
              { value: "md", label: t("settings.medium") },
              { value: "lg", label: t("settings.large") },
            ]}
          />
        </Field>
        <Field label={t("settings.compact")} hint={t("settings.compactHint")}>
          <Switch label={t("settings.compact")} checked={s.compactMessages} onChange={(v) => s.set({ compactMessages: v })} />
        </Field>
        <Field label={t("settings.showReasoning")}>
          <Switch label={t("settings.showReasoning")} checked={s.showReasoning} onChange={(v) => s.set({ showReasoning: v })} />
        </Field>
        <Field label={t("settings.showTools")} hint={t("settings.showToolsHint")}>
          <Switch label={t("settings.showTools")} checked={s.showToolDetails} onChange={(v) => s.set({ showToolDetails: v })} />
        </Field>
      </Section>
      <Section title={t("settings.code")}>
        <Field label={t("settings.wrapCode")}>
          <Switch label={t("settings.wrapCode")} checked={s.wrapCode} onChange={(v) => s.set({ wrapCode: v })} />
        </Field>
      </Section>
      <Section title={t("settings.input")}>
        <Field label={t("settings.enterToSend")} hint={s.enterToSend ? t("settings.enterHintOn") : t("settings.enterHintOff", { mod: modKey })}>
          <Switch label={t("settings.enterToSend")} checked={s.enterToSend} onChange={(v) => s.set({ enterToSend: v })} />
        </Field>
        <Field label={t("settings.maxAttachment")} hint={t("settings.maxAttachmentHint")}>
          <Select
            label={t("settings.maxAttachment")}
            value={s.maxAttachmentMB}
            onChange={(v) => s.set({ maxAttachmentMB: v })}
            options={[5, 10, 20].map((n) => ({ value: n, label: `${n} MB` }))}
          />
        </Field>
      </Section>
    </>
  );
}

function PerformanceTab() {
  const t = useT();
  const s = useSettings();
  return (
    <>
      <Section title={t("settings.rendering")}>
        <Field label={t("settings.liveMarkdown")} hint={t("settings.liveMarkdownHint")}>
          <Switch label={t("settings.liveMarkdown")} checked={s.liveMarkdown} onChange={(v) => s.set({ liveMarkdown: v })} />
        </Field>
        <Field label={t("settings.historyPage")} hint={t("settings.historyPageHint")}>
          <Select
            label={t("settings.historyPage")}
            value={s.historyPageSize}
            onChange={(v) => s.set({ historyPageSize: v })}
            options={[40, 80, 160].map((n) => ({ value: n, label: String(n) }))}
          />
        </Field>
        <Field label={t("settings.animations")}>
          <Select
            label={t("settings.animations")}
            value={s.reduceMotion}
            onChange={(v) => s.set({ reduceMotion: v })}
            options={[
              { value: "system", label: t("settings.animSystem") },
              { value: "off", label: t("settings.animOn") },
              { value: "on", label: t("settings.animOff") },
            ]}
          />
        </Field>
      </Section>
      <Section title={t("settings.background")}>
        <p className="py-3 text-[13px] leading-relaxed text-muted">{t("settings.backgroundNote")}</p>
      </Section>
    </>
  );
}

function ShortcutsTab() {
  const t = useT();
  const rows: [string, string[]][] = [
    [t("shortcuts.new"), [modKey, "N"]],
    [t("shortcuts.search"), [modKey, "K"]],
    [t("shortcuts.send"), [modKey, "Enter"]],
    [t("shortcuts.sendEnter"), ["Enter"]],
    [t("shortcuts.newline"), ["Shift", "Enter"]],
    [t("shortcuts.stop"), ["Esc"]],
    [t("shortcuts.close"), ["Esc"]],
    [t("shortcuts.settings"), [modKey, ","]],
    [t("shortcuts.sidebar"), [modKey, "B"]],
  ];
  return (
    <>
      <Section>
        {rows.map(([label, keys]) => (
          <div key={label} className="flex items-center justify-between py-2.5 text-[13px]">
            <span>{label}</span>
            <span className="flex gap-1" dir="ltr">
              {keys.map((k) => (
                <Kbd key={k}>{k}</Kbd>
              ))}
            </span>
          </div>
        ))}
      </Section>
      <Section title={t("help.title")}>
        <div className="flex flex-wrap gap-2 py-3">
          <Button size="sm" onClick={() => void native.openUrl(BRAND.opencode.docs)}>
            <ExternalLink className="size-3.5" />
            {t("help.opencodeDocs")}
          </Button>
          <Button size="sm" onClick={() => void native.openUrl(`${BRAND.repository}#readme`)}>
            <ExternalLink className="size-3.5" />
            {t("help.appDocs")}
          </Button>
          <Button size="sm" onClick={() => void native.openUrl(`${BRAND.repository}/issues`)}>
            <ExternalLink className="size-3.5" />
            {t("help.report")}
          </Button>
        </div>
      </Section>
    </>
  );
}

const THIRD_PARTY = [
  ["Tauri", "MIT / Apache-2.0", "https://tauri.app"],
  ["React", "MIT", "https://react.dev"],
  ["Vite", "MIT", "https://vite.dev"],
  ["Tailwind CSS", "MIT", "https://tailwindcss.com"],
  ["Zustand", "MIT", "https://github.com/pmndrs/zustand"],
  ["marked", "MIT", "https://marked.js.org"],
  ["DOMPurify", "MPL-2.0 / Apache-2.0", "https://github.com/cure53/DOMPurify"],
  ["highlight.js", "BSD-3-Clause", "https://highlightjs.org"],
  ["TanStack Virtual", "MIT", "https://tanstack.com/virtual"],
  ["Iconsax", "MIT", "https://iconsax.io"],
  ["Tokio, reqwest, serde, sha2, flate2, tar", "MIT / Apache-2.0", "https://crates.io"],
] as const;

function AboutTab() {
  const t = useT();
  const link = (label: string, url: string) => (
    <button type="button" onClick={() => void native.openUrl(url)} className="inline-flex items-center gap-1 text-accent hover:underline">
      {label}
      <ExternalLink className="size-3" />
    </button>
  );
  return (
    <>
      <div className="mb-6 flex items-center gap-4">
        <Logo className="size-14" />
        <div>
          <div className="text-lg font-semibold">{BRAND.name}</div>
          <div className="text-[13px] text-muted">
            {t("about.version", { version: BRAND.version })} · {t("about.license", { license: BRAND.license })}
          </div>
          <div className="mt-1 text-[13px]">
            {t("about.createdBy")} <span className="font-medium">{BRAND.author}</span>
          </div>
        </div>
      </div>
      <Section title={t("about.links")}>
        <Field label={<IconLabel icon={<Code />} text={t("about.builtWith")} />}>
          <span className="text-[13px] text-muted">{t("about.stack")}</span>
        </Field>
        <Field label={<IconLabel icon={<GitHubIcon />} text={t("about.github")} />}>{link("ameencfw", BRAND.github)}</Field>
        <Field label={<IconLabel icon={<Code />} text={t("about.repository")} />}>{link("NoryxGUI", BRAND.repository)}</Field>
        <Field label={<IconLabel icon={<Globe />} text={t("about.website")} />}>{link("amtixdev.xyz", BRAND.website)}</Field>
        <Field label={<IconLabel icon={<DiscordIcon />} text={t("about.discord")} />}>
          {link(t("about.join"), BRAND.discord)}
        </Field>
      </Section>
      <Section title={t("about.opencode")}>
        <p className="py-3 text-[13px] leading-relaxed text-muted">
          {t("about.opencodeNote")} {link("opencode.ai", BRAND.opencode.website)}
        </p>
      </Section>
      <Section title={t("about.thirdParty")}>
        {THIRD_PARTY.map(([name, license, url]) => (
          <div key={name} className="flex items-center justify-between gap-4 py-2 text-[13px]">
            <span>{link(name, url)}</span>
            <span className="text-faint">{license}</span>
          </div>
        ))}
      </Section>
      <p className="text-[12px] text-faint">{t("about.privacy")}</p>
    </>
  );
}

export default function SettingsDialog() {
  const t = useT();
  const tab = useUi((s) => s.settingsTab) ?? "general";
  const close = useUi((s) => s.closeSettings);
  const phase = useConnection((s) => s.phase);

  useEffect(() => {
    if (tab === "providers" && phase !== "ready") useUi.getState().openSettings("opencode");
  }, [tab, phase]);

  return (
    <Dialog open onClose={close} title={t("settings.title")} size="xl">
      <div className="flex min-h-[540px]">
        <nav className="w-48 shrink-0 border-e border-border p-2" aria-label={t("settings.title")} role="tablist" aria-orientation="vertical">
          {TABS.map(({ id, icon: Icon }) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              disabled={id === "providers" && phase !== "ready"}
              onClick={() => useUi.getState().openSettings(id)}
              className={cx(
                "mb-0.5 flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-start text-[13px] disabled:opacity-40",
                tab === id ? "bg-hover font-medium text-fg" : "text-muted hover:bg-hover/70 hover:text-fg",
              )}
            >
              <Icon className="size-4" />
              {t(`settings.tab.${id}`)}
            </button>
          ))}
        </nav>
        <div className="min-w-0 flex-1 overflow-y-auto px-6 py-5" role="tabpanel">
          {tab === "general" && <General />}
          {tab === "opencode" && <OpenCodeTab />}
          {tab === "providers" && (
            <>
              <p className="mb-4 text-[13px] text-muted">{t("providers.intro")}</p>
              <ProvidersPanel />
            </>
          )}
          {tab === "chat" && <ChatTab />}
          {tab === "performance" && <PerformanceTab />}
          {tab === "shortcuts" && <ShortcutsTab />}
          {tab === "about" && <AboutTab />}
        </div>
      </div>
    </Dialog>
  );
}

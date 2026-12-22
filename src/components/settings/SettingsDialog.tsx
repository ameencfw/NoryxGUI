import { lazy, Suspense, useEffect, useMemo, useState } from "react";
import { Bot, Brain, ChatText, Check, CircleHelp, Code, Cpu, DiscordIcon, UserIcon, Download, ExternalLink, FileSearch, Folder, Gauge, GitHubIcon, Globe, Grid, Info, Keyboard, Languages, Layers, Trash2, Upload, Magic, MessageSquare, MonitorIcon, Palette, PanelLeftClose, Paperclip, Plug, Pulse, RefreshCw, Restore, Rows, ScrollIcon, ScrollText, Search, SendIcon, Server, Settings, Settings2, Sparkles, Square, SquarePen, Startup, StatusIcon, Terminal, TextSize, WrapText, Wrench, X, agentIcon, EyeOff, Tokens, LockIcon, ShieldCheck } from "@/components/icons";
import { LANGUAGES, useT } from "@/i18n";
import { DEFAULT_SETTINGS, PROFILE_NAME_MAX, PROFILES_MAX, useSettings } from "@/store/settings";
import { backupFileName, changedKeys, exportText, parseImport, pickPortable, portablePatch } from "@/lib/settingsTransfer";
import { useConnection } from "@/store/connection";
import { modKey, useUi, type SettingsTab } from "@/store/ui";
import { native, type ReleaseInfo } from "@/lib/native";
import { versionGt } from "@/lib/version";
import { isLowEndDevice } from "@/lib/lite";
import { openWhatsNew } from "../WhatsNew";
import { NewBadge } from "../NewBadge";
import type { NewFeature } from "@/lib/newFeatures";
import { PromptsSection } from "./PromptsSection";
import { BRAND } from "@/config/brand";
import { Button, Dialog, Field, IconButton, IconLabel, Input, Kbd, Select, Switch, cx } from "../ui";
import { ProvidersPanel } from "../ProvidersPanel";
import { useInstaller } from "../setup/SetupScreen";
import { addProjectFlow } from "../Sidebar";
import { confirmDialog, toast } from "../feedback";
import { Logo } from "../Logo";
import {
  SHORTCUT_ACTIONS,
  comboFromEvent,
  comboLabels,
  conflictFor,
  shortcutFor,
  validateCombo,
  type ShortcutAction,
} from "@/lib/shortcuts";
import { checkForUpdates, installUpdate, useUpdater } from "@/store/updater";
import { formatRelative } from "@/lib/format";
import { ModelIcon } from "../ModelIcon";
import { LanguageBadge } from "../LanguageBadge";
import { VariantIcon, variantLabel } from "../VariantIcon";

const ExtensionsTab = lazy(() => import("./ExtensionsTab"));
const DiscordTab = lazy(() => import("./DiscordTab"));
const AccountTab = lazy(() => import("./AccountTab"));
const UsageTab = lazy(() => import("./UsageTab"));
const CustomizeTab = lazy(() => import("./CustomizeTab"));
const PrivacyTab = lazy(() => import("./PrivacyTab"));
const LocalModelsTab = lazy(() => import("./LocalModelsTab"));
const EditorTab = lazy(() => import("./EditorTab"));

type TabDef = { id: SettingsTab; icon: React.ComponentType<{ className?: string }> };

/** Tabs grouped in the sidebar so related settings sit together. */
const TAB_GROUPS: { id: string; tabs: TabDef[] }[] = [
  {
    id: "app",
    tabs: [
      { id: "general", icon: Settings2 },
      { id: "customize", icon: Palette },
      { id: "chat", icon: MessageSquare },
      { id: "editor", icon: Code },
      { id: "shortcuts", icon: Keyboard },
      { id: "performance", icon: Gauge },
      { id: "privacy", icon: ShieldCheck },
    ],
  },
  {
    id: "opencode",
    tabs: [
      { id: "opencode", icon: Cpu },
      { id: "providers", icon: Plug },
      { id: "local", icon: Server },
      { id: "extensions", icon: Sparkles },
      { id: "usage", icon: Tokens },
    ],
  },
  {
    id: "more",
    tabs: [
      { id: "account", icon: UserIcon },
      { id: "discord", icon: DiscordIcon },
      { id: "about", icon: Info },
    ],
  },
];

/** Tabs that need a running OpenCode server. */
/** "New" badges on settings tabs, for a few days after the update that added them. */
const TAB_BADGE: Partial<Record<SettingsTab, NewFeature>> = {
  editor: "settings.editor",
  account: "settings.account",
  chat: "settings.prompts",
  usage: "settings.limits",
  customize: "settings.customize",
};

const NEEDS_SERVER: SettingsTab[] = ["providers", "extensions", "usage"];

/** Kept by "Reset settings": projects, history and setup state are not preferences. */
const KEEP_ON_RESET = ["onboarded", "lastSeenVersion", "notesHidden", "notesLastShown", "opencodePath", "projects", "activeProject", "lastSessionId", "favoriteSessions", "profiles", "activeProfile"] as const;

function Section({ title, icon, badge, children }: { title?: string; icon?: React.ReactNode; badge?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="mb-6">
      {title && (
        <h3 className="mb-1 flex items-center gap-1.5 text-[12px] font-medium tracking-wide text-faint uppercase">
          {icon && <span className="text-accent [&>svg]:size-3.5">{icon}</span>}
          {title}
          {badge}
        </h3>
      )}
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
  const defaultInfo = s.defaultModel
    ? models.find((m) => m.id === s.defaultModel!.id && m.providerID === s.defaultModel!.providerID)
    : undefined;
  const variants = defaultInfo?.variants ?? [];
  const resetAll = async () => {
    const { ok } = await confirmDialog({
      title: t("settings.resetTitle"),
      body: t("settings.resetBody"),
      confirmLabel: t("settings.resetConfirm"),
      danger: true,
    });
    if (!ok) return;
    const current = useSettings.getState();
    const keep = Object.fromEntries(KEEP_ON_RESET.map((k) => [k, current[k]]));
    s.set({ ...DEFAULT_SETTINGS, ...keep });
    toast(t("settings.resetDone"), "success");
  };
  return (
    <>
      <Section icon={<Languages />} title={t("settings.language")}>
        <Field label={<IconLabel icon={<Languages />} text={t("settings.language")} />}>
          <Select
            label={t("settings.language")}
            value={s.language}
            onChange={(v) => s.set({ language: v })}
            options={LANGUAGES.map((l) => ({ value: l.code, label: l.name, icon: <LanguageBadge code={l.code} /> }))}
          />
        </Field>
      </Section>
      <Section icon={<Startup />} title={t("settings.startup")}>
        <Field label={<IconLabel icon={<Startup />} text={t("settings.autoStart")} />} hint={t("settings.autoStartHint")}>
          <Switch label={t("settings.autoStart")} checked={s.autoStartServer} onChange={(v) => s.set({ autoStartServer: v })} />
        </Field>
        <Field label={<IconLabel icon={<Restore />} text={t("settings.restoreLast")} />}>
          <Switch label={t("settings.restoreLast")} checked={s.restoreLastSession} onChange={(v) => s.set({ restoreLastSession: v })} />
        </Field>
        <Field label={<IconLabel icon={<Sparkles />} text={t("whatsNew.auto")} />} hint={t("whatsNew.autoHint")}>
          <Switch label={t("whatsNew.auto")} checked={s.notesAuto} onChange={(v) => s.set({ notesAuto: v })} />
        </Field>
      </Section>
      <Section icon={<ChatText />} title={t("settings.defaults")}>
        <Field label={<IconLabel icon={<Folder />} text={t("settings.defaultProject")} />} hint={<span dir="ltr">{s.defaultProjectDir || t("projects.none")}</span>}>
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
        <Field label={<IconLabel icon={<Cpu />} text={t("settings.defaultModel")} />} hint={t("settings.defaultModelHint")}>
          <Select
            label={t("settings.defaultModel")}
            value={modelValue}
            onChange={(v) => {
              const m = models.find((x) => `${x.providerID}/${x.id}` === v);
              s.set({ defaultModel: m ? { id: m.id, providerID: m.providerID } : null });
            }}
            options={[
              { value: "", label: t("settings.serverDefault"), icon: <Magic /> },
              ...models
                .filter((m) => m.enabled)
                .map((m) => ({ value: `${m.providerID}/${m.id}`, label: m.name, hint: m.providerID, icon: <ModelIcon model={m} /> })),
            ]}
            className="max-w-56"
          />
        </Field>
        {s.defaultModel && variants.length > 0 && (
          <Field label={<IconLabel icon={<Brain />} text={t("settings.defaultVariant")} />} hint={t("settings.defaultVariantHint")}>
            <Select
              label={t("settings.defaultVariant")}
              value={s.defaultModel.variant ?? ""}
              onChange={(v) => s.set({ defaultModel: { ...s.defaultModel!, variant: v || undefined } })}
              options={[
                { value: "", label: t("composer.variantDefault"), icon: <VariantIcon /> },
                ...variants.map((v) => ({ value: v.id, label: variantLabel(v.id), icon: <VariantIcon variant={v.id} /> })),
              ]}
            />
          </Field>
        )}
        <Field label={<IconLabel icon={<Bot />} text={t("settings.defaultAgent")} />}>
          <Select
            label={t("settings.defaultAgent")}
            value={s.defaultAgent}
            onChange={(v) => s.set({ defaultAgent: v })}
            options={agents.filter((a) => !a.hidden && a.mode !== "subagent").map((a) => {
              const AgentIcon = agentIcon(a.id);
              return { value: a.id, label: a.name, icon: <AgentIcon /> };
            })}
          />
        </Field>
      </Section>
      <BackupSection />
      <Section icon={<Restore />} title={t("settings.reset")}>
        <Field label={<IconLabel icon={<RefreshCw />} text={t("settings.resetAll")} />} hint={t("settings.resetHint")}>
          <Button size="sm" variant="ghost" onClick={() => void resetAll()}>
            {t("settings.resetConfirm")}
          </Button>
        </Field>
      </Section>
    </>
  );
}

/** Export and import a settings file, and named profiles to switch between. */
function BackupSection() {
  const t = useT();
  const current = useSettings();
  const { profiles, activeProfile: active } = current;
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const activeChanged = useMemo(() => {
    const p = profiles.find((x) => x.name === active);
    return p ? changedKeys(current, p.values).length > 0 : false;
  }, [profiles, active, current]);

  const doExport = async () => {
    setBusy(true);
    try {
      if (await native.exportSettings(backupFileName(), exportText(useSettings.getState(), BRAND.version))) {
        toast(t("settings.backup.exported"), "success");
      }
    } catch (e) {
      toast(t("settings.backup.failed", { error: String(e) }), "error");
    } finally {
      setBusy(false);
    }
  };

  const doImport = async () => {
    let text: string | null;
    try {
      text = await native.importSettings();
    } catch (e) {
      toast(t("settings.backup.failed", { error: String(e) }), "error");
      return;
    }
    if (text == null) return;
    const res = parseImport(text, useSettings.getState());
    if (!res.ok) {
      toast(t("settings.backup.invalid"), "error");
      return;
    }
    const { ok } = await confirmDialog({
      title: t("settings.backup.importTitle"),
      body: t("settings.backup.importBody"),
      confirmLabel: t("settings.backup.importConfirm"),
    });
    if (!ok) return;
    useSettings.getState().set({ ...res.patch, activeProfile: "" });
    toast(t("settings.backup.imported", { count: res.count }), "success");
  };

  const saveProfile = async (raw: string) => {
    const clean = raw.trim().slice(0, PROFILE_NAME_MAX);
    if (!clean) return;
    const st = useSettings.getState();
    const existing = st.profiles.find((p) => p.name.toLowerCase() === clean.toLowerCase());
    if (existing && existing.name !== st.activeProfile) {
      const { ok } = await confirmDialog({
        title: t("settings.profiles.replaceTitle", { name: existing.name }),
        body: t("settings.profiles.replaceBody"),
        confirmLabel: t("settings.profiles.replace"),
      });
      if (!ok) return;
    }
    if (!existing && st.profiles.length >= PROFILES_MAX) {
      toast(t("settings.profiles.tooMany", { max: PROFILES_MAX }), "error");
      return;
    }
    const profile = { name: existing?.name ?? clean, values: pickPortable(st) as Record<string, unknown>, saved: Date.now() };
    st.set({
      profiles: existing ? st.profiles.map((p) => (p === existing ? profile : p)) : [...st.profiles, profile],
      activeProfile: profile.name,
    });
    setName("");
    toast(t("settings.profiles.saved", { name: profile.name }), "success");
  };

  const applyProfile = async (profileName: string) => {
    const st = useSettings.getState();
    const p = st.profiles.find((x) => x.name === profileName);
    if (!p) return;
    // Ask first when the current setup isn't saved anywhere and would be lost.
    if ((!st.activeProfile || activeChanged) && changedKeys(st, p.values).length) {
      const { ok } = await confirmDialog({
        title: t("settings.profiles.switchTitle", { name: p.name }),
        body: t("settings.profiles.switchBody"),
        confirmLabel: t("settings.profiles.switch"),
      });
      if (!ok) return;
    }
    const now = useSettings.getState();
    now.set({ ...portablePatch(now, p.values), activeProfile: p.name });
    toast(t("settings.profiles.switched", { name: p.name }), "success");
  };

  const deleteProfile = async (profileName: string) => {
    const { ok } = await confirmDialog({
      title: t("settings.profiles.deleteTitle", { name: profileName }),
      body: t("settings.profiles.deleteBody"),
      confirmLabel: t("settings.profiles.delete"),
      danger: true,
    });
    if (!ok) return;
    const st = useSettings.getState();
    st.set({
      profiles: st.profiles.filter((p) => p.name !== profileName),
      activeProfile: st.activeProfile === profileName ? "" : st.activeProfile,
    });
  };

  return (
    <Section icon={<Layers />} title={t("settings.backup.title")} badge={<NewBadge id="settings.backup" className="ms-1" />}>
      <Field label={<IconLabel icon={<Upload />} text={t("settings.backup.export")} />} hint={t("settings.backup.exportHint")}>
        <Button size="sm" variant="ghost" loading={busy} onClick={() => void doExport()}>
          {t("settings.backup.exportButton")}
        </Button>
      </Field>
      <Field label={<IconLabel icon={<Download />} text={t("settings.backup.import")} />} hint={t("settings.backup.importHint")}>
        <Button size="sm" variant="ghost" onClick={() => void doImport()}>
          {t("settings.backup.importButton")}
        </Button>
      </Field>
      <div className="py-3.5">
        <div className="text-sm font-medium">
          <IconLabel icon={<Layers />} text={t("settings.profiles.title")} />
        </div>
        <div className="mt-0.5 text-[13px] text-muted">{t("settings.profiles.hint")}</div>
        <form
          className="mt-3 flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            void saveProfile(name);
          }}
        >
          <Input
            value={name}
            maxLength={PROFILE_NAME_MAX}
            onChange={(e) => setName(e.target.value)}
            placeholder={t("settings.profiles.namePlaceholder")}
            aria-label={t("settings.profiles.namePlaceholder")}
            className="min-w-0 flex-1"
          />
          <Button size="sm" type="submit" disabled={!name.trim()}>
            {t("settings.profiles.saveCurrent")}
          </Button>
        </form>
        {profiles.length > 0 && (
          <ul className="mt-3 divide-y divide-border rounded-lg border border-border">
            {profiles.map((p) => {
              const isActive = p.name === active;
              return (
                <li key={p.name} className="flex items-center gap-2 px-3 py-2">
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm" dir="auto">
                      {p.name}
                    </div>
                    {isActive && (
                      <div className={cx("text-[12px]", activeChanged ? "text-amber-500" : "text-accent")}>
                        {activeChanged ? t("settings.profiles.changed") : t("settings.profiles.inUse")}
                      </div>
                    )}
                  </div>
                  {isActive && activeChanged && (
                    <Button size="sm" variant="ghost" onClick={() => void saveProfile(p.name)}>
                      {t("settings.profiles.update")}
                    </Button>
                  )}
                  {(!isActive || activeChanged) && (
                    <Button size="sm" variant="ghost" onClick={() => void applyProfile(p.name)}>
                      {isActive ? t("settings.profiles.revert") : t("settings.profiles.apply")}
                    </Button>
                  )}
                  <IconButton label={t("settings.profiles.delete")} onClick={() => void deleteProfile(p.name)}>
                    <Trash2 />
                  </IconButton>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </Section>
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
      <Section icon={<Download />} title={t("opencode.installation")}>
        <Field label={<IconLabel icon={<Code />} text={t("opencode.version")} />}>
          <span className="text-[13px] text-muted">{c.installation?.version ?? t("opencode.phase.missing")}</span>
        </Field>
        <Field label={<IconLabel icon={<Terminal />} text={t("opencode.executable")} />} hint={t(`opencode.source.${c.installation?.source ?? "none"}`)}>
          <span className="block max-w-72 truncate text-[12px] text-muted" dir="ltr" title={c.installation?.path}>
            {c.installation?.path ?? t("opencode.source.none")}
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
                try {
                  const inst = await native.pickExecutable();
                  if (!inst) return;
                  setCustomPath(inst.path);
                  await useConnection.getState().useInstallation(inst);
                  toast(t("opencode.pathSaved"), "success");
                } catch (e) {
                  toast(`${t("install.invalidExe")}: ${String((e as Error).message ?? e)}`, "error");
                }
              }}
            >
              <FileSearch className="size-3.5" />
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
                  if (!inst) return;
                  await useConnection.getState().useInstallation(inst);
                  toast(t("opencode.pathSaved"), "success");
                } catch (e) {
                  toast(`${t("install.invalidExe")}: ${String((e as Error).message ?? e)}`, "error");
                }
              }}
            >
              <Check className="size-3.5" />
              {t("common.apply")}
            </Button>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 py-3.5">
          <Button size="sm" onClick={() => void check()} loading={checking}>
            <RefreshCw className="size-3.5" />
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

      <Section icon={<Server />} title={t("opencode.server")}>
        <Field label={<IconLabel icon={<Pulse />} text={t("opencode.status")} />}>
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
          <Field label={<IconLabel icon={<Globe />} text={t("opencode.address")} />} hint={t("opencode.localOnly")}>
            <span className="text-[12px] text-muted" dir="ltr">
              {c.server.url} · PID {c.server.pid}
            </span>
          </Field>
        )}
        <Field label={<IconLabel icon={<StatusIcon />} text={t("opencode.events")} />}>
          <span className="text-[13px] text-muted">{t(`connection.stream.${c.stream}`)}</span>
        </Field>
        <div className="flex flex-wrap gap-2 py-3.5">
          {c.phase === "ready" ? (
            <>
              <Button size="sm" onClick={() => void useConnection.getState().restart()}>
                <RefreshCw className="size-3.5" />
                {t("opencode.restart")}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => void useConnection.getState().stop()}>
                <Square className="size-3.5" />
                {t("opencode.stop")}
              </Button>
            </>
          ) : (
            <Button size="sm" variant="primary" onClick={() => void useConnection.getState().start()}>
              <Startup className="size-3.5" />
              {t("opencode.start")}
            </Button>
          )}
          <Button size="sm" variant="ghost" onClick={async () => setLogs(await native.serverLogs())}>
            <ScrollText className="size-3.5" />
            {t("opencode.logs")}
          </Button>
        </div>
        {logs && (
          <pre className="selectable mb-3 max-h-64 overflow-auto rounded-lg bg-code p-3 font-mono text-[11px] whitespace-pre-wrap" dir="ltr">
            {logs.join("\n") || t("opencode.noLogs")}
          </pre>
        )}
      </Section>

      <Section icon={<Wrench />} title={t("opencode.troubleshooting")}>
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
      <Section icon={<MessageSquare />} title={t("settings.messages")}>
        <Field label={<IconLabel icon={<TextSize />} text={t("settings.fontSize")} />}>
          <Select
            label={t("settings.fontSize")}
            value={s.fontSize}
            onChange={(v) => s.set({ fontSize: v })}
            options={[
              { value: "sm", label: t("settings.small"), icon: <TextSize className="!size-3" /> },
              { value: "md", label: t("settings.medium"), icon: <TextSize className="!size-3.5" /> },
              { value: "lg", label: t("settings.large"), icon: <TextSize className="!size-4" /> },
            ]}
          />
        </Field>
        <Field label={<IconLabel icon={<Rows />} text={t("settings.compact")} />} hint={t("settings.compactHint")}>
          <Switch label={t("settings.compact")} checked={s.compactMessages} onChange={(v) => s.set({ compactMessages: v })} />
        </Field>
        <Field label={<IconLabel icon={<Brain />} text={t("settings.showReasoning")} />}>
          <Switch label={t("settings.showReasoning")} checked={s.showReasoning} onChange={(v) => s.set({ showReasoning: v })} />
        </Field>
        <Field label={<IconLabel icon={<Wrench />} text={t("settings.showTools")} />} hint={t("settings.showToolsHint")}>
          <Switch label={t("settings.showTools")} checked={s.showToolDetails} onChange={(v) => s.set({ showToolDetails: v })} />
        </Field>
      </Section>
      <Section icon={<Code />} title={t("settings.code")}>
        <Field label={<IconLabel icon={<WrapText />} text={t("settings.wrapCode")} />}>
          <Switch label={t("settings.wrapCode")} checked={s.wrapCode} onChange={(v) => s.set({ wrapCode: v })} />
        </Field>
      </Section>
      <Section icon={<Keyboard />} title={t("settings.input")}>
        <Field label={<IconLabel icon={<SendIcon />} text={t("settings.enterToSend")} />} hint={s.enterToSend ? t("settings.enterHintOn") : t("settings.enterHintOff", { mod: modKey })}>
          <Switch label={t("settings.enterToSend")} checked={s.enterToSend} onChange={(v) => s.set({ enterToSend: v })} />
        </Field>
        <Field label={<IconLabel icon={<Paperclip />} text={t("settings.maxAttachment")} />} hint={t("settings.maxAttachmentHint")}>
          <Select
            label={t("settings.maxAttachment")}
            value={s.maxAttachmentMB}
            onChange={(v) => s.set({ maxAttachmentMB: v })}
            options={[5, 10, 20].map((n) => ({ value: n, label: `${n} MB`, icon: <Paperclip /> }))}
          />
        </Field>
      </Section>
      <PromptsSection />
    </>
  );
}

function PerformanceTab() {
  const t = useT();
  const s = useSettings();
  return (
    <>
      <Section icon={<MonitorIcon />} title={t("settings.rendering")}>
        <Field
          label={<IconLabel icon={<Startup />} text={t("settings.lite")} />}
          hint={`${t("settings.liteHint")} ${isLowEndDevice() ? t("settings.liteDetectedSlow") : t("settings.liteDetectedFast")}`}
        >
          <Select
            label={t("settings.lite")}
            value={s.liteMode}
            onChange={(v) => s.set({ liteMode: v })}
            options={[
              { value: "auto", label: t("settings.liteAuto"), icon: <Magic /> },
              { value: "on", label: t("settings.liteOn"), icon: <Startup /> },
              { value: "off", label: t("settings.liteOff"), icon: <Sparkles /> },
            ]}
          />
        </Field>
        <Field label={<IconLabel icon={<Magic />} text={t("settings.liveMarkdown")} />} hint={t("settings.liveMarkdownHint")}>
          <Switch label={t("settings.liveMarkdown")} checked={s.liveMarkdown} onChange={(v) => s.set({ liveMarkdown: v })} />
        </Field>
        <Field label={<IconLabel icon={<ScrollIcon />} text={t("settings.historyPage")} />} hint={t("settings.historyPageHint")}>
          <Select
            label={t("settings.historyPage")}
            value={s.historyPageSize}
            onChange={(v) => s.set({ historyPageSize: v })}
            options={[40, 80, 160].map((n) => ({ value: n, label: String(n), icon: <ScrollIcon /> }))}
          />
        </Field>
        <Field label={<IconLabel icon={<Sparkles />} text={t("settings.animations")} />}>
          <Select
            label={t("settings.animations")}
            value={s.reduceMotion}
            onChange={(v) => s.set({ reduceMotion: v })}
            options={[
              { value: "system", label: t("settings.animSystem"), icon: <MonitorIcon /> },
              { value: "off", label: t("settings.animOn"), icon: <Sparkles /> },
              { value: "on", label: t("settings.animOff"), icon: <EyeOff /> },
            ]}
          />
        </Field>
      </Section>
      <Section icon={<Pulse />} title={t("settings.background")}>
        <p className="py-3 text-[13px] leading-relaxed text-muted">{t("settings.backgroundNote")}</p>
      </Section>
    </>
  );
}

const SHORTCUT_ICONS: Record<ShortcutAction, React.ReactNode> = {
  newChat: <SquarePen />,
  search: <Search />,
  send: <SendIcon />,
  settings: <Settings />,
  sidebar: <PanelLeftClose />,
  usage: <Tokens />,
  variant: <Brain />,
  editor: <Code />,
};

function ShortcutRow({ action, labelKey }: { action: ShortcutAction; labelKey: string }) {
  const t = useT();
  const custom = useSettings((s) => s.shortcuts);
  const combo = shortcutFor(action, custom);
  const isDefault = !(action in custom);
  const [recording, setRecording] = useState(false);
  const [problem, setProblem] = useState("");

  useEffect(() => {
    if (!recording) return;
    useUi.setState({ recordingShortcut: true });
    const onKey = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === "Escape" && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey) {
        setRecording(false);
        setProblem("");
        return;
      }
      const next = comboFromEvent(e);
      if (!next) return; // still holding modifiers
      const bad = validateCombo(next);
      if (bad) {
        setProblem(t(bad === "reserved" ? "shortcuts.reserved" : "shortcuts.needsModifier"));
        return;
      }
      const clash = conflictFor(action, next, custom);
      if (clash) {
        const other = SHORTCUT_ACTIONS.find((a) => a.id === clash)!;
        setProblem(t("shortcuts.taken", { action: t(other.labelKey) }));
        return;
      }
      const map = { ...custom, [action]: next };
      if (next === SHORTCUT_ACTIONS.find((a) => a.id === action)!.default) delete map[action];
      useSettings.getState().set({ shortcuts: map });
      setProblem("");
      setRecording(false);
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      useUi.setState({ recordingShortcut: false });
    };
  }, [recording, action, custom, t]);

  const reset = () => {
    const map = { ...custom };
    delete map[action];
    useSettings.getState().set({ shortcuts: map });
    setProblem("");
  };

  return (
    <div className="py-2.5">
      <div className="flex items-center justify-between gap-3 text-[13px]">
        <span className="flex items-center gap-2">
          <IconLabel icon={SHORTCUT_ICONS[action]} text={t(labelKey)} />
          {action === "editor" && <NewBadge id="shortcut.editor" />}
        </span>
        <span className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              setProblem("");
              setRecording((r) => !r);
            }}
            onBlur={() => setRecording(false)}
            aria-label={t("shortcuts.change", { action: t(labelKey) })}
            className={cx(
              "flex min-h-7 items-center gap-1 rounded-lg border px-1.5 py-0.5 transition-colors",
              recording ? "border-accent bg-accent-soft" : "border-transparent hover:border-border hover:bg-subtle",
            )}
            dir="ltr"
          >
            {recording ? (
              <span className="px-1 text-[12px] text-accent">{t("shortcuts.pressKeys")}</span>
            ) : (
              comboLabels(combo).map((k, i) => <Kbd key={i}>{k}</Kbd>)
            )}
          </button>
          <IconButton size="sm" label={t("shortcuts.reset")} onClick={reset} disabled={isDefault}>
            <RefreshCw className="size-3.5" />
          </IconButton>
        </span>
      </div>
      {problem && <div className="mt-1 text-end text-[12px] text-danger">{problem}</div>}
    </div>
  );
}

function ShortcutsTab() {
  const t = useT();
  const custom = useSettings((s) => s.shortcuts);
  const fixed: [string, string[], React.ReactNode][] = [
    [t("shortcuts.sendEnter"), ["Enter"], <SendIcon />],
    [t("shortcuts.newline"), ["Shift", "Enter"], <WrapText />],
    [t("shortcuts.stop"), ["Esc"], <Square />],
    [t("shortcuts.close"), ["Esc"], <X />],
  ];
  return (
    <>
      <Section icon={<Keyboard />} title={t("shortcuts.custom")}>
        <p className="pt-1 pb-2 text-[12.5px] text-muted">{t("shortcuts.customHint")}</p>
        {SHORTCUT_ACTIONS.map((a) => (
          <ShortcutRow key={a.id} action={a.id} labelKey={a.labelKey} />
        ))}
        {Object.keys(custom).length > 0 && (
          <div className="flex justify-end py-2.5">
            <Button size="sm" variant="ghost" onClick={() => useSettings.getState().set({ shortcuts: {} })}>
              <RefreshCw className="size-3.5" />
              {t("shortcuts.resetAll")}
            </Button>
          </div>
        )}
      </Section>
      <Section icon={<LockIcon />} title={t("shortcuts.fixed")}>
        {fixed.map(([label, keys, icon]) => (
          <div key={label} className="flex items-center justify-between py-2.5 text-[13px]">
            <IconLabel icon={icon} text={label} />
            <span className="flex gap-1" dir="ltr">
              {keys.map((k) => (
                <Kbd key={k}>{k}</Kbd>
              ))}
            </span>
          </div>
        ))}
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

function UpdatesSection() {
  const t = useT();
  const u = useUpdater();
  const busy = u.status === "checking" || u.status === "downloading" || u.status === "installing";
  const statusText =
    u.status === "checking"
      ? t("updater.checking")
      : u.status === "none"
        ? t("updater.upToDate")
        : u.status === "available"
          ? t("updater.versionReady", { version: u.version ?? "" })
          : u.status === "downloading"
            ? t("updater.downloading")
            : u.status === "installing"
              ? t("updater.installing")
              : u.status === "error"
                ? `${t("updater.failed")}: ${u.error ?? ""}`
                : t("updater.notChecked");
  return (
    <Section icon={<Download />} title={t("updater.title")}>
      <Field label={<IconLabel icon={<Code />} text={t("updater.current")} />} hint={t("updater.requiredHint")}>
        <span className="text-[13px] text-muted">v{BRAND.version}</span>
      </Field>
      <div className="flex flex-wrap items-center gap-3 py-3.5">
        <span className={cx("min-w-0 flex-1 text-[13px]", u.status === "error" ? "text-danger" : "text-muted")}>
          {statusText}
          {u.lastChecked && u.status !== "checking" && (
            <span className="ms-1.5 text-faint">· {formatRelative(u.lastChecked)}</span>
          )}
        </span>
        {u.status === "available" ? (
          <Button size="sm" variant="primary" onClick={() => void installUpdate()}>
            <Download className="size-3.5" />
            {t("updater.install", { version: u.version ?? "" })}
          </Button>
        ) : (
          <Button size="sm" loading={busy} onClick={() => void checkForUpdates()}>
            <RefreshCw className="size-3.5" />
            {t("updater.check")}
          </Button>
        )}
      </div>
      {u.status === "available" && u.notes && (
        <div className="mb-3 rounded-lg bg-subtle p-3">
          <div className="mb-1 text-[12px] font-medium text-muted">{t("updater.notes")}</div>
          <p className="selectable text-[13px] whitespace-pre-line">{u.notes}</p>
        </div>
      )}
    </Section>
  );
}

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
      <UpdatesSection />
      <Section icon={<CircleHelp />} title={t("help.title")}>
        <div className="flex flex-wrap gap-2 py-3">
          <Button size="sm" onClick={() => openWhatsNew()}>
            <Sparkles className="size-3.5" />
            {t("whatsNew.menu")}
          </Button>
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
      <Section icon={<Globe />} title={t("about.links")}>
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
      <Section icon={<Cpu />} title={t("about.opencode")}>
        <p className="py-3 text-[13px] leading-relaxed text-muted">
          {t("about.opencodeNote")} {link("opencode.ai", BRAND.opencode.website)}
        </p>
      </Section>
      <Section icon={<Grid />} title={t("about.thirdParty")}>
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
    if (NEEDS_SERVER.includes(tab) && phase !== "ready") useUi.getState().openSettings("opencode");
  }, [tab, phase]);

  return (
    <Dialog open onClose={close} title={t("settings.title")} size="xl">
      <div className="flex h-[min(76vh,720px)] min-h-0">
        <nav className="w-48 shrink-0 overflow-y-auto overscroll-contain border-e border-border p-2" aria-label={t("settings.title")} role="tablist" aria-orientation="vertical">
          {TAB_GROUPS.map((g, gi) => (
            <div key={g.id} className={cx(gi > 0 && "mt-3")}>
              <div className="px-2.5 pb-1 text-[10.5px] font-medium tracking-wide text-faint uppercase">
                {t(`settings.group.${g.id}`)}
              </div>
              {g.tabs.map(({ id, icon: Icon }) => {
                const locked = NEEDS_SERVER.includes(id) && phase !== "ready";
                return (
                  <button
                    key={id}
                    type="button"
                    role="tab"
                    aria-selected={tab === id}
                    disabled={locked}
                    title={locked ? t("settings.needsServer") : undefined}
                    onClick={() => useUi.getState().openSettings(id)}
                    className={cx(
                      "mb-0.5 flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-start text-[13px] disabled:opacity-40",
                      tab === id ? "bg-hover font-medium text-fg" : "text-muted hover:bg-hover/70 hover:text-fg",
                    )}
                  >
                    <Icon className="size-4" />
                    {t(`settings.tab.${id}`)}
                    {TAB_BADGE[id] && <NewBadge id={TAB_BADGE[id]} className="ms-auto" />}
                  </button>
                );
              })}
            </div>
          ))}
        </nav>
        <div key={tab} className="anim-tab min-w-0 flex-1 overflow-y-auto overscroll-contain px-6 py-5" role="tabpanel">
          <h2 className="mb-4 text-[15px] font-semibold">{t(`settings.tab.${tab}`)}</h2>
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
          {tab === "editor" && <EditorTab />}
          {tab === "shortcuts" && <ShortcutsTab />}
          {tab === "about" && <AboutTab />}
          <Suspense fallback={null}>
            {tab === "extensions" && <ExtensionsTab />}
            {tab === "discord" && <DiscordTab />}
            {tab === "account" && <AccountTab />}
            {tab === "usage" && <UsageTab />}
            {tab === "customize" && <CustomizeTab />}
            {tab === "privacy" && <PrivacyTab />}
            {tab === "local" && <LocalModelsTab />}
          </Suspense>
        </div>
      </div>
    </Dialog>
  );
}

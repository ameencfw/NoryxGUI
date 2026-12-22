import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { emitTo, listen } from "@tauri-apps/api/event";
import { useT } from "@/i18n";
import { useSettings, type Settings } from "@/store/settings";
import { useChat } from "@/store/chat";
import { useConnection } from "@/store/connection";
import { isNative, native } from "@/lib/native";
import { Button, Field, IconLabel, Select, Switch } from "../ui";
import { toast } from "../feedback";
import { Slider, importInto } from "./CustomizeTab";
import {
  Brush,
  Check,
  Code,
  Eye,
  EyeOff,
  ExternalLink,
  FilePen,
  Grid,
  Keyboard,
  Layers,
  ListChecks,
  Magic,
  Palette,
  Rows,
  Sparkles,
  Terminal,
  TextSize,
  Timer,
  Trash2,
  Tree,
  WrapText,
  GitHubIcon,
  Brain,
  Rows as MapIcon,
  ShieldCheck,
  Cost,
  ImagePlus,
} from "../icons";

/**
 * Opens the IDE and asks it to install a language server there (in its terminal). The IDE
 * may still be starting, so the request repeats until it answers, for up to 20 seconds.
 */
async function installInIde(id: string) {
  await native.openIde().catch(() => {});
  const nonce = Math.random().toString(36).slice(2);
  let acked = false;
  const off = await listen<{ nonce: string }>("ide-install-ack", (e) => {
    if (e.payload?.nonce === nonce) acked = true;
  });
  for (let i = 0; i < 20 && !acked; i++) {
    await emitTo("ide", "ide-install-server", { id, nonce }).catch(() => {});
    await new Promise((r) => setTimeout(r, 1000));
  }
  off();
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mb-6">
      <h3 className="mb-1 flex items-center gap-1.5 text-[12px] font-medium tracking-wide text-faint uppercase">
        <Code className="size-3.5 text-accent" />
        {title}
      </h3>
      <div className="divide-y divide-border">{children}</div>
    </section>
  );
}

/** Settings → Editor → Background: none, the chat's image, or an image just for the IDE. */
function IdeBackgroundSection() {
  const t = useT();
  const s = useSettings();
  const pickImage = async () => {
    try {
      const stored = await importInto("ide-background");
      if (stored) s.set({ editorBgImage: stored, editorBgMode: "custom" });
    } catch (e) {
      toast(String((e as Error)?.message ?? e), "error");
    }
  };
  const removeImage = async () => {
    await native.removeAsset("ide-background").catch(() => {});
    s.set({ editorBgImage: "", editorBgMode: s.bgImage ? "chat" : "none" });
  };
  const showing = s.editorBgMode === "chat" ? !!s.bgImage : s.editorBgMode === "custom" && !!s.editorBgImage;
  return (
    <Section title={t("editor.bg.title")}>
      <Field label={<IconLabel icon={<ImagePlus />} text={t("editor.bg.mode")} />} hint={t("editor.bg.modeHint")}>
        <Select
          label={t("editor.bg.mode")}
          value={s.editorBgMode}
          onChange={(v) => s.set({ editorBgMode: v })}
          options={[
            { value: "none", label: t("editor.bg.none") },
            { value: "chat", label: t("editor.bg.chat"), hint: s.bgImage ? undefined : t("editor.bg.chatMissing") },
            { value: "custom", label: t("editor.bg.custom") },
          ]}
        />
      </Field>
      {s.editorBgMode === "chat" && !s.bgImage && (
        <p className="py-2.5 text-[12.5px] text-muted">{t("editor.bg.chatMissingHint")}</p>
      )}
      {s.editorBgMode === "custom" && (
        <Field label={<IconLabel icon={<ImagePlus />} text={t("editor.bg.image")} />} hint={s.editorBgImage ? t("editor.bg.imageSet") : t("editor.bg.imageNone")}>
          <span className="flex items-center gap-2">
            <Button size="sm" onClick={() => void pickImage()}>
              {s.editorBgImage ? t("editor.bg.change") : t("editor.bg.choose")}
            </Button>
            {s.editorBgImage && (
              <Button size="sm" variant="ghost" onClick={() => void removeImage()}>
                <Trash2 className="size-3.5" />
                {t("editor.bg.remove")}
              </Button>
            )}
          </span>
        </Field>
      )}
      {showing && (
        <>
          <Field label={<IconLabel icon={<Palette />} text={t("editor.bg.strength")} />} hint={t("editor.bg.strengthHint")}>
            <Slider label={t("editor.bg.strength")} value={s.editorBgOpacity} min={40} max={100} unit="%" onChange={(v) => s.set({ editorBgOpacity: v })} />
          </Field>
          <Field label={<IconLabel icon={<Grid />} text={t("editor.bg.blur")} />}>
            <Slider label={t("editor.bg.blur")} value={s.editorBgBlur} min={0} max={30} unit="px" onChange={(v) => s.set({ editorBgBlur: v })} />
          </Field>
        </>
      )}
    </Section>
  );
}

type BoolKey = { [K in keyof Settings]: Settings[K] extends boolean ? K : never }[keyof Settings];

/** One on/off setting: icon, label, optional hint and the switch. */
function Toggle({ k, icon, label, hint }: { k: BoolKey; icon: React.ReactNode; label: string; hint?: string }) {
  const value = useSettings((s) => s[k]);
  const set = useSettings((s) => s.set);
  return (
    <Field label={<IconLabel icon={icon} text={label} />} hint={hint}>
      <Switch label={label} checked={value} onChange={(v) => set({ [k]: v })} />
    </Field>
  );
}

export default function EditorTab() {
  const t = useT();
  const s = useSettings();
  const [shells, setShells] = useState<{ id: string; name: string }[]>([]);
  const [servers, setServers] = useState<{ id: string; name: string; found: boolean; install: string }[]>([]);
  useEffect(() => {
    if (isNative && s.activeProject)
      void invoke<typeof servers>("lsp_servers", { root: s.activeProject })
        .then(setServers)
        .catch(() => setServers([]));
  }, [s.activeProject]);
  useEffect(() => {
    if (isNative)
      void invoke<{ id: string; name: string }[]>("term_shells")
        .then(setShells)
        .catch(() => {});
  }, []);
  return (
    <>
      <div className="mb-5 flex items-start gap-3">
        <p className="flex-1 text-[13px] text-muted">{t("editor.intro")}</p>
        <Button size="sm" onClick={() => void native.openIde().catch((e) => toast(String(e), "error"))}>
          <ExternalLink className="size-3.5" />
          {t("ide.open")}
        </Button>
      </div>

      <Section title={t("editor.text")}>
        <Field label={<IconLabel icon={<TextSize />} text={t("editor.fontSize")} />}>
          <Select
            label={t("editor.fontSize")}
            value={s.editorFontSize}
            onChange={(v) => s.set({ editorFontSize: v })}
            options={[11, 12, 13, 14, 15, 16, 18, 20].map((n) => ({ value: n, label: `${n}px` }))}
          />
        </Field>
        <Field label={<IconLabel icon={<Rows />} text={t("editor.lineHeight")} />}>
          <Select
            label={t("editor.lineHeight")}
            value={s.editorLineHeight}
            onChange={(v) => s.set({ editorLineHeight: v })}
            options={[1.3, 1.4, 1.5, 1.6, 1.8].map((n) => ({ value: n, label: String(n) }))}
          />
        </Field>
        <Toggle k="editorLigatures" icon={<Magic />} label={t("editor.ligatures")} hint={t("editor.ligaturesHint")} />
        <Toggle k="editorWrap" icon={<WrapText />} label={t("editor.wrap")} hint={t("editor.wrapHint")} />
        <Field label={<IconLabel icon={<Keyboard />} text={t("editor.cursorStyle")} />}>
          <Select
            label={t("editor.cursorStyle")}
            value={s.editorCursorStyle}
            onChange={(v) => s.set({ editorCursorStyle: v })}
            options={[
              { value: "line", label: t("editor.cursorLine") },
              { value: "block", label: t("editor.cursorBlock") },
              { value: "underline", label: t("editor.cursorUnderline") },
            ]}
          />
        </Field>
        <Toggle k="editorCursorBlink" icon={<Sparkles />} label={t("editor.cursorBlink")} />
      </Section>

      <Section title={t("editor.display")}>
        <Toggle k="editorLineNumbers" icon={<Rows />} label={t("editor.lineNumbers")} />
        <Toggle k="editorActiveLine" icon={<Brush />} label={t("editor.activeLine")} />
        <Toggle k="editorIndentGuides" icon={<Layers />} label={t("editor.indentGuides")} />
        <Toggle k="editorBracketColors" icon={<Palette />} label={t("editor.bracketColors")} hint={t("editor.bracketColorsHint")} />
        <Toggle k="editorFolding" icon={<ListChecks />} label={t("editor.folding")} hint={t("editor.foldingHint")} />
        <Toggle k="editorWhitespace" icon={<Grid />} label={t("editor.whitespace")} hint={t("editor.whitespaceHint")} />
        <Toggle k="editorMinimap" icon={<MapIcon />} label={t("editor.minimap")} hint={t("editor.minimapHint")} />
        <Toggle k="editorStickyScroll" icon={<Layers />} label={t("editor.stickyScroll")} hint={t("editor.stickyScrollHint")} />
        <Toggle k="editorGitDecorations" icon={<GitHubIcon />} label={t("editor.gitDecorations")} hint={t("editor.gitDecorationsHint")} />
        <Toggle k="editorStatusUsage" icon={<Cost />} label={t("editor.statusUsage")} hint={t("editor.statusUsageHint")} />
      </Section>

      <IdeBackgroundSection />

      <Section title={t("editor.editing")}>
        <Field label={<IconLabel icon={<Code />} text={t("editor.tabSize")} />} hint={t("editor.tabSizeHint")}>
          <Select
            label={t("editor.tabSize")}
            value={s.editorTabSize}
            onChange={(v) => s.set({ editorTabSize: v })}
            options={[2, 4, 8].map((n) => ({ value: n, label: String(n) }))}
          />
        </Field>
        <Toggle k="editorInsertSpaces" icon={<Code />} label={t("editor.insertSpaces")} hint={t("editor.insertSpacesHint")} />
        <Toggle k="editorDetectIndent" icon={<Eye />} label={t("editor.detectIndent")} hint={t("editor.detectIndentHint")} />
        <Toggle k="editorAutoClose" icon={<Check />} label={t("editor.autoClose")} hint={t("editor.autoCloseHint")} />
        <Toggle k="editorAutocomplete" icon={<Sparkles />} label={t("editor.autocomplete")} />
      </Section>

      <Section title={t("editor.files")}>
        <Field label={<IconLabel icon={<Timer />} text={t("editor.autoSave")} />} hint={t("editor.autoSaveHint")}>
          <Select
            label={t("editor.autoSave")}
            value={s.editorAutoSave}
            onChange={(v) => s.set({ editorAutoSave: v })}
            options={[
              { value: "off", label: t("editor.autoSaveOff") },
              { value: "delay", label: t("editor.autoSaveDelay") },
              { value: "focus", label: t("editor.autoSaveFocus") },
            ]}
          />
        </Field>
        {s.editorAutoSave === "delay" && (
          <Field label={<IconLabel icon={<Timer />} text={t("editor.autoSaveWait")} />}>
            <Select
              label={t("editor.autoSaveWait")}
              value={s.editorAutoSaveDelay}
              onChange={(v) => s.set({ editorAutoSaveDelay: v })}
              options={[500, 1000, 2000, 5000].map((n) => ({ value: n, label: t("editor.secondsShort", { count: n / 1000 }) }))}
            />
          </Field>
        )}
        <Toggle k="editorTrimWhitespace" icon={<FilePen />} label={t("editor.trimWhitespace")} hint={t("editor.trimWhitespaceHint")} />
        <Toggle k="editorFinalNewline" icon={<FilePen />} label={t("editor.finalNewline")} hint={t("editor.finalNewlineHint")} />
        <Toggle
          k="editorHiddenFiles"
          icon={s.editorHiddenFiles ? <Tree /> : <EyeOff />}
          label={t("editor.hiddenFiles")}
          hint={t("editor.hiddenFilesHint")}
        />
        <Toggle k="editorConfirmDelete" icon={<Trash2 />} label={t("editor.confirmDelete")} hint={t("editor.confirmDeleteHint")} />
      </Section>

      <Section title={t("editor.aiAndCode")}>
        <Field label={<IconLabel icon={<ShieldCheck />} text={t("editor.askEdits")} />} hint={t("editor.askEditsHint")}>
          <Switch
            label={t("editor.askEdits")}
            checked={s.aiAskBeforeEdits}
            onChange={(v) => {
              s.set({ aiAskBeforeEdits: v });
              // OpenCode reads this when it starts; restart it now unless a chat is still working.
              const working = Object.values(useChat.getState().busy).some(Boolean);
              if (working) toast(t("editor.askEditsLater"), "info");
              else if (useConnection.getState().phase === "ready") void useConnection.getState().restart();
            }}
          />
        </Field>
        <Toggle k="editorReviewChanges" icon={<Sparkles />} label={t("editor.reviewChanges")} hint={t("editor.reviewChangesHint")} />
        <Toggle k="editorAiComplete" icon={<Sparkles />} label={t("editor.aiComplete")} hint={t("editor.aiCompleteHint")} />
        <Toggle k="editorLanguageServers" icon={<Brain />} label={t("editor.languageServers")} hint={t("editor.languageServersHint")} />
        {s.editorLanguageServers && servers.length > 0 && (
          <div className="py-3">
            <p className="mb-2 text-[12px] text-muted">{t("editor.serversFound")}</p>
            <ul className="space-y-1 text-[12.5px]">
              {servers.map((x) => (
                <li key={x.id} className="flex items-center gap-2">
                  <span className={x.found ? "text-success" : "text-faint"}>{x.found ? "✓" : "✕"}</span>
                  <span className="w-20 shrink-0">{x.name}</span>
                  {x.found ? (
                    <span className="text-muted">{t("editor.serverReady")}</span>
                  ) : (
                    <>
                      <code className="min-w-0 flex-1 truncate rounded bg-subtle px-1.5 py-0.5 text-[11.5px] text-muted" title={x.install}>
                        {x.install}
                      </code>
                      {/^(npm|pnpm|yarn|bun|rustup|go|pip|pipx|cargo)\s/.test(x.install) && (
                        <Button size="sm" variant="ghost" onClick={() => void installInIde(x.id)}>
                          {t("lspInstall.install")}
                        </Button>
                      )}
                    </>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}
      </Section>

      <Section title={t("terminal.title")}>
        <Field label={<IconLabel icon={<Terminal />} text={t("editor.shell")} />} hint={t("editor.shellHint")}>
          <Select
            label={t("editor.shell")}
            value={s.terminalShell}
            onChange={(v) => s.set({ terminalShell: v })}
            options={[
              { value: "", label: t("editor.shellAuto", { name: shells[0]?.name ?? "" }) },
              ...shells.map((x) => ({ value: x.id, label: x.name })),
            ]}
          />
        </Field>
        <Field label={<IconLabel icon={<TextSize />} text={t("editor.terminalFontSize")} />}>
          <Select
            label={t("editor.terminalFontSize")}
            value={s.terminalFontSize}
            onChange={(v) => s.set({ terminalFontSize: v })}
            options={[11, 12, 13, 14, 15, 16, 18, 20].map((n) => ({ value: n, label: `${n}px` }))}
          />
        </Field>
      </Section>
    </>
  );
}

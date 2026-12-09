import { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  Brain,
  Check,
  Cpu,
  Download,
  ExternalLink,
  Eye,
  RefreshCw,
  Server,
  Sparkles,
  Startup,
  Trash2,
  WifiOff,
  Wrench,
} from "@/components/icons";
import { useT } from "@/i18n";
import { useConnection } from "@/store/connection";
import { useChat } from "@/store/chat";
import { useUi } from "@/store/ui";
import { useSettings } from "@/store/settings";
import { native, type LocalModel, type LocalRuntime, type LocalStatus, type PullProgress } from "@/lib/native";
import {
  CONTEXT_CHOICES,
  OLLAMA_DEFAULT_CONTEXT,
  SUGGESTED_MODELS,
  estimatePromptTokens,
  formatGB,
  formatTokens,
  recommendedContext,
  useOnline,
} from "@/lib/local";
import { isLowEndDevice } from "@/lib/lite";
import { Button, Input, Select, Spinner, cx } from "../ui";
import { toast } from "../feedback";

const OLLAMA_DOWNLOAD = "https://ollama.com/download";
const OLLAMA_LIBRARY = "https://ollama.com/search?c=tools";
const LMSTUDIO_DOWNLOAD = "https://lmstudio.ai";

/** OpenCode looks for new local models every so often; this is how long we wait for one to appear. */
const APPEAR_TIMEOUT = 60_000;

function errorText(e: unknown) {
  return String((e as Error)?.message ?? e);
}

function Badge({ icon, text, tone = "muted" }: { icon?: React.ReactNode; text: string; tone?: "muted" | "good" | "warn" }) {
  return (
    <span
      className={cx(
        "inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10.5px] font-medium [&>svg]:size-3",
        tone === "good" && "bg-success-soft text-success",
        tone === "warn" && "bg-warning-soft text-warning",
        tone === "muted" && "bg-subtle text-muted",
      )}
    >
      {icon}
      {text}
    </span>
  );
}

function Card({ title, icon, status, action, children }: { title: string; icon: React.ReactNode; status: React.ReactNode; action?: React.ReactNode; children?: React.ReactNode }) {
  return (
    <section className="mb-6 rounded-xl border border-border">
      <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-3">
        <span className="text-accent [&>svg]:size-4">{icon}</span>
        <h3 className="text-[13.5px] font-semibold">{title}</h3>
        {status}
        <span className="flex-1" />
        {action}
      </div>
      {children}
    </section>
  );
}

/** Waits until OpenCode lists a local model, refreshing its catalog meanwhile. */
async function waitForModel(providerID: string, name: string): Promise<boolean> {
  const started = Date.now();
  while (Date.now() - started < APPEAR_TIMEOUT) {
    await useConnection.getState().refreshCatalog();
    if (useConnection.getState().models.some((m) => m.providerID === providerID && m.id === name)) return true;
    await new Promise((r) => setTimeout(r, 4000));
  }
  return false;
}

function ModelRow({
  m,
  providerID,
  onDelete,
}: {
  m: LocalModel;
  providerID: string;
  onDelete?: () => void;
}) {
  const t = useT();
  const known = useConnection((s) => s.models.some((x) => x.providerID === providerID && x.id === m.name));
  const [busy, setBusy] = useState(false);
  const tools = m.capabilities.includes("tools");
  const unknownCaps = m.capabilities.length === 0;

  const use = async () => {
    setBusy(true);
    try {
      if (!known && !(await waitForModel(providerID, m.name))) {
        toast(t("local.notListed"), "error");
        return;
      }
      await useChat.getState().setModel({ id: m.name, providerID });
      toast(t("local.using", { name: m.name }), "success");
      useUi.getState().closeSettings();
    } catch (e) {
      toast(errorText(e), "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex items-center gap-3 px-4 py-2.5">
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="truncate text-[13px] font-medium" dir="ltr">
            {m.name}
          </span>
          {m.parameters && <span className="text-[11px] text-faint">{m.parameters}</span>}
          {m.size > 0 && <span className="text-[11px] text-faint">· {formatGB(m.size)}</span>}
        </div>
        <div className="mt-1 flex flex-wrap gap-1">
          {!unknownCaps &&
            (tools ? (
              <Badge icon={<Wrench />} text={t("local.tools")} tone="good" />
            ) : (
              <Badge icon={<Wrench />} text={t("local.noTools")} tone="warn" />
            ))}
          {m.capabilities.includes("vision") && <Badge icon={<Eye />} text={t("local.vision")} />}
          {m.capabilities.includes("thinking") && <Badge icon={<Brain />} text={t("local.thinking")} />}
          {m.context ? <Badge text={t("local.context", { n: Math.round(m.context / 1024) })} /> : null}
        </div>
      </div>
      {onDelete && (
        <Button size="sm" variant="ghost" onClick={onDelete} aria-label={t("local.delete", { name: m.name })} title={t("local.delete", { name: m.name })}>
          <Trash2 className="size-3.5" />
        </Button>
      )}
      <Button size="sm" variant="primary" onClick={() => void use()} loading={busy}>
        <Check className="size-3.5" />
        {t("local.use")}
      </Button>
    </div>
  );
}

function PullBar({ p }: { p: PullProgress }) {
  const t = useT();
  const pct = p.total > 0 ? Math.min(100, (p.completed / p.total) * 100) : null;
  return (
    <div className="px-4 pb-3">
      <div className="mb-1 flex justify-between text-[12px] text-muted">
        <span dir="ltr">{p.model}</span>
        <span>{pct !== null ? `${formatGB(p.completed)} / ${formatGB(p.total)}` : t("local.preparing")}</span>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-subtle">
        <div
          className={cx("h-full rounded-full bg-accent transition-[width]", pct === null && "w-1/3 animate-pulse")}
          style={pct !== null ? { width: `${pct}%` } : undefined}
        />
      </div>
    </div>
  );
}

/** The skills a local model receives with each message, given the setting. */
function useLocalSkills() {
  const skills = useConnection((s) => s.skills);
  const mode = useSettings((s) => s.localSkills);
  const keep = useSettings((s) => s.localSkillsKeep);
  return mode === "all" ? skills : skills.filter((sk) => keep.includes(sk.id));
}

/** Skills for local models: hide them (keeping a few) so prompts stay short. Nothing is uninstalled. */
function SkillsForLocal() {
  const t = useT();
  const skills = useConnection((s) => s.skills);
  const mode = useSettings((s) => s.localSkills);
  const keep = useSettings((s) => s.localSkillsKeep);
  const set = useSettings((s) => s.set);
  const [filter, setFilter] = useState("");
  const [showAll, setShowAll] = useState(false);
  const kept = skills.filter((sk) => keep.includes(sk.id));
  const allTokens = estimatePromptTokens(skills);
  const keptTokens = estimatePromptTokens(kept);

  const f = filter.trim().toLowerCase();
  const list = [...skills]
    .filter((sk) => !f || `${sk.name} ${sk.id} ${sk.description ?? ""}`.toLowerCase().includes(f))
    // Kept skills first, then by name.
    .sort((a, b) => Number(keep.includes(b.id)) - Number(keep.includes(a.id)) || a.name.localeCompare(b.name));
  const visible = showAll || f ? list.slice(0, 300) : list.slice(0, 40);

  const toggle = (id: string, on: boolean) =>
    set({ localSkillsKeep: on ? [...new Set([...keep, id])] : keep.filter((k) => k !== id) });

  const option = (value: "hide" | "all", title: string, hint: string) => (
    <label
      className={cx(
        "flex cursor-pointer items-start gap-3 rounded-lg border px-3 py-2.5",
        mode === value ? "border-accent bg-accent-soft" : "border-border hover:bg-hover",
      )}
    >
      <input
        type="radio"
        name="local-skills"
        checked={mode === value}
        onChange={() => set({ localSkills: value })}
        className="mt-1 accent-[var(--accent)]"
      />
      <span className="min-w-0 flex-1">
        <span className="block text-[13px] font-medium">{title}</span>
        <span className="mt-0.5 block text-[12px] text-muted">{hint}</span>
      </span>
    </label>
  );

  return (
    <section className="mb-6 rounded-xl border border-border px-4 py-3">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <Sparkles className="size-4 text-accent" />
        <h3 className="flex-1 text-[13.5px] font-semibold">{t("local.skillsTitle")}</h3>
        <Badge
          text={t("local.promptNow", { size: formatTokens(mode === "all" ? allTokens : keptTokens) })}
          tone={(mode === "all" ? allTokens : keptTokens) > 16_000 ? "warn" : "good"}
        />
      </div>
      <div className="grid gap-2">
        {option("hide", t("local.skillsHide"), t("local.skillsHideHint"))}
        {option("all", t("local.skillsAll"), t("local.skillsAllHint", { size: formatTokens(allTokens) }))}
      </div>

      {mode === "hide" && skills.length > 0 && (
        <div className="mt-3">
          <div className="mb-1.5 flex items-center gap-2">
            <h4 className="flex-1 text-[13px] font-medium">{t("local.keepTitle", { count: kept.length })}</h4>
            {kept.length > 0 && (
              <Button size="sm" variant="ghost" onClick={() => set({ localSkillsKeep: [] })}>
                {t("local.keepClear")}
              </Button>
            )}
          </div>
          <Input
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder={t("local.keepFilter")}
            aria-label={t("local.keepFilter")}
            className="mb-2"
          />
          <div className="max-h-72 divide-y divide-border overflow-y-auto rounded-lg border border-border">
            {visible.map((sk) => {
              const on = keep.includes(sk.id);
              return (
                <label key={sk.id + sk.path} className="flex cursor-pointer items-start gap-2.5 px-3 py-2 hover:bg-hover">
                  <input
                    type="checkbox"
                    checked={on}
                    onChange={(e) => toggle(sk.id, e.target.checked)}
                    className="mt-0.5 accent-[var(--accent)]"
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[12.5px] font-medium" dir="ltr">
                      {sk.name}
                    </span>
                    {sk.description && <span className="block truncate text-[11.5px] text-muted">{sk.description}</span>}
                  </span>
                </label>
              );
            })}
            {visible.length === 0 && <p className="px-3 py-3 text-center text-[12px] text-muted">{t("ext.noMatch")}</p>}
          </div>
          {!showAll && !f && list.length > visible.length && (
            <Button size="sm" variant="ghost" className="mt-1" onClick={() => setShowAll(true)}>
              {t("ext.showAll", { count: list.length })}
            </Button>
          )}
          {kept.length === 0 && <p className="mt-1 text-[12px] text-faint">{t("local.keepNone")}</p>}
        </div>
      )}
    </section>
  );
}

/** Context window: how much of OpenCode's instructions and the chat a local model can read. */
function ContextWindow({ rt, reload }: { rt: LocalRuntime; reload: () => Promise<void> }) {
  const t = useT();
  const skills = useLocalSkills();
  const prompt = estimatePromptTokens(skills);
  const recommended = recommendedContext(prompt);
  const current = rt.loadedContext ?? rt.contextSetting ?? OLLAMA_DEFAULT_CONTEXT;
  const [choice, setChoice] = useState<number>(Math.max(recommended, rt.contextSetting ?? 0));
  const [busy, setBusy] = useState(false);
  const tooSmall = current < prompt * 2;

  const apply = async () => {
    setBusy(true);
    try {
      if (await native.ollamaSetContext(choice)) {
        toast(t("local.ctxApplied", { size: formatTokens(choice) }), "success");
        await reload();
      }
    } catch (e) {
      toast(errorText(e), "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="border-t border-border px-4 py-3">
      <div className="flex flex-wrap items-center gap-2">
        <h4 className="text-[13px] font-medium">{t("local.ctxTitle")}</h4>
        <Badge
          text={t("local.ctxCurrent", { size: rt.contextSetting || rt.loadedContext ? formatTokens(current) : t("local.ctxDefault") })}
          tone={tooSmall ? "warn" : "good"}
        />
      </div>
      <p className="mt-1 text-[12px] text-muted">
        {t("local.ctxHint", { prompt: formatTokens(prompt), size: formatTokens(recommended) })}
      </p>
      {tooSmall && <p className="mt-1 text-[12px] text-warning">{t("local.ctxTooSmall")}</p>}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <Select
          label={t("local.ctxTitle")}
          value={choice}
          onChange={setChoice}
          options={CONTEXT_CHOICES.map((c) => ({
            value: c.tokens,
            label: `${formatTokens(c.tokens)} · ${t("local.ctxRam", { gb: c.ramGB })}${c.tokens === recommended ? ` · ${t("local.recommended")}` : ""}`,
          }))}
          className="w-auto"
        />
        <Button size="sm" variant="primary" onClick={() => void apply()} loading={busy} disabled={choice === rt.contextSetting}>
          {t("local.ctxApply")}
        </Button>
      </div>
    </div>
  );
}

/** Many skills make every message long, which local models handle badly. */
function SkillsWarning() {
  const t = useT();
  const skills = useConnection((s) => s.skills);
  const mode = useSettings((s) => s.localSkills);
  const prompt = estimatePromptTokens(skills);
  if (mode === "hide" || skills.length < 30 || prompt < 16_000) return null;
  return (
    <div className="mb-5 flex items-start gap-3 rounded-xl bg-warning-soft px-4 py-3 text-[12.5px] text-warning">
      <AlertTriangle className="mt-0.5 size-4 shrink-0" />
      <div className="min-w-0 flex-1">
        <div className="font-medium">{t("local.skillsWarnTitle")}</div>
        <p className="mt-0.5">{t("local.skillsWarn", { count: skills.length, size: formatTokens(prompt) })}</p>
      </div>
      <Button size="sm" onClick={() => useSettings.getState().set({ localSkills: "hide" })}>
        {t("local.hideSkills")}
      </Button>
    </div>
  );
}

function OllamaCard({ rt, reload }: { rt: LocalRuntime; reload: () => Promise<void> }) {
  const t = useT();
  const online = useOnline();
  const [starting, setStarting] = useState(false);
  const [pulling, setPulling] = useState<PullProgress | null>(null);
  const [custom, setCustom] = useState("");
  const lowEnd = isLowEndDevice();
  const installed = new Set(rt.models.map((m) => m.name));

  useEffect(() => {
    let off: (() => void) | undefined;
    void native.onPullProgress((p) => setPulling(p)).then((u) => (off = u));
    return () => off?.();
  }, []);

  const start = async () => {
    setStarting(true);
    try {
      await native.startOllama();
      await reload();
    } catch (e) {
      toast(errorText(e) === "not-installed" ? t("local.notInstalled") : errorText(e), "error");
    } finally {
      setStarting(false);
    }
  };

  const pull = async (name: string) => {
    const model = name.trim();
    if (!model) return;
    setPulling({ model, status: "", completed: 0, total: 0 });
    try {
      await native.ollamaPull(model);
      toast(t("local.downloaded", { name: model }), "success");
      setCustom("");
      await reload();
      void waitForModel("ollama", model);
    } catch (e) {
      const code = errorText(e);
      if (code !== "cancelled") {
        toast(
          code === "busy" ? t("local.busy") : code === "bad-model" ? t("local.badName") : code.includes("file does not exist") ? t("local.notFound", { name: model }) : t("local.pullFailed", { error: code }),
          "error",
        );
      }
    } finally {
      setPulling(null);
    }
  };

  const remove = async (name: string) => {
    try {
      if (await native.ollamaDelete(name)) {
        toast(t("local.deleted", { name }), "success");
        await reload();
        void useConnection.getState().refreshCatalog();
      }
    } catch (e) {
      toast(errorText(e), "error");
    }
  };

  const status = rt.running ? (
    <Badge text={rt.version ? t("local.runningVersion", { version: rt.version }) : t("local.running")} tone="good" />
  ) : rt.installed ? (
    <Badge text={t("local.stopped")} tone="warn" />
  ) : (
    <Badge text={t("local.missing")} />
  );

  return (
    <Card
      title="Ollama"
      icon={<Cpu />}
      status={status}
      action={
        !rt.running &&
        (rt.installed ? (
          <Button size="sm" variant="primary" onClick={() => void start()} loading={starting}>
            <Startup className="size-3.5" />
            {t("local.start")}
          </Button>
        ) : (
          <Button size="sm" variant="primary" onClick={() => void native.openUrl(OLLAMA_DOWNLOAD)}>
            <ExternalLink className="size-3.5" />
            {t("local.install")}
          </Button>
        ))
      }
    >
      {!rt.running && (
        <p className="px-4 py-3 text-[12.5px] text-muted">{rt.installed ? t("local.stoppedHint") : t("local.missingHint")}</p>
      )}

      {rt.running && (
        <>
          {rt.models.length === 0 ? (
            <p className="px-4 py-3 text-[12.5px] text-muted">{t("local.noModels")}</p>
          ) : (
            <div className="divide-y divide-border">
              {rt.models.map((m) => (
                <ModelRow key={m.name} m={m} providerID="ollama" onDelete={() => void remove(m.name)} />
              ))}
            </div>
          )}

          <ContextWindow rt={rt} reload={reload} />

          <div className="border-t border-border">
            <div className="flex items-center gap-2 px-4 pt-3 pb-1">
              <Download className="size-4 text-accent" />
              <h4 className="flex-1 text-[13px] font-medium">{t("local.getModel")}</h4>
              <Button size="sm" variant="ghost" onClick={() => void native.openUrl(OLLAMA_LIBRARY)}>
                <ExternalLink className="size-3.5" />
                {t("local.browse")}
              </Button>
            </div>
            <p className="px-4 pb-2 text-[12px] text-muted">{online ? t("local.getModelHint") : t("local.offlineDownload")}</p>
            {pulling && <PullBar p={pulling} />}
            <div className="divide-y divide-border">
              {SUGGESTED_MODELS.map((s) => {
                const have = installed.has(s.name) || installed.has(`${s.name}:latest`);
                const recommended = s.name === (lowEnd ? "qwen3:4b" : "qwen3:8b");
                return (
                  <div key={s.name} className="flex items-center gap-3 px-4 py-2.5">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[13px] font-medium" dir="ltr">
                          {s.name}
                        </span>
                        {recommended && <Badge text={t("local.recommended")} tone="good" />}
                      </div>
                      <p className="mt-0.5 text-[12px] text-muted">
                        {t(`local.why.${s.why}`)} · {t("local.needs", { gb: s.gb, ram: s.ram })}
                      </p>
                    </div>
                    {have ? (
                      <span className="inline-flex items-center gap-1 text-[12px] text-success">
                        <Check className="size-3.5" />
                        {t("local.installed")}
                      </span>
                    ) : (
                      <Button size="sm" onClick={() => void pull(s.name)} disabled={!!pulling || !online}>
                        <Download className="size-3.5" />
                        {t("local.download")}
                      </Button>
                    )}
                  </div>
                );
              })}
            </div>
            <form
              className="flex gap-2 px-4 py-3"
              onSubmit={(e) => {
                e.preventDefault();
                void pull(custom);
              }}
            >
              <Input
                value={custom}
                onChange={(e) => setCustom(e.target.value)}
                placeholder={t("local.customPlaceholder")}
                aria-label={t("local.customPlaceholder")}
                dir="ltr"
                spellCheck={false}
              />
              {pulling ? (
                <Button type="button" onClick={() => void native.ollamaCancelPull()}>
                  {t("common.cancel")}
                </Button>
              ) : (
                <Button type="submit" disabled={!custom.trim() || !online}>
                  <Download className="size-3.5" />
                  {t("local.download")}
                </Button>
              )}
            </form>
          </div>
        </>
      )}
    </Card>
  );
}

function LmStudioCard({ rt }: { rt: LocalRuntime }) {
  const t = useT();
  return (
    <Card
      title="LM Studio"
      icon={<Server />}
      status={rt.running ? <Badge text={t("local.running")} tone="good" /> : <Badge text={t("local.notRunning")} />}
      action={
        !rt.running && (
          <Button size="sm" variant="ghost" onClick={() => void native.openUrl(LMSTUDIO_DOWNLOAD)}>
            <ExternalLink className="size-3.5" />
            {t("local.learnMore")}
          </Button>
        )
      }
    >
      {rt.running ? (
        rt.models.length === 0 ? (
          <p className="px-4 py-3 text-[12.5px] text-muted">{t("local.lmNoModels")}</p>
        ) : (
          <div className="divide-y divide-border">
            {rt.models.map((m) => (
              <ModelRow key={m.name} m={m} providerID="lmstudio" />
            ))}
          </div>
        )
      ) : (
        <p className="px-4 py-3 text-[12.5px] text-muted">{t("local.lmHint")}</p>
      )}
    </Card>
  );
}

export default function LocalModelsTab() {
  const t = useT();
  const online = useOnline();
  const [status, setStatus] = useState<LocalStatus | null>(null);
  const [loading, setLoading] = useState(false);

  const reload = useCallback(async () => {
    setLoading(true);
    try {
      setStatus(await native.localStatus());
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  return (
    <>
      <div className="mb-5 flex items-start gap-3">
        <p className="flex-1 text-[13px] text-muted">{t("local.intro")}</p>
        <Button size="sm" variant="ghost" onClick={() => void reload()} loading={loading} aria-label={t("usage.refresh")}>
          <RefreshCw className="size-3.5" />
        </Button>
      </div>
      {!online && (
        <div className="mb-5 flex items-center gap-2 rounded-xl bg-warning-soft px-4 py-3 text-[13px] text-warning">
          <WifiOff className="size-4 shrink-0" />
          {t("local.offlineNow")}
        </div>
      )}
      {!status ? (
        <div className="flex justify-center py-8">
          <Spinner />
        </div>
      ) : (
        <>
          <SkillsWarning />
          <OllamaCard rt={status.ollama} reload={reload} />
          <SkillsForLocal />
          <LmStudioCard rt={status.lmstudio} />
          <section className="rounded-xl border border-border px-4 py-3">
            <h3 className="mb-1 text-[13px] font-semibold">{t("local.tipsTitle")}</h3>
            <ul className="list-disc space-y-1 ps-5 text-[12.5px] text-muted">
              <li>{t("local.tipTools")}</li>
              <li>
                {t("local.tipContext")}{" "}
                <code className="rounded bg-subtle px-1 text-[11.5px]" dir="ltr">
                  OLLAMA_CONTEXT_LENGTH=32768
                </code>
              </li>
              <li>{t("local.tipPrivacy")}</li>
            </ul>
          </section>
        </>
      )}
    </>
  );
}

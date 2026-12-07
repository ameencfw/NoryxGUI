import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Cpu,
  Download,
  FileSearch,
  FolderOpen,
  Languages,
  Plug,
  Pulse,
  RefreshCw,
  ScrollText,
  Startup,
  XCircle,
} from "@/components/icons";
import { LANGUAGES, useT } from "@/i18n";
import { useConnection } from "@/store/connection";
import { useSettings } from "@/store/settings";
import { useChat } from "@/store/chat";
import { native, type InstallProgress, type ReleaseInfo } from "@/lib/native";
import { formatBytes } from "@/lib/format";
import { BRAND } from "@/config/brand";
import { Button, Select, Spinner, cx } from "../ui";
import { confirmDialog, toast } from "../feedback";
import { Logo } from "../Logo";
import { ModelIcon } from "../ModelIcon";
import { LanguageBadge } from "../LanguageBadge";
import { LoadingScreen } from "../LoadingScreen";
import { ProvidersPanel } from "../ProvidersPanel";
import { addProjectFlow } from "../Sidebar";

function Shell({ children, wide }: { children: React.ReactNode; wide?: boolean }) {
  const t = useT();
  const lang = useSettings((s) => s.language);
  return (
    <div className="flex h-full flex-col overflow-y-auto bg-panel">
      <div className="flex items-center justify-between px-5 py-4">
        <div className="flex items-center gap-2">
          <Logo className="size-6" />
          <span className="text-[14px] font-semibold">{BRAND.name}</span>
        </div>
        <label className="flex items-center gap-2 text-[13px] text-muted">
          <Languages className="size-4" />
          <Select
            label={t("settings.language")}
            value={lang}
            onChange={(v) => useSettings.getState().set({ language: v })}
            options={LANGUAGES.map((l) => ({ value: l.code, label: l.name, icon: <LanguageBadge code={l.code} /> }))}
            className="h-8"
          />
        </label>
      </div>
      <div className="flex flex-1 items-start justify-center px-5 pt-[6vh] pb-10">
        <div className={cx("w-full rounded-2xl border border-border bg-elevated p-7 shadow-sm", wide ? "max-w-2xl" : "max-w-lg")}>
          {children}
        </div>
      </div>
    </div>
  );
}

export function LogsButton() {
  const t = useT();
  return (
    <Button
      variant="ghost"
      size="sm"
      onClick={async () => {
        const logs = await native.serverLogs();
        await confirmDialog({
          title: t("opencode.logs"),
          body: logs.slice(-60).join("\n") || t("opencode.noLogs"),
          confirmLabel: t("common.close"),
        });
      }}
    >
      <ScrollText className="size-4" />
      {t("opencode.logs")}
    </Button>
  );
}

/** Install flow with explicit consent, progress and checksum verification (done in Rust). */
export function useInstaller() {
  const t = useT();
  const [progress, setProgress] = useState<InstallProgress | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let off: (() => void) | undefined;
    void native.onInstallProgress(setProgress).then((u) => (off = u));
    return () => off?.();
  }, []);

  const install = async () => {
    setError("");
    let release: ReleaseInfo;
    try {
      setBusy(true);
      release = await native.latestRelease();
    } catch (e) {
      setBusy(false);
      setError(String((e as Error).message ?? e));
      return;
    }
    setBusy(false);
    const { ok } = await confirmDialog({
      title: t("install.confirmTitle"),
      body: t("install.confirmBody", {
        version: release.version,
        package: release.package,
        size: release.size ? formatBytes(release.size) : "?",
      }),
      confirmLabel: t("install.confirm"),
    });
    if (!ok) return;
    setBusy(true);
    setProgress({ phase: "resolving", downloaded: 0 });
    try {
      const inst = await native.install();
      toast(t("install.done", { version: inst.version }), "success");
      await useConnection.getState().useInstallation(inst);
    } catch (e) {
      setError(String((e as Error).message ?? e));
    } finally {
      setBusy(false);
      setProgress(null);
    }
  };

  return { install, progress, error, busy };
}

function ProgressBar({ p }: { p: InstallProgress }) {
  const t = useT();
  const pct = p.total ? Math.round((p.downloaded / p.total) * 100) : null;
  return (
    <div className="space-y-2" role="status">
      <div className="flex justify-between text-[13px]">
        <span>{t(`install.phase.${p.phase}`)}</span>
        {p.phase === "downloading" && (
          <span className="text-muted">
            {formatBytes(p.downloaded)}
            {p.total ? ` / ${formatBytes(p.total)}` : ""}
          </span>
        )}
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-subtle">
        <div
          className={cx("h-full rounded-full bg-accent transition-[width]", pct === null && "w-1/3 animate-pulse")}
          style={pct !== null ? { width: `${p.phase === "downloading" ? pct : 100}%` } : undefined}
        />
      </div>
    </div>
  );
}

async function chooseExisting(t: ReturnType<typeof useT>) {
  const path = await native.pickFile(t("install.pickExe"));
  if (!path) return;
  try {
    const inst = await native.checkPath(path);
    await useConnection.getState().useInstallation(inst);
  } catch (e) {
    toast(`${t("install.invalidExe")}: ${String((e as Error).message ?? e)}`, "error");
  }
}

function MissingStep() {
  const t = useT();
  const detect = useConnection((s) => s.detect);
  const installation = useConnection((s) => s.installation);
  const phase = useConnection((s) => s.phase);
  const { install, progress, error, busy } = useInstaller();
  const unsupported = phase === "unsupported";

  return (
    <Shell>
      <div className="mb-5 flex size-11 items-center justify-center rounded-xl bg-accent-soft text-accent">
        <Download className="size-5" />
      </div>
      <h1 className="text-xl font-semibold tracking-tight">
        {unsupported ? t("install.unsupportedTitle") : t("install.title")}
      </h1>
      <p className="mt-2 text-sm leading-relaxed text-muted">
        {unsupported
          ? t("install.unsupportedBody", { version: installation?.version ?? "?" })
          : t("install.body")}
      </p>
      <ul className="mt-4 space-y-1.5 text-[13px] text-muted">
        <li className="flex gap-2">
          <Check className="mt-0.5 size-4 shrink-0 text-success" />
          {t("install.point.official")}
        </li>
        <li className="flex gap-2">
          <Check className="mt-0.5 size-4 shrink-0 text-success" />
          {t("install.point.verified")}
        </li>
        <li className="flex gap-2">
          <Check className="mt-0.5 size-4 shrink-0 text-success" />
          {t("install.point.local")}
        </li>
      </ul>
      {detect && (
        <div className="mt-4 text-[12px] text-faint">
          {t("install.system", { os: detect.os, arch: detect.arch })}
        </div>
      )}
      {progress && (
        <div className="mt-5">
          <ProgressBar p={progress} />
        </div>
      )}
      {error && (
        <div className="selectable mt-4 rounded-lg bg-danger-soft px-3 py-2 text-[13px] text-danger" role="alert">
          {error}
        </div>
      )}
      <div className="mt-6 flex flex-wrap gap-2">
        <Button variant="primary" onClick={() => void install()} loading={busy}>
          <Download className="size-4" />
          {error ? t("install.retry") : t("install.button")}
        </Button>
        <Button onClick={() => void chooseExisting(t)} disabled={busy}>
          <FileSearch className="size-4" />
          {t("install.chooseExisting")}
        </Button>
        <Button variant="ghost" onClick={() => void useConnection.getState().boot()} disabled={busy}>
          <RefreshCw className="size-4" />
          {t("install.detectAgain")}
        </Button>
      </div>
      {!!detect?.problems.length && (
        <details className="mt-5 text-[12px] text-faint">
          <summary className="cursor-pointer">{t("install.problems")}</summary>
          <ul className="selectable mt-2 space-y-1" dir="ltr">
            {detect.problems.map((p, i) => (
              <li key={i} className="break-all">
                {p}
              </li>
            ))}
          </ul>
        </details>
      )}
    </Shell>
  );
}

function ServerStep() {
  const t = useT();
  const phase = useConnection((s) => s.phase);
  const error = useConnection((s) => s.error);
  const installation = useConnection((s) => s.installation);

  if (phase === "starting") {
    return (
      <LoadingScreen
        status={t("opencode.starting")}
        detail={installation ? t("loading.version", { version: installation.version }) : undefined}
      />
    );
  }

  return (
    <Shell>
      <div className="mb-5 flex size-11 items-center justify-center rounded-xl bg-danger-soft text-danger">
        <AlertTriangle className="size-5" />
      </div>
      <h1 className="text-xl font-semibold tracking-tight">
        {phase === "stopped" ? t("opencode.stoppedTitle") : t("opencode.errorTitle")}
      </h1>
      <p className="mt-2 text-sm text-muted">
        {phase === "stopped" ? t("opencode.stoppedBody") : error === "server-exited" ? t("opencode.exited") : t("opencode.errorBody")}
      </p>
      {phase === "error" && error !== "server-exited" && (
        <pre className="selectable mt-3 max-h-40 overflow-auto rounded-lg bg-code p-3 font-mono text-[12px] whitespace-pre-wrap" dir="ltr">
          {error}
        </pre>
      )}
      <div className="mt-6 flex flex-wrap gap-2">
        <Button variant="primary" onClick={() => void useConnection.getState().start()}>
          <RefreshCw className="size-4" />
          {phase === "stopped" ? t("opencode.start") : t("opencode.restart")}
        </Button>
        <Button onClick={() => void chooseExisting(t)}>
          <FileSearch className="size-4" />
          {t("install.chooseExisting")}
        </Button>
        <LogsButton />
      </div>
    </Shell>
  );
}

const STEPS = ["welcome", "provider", "model", "project", "test"] as const;

function Wizard() {
  const t = useT();
  const [step, setStep] = useState(0);
  const models = useConnection((s) => s.models);
  const serverDefault = useConnection((s) => s.defaultModel);
  const server = useConnection((s) => s.server);
  const stream = useConnection((s) => s.stream);
  const defaultModel = useSettings((s) => s.defaultModel);
  const activeProject = useSettings((s) => s.activeProject);
  const client = useConnection((s) => s.client);
  const [test, setTest] = useState<{ info?: boolean; models?: boolean; stream?: boolean; error?: string } | null>(null);

  const enabledModels = useMemo(() => models.filter((m) => m.enabled), [models]);
  const effectiveModel = defaultModel ?? (serverDefault ? { id: serverDefault.id, providerID: serverDefault.providerID } : null);

  const runTest = async () => {
    setTest(null);
    const result: NonNullable<typeof test> = {};
    try {
      await client?.info();
      result.info = true;
      const list = await client?.listModels(activeProject || undefined);
      result.models = !!list?.some((m) => m.enabled);
      result.stream = useConnection.getState().stream === "open";
    } catch (e) {
      result.error = String((e as Error).message ?? e);
    }
    setTest(result);
  };

  useEffect(() => {
    if (STEPS[step] === "test") void runTest();
  }, [step]); // eslint-disable-line react-hooks/exhaustive-deps

  const finish = () => {
    useSettings.getState().set({ onboarded: true });
    useChat.getState().newConversation();
  };

  const current = STEPS[step];
  const canNext = current === "project" ? !!activeProject : current === "model" ? !!effectiveModel : true;

  return (
    <Shell wide>
      <div className="mb-6 flex items-center gap-1.5" aria-label={t("setup.progress", { step: step + 1, total: STEPS.length })}>
        {STEPS.map((s, i) => (
          <div key={s} className={cx("h-1 flex-1 rounded-full", i <= step ? "bg-accent" : "bg-subtle")} />
        ))}
      </div>

      {current === "welcome" && (
        <div>
          <Logo className="mb-5 size-11" />
          <h1 className="text-xl font-semibold tracking-tight">{t("setup.welcomeTitle", { app: BRAND.name })}</h1>
          <p className="mt-2 text-sm leading-relaxed text-muted">{t("setup.welcomeBody")}</p>
          <div className="mt-4 flex items-center gap-2 rounded-lg bg-subtle px-3 py-2 text-[13px]">
            <CheckCircle2 className="size-4 text-success" />
            {t("setup.connectedTo", { version: server?.version ?? "" })}
          </div>
          <p className="mt-4 text-[13px] text-muted">{t("setup.accountsNote")}</p>
        </div>
      )}

      {current === "provider" && (
        <div>
          <h2 className="flex items-center gap-2 text-lg font-semibold">
            <Plug className="size-5 text-accent" />
            {t("setup.providerTitle")}
          </h2>
          <p className="mt-1.5 mb-4 text-[13px] text-muted">{t("setup.providerBody")}</p>
          <ProvidersPanel compact />
        </div>
      )}

      {current === "model" && (
        <div>
          <h2 className="flex items-center gap-2 text-lg font-semibold">
            <Cpu className="size-5 text-accent" />
            {t("setup.modelTitle")}
          </h2>
          <p className="mt-1.5 mb-4 text-[13px] text-muted">
            {t("setup.modelBody", { count: enabledModels.length })}
          </p>
          {enabledModels.length === 0 ? (
            <div className="rounded-lg bg-warning-soft px-3 py-2 text-[13px] text-warning">{t("setup.noModels")}</div>
          ) : (
            <div className="max-h-80 divide-y divide-border overflow-y-auto rounded-xl border border-border">
              {enabledModels.map((m) => {
                const selected = effectiveModel?.id === m.id && effectiveModel.providerID === m.providerID;
                return (
                  <button
                    key={m.providerID + m.id}
                    type="button"
                    onClick={() => useSettings.getState().set({ defaultModel: { id: m.id, providerID: m.providerID } })}
                    className={cx("flex w-full items-center gap-3 px-3.5 py-2.5 text-start hover:bg-hover", selected && "bg-accent-soft")}
                    aria-pressed={selected}
                  >
                    <ModelIcon model={m} className="size-5 shrink-0 text-muted" />
                    <div className="min-w-0 flex-1">
                      <div className="text-[13px] font-medium">{m.name}</div>
                      <div className="text-[12px] text-faint">
                        {m.providerID} · {m.capabilities.input.join(", ")}
                      </div>
                    </div>
                    {selected && <Check className="size-4 text-accent" />}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}

      {current === "project" && (
        <div>
          <h2 className="flex items-center gap-2 text-lg font-semibold">
            <FolderOpen className="size-5 text-accent" />
            {t("setup.projectTitle")}
          </h2>
          <p className="mt-1.5 mb-4 text-[13px] text-muted">{t("setup.projectBody")}</p>
          <div className="flex items-center gap-3 rounded-xl border border-border p-3.5">
            <FolderOpen className="size-5 shrink-0 text-muted" />
            <div className="min-w-0 flex-1 truncate text-[13px]" dir="ltr">
              {activeProject || <span className="text-faint">{t("projects.none")}</span>}
            </div>
            <Button
              onClick={async () => {
                const p = await addProjectFlow(t);
                if (p) useSettings.getState().set({ defaultProjectDir: p.path });
              }}
            >
              {activeProject ? t("common.change") : t("projects.choose")}
            </Button>
          </div>
        </div>
      )}

      {current === "test" && (
        <div>
          <h2 className="flex items-center gap-2 text-lg font-semibold">
            <Pulse className="size-5 text-accent" />
            {t("setup.testTitle")}
          </h2>
          <p className="mt-1.5 mb-4 text-[13px] text-muted">{t("setup.testBody")}</p>
          {!test ? (
            <Spinner />
          ) : (
            <ul className="space-y-2 text-[13px]">
              {(
                [
                  ["info", t("setup.testServer")],
                  ["stream", t("setup.testStream", { status: t(`connection.stream.${stream}`) })],
                  ["models", t("setup.testModels")],
                ] as const
              ).map(([key, label]) => (
                <li key={key} className="flex items-center gap-2">
                  {test[key] ? <CheckCircle2 className="size-4 text-success" /> : <XCircle className="size-4 text-danger" />}
                  {label}
                </li>
              ))}
              {test.error && <li className="selectable text-danger">{test.error}</li>}
            </ul>
          )}
          {test && !test.models && <p className="mt-3 text-[13px] text-warning">{t("setup.noModels")}</p>}
        </div>
      )}

      <div className="mt-7 flex items-center gap-2">
        {step > 0 && (
          <Button variant="ghost" onClick={() => setStep((s) => s - 1)}>
            <ArrowLeft className="size-4 rtl:-scale-x-100" />
            {t("common.back")}
          </Button>
        )}
        <span className="flex-1" />
        {current === "test" ? (
          <>
            <Button onClick={() => void runTest()}>{t("setup.testAgain")}</Button>
            <Button variant="primary" onClick={finish}>
              <Startup className="size-4" />
              {t("setup.finish")}
            </Button>
          </>
        ) : (
          <Button variant="primary" disabled={!canNext} onClick={() => setStep((s) => s + 1)}>
            {t("common.continue")}
            <ArrowRight className="size-4 rtl:-scale-x-100" />
          </Button>
        )}
      </div>
    </Shell>
  );
}

export function SetupScreen() {
  const phase = useConnection((s) => s.phase);
  if (phase === "missing" || phase === "unsupported") return <MissingStep />;
  if (phase !== "ready") return <ServerStep />;
  return <Wizard />;
}

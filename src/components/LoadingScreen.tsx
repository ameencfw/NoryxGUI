import { useEffect, useState } from "react";
import { useT } from "@/i18n";
import { BRAND } from "@/config/brand";
import { native } from "@/lib/native";
import { comboLabels, shortcutFor } from "@/lib/shortcuts";
import { useSettings } from "@/store/settings";
import { Logo } from "./Logo";
import { cx } from "./ui";

/** Startup stages in order. Each screen shows how far along the app is, not a looping bar. */
export type LoadingStage = "settings" | "detect" | "start" | "connect";
const STAGES: LoadingStage[] = ["settings", "detect", "start", "connect"];

/** After this long on one step, explain what's going on. */
const SLOW_MS = 12_000;
/** After this long, offer the OpenCode log so a stuck start isn't a mystery. */
const STUCK_MS = 30_000;
const TIP_MS = 6_000;

function useElapsed(key: string) {
  const [start, setStart] = useState(() => Date.now());
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    setStart(Date.now());
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [key]);
  return now - start;
}

/** Progress ring around the logo: fills as steps finish, so the wait has a visible end. */
function Ring({ value }: { value: number }) {
  const r = 46;
  const c = 2 * Math.PI * r;
  return (
    <svg viewBox="0 0 100 100" className="absolute -inset-3 size-[calc(100%+1.5rem)] -rotate-90" aria-hidden>
      <circle cx="50" cy="50" r={r} fill="none" strokeWidth="2" className="stroke-border" />
      <circle
        cx="50"
        cy="50"
        r={r}
        fill="none"
        strokeWidth="2"
        strokeLinecap="round"
        className="stroke-accent transition-[stroke-dashoffset] duration-700 ease-out"
        strokeDasharray={c}
        strokeDashoffset={c * (1 - value)}
      />
    </svg>
  );
}

function StepIcon({ state }: { state: "done" | "active" | "todo" }) {
  if (state === "done") {
    return (
      <svg viewBox="0 0 16 16" className="size-4 text-success" aria-hidden>
        <circle cx="8" cy="8" r="7" fill="currentColor" opacity=".15" />
        <path d="M5 8.2l2 2 4-4.4" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }
  if (state === "active") {
    return (
      <svg viewBox="0 0 16 16" className="size-4 animate-spin text-accent" aria-hidden>
        <circle cx="8" cy="8" r="6" fill="none" stroke="currentColor" strokeOpacity=".2" strokeWidth="1.8" />
        <path d="M14 8a6 6 0 0 0-6-6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 16 16" className="size-4 text-faint" aria-hidden>
      <circle cx="8" cy="8" r="2.5" fill="currentColor" opacity=".5" />
    </svg>
  );
}

/** Short tips that are true for this install (shortcuts use the user's own key bindings). */
function useTips(): string[] {
  const t = useT();
  const custom = useSettings((s) => s.shortcuts);
  const keys = (id: Parameters<typeof shortcutFor>[0]) => comboLabels(shortcutFor(id, custom)).join("+");
  return [
    t("loading.tips.search", { keys: keys("search") }),
    t("loading.tips.slash"),
    t("loading.tips.drop"),
    t("loading.tips.variant", { keys: keys("variant") }),
    t("loading.tips.offline"),
    t("loading.tips.export"),
  ];
}

/** Full-window startup screen: real steps, real timing, and help if something takes too long. */
export function LoadingScreen({ stage, detail }: { stage: LoadingStage; detail?: string }) {
  const t = useT();
  const tips = useTips();
  const index = STAGES.indexOf(stage);
  const elapsed = useElapsed(stage);
  const [tip, setTip] = useState(() => Math.floor(Math.random() * tips.length));
  const [log, setLog] = useState<string[] | null>(null);

  useEffect(() => {
    const id = setInterval(() => setTip((n) => (n + 1) % tips.length), TIP_MS);
    return () => clearInterval(id);
  }, [tips.length]);

  // Done steps count fully; the current one counts a little, so the ring never sits still at 0.
  const progress = Math.min(1, (index + Math.min(0.85, elapsed / 20_000)) / STAGES.length);
  const slow = elapsed > SLOW_MS && (stage === "start" || stage === "detect");
  const stuck = elapsed > STUCK_MS && stage === "start";
  const seconds = Math.floor(elapsed / 1000);

  return (
    <div className="flex h-full flex-col items-center justify-center bg-bg px-6" role="status" aria-live="polite">
      <div className="relative mb-7 size-20">
        <Ring value={progress} />
        <Logo className="relative size-20" />
      </div>

      <div className="flex items-baseline gap-2">
        <span className="text-lg font-semibold tracking-tight">{BRAND.name}</span>
        <span className="text-[12px] text-faint tabular-nums">{BRAND.version}</span>
      </div>

      <ol className="mt-6 w-64 space-y-2.5" aria-label={t("loading.steps")}>
        {STAGES.map((s, i) => {
          const state = i < index ? "done" : i === index ? "active" : "todo";
          return (
            <li key={s} className="flex items-center gap-2.5">
              <StepIcon state={state} />
              <span
                className={cx(
                  "flex-1 text-[13px] transition-colors",
                  state === "active" ? "font-medium text-fg" : state === "done" ? "text-muted" : "text-faint",
                )}
              >
                {t(`loading.stage.${s}`)}
              </span>
              {state === "active" && seconds >= 3 && <span className="text-[11px] text-faint tabular-nums">{seconds}s</span>}
            </li>
          );
        })}
      </ol>

      <div className="mt-5 min-h-10 max-w-sm text-center">
        {detail && <div className="truncate text-[12px] text-faint">{detail}</div>}
        {slow && <p className="mt-1 text-[12px] text-muted">{t(stage === "start" ? "loading.slowStart" : "loading.slowDetect")}</p>}
        {stuck && !log && (
          <button
            type="button"
            className="mt-2 text-[12px] font-medium text-accent hover:underline"
            onClick={() => void native.serverLogs().then((l) => setLog(l.slice(-8)))}
          >
            {t("loading.showLog")}
          </button>
        )}
      </div>

      {log && (
        <pre className="selectable mt-2 max-h-40 w-full max-w-lg overflow-auto rounded-lg border border-border bg-subtle p-3 text-[11px] leading-relaxed whitespace-pre-wrap text-muted">
          {log.length ? log.join("\n") : t("opencode.noLogs")}
        </pre>
      )}

      <p key={tip} className="animate-in absolute bottom-8 max-w-md px-6 text-center text-[12px] text-faint">
        {tips[tip]}
      </p>
    </div>
  );
}

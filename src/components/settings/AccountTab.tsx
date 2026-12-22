// Settings → Account: Discord sign-in, backups (BackupCard) and opt-in usage stats.

import { useEffect, useState } from "react";
import { useT } from "@/i18n";
import { useSettings } from "@/store/settings";
import { formatCost, formatNumber, formatRelative } from "@/lib/format";
import { syncNow, useSync } from "@/lib/settingsSync";
import { deleteAccount, setPublicStats, signIn, signOut, useAccount, call } from "@/lib/cloud";
import { clearQueuedStats, flushStats } from "@/lib/usageStats";
import { Button, Spinner, Switch, cx } from "../ui";
import { confirmDialog, toast } from "../feedback";
import { DiscordIcon, RefreshCw, Tokens, Trash2, UserIcon } from "../icons";
import BackupCard from "./BackupCard";

const errText = (e: unknown) => String((e as Error)?.message ?? e);

function Card({ icon, title, hint, children }: { icon: React.ReactNode; title: string; hint?: string; children: React.ReactNode }) {
  return (
    <section className="mb-5 rounded-xl border border-border p-4">
      <div className="mb-1 flex items-center gap-2">
        <span className="text-accent [&>svg]:size-4">{icon}</span>
        <h3 className="flex-1 text-[13px] font-semibold">{title}</h3>
      </div>
      {hint && <p className="mb-3 text-[12px] text-muted">{hint}</p>}
      {children}
    </section>
  );
}

// ── Sign-in ────────────────────────────────────────────────────────────────

function AccountCard() {
  const t = useT();
  const user = useAccount((s) => s.user);
  const busy = useAccount((s) => s.busy);
  // A picture that failed to load falls back to the icon.
  const [badPic, setBadPic] = useState("");

  const login = async (): Promise<void> => {
    try {
      await signIn();
      const u = useAccount.getState().user;
      toast(t("account.signedIn", { name: u?.name ?? "" }), "success");
    } catch (e) {
      const m = errText(e);
      const why =
        m === "timeout" ? t("account.timeout") : m === "no-email" ? t("account.noEmail") : t("account.failed", { error: m });
      const { ok } = await confirmDialog({ title: t("account.failedTitle"), body: why, confirmLabel: t("account.tryAgain") });
      if (ok) return login();
    }
  };

  if (!user) {
    return (
      <Card icon={<UserIcon />} title={t("account.title")} hint={t("account.hint")}>
        <Button variant="primary" onClick={() => void login()} loading={busy}>
          <DiscordIcon className="size-4" />
          {t("account.signIn")}
        </Button>
        <p className="mt-2 text-[12px] text-muted">{busy ? t("account.waiting") : t("account.emailNote")}</p>
      </Card>
    );
  }

  const removeAccount = async () => {
    const { ok } = await confirmDialog({ title: t("account.deleteTitle"), body: t("account.deleteBody"), confirmLabel: t("account.delete"), danger: true });
    if (!ok) return;
    try {
      await deleteAccount();
      toast(t("account.deleted"), "success");
    } catch (e) {
      toast(t("account.failed", { error: errText(e) }), "error");
    }
  };

  return (
    <Card icon={<UserIcon />} title={t("account.title")}>
      <div className="flex items-center gap-3">
        {user.avatar && user.avatar !== badPic ? (
          <img
            src={user.avatar}
            alt=""
            referrerPolicy="no-referrer"
            onError={() => setBadPic(user.avatar ?? "")}
            className="size-11 rounded-full border border-border"
          />
        ) : (
          <div className="grid size-11 place-items-center rounded-full bg-accent-soft text-accent">
            <UserIcon className="size-5" />
          </div>
        )}
        <div className="min-w-0 flex-1">
          <div className="truncate text-[14px] font-semibold">{user.name}</div>
          <div className="truncate text-[12px] text-muted">@{user.username}</div>
          {user.email && (
            <div className="truncate text-[12px] text-muted" dir="ltr">
              {user.email}
            </div>
          )}
        </div>
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button size="sm" onClick={() => void signOut(false)}>
          {t("account.signOut")}
        </Button>
        <Button size="sm" variant="ghost" onClick={() => void signOut(true)}>
          {t("account.signOutAll")}
        </Button>
        <Button size="sm" variant="ghost" className="ms-auto text-danger" onClick={() => void removeAccount()}>
          <Trash2 className="size-3.5" />
          {t("account.delete")}
        </Button>
      </div>
    </Card>
  );
}

// ── Settings sync ──────────────────────────────────────────────────────────

function SyncCard() {
  const t = useT();
  const premium = useAccount((s) => s.premium);
  const enabled = useSettings((s) => s.cloudSync);
  const set = useSettings((s) => s.set);
  const status = useSync((s) => s.status);
  const last = useSync((s) => s.last);
  const error = useSync((s) => s.error);

  return (
    <Card icon={<RefreshCw />} title={t("sync.title")} hint={t("sync.hint")}>
      {!premium ? (
        <p className="text-[12px] text-muted">{t("sync.premiumOnly")}</p>
      ) : (
        <>
          <div className="flex items-center gap-4">
            <div className="min-w-0 flex-1 text-[13px] font-medium">{t("sync.enable")}</div>
            <Switch checked={enabled} onChange={(v) => set({ cloudSync: v })} label={t("sync.enable")} />
          </div>
          {enabled && (
            <div className="mt-3 flex items-center gap-2 text-[12px] text-muted">
              {status === "syncing" ? (
                <>
                  <Spinner className="size-3" />
                  {t("sync.syncing")}
                </>
              ) : status === "error" ? (
                <span className="text-danger">{t("sync.failed", { error })}</span>
              ) : last ? (
                t("sync.synced", { when: formatRelative(last) })
              ) : null}
              <Button size="sm" variant="ghost" className="ms-auto" disabled={status === "syncing"} onClick={() => void syncNow()}>
                <RefreshCw className="size-3.5" />
                {t("sync.now")}
              </Button>
            </div>
          )}
        </>
      )}
    </Card>
  );
}

// ── Usage stats ────────────────────────────────────────────────────────────

interface StatsSummary {
  scope: "me" | "all";
  models: Record<string, { input: number; output: number; reasoning: number; cost: number; messages: number }>;
  features: Record<string, number>;
  byDay: Record<string, { input: number; output: number; cost: number }>;
  users?: number;
  accounts?: number;
}

function StatsCard() {
  const t = useT();
  const admin = useAccount((s) => s.admin);
  const user = useAccount((s) => s.user);
  const enabled = useSettings((s) => s.cloudStats);
  const set = useSettings((s) => s.set);
  const [scope, setScope] = useState<"me" | "all">("me");
  const [stats, setStats] = useState<StatsSummary | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!enabled && scope === "me") return;
    let live = true;
    setLoading(true);
    void flushStats()
      .then(() => call<StatsSummary>("stats", undefined, `scope=${scope}`))
      .then((s) => live && setStats(s))
      .catch(() => live && setStats(null))
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
  }, [enabled, scope]);

  const toggle = (v: boolean) => {
    set({ cloudStats: v });
    if (!v) clearQueuedStats();
  };

  const shown = !!user?.publicStats;
  const togglePublic = (v: boolean) => {
    setPublicStats(v).catch((e) => toast(t("account.failed", { error: errText(e) }), "error"));
  };

  const models = Object.entries(stats?.models ?? {}).sort((a, b) => b[1].input + b[1].output - (a[1].input + a[1].output));
  const features = Object.entries(stats?.features ?? {}).sort((a, b) => b[1] - a[1]).slice(0, 12);
  const totals = models.reduce((s, [, m]) => ({ tokens: s.tokens + m.input + m.output + m.reasoning, cost: s.cost + m.cost, msgs: s.msgs + m.messages }), { tokens: 0, cost: 0, msgs: 0 });
  const days = Object.entries(stats?.byDay ?? {}).sort(([a], [b]) => a.localeCompare(b)).slice(-30);
  const peak = Math.max(1, ...days.map(([, d]) => d.input + d.output));

  return (
    <Card icon={<Tokens />} title={t("stats.title")} hint={t("stats.hint")}>
      <div className="flex items-center gap-4">
        <div className="min-w-0 flex-1 text-[13px] font-medium">{t("stats.share")}</div>
        <Switch checked={enabled} onChange={toggle} label={t("stats.share")} />
      </div>
      <div className={cx("mt-3 flex items-center gap-4", !enabled && "opacity-60")}>
        <div className="min-w-0 flex-1">
          <div className="text-[13px] font-medium">{t("stats.public")}</div>
          <div className="text-[12px] text-muted">{t("stats.publicHint")}</div>
        </div>
        <Switch checked={enabled && shown} disabled={!enabled} onChange={togglePublic} label={t("stats.public")} />
      </div>
      {admin && (
        <div className="mt-3 inline-flex rounded-lg border border-border p-0.5 text-[12px]">
          {(["me", "all"] as const).map((s) => (
            <button key={s} type="button" onClick={() => setScope(s)} className={cx("rounded-md px-2.5 py-1", scope === s ? "bg-accent text-accent-fg" : "text-muted hover:text-fg")}>
              {t(`stats.scope.${s}`)}
            </button>
          ))}
        </div>
      )}
      {loading && <Spinner className="mt-3 size-4" />}
      {!loading && stats && (enabled || scope === "all") && (
        <div className="mt-4 space-y-4">
          <div className="grid grid-cols-3 gap-2">
            {[
              [t("stats.tokens"), formatNumber(totals.tokens)],
              [t("stats.cost"), formatCost(totals.cost)],
              [scope === "all" ? t("stats.accounts") : t("stats.replies"), scope === "all" ? formatNumber(stats.accounts ?? 0) : formatNumber(totals.msgs)],
            ].map(([label, value]) => (
              <div key={label} className="rounded-lg bg-subtle px-3 py-2">
                <div className="text-[11px] text-muted">{label}</div>
                <div className="text-[15px] font-semibold tabular-nums">{value}</div>
              </div>
            ))}
          </div>
          {days.length > 1 && (
            <div>
              <div className="mb-1 text-[12px] text-muted">{t("stats.daily")}</div>
              <div className="flex h-16 items-end gap-0.5" role="img" aria-label={t("stats.daily")}>
                {days.map(([day, d]) => (
                  <div key={day} title={`${day}: ${formatNumber(d.input + d.output)}`} className="flex-1 rounded-t bg-accent/70" style={{ height: `${Math.max(4, ((d.input + d.output) / peak) * 100)}%` }} />
                ))}
              </div>
            </div>
          )}
          {models.length > 0 ? (
            <table className="w-full text-[12px]">
              <thead>
                <tr className="text-start text-muted">
                  <th className="py-1 text-start font-medium">{t("stats.model")}</th>
                  <th className="py-1 text-end font-medium">{t("stats.tokens")}</th>
                  <th className="py-1 text-end font-medium">{t("stats.cost")}</th>
                </tr>
              </thead>
              <tbody>
                {models.slice(0, 12).map(([name, m]) => (
                  <tr key={name} className="border-t border-border">
                    <td className="max-w-0 truncate py-1.5 font-mono" dir="ltr" title={name}>
                      {name}
                    </td>
                    <td className="py-1.5 text-end tabular-nums">{formatNumber(m.input + m.output + m.reasoning)}</td>
                    <td className="py-1.5 text-end tabular-nums">{formatCost(m.cost)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="text-[12px] text-muted">{t("stats.empty")}</p>
          )}
          {features.length > 0 && (
            <div>
              <div className="mb-1.5 text-[12px] text-muted">{t("stats.features")}</div>
              <div className="flex flex-wrap gap-1.5">
                {features.map(([f, n]) => (
                  <span key={f} className="rounded-md border border-border px-2 py-0.5 font-mono text-[11px]" dir="ltr">
                    {f} · {formatNumber(n)}
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </Card>
  );
}

export default function AccountTab() {
  const user = useAccount((s) => s.user);
  return (
    <>
      <AccountCard />
      {user && <SyncCard />}
      <BackupCard />
      {user && <StatsCard />}
    </>
  );
}

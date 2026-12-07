import { useEffect, useReducer, useRef, useState } from "react";
import { DiscordIcon, ExternalLink, Restore, Timer } from "@/components/icons";
import { useT } from "@/i18n";
import { useSettings } from "@/store/settings";
import { useChat } from "@/store/chat";
import { useConnection } from "@/store/connection";
import { buildPresence, useDiscord } from "@/store/discord";
import { DEFAULT_DETAILS, DEFAULT_STATE, PLACEHOLDERS } from "@/lib/presence";
import { native } from "@/lib/native";
import { BRAND } from "@/config/brand";
import { Button, Field, IconLabel, Input, Switch, cx } from "../ui";

function useNow(intervalMs: number) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);
  return now;
}

/** Re-renders when anything the preview depends on changes. */
function useStoresVersion() {
  const [, bump] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    const subs = [useSettings.subscribe(bump), useChat.subscribe(bump), useConnection.subscribe(bump)];
    return () => subs.forEach((u) => u());
  }, []);
}

function elapsed(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const pad = (n: number) => String(n).padStart(2, "0");
  return h ? `${h}:${pad(m)}:${pad(s % 60)}` : `${pad(m)}:${pad(s % 60)}`;
}

function Preview() {
  const t = useT();
  useStoresVersion();
  const now = useNow(1000);
  const p = buildPresence();
  return (
    <div className="rounded-xl bg-[#1e1f22] p-4 text-[#dbdee1] shadow-inner" dir="ltr" aria-label={t("discord.preview")}>
      <div className="mb-2 text-[11px] font-semibold tracking-wide text-[#b5bac1] uppercase">{t("discord.playing")}</div>
      <div className="flex gap-3">
        <img src="/logo.png" alt="" className="size-16 shrink-0 rounded-lg" />
        <div className="min-w-0 text-[13px] leading-snug">
          <div className="font-semibold text-white">{p.name}</div>
          {p.details && <div className="truncate">{p.details}</div>}
          {p.state && <div className="truncate">{p.state}</div>}
          {p.start && <div className="text-[#b5bac1]">{t("discord.elapsed", { time: elapsed(now - p.start) })}</div>}
        </div>
      </div>
      {p.buttons.map((b) => (
        <div key={b.label} className="mt-3 rounded bg-[#4e5058] py-1.5 text-center text-[13px] font-medium text-white">
          {b.label}
        </div>
      ))}
    </div>
  );
}

export default function DiscordTab() {
  const t = useT();
  const s = useSettings();
  const status = useDiscord((d) => d.status);
  const lastField = useRef<"discordDetails" | "discordState">("discordDetails");
  const refs = { discordDetails: useRef<HTMLInputElement>(null), discordState: useRef<HTMLInputElement>(null) };

  const insert = (name: string) => {
    const key = lastField.current;
    const el = refs[key].current;
    const value = s[key];
    const token = `{${name}}`;
    const start = el?.selectionStart ?? value.length;
    const end = el?.selectionEnd ?? value.length;
    const next = value.slice(0, start) + token + value.slice(end);
    s.set({ [key]: next });
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(start + token.length, start + token.length);
    });
  };

  const dot =
    status === "connected"
      ? "bg-success"
      : status === "connecting"
        ? "bg-warning animate-pulse"
        : status === "off"
          ? "bg-border-strong"
          : "bg-danger";

  return (
    <>
      <div className="mb-5 flex items-center gap-3 rounded-xl border border-border p-3.5">
        <DiscordIcon className="size-6 shrink-0 text-[#5865f2]" />
        <div className="min-w-0 flex-1">
          <div className="text-sm font-medium">{t("discord.title")}</div>
          <div className="flex items-center gap-1.5 text-[12px] text-muted" role="status">
            <span className={cx("size-2 rounded-full", dot)} />
            {t(`discord.state.${status}`)}
          </div>
        </div>
        <Switch label={t("discord.enable")} checked={s.discordEnabled} onChange={(v) => s.set({ discordEnabled: v })} />
      </div>

      {status === "no-app-id" && s.discordEnabled && (
        <div className="mb-5 rounded-lg bg-warning-soft px-3 py-2 text-[13px] text-warning">{t("discord.noAppId")}</div>
      )}

      <div className={cx("space-y-5", !s.discordEnabled && "pointer-events-none opacity-50")}>
        <div>
          <label className="mb-1.5 block text-[13px] font-medium" htmlFor="rpc-details">
            {t("discord.details")}
          </label>
          <Input
            id="rpc-details"
            ref={refs.discordDetails}
            value={s.discordDetails}
            maxLength={128}
            onFocus={() => (lastField.current = "discordDetails")}
            onChange={(e) => s.set({ discordDetails: e.target.value })}
            placeholder={DEFAULT_DETAILS}
            dir="ltr"
          />
        </div>
        <div>
          <label className="mb-1.5 block text-[13px] font-medium" htmlFor="rpc-state">
            {t("discord.stateLine")}
          </label>
          <Input
            id="rpc-state"
            ref={refs.discordState}
            value={s.discordState}
            maxLength={128}
            onFocus={() => (lastField.current = "discordState")}
            onChange={(e) => s.set({ discordState: e.target.value })}
            placeholder={DEFAULT_STATE}
            dir="ltr"
          />
        </div>

        <div>
          <div className="mb-1.5 text-[13px] font-medium">{t("discord.placeholders")}</div>
          <p className="mb-2 text-[12px] text-muted">{t("discord.placeholdersHint")}</p>
          <div className="flex flex-wrap gap-1.5">
            {PLACEHOLDERS.map((p) => (
              <button
                key={p}
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => insert(p)}
                title={t(`discord.ph.${p}`)}
                className="rounded-md border border-border bg-subtle px-2 py-1 font-mono text-[12px] text-muted hover:border-accent hover:text-fg"
                dir="ltr"
              >
                {`{${p}}`}
              </button>
            ))}
          </div>
        </div>

        <div>
          <div className="mb-1.5 text-[13px] font-medium">{t("discord.preview")}</div>
          <Preview />
        </div>

        <div className="divide-y divide-border">
          <Field label={<IconLabel icon={<Timer />} text={t("discord.showTime")} />}>
            <Switch label={t("discord.showTime")} checked={s.discordShowTime} onChange={(v) => s.set({ discordShowTime: v })} />
          </Field>
          <Field label={<IconLabel icon={<ExternalLink />} text={t("discord.showButton")} />} hint={t("discord.showButtonHint")}>
            <Switch
              label={t("discord.showButton")}
              checked={s.discordShowButton}
              onChange={(v) => s.set({ discordShowButton: v })}
            />
          </Field>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" onClick={() => s.set({ discordDetails: DEFAULT_DETAILS, discordState: DEFAULT_STATE })}>
            <Restore className="size-3.5" />
            {t("discord.reset")}
          </Button>
          <Button size="sm" variant="ghost" onClick={() => void native.openUrl(BRAND.productPage)}>
            <ExternalLink className="size-3.5" />
            {t("discord.buttonLink")}
          </Button>
        </div>
        <p className="text-[12px] text-faint">{t("discord.privacy")}</p>
      </div>
    </>
  );
}

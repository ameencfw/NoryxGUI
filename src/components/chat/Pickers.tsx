import { useMemo, useRef, useState } from "react";
import { Check, ChevronDown, Eye, FileText, Search, agentIcon } from "@/components/icons";
import { VariantIcon, variantLabel } from "../VariantIcon";
import { ModelIcon } from "../ModelIcon";
import { useT } from "@/i18n";
import { useConnection } from "@/store/connection";
import { useChat } from "@/store/chat";
import { useSettings } from "@/store/settings";
import type { ModelInfo, ModelRef } from "@/lib/opencode/types";
import { LIGHT_AGENT, isLocalProvider, useOnline } from "@/lib/local";
import { Popover, cx } from "../ui";
import { toast } from "../feedback";

/** Model in effect for the active conversation (or the next new one). */
export function useCurrentModel(): { ref: ModelRef | null; info: ModelInfo | null } {
  const activeId = useChat((s) => s.activeId);
  const session = useChat((s) => s.sessions.find((x) => x.id === s.activeId));
  const draft = useChat((s) => s.draftModel);
  const preferred = useSettings((s) => s.defaultModel);
  const models = useConnection((s) => s.models);
  const serverDefault = useConnection((s) => s.defaultModel);
  const ref =
    (activeId ? session?.model : null) ??
    draft ??
    preferred ??
    (serverDefault ? { id: serverDefault.id, providerID: serverDefault.providerID } : null);
  const info = ref ? (models.find((m) => m.id === ref.id && m.providerID === ref.providerID) ?? null) : null;
  return { ref, info };
}

/** Same as useCurrentModel, for code outside React (keyboard shortcuts). */
function currentModelNow(): { ref: ModelRef | null; info: ModelInfo | null } {
  const chat = useChat.getState();
  const conn = useConnection.getState();
  const session = chat.sessions.find((x) => x.id === chat.activeId);
  const ref =
    (chat.activeId ? session?.model : null) ??
    chat.draftModel ??
    useSettings.getState().defaultModel ??
    (conn.defaultModel ? { id: conn.defaultModel.id, providerID: conn.defaultModel.providerID } : null);
  const info = ref ? (conn.models.find((m) => m.id === ref.id && m.providerID === ref.providerID) ?? null) : null;
  return { ref, info };
}

/** Steps to the next variant of the current model (Default → first → … → last → Default). */
export async function cycleVariant(): Promise<string | null | undefined> {
  const { ref, info } = currentModelNow();
  const ids = info?.variants?.map((v) => v.id) ?? [];
  if (!ref || ids.length === 0) return null;
  const order: (string | undefined)[] = [undefined, ...ids];
  const at = order.indexOf(ref.variant && ids.includes(ref.variant) ? ref.variant : undefined);
  const next = order[(at + 1) % order.length];
  await useChat.getState().setModel({ id: ref.id, providerID: ref.providerID, variant: next });
  return next;
}

export function ModelPicker({ disabled }: { disabled?: boolean }) {
  const t = useT();
  const models = useConnection((s) => s.models);
  const providers = useConnection((s) => s.providers);
  const { ref, info } = useCurrentModel();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const btn = useRef<HTMLButtonElement>(null);
  const online = useOnline();

  const groups = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = models.filter(
      (m) => m.enabled && (!q || m.name.toLowerCase().includes(q) || m.id.toLowerCase().includes(q) || m.providerID.includes(q)),
    );
    const byProvider = new Map<string, ModelInfo[]>();
    for (const m of list) byProvider.set(m.providerID, [...(byProvider.get(m.providerID) ?? []), m]);
    const groups = [...byProvider.entries()].map(([pid, items]) => ({
      id: pid,
      name: providers.find((p) => p.id === pid)?.name ?? pid,
      local: isLocalProvider(pid),
      items,
    }));
    // Offline, the models that still work come first.
    return online ? groups : [...groups.filter((g) => g.local), ...groups.filter((g) => !g.local)];
  }, [models, providers, query, online]);

  const choose = (m: ModelInfo) => {
    setOpen(false);
    setQuery("");
    useChat
      .getState()
      .setModel({ id: m.id, providerID: m.providerID, variant: keepVariant(ref?.variant, m) })
      .catch((e) => toast(String(e), "error"));
  };

  return (
    <>
      <button
        ref={btn}
        type="button"
        disabled={disabled}
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="listbox"
        aria-expanded={open}
        className="flex h-7 max-w-52 items-center gap-1.5 rounded-lg px-2 text-[12px] text-muted hover:bg-hover hover:text-fg disabled:opacity-50"
        title={t("composer.model")}
      >
        <ModelIcon model={info ?? ref} className="size-3.5 shrink-0" />
        <span className="truncate">{info?.name ?? ref?.id ?? t("composer.noModel")}</span>
        <ChevronDown className="size-3 shrink-0" />
      </button>
      <Popover anchor={btn.current} open={open} onClose={() => setOpen(false)} className="w-80">
        <div className="flex items-center gap-2 border-b border-border px-2 pb-1.5">
          <Search className="size-3.5 text-faint" />
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t("composer.searchModels")}
            aria-label={t("composer.searchModels")}
            className="h-7 flex-1 bg-transparent text-[13px] outline-none placeholder:text-faint"
          />
        </div>
        <div role="listbox" className="max-h-80 overflow-y-auto py-1">
          {groups.length === 0 && <div className="px-3 py-4 text-center text-[12px] text-faint">{t("composer.noModels")}</div>}
          {groups.map((g) => (
            <div key={g.id}>
              <div className="flex items-center gap-1.5 px-2.5 pt-2 pb-1 text-[11px] font-medium text-faint">
                {g.name}
                {g.local ? (
                  <span className="rounded bg-success-soft px-1 text-[10px] text-success">{t("local.worksOffline")}</span>
                ) : (
                  !online && <span className="rounded bg-subtle px-1 text-[10px]">{t("local.needsInternet")}</span>
                )}
              </div>
              {g.items.map((m) => {
                const selected = ref?.id === m.id && ref.providerID === m.providerID;
                return (
                  <button
                    key={m.providerID + m.id}
                    type="button"
                    role="option"
                    aria-selected={selected}
                    onClick={() => choose(m)}
                    className={cx(
                      "flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-start text-[13px] hover:bg-hover",
                      !online && !g.local && "opacity-50",
                    )}
                  >
                    <ModelIcon model={m} className="size-4 shrink-0 text-muted" />
                    <span className="min-w-0 flex-1 truncate">{m.name}</span>
                    {m.capabilities.input.includes("image") && (
                      <Eye className="size-3.5 text-faint" aria-label={t("composer.supportsImages")} />
                    )}
                    {m.capabilities.input.includes("pdf") && (
                      <FileText className="size-3.5 text-faint" aria-label={t("composer.supportsPdf")} />
                    )}
                    {m.status !== "active" && (
                      <span className="rounded bg-subtle px-1 text-[10px] text-faint uppercase">{m.status}</span>
                    )}
                    <Check className={cx("size-3.5 text-accent", !selected && "invisible")} />
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      </Popover>
    </>
  );
}

/** Keep the chosen variant when switching to a model that offers the same one. */
function keepVariant(variant: string | undefined, m: ModelInfo): string | undefined {
  return variant && m.variants?.some((v) => v.id === variant) ? variant : undefined;
}

/** Variant (e.g. reasoning effort) of the current model. Hidden when the model has none. */
export function VariantPicker({ disabled }: { disabled?: boolean }) {
  const t = useT();
  const { ref, info } = useCurrentModel();
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const variants = info?.variants ?? [];
  if (!ref || variants.length === 0) return null;
  const current = ref.variant && variants.some((v) => v.id === ref.variant) ? ref.variant : undefined;

  const choose = (variant: string | undefined) => {
    setOpen(false);
    useChat
      .getState()
      .setModel({ id: ref.id, providerID: ref.providerID, variant })
      .catch((e) => toast(String(e), "error"));
  };

  const options: { id: string | undefined; label: string }[] = [
    { id: undefined, label: t("composer.variantDefault") },
    ...variants.map((v) => ({ id: v.id, label: variantLabel(v.id) })),
  ];

  return (
    <>
      <button
        ref={btn}
        type="button"
        disabled={disabled}
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="listbox"
        aria-expanded={open}
        title={t("composer.variant")}
        className="flex h-7 items-center gap-1.5 rounded-lg px-2 text-[12px] text-muted hover:bg-hover hover:text-fg disabled:opacity-50"
      >
        <VariantIcon variant={current} className="size-3.5 shrink-0" />
        <span>{current ? variantLabel(current) : t("composer.variantDefault")}</span>
        <ChevronDown className="size-3 shrink-0" />
      </button>
      <Popover anchor={btn.current} open={open} onClose={() => setOpen(false)} className="w-48">
        <div className="px-2.5 pt-1 pb-1 text-[11px] font-medium text-faint">{t("composer.variant")}</div>
        <div role="listbox">
          {options.map((o) => (
            <button
              key={o.id ?? ""}
              type="button"
              role="option"
              aria-selected={o.id === current}
              onClick={() => choose(o.id)}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-start text-[13px] hover:bg-hover"
            >
              <VariantIcon variant={o.id} className="size-4 shrink-0 text-muted" />
              <span className="min-w-0 flex-1 truncate">{o.label}</span>
              <Check className={cx("size-3.5 text-accent", o.id !== current && "invisible")} />
            </button>
          ))}
        </div>
      </Popover>
    </>
  );
}

export function useCurrentAgent(): string {
  const activeId = useChat((s) => s.activeId);
  const session = useChat((s) => s.sessions.find((x) => x.id === s.activeId));
  const draft = useChat((s) => s.draftAgent);
  const preferred = useSettings((s) => s.defaultAgent);
  return (activeId ? session?.agent : null) || draft || preferred || "build";
}

export function AgentPicker({ disabled }: { disabled?: boolean }) {
  const t = useT();
  const agents = useConnection((s) => s.agents);
  const current = useCurrentAgent();
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const visible = agents.filter((a) => !a.hidden && a.mode !== "subagent");
  const light = current === LIGHT_AGENT;
  const shown = light ? "build" : current;
  const currentName = agents.find((a) => a.id === shown)?.name ?? shown;
  const CurrentIcon = agentIcon(shown);

  return (
    <>
      <button
        ref={btn}
        type="button"
        disabled={disabled}
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="listbox"
        aria-expanded={open}
        title={t("composer.agent")}
        className="flex h-7 items-center gap-1.5 rounded-lg px-2 text-[12px] text-muted hover:bg-hover hover:text-fg disabled:opacity-50"
      >
        <CurrentIcon className="size-3.5" />
        <span>{currentName}</span>
        {light && (
          <span className="rounded bg-success-soft px-1 text-[10px] text-success" title={t("local.lightHint")}>
            {t("local.lightBadge")}
          </span>
        )}
        <ChevronDown className="size-3" />
      </button>
      <Popover anchor={btn.current} open={open} onClose={() => setOpen(false)} className="w-64">
        <div role="listbox">
          {visible.map((a) => (
            <button
              key={a.id}
              type="button"
              role="option"
              aria-selected={a.id === current}
              onClick={() => {
                setOpen(false);
                useChat
                  .getState()
                  .setAgent(a.id)
                  .catch((e) => toast(String(e), "error"));
              }}
              className="flex w-full items-start gap-2 rounded-lg px-2.5 py-2 text-start hover:bg-hover"
            >
              <AgentGlyph id={a.id} />
              <div className="min-w-0 flex-1">
                <div className="text-[13px] font-medium">{a.name}</div>
                {t(`agents.${a.id}`) !== `agents.${a.id}` && (
                  <div className="text-[12px] text-muted">{t(`agents.${a.id}`)}</div>
                )}
              </div>
              <Check className={cx("mt-0.5 size-3.5 text-accent", a.id !== shown && "invisible")} />
            </button>
          ))}
        </div>
      </Popover>
    </>
  );
}

function AgentGlyph({ id }: { id: string }) {
  const Icon = agentIcon(id);
  return (
    <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-accent">
      <Icon className="size-4" />
    </span>
  );
}

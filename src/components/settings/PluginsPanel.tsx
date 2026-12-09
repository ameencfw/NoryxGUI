import { useCallback, useEffect, useState } from "react";
import { Check, Download, ExternalLink, Plug, RefreshCw, Search, Trash2 } from "@/components/icons";
import { useT } from "@/i18n";
import { useConnection } from "@/store/connection";
import { useSettings } from "@/store/settings";
import { native, type PluginHit } from "@/lib/native";
import type { PluginInfo } from "@/lib/opencode/types";
import { Button, Input, Spinner, cx } from "../ui";
import { toast } from "../feedback";
import { Block, Empty, cached, marketError, useCompact, useDebounced } from "./ExtensionsShared";

const searchPlugins = cached((q) => native.searchPlugins(q));
import { SUGGESTED_PLUGINS } from "@/lib/suggestions";

function pluginName(p: PluginInfo) {
  if (p.id) return p.id;
  if (p.source.type === "package") return p.source.target;
  if (p.source.type === "local") return p.source.path.split(/[\\/]/).pop() ?? p.source.path;
  return p.source.type;
}

/** "@scope/name@1.2.3" → "@scope/name". */
export function packageBase(spec: string): string {
  const at = spec.lastIndexOf("@");
  return at > 0 ? spec.slice(0, at) : spec;
}

/** Something `opencode plugin add` accepts: an npm name (with optional version) or a Git specifier. */
export function looksLikePackage(s: string): boolean {
  const v = s.trim();
  return (
    /^(@[a-z0-9][\w.-]*\/)?[a-z0-9][\w.-]*(@[\w.^~<>=-]+)?$/i.test(v) ||
    /^(github:|git\+https:\/\/|https:\/\/github\.com\/)[\w./#-]+$/i.test(v)
  );
}

export default function PluginsPanel() {
  const t = useT();
  const compact = useCompact();
  const client = useConnection((s) => s.client);
  const exe = useConnection((s) => s.installation?.path);
  const dir = useSettings((s) => s.activeProject) || undefined;
  const [plugins, setPlugins] = useState<PluginInfo[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<PluginHit[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState("");
  const debounced = useDebounced(query.trim());

  const load = useCallback(async () => {
    if (!client) return;
    setPlugins(await client.listPlugins(dir).catch(() => [] as PluginInfo[]));
  }, [client, dir]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    let alive = true;
    setSearching(true);
    setError("");
    searchPlugins(debounced)
      .then((r) => alive && setHits(r))
      .catch((e) => alive && setError(marketError(t, e)))
      .finally(() => alive && setSearching(false));
    return () => {
      alive = false;
    };
  }, [debounced, t]);

  const run = async (key: string, fn: () => Promise<unknown>) => {
    setBusy(key);
    try {
      await fn();
    } catch (e) {
      toast(marketError(t, e), "error");
    } finally {
      setBusy(null);
    }
  };

  const installedNames = new Set(
    (plugins ?? []).flatMap((p) => (p.source.type === "package" ? [packageBase(p.source.target).toLowerCase()] : [])),
  );
  const isInstalled = (name: string) => installedNames.has(packageBase(name).toLowerCase());

  // OpenCode reloads plugins when its config changes; give it a moment before listing again.
  const reloadSoon = async () => {
    await load();
    setTimeout(() => void load(), 2500);
  };

  const add = (pkg: string) =>
    run(`add:${pkg}`, async () => {
      if (!exe) throw new Error(t("ext.noOpenCode"));
      if (!(await native.pluginCommand(exe, "add", pkg.trim()))) return;
      toast(t("ext.pluginInstalled", { name: pkg.trim() }), "success");
      await reloadSoon();
    });

  const remove = (target: string) =>
    run(`rm:${target}`, async () => {
      if (!exe) throw new Error(t("ext.noOpenCode"));
      if (!(await native.pluginCommand(exe, "remove", target))) return;
      toast(t("ext.pluginRemoved", { name: target }), "success");
      await reloadSoon();
    });

  const outdated = (plugins ?? []).flatMap((p) => (p.source.type === "package" && p.source.outdated ? [p.source.target] : []));
  const typed = query.trim();
  const offerTyped = typed && looksLikePackage(typed) && !hits?.some((h) => h.name.toLowerCase() === packageBase(typed).toLowerCase());

  const installButton = (name: string) =>
    isInstalled(name) ? (
      <span className="mt-1 inline-flex shrink-0 items-center gap-1 text-[12px] text-success">
        <Check className="size-3.5" />
        {t("ext.installed")}
      </span>
    ) : (
      <Button
        size="sm"
        variant="primary"
        loading={busy === `add:${name}`}
        disabled={!exe || (!!busy && busy !== `add:${name}`)}
        onClick={() => void add(name)}
      >
        <Download className="size-3.5" />
        {t("ext.install")}
      </Button>
    );

  return (
    <>
      <Block icon={<Download />} title={t("ext.addPlugins")} hint={t("ext.pluginSearchHint")}>
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (offerTyped && !busy) void add(typed);
          }}
        >
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-faint" />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t("ext.pluginSearch")}
              aria-label={t("ext.pluginSearch")}
              className="ps-9"
              spellCheck={false}
            />
          </div>
          {offerTyped && (
            <Button type="submit" variant="primary" loading={busy === `add:${typed}`} disabled={!exe || !!busy}>
              <span className="max-w-[180px] truncate" dir="ltr">
                {t("ext.installPackage", { name: typed })}
              </span>
            </Button>
          )}
        </form>
        <p className="mt-2 text-[12px] text-faint">{exe ? t("ext.trustPlugins") : t("ext.noOpenCode")}</p>
        {error && <p className="selectable mt-3 text-[13px] text-danger">{error}</p>}

        {!typed && plugins && SUGGESTED_PLUGINS.some((p) => !isInstalled(p.name)) && (
          <div className="mt-3 overflow-hidden rounded-xl border border-border">
            <div className="border-b border-border bg-subtle px-3.5 py-2 text-[12px] font-medium text-muted">
              {t("ext.suggestPlugins")}
            </div>
            <div className="divide-y divide-border">
              {SUGGESTED_PLUGINS.filter((p) => !isInstalled(p.name)).map((p) => (
                <div key={p.name} className="flex items-start gap-3 px-3.5 py-3">
                  <Plug className="mt-0.5 size-4 shrink-0 text-accent" />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[13px] font-medium" dir="ltr">
                      {p.name}
                    </div>
                    <p className="mt-0.5 text-[12px] text-muted">{t(`ext.why.${p.why}`)}</p>
                  </div>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => void native.openUrl(p.repo)}
                    aria-label={t("ext.openPage")}
                    title={t("ext.openPage")}
                  >
                    <ExternalLink className="size-3.5" />
                  </Button>
                  {installButton(p.name)}
                </div>
              ))}
            </div>
          </div>
        )}

        {!typed && hits && hits.length > 0 && (
          <p className="mt-4 text-[12px] font-medium text-muted">{t("ext.popularNpm")}</p>
        )}
        {searching && !hits ? (
          <div className="flex justify-center py-4">
            <Spinner />
          </div>
        ) : (
          hits && (
            <div
              className={cx(
                "mt-3 max-h-[360px] divide-y divide-border overflow-y-auto rounded-xl border border-border",
                searching && "opacity-60",
              )}
            >
              {hits.length === 0 ? (
                <p className="px-3.5 py-4 text-center text-[13px] text-muted">{t("ext.noPluginResults", { query: debounced })}</p>
              ) : (
                hits.map((h) => (
                  <div key={h.name} className="flex items-start gap-3 px-3.5 py-3">
                    <Plug className="mt-0.5 size-4 shrink-0 text-accent" />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2 text-[13px] font-medium">
                        <span className="truncate" dir="ltr">
                          {h.name}
                        </span>
                        {h.version && <span className="text-[11px] text-faint">v{h.version}</span>}
                      </div>
                      {h.description && <p className="mt-0.5 line-clamp-2 text-[12px] text-muted">{h.description}</p>}
                      <p className="mt-0.5 text-[11px] text-faint">{t("ext.weekly", { n: compact(h.weeklyDownloads) })}</p>
                    </div>
                    {h.homepage && (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => void native.openUrl(h.homepage!)}
                        aria-label={t("ext.openPage")}
                        title={t("ext.openPage")}
                      >
                        <ExternalLink className="size-3.5" />
                      </Button>
                    )}
                    {installButton(h.name)}
                  </div>
                ))
              )}
            </div>
          )
        )}
      </Block>

      <Block
        icon={<Plug />}
        title={t("ext.plugins")}
        hint={t("ext.pluginsHint")}
        action={
          <div className="flex gap-1.5">
            <Button
              size="sm"
              loading={busy === "check"}
              onClick={() =>
                void run("check", async () => {
                  setPlugins(await client!.checkPlugins(dir));
                  toast(t("ext.checked"), "success");
                })
              }
              disabled={!client}
            >
              <RefreshCw className="size-3.5" />
              {t("ext.checkUpdates")}
            </Button>
            {outdated.length > 0 && (
              <Button
                size="sm"
                variant="primary"
                loading={busy === "update-all"}
                onClick={() =>
                  void run("update-all", async () => {
                    await client!.updatePlugins(outdated, dir);
                    await load();
                    toast(t("ext.updated"), "success");
                  })
                }
              >
                {t("ext.updateAll", { count: outdated.length })}
              </Button>
            )}
          </div>
        }
      >
        {plugins === null ? (
          <div className="flex justify-center py-4">
            <Spinner />
          </div>
        ) : plugins.length === 0 ? (
          <Empty text={t("ext.noPlugins")} />
        ) : (
          <div className="divide-y divide-border rounded-xl border border-border">
            {plugins.map((p, i) => {
              const name = pluginName(p);
              const pkg = p.source.type === "package" ? p.source : null;
              return (
                <div key={name + i} className="flex items-start gap-3 px-3.5 py-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2 text-[13px] font-medium">
                      <span className="truncate" dir="ltr">
                        {name}
                      </span>
                      {pkg?.version && <span className="text-[11px] text-faint">v{pkg.version}</span>}
                      <span className="rounded bg-subtle px-1.5 text-[10px] text-faint uppercase">{t(`ext.source.${p.source.type}`)}</span>
                      {pkg?.outdated && (
                        <span className="rounded bg-warning-soft px-1.5 text-[10px] font-medium text-warning uppercase">
                          {t("ext.updateAvailable")}
                        </span>
                      )}
                    </div>
                    {p.state.status === "failed" && <p className="selectable mt-1 text-[12px] text-danger">{p.state.error}</p>}
                  </div>
                  <span
                    className={cx("mt-1 size-2 shrink-0 rounded-full", p.state.status === "active" ? "bg-success" : "bg-danger")}
                    title={t(`ext.state.${p.state.status}`)}
                  />
                  {pkg?.outdated && (
                    <Button
                      size="sm"
                      loading={busy === name}
                      onClick={() =>
                        void run(name, async () => {
                          await client!.updatePlugins([pkg.target], dir);
                          await load();
                        })
                      }
                    >
                      {t("ext.update")}
                    </Button>
                  )}
                  {pkg && exe && (
                    <Button
                      size="sm"
                      variant="ghost"
                      loading={busy === `rm:${pkg.target}`}
                      aria-label={t("ext.remove")}
                      title={t("ext.remove")}
                      onClick={() => void remove(pkg.target)}
                    >
                      <Trash2 className="size-3.5" />
                    </Button>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </Block>
    </>
  );
}


import { useEffect, useMemo, useState } from "react";
import { ExternalLink, Search, Sparkles, Trash2, Download, Check, Globe } from "@/components/icons";
import { useT } from "@/i18n";
import { useConnection } from "@/store/connection";
import { useChat } from "@/store/chat";
import { useSettings } from "@/store/settings";
import { useUi } from "@/store/ui";
import { native, type RemoteSkill, type RepoScan, type SkillHit } from "@/lib/native";
import { Button, Input, Select, Spinner } from "../ui";
import { toast } from "../feedback";
import { Block, Empty, cached, marketError, useCompact, useDebounced } from "./ExtensionsShared";
import { GENERAL_SKILLS, STACKS, pickProjectSkills, projectStack, rankStacks } from "@/lib/suggestions";

const PAGE = 40;

const searchSkills = cached((q) => native.searchSkills(q));
const scanSkills = cached((source) => native.scanSkills(source));

type ProjectPicks = { stacks: string[]; hits: (SkillHit & { tag: string })[] };
/** Project suggestions per folder, so reopening the tab doesn't search again. */
const projectCache = new Map<string, Promise<ProjectPicks>>();

function loadProjectPicks(project: string): Promise<ProjectPicks> {
  let p = projectCache.get(project);
  if (!p) {
    p = projectStack(project).then(async (tags) => {
      const stacks = rankStacks(tags).slice(0, 3);
      const results = await Promise.all(
        stacks.map((tag) =>
          searchSkills(STACKS[tag].query)
            .then((hits) => ({ tag, hits }))
            .catch(() => ({ tag, hits: [] as SkillHit[] })),
        ),
      );
      // Installed skills are filtered when shown, so keep a few spares here.
      return { stacks, hits: pickProjectSkills(results, () => false, { limit: 10 }) };
    });
    p.catch(() => projectCache.delete(project));
    projectCache.set(project, p);
  }
  return p;
}

/** A GitHub or skills.sh link, `owner/repo` or `owner/repo/skill`, rather than search words. */
export function looksLikeSource(q: string): boolean {
  const s = q.trim();
  return /^(https?:\/\/)?(www\.)?(github\.com|skills\.sh)\//i.test(s) || /^[\w.-]+\/[\w.-]+(\/[\w.-]+)?\/?$/.test(s);
}

function baseName(p: string) {
  return p.split(/[\\/]/).filter(Boolean).pop() ?? p;
}

function Row({ children }: { children: React.ReactNode }) {
  return <div className="flex items-start gap-3 px-3.5 py-3">{children}</div>;
}

export default function SkillsPanel() {
  const t = useT();
  const compact = useCompact();
  const skills = useConnection((s) => s.skills);
  const project = useSettings((s) => s.activeProject);
  const [query, setQuery] = useState("");
  const [scope, setScope] = useState<string>("global");
  const [hits, setHits] = useState<SkillHit[] | null>(null);
  const [searching, setSearching] = useState(false);
  const [scan, setScan] = useState<RepoScan | null>(null);
  const [scanning, setScanning] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [added, setAdded] = useState<Set<string>>(new Set());
  const [filter, setFilter] = useState("");
  const [showAll, setShowAll] = useState(false);
  const [removable, setRemovable] = useState<Record<string, boolean>>({});
  const [picks, setPicks] = useState<ProjectPicks | null>(null);
  const [moreGeneral, setMoreGeneral] = useState(false);

  const isLink = looksLikeSource(query);
  const debounced = useDebounced(query.trim());

  // The project the skill goes into must still be the open one.
  const target = scope !== "global" && scope === project ? scope : "global";

  const installed = useMemo(() => {
    const set = new Set<string>();
    for (const s of skills) {
      set.add(s.name.toLowerCase());
      set.add(s.id.toLowerCase());
    }
    return set;
  }, [skills]);
  const isInstalled = (name: string) => installed.has(name.toLowerCase()) || added.has(name.toLowerCase());

  // Search skills.sh as the user types (links are looked up on Enter or the button instead).
  useEffect(() => {
    if (!debounced || looksLikeSource(debounced) || debounced.length < 2) {
      setHits(null);
      return;
    }
    let alive = true;
    setSearching(true);
    setError("");
    searchSkills(debounced)
      .then((r) => alive && setHits(r))
      .catch((e) => alive && setError(marketError(t, e)))
      .finally(() => alive && setSearching(false));
    return () => {
      alive = false;
    };
  }, [debounced, t]);

  useEffect(() => {
    setScan(null);
  }, [query]);

  useEffect(() => {
    setPicks(null);
    if (!project) return;
    let alive = true;
    loadProjectPicks(project)
      .then((p) => alive && setPicks(p))
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [project]);

  useEffect(() => {
    let alive = true;
    const paths = skills.map((s) => s.path);
    void native.removableSkills(paths).then((r) => {
      if (alive) setRemovable(Object.fromEntries(paths.map((p, i) => [p, r[i]])));
    });
    return () => {
      alive = false;
    };
  }, [skills]);

  const lookUp = async (source: string) => {
    setScanning(true);
    setError("");
    try {
      const r = await scanSkills(source);
      setScan(r);
      return r;
    } catch (e) {
      setError(marketError(t, e));
      return null;
    } finally {
      setScanning(false);
    }
  };

  /** Installs skills after the native confirmation (shown by the app, not this page). */
  const install = async (repo: RepoScan, list: RemoteSkill[], key: string): Promise<void> => {
    setBusy(key);
    try {
      const done = await native.installSkills(repo, list, target);
      if (done.length === 0) return;
      setAdded((s) => {
        const next = new Set(s);
        for (const sk of list) next.add(sk.name.toLowerCase());
        return next;
      });
      toast(
        list.length === 1 ? t("ext.skillInstalled", { name: list[0].name }) : t("ext.skillsInstalled", { count: list.length }),
        "success",
      );
      void useConnection.getState().refreshCatalog();
    } catch (e) {
      toast(marketError(t, e), "error");
    } finally {
      setBusy(null);
    }
  };

  const installHit = async (hit: SkillHit) => {
    setBusy(hit.id);
    const repo = await lookUp(hit.id);
    setBusy(null);
    if (repo?.skills.length === 1) await install(repo, repo.skills, hit.id);
  };

  const installAll = (repo: RepoScan) =>
    install(
      repo,
      repo.skills.filter((s) => !isInstalled(s.name)),
      `all:${repo.owner}/${repo.repo}`,
    );

  const remove = async (path: string, name: string) => {
    try {
      if (!(await native.removeSkill(path))) return;
      setAdded((s) => {
        const next = new Set(s);
        next.delete(name.toLowerCase());
        return next;
      });
      toast(t("ext.removed", { name }), "success");
      void useConnection.getState().refreshCatalog();
    } catch (e) {
      toast(marketError(t, e), "error");
    }
  };

  const pickSkill = (id: string) => {
    useChat.setState({ composerSeed: { text: "", attachments: [], skills: [id], nonce: Date.now() } });
    useUi.getState().closeSettings();
  };

  const f = filter.trim().toLowerCase();
  const shown = f
    ? skills.filter((s) => `${s.name} ${s.description ?? ""}`.toLowerCase().includes(f))
    : skills;
  const visible = showAll || f ? shown : shown.slice(0, PAGE);

  const scopeOptions = [
    { value: "global", label: t("ext.scopeGlobal"), icon: <Globe className="size-4" /> },
    ...(project ? [{ value: project, label: t("ext.scopeProject", { name: baseName(project) }) }] : []),
  ];

  const installButton = (name: string, key: string, onClick: () => void) =>
    isInstalled(name) ? (
      <span className="mt-1 inline-flex shrink-0 items-center gap-1 text-[12px] text-success">
        <Check className="size-3.5" />
        {t("ext.installed")}
      </span>
    ) : (
      <Button size="sm" variant="primary" loading={busy === key} disabled={!!busy && busy !== key} onClick={onClick}>
        <Download className="size-3.5" />
        {t("ext.install")}
      </Button>
    );

  return (
    <>
      <Block icon={<Download />} title={t("ext.addSkills")} hint={t("ext.skillSearchHint")}>
        <form
          className="flex flex-wrap gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (isLink) void lookUp(query.trim());
          }}
        >
          <div className="relative min-w-[220px] flex-1">
            <Search className="pointer-events-none absolute start-3 top-1/2 size-4 -translate-y-1/2 text-faint" />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t("ext.skillSearch")}
              aria-label={t("ext.skillSearch")}
              className="ps-9"
              spellCheck={false}
            />
          </div>
          {isLink && (
            <Button type="submit" variant="primary" loading={scanning}>
              {t("ext.lookUp")}
            </Button>
          )}
          {scopeOptions.length > 1 && (
            <Select label={t("ext.installFor")} value={target} onChange={setScope} options={scopeOptions} className="w-auto" />
          )}
        </form>
        <p className="mt-2 text-[12px] text-faint">{t("ext.trustSkills")}</p>

        {error && <p className="selectable mt-3 text-[13px] text-danger">{error}</p>}

        {!query.trim() && !scan && (
          <Suggestions
            picks={picks?.hits.filter((h) => !isInstalled(h.name)).slice(0, 6) ?? []}
            stacks={picks?.stacks ?? []}
            projectName={project ? baseName(project) : ""}
            general={GENERAL_SKILLS.filter((g) => !isInstalled(g.name))}
            showAll={moreGeneral}
            onShowAll={() => setMoreGeneral(true)}
            renderInstall={(hit) => installButton(hit.name, hit.id, () => void installHit(hit))}
            compact={compact}
          />
        )}

        {(searching || scanning) && !scan && (
          <div className="flex justify-center py-4">
            <Spinner />
          </div>
        )}

        {scan && (
          <div className="mt-3 overflow-hidden rounded-xl border border-border">
            <div className="flex items-center gap-2 border-b border-border bg-subtle px-3.5 py-2 text-[12px] text-muted">
              <span className="min-w-0 flex-1 truncate" dir="ltr">
                {t("ext.repoSkills", { count: scan.skills.length, repo: `${scan.owner}/${scan.repo}` })}
              </span>
              <Button size="sm" variant="ghost" onClick={() => void native.openUrl(`https://github.com/${scan.owner}/${scan.repo}`)}>
                <ExternalLink className="size-3.5" />
                GitHub
              </Button>
              {scan.skills.filter((s) => !isInstalled(s.name)).length > 1 && (
                <Button size="sm" disabled={!!busy} onClick={() => void installAll(scan)}>
                  {t("ext.installAll", { count: scan.skills.filter((s) => !isInstalled(s.name)).length })}
                </Button>
              )}
            </div>
            {scan.skills.length === 0 ? (
              <p className="px-3.5 py-4 text-[13px] text-muted">{t("ext.repoEmpty", { repo: `${scan.owner}/${scan.repo}` })}</p>
            ) : (
              <div className="max-h-[360px] divide-y divide-border overflow-y-auto">
                {scan.skills.map((s) => {
                  const key = `${scan.owner}/${scan.repo}/${s.dir}`;
                  return (
                    <Row key={key}>
                      <Sparkles className="mt-0.5 size-4 shrink-0 text-accent" />
                      <div className="min-w-0 flex-1">
                        <div className="text-[13px] font-medium" dir="ltr">
                          {s.name}
                        </div>
                        {s.description && <p className="mt-0.5 line-clamp-2 text-[12px] text-muted">{s.description}</p>}
                        <p className="mt-0.5 truncate font-mono text-[11px] text-faint" dir="ltr">
                          {s.dir || "/"}
                        </p>
                      </div>
                      {installButton(s.name, key, () => void install(scan, [s], key))}
                    </Row>
                  );
                })}
              </div>
            )}
            {scan.tooLarge.length > 0 && (
              <p className="border-t border-border px-3.5 py-2 text-[12px] text-faint">
                {t("ext.tooLarge", { names: scan.tooLarge.join(", ") })}
              </p>
            )}
          </div>
        )}

        {!scan && hits && !searching && (
          <div className="mt-3 max-h-[360px] divide-y divide-border overflow-y-auto rounded-xl border border-border">
            {hits.length === 0 ? (
              <p className="px-3.5 py-4 text-center text-[13px] text-muted">{t("ext.noResults", { query: debounced })}</p>
            ) : (
              hits.map((h) => (
                <Row key={h.id}>
                  <Sparkles className="mt-0.5 size-4 shrink-0 text-accent" />
                  <div className="min-w-0 flex-1">
                    <div className="text-[13px] font-medium" dir="ltr">
                      {h.name}
                    </div>
                    <p className="mt-0.5 truncate text-[12px] text-muted">
                      <span dir="ltr">{h.source}</span> · {t("ext.installs", { n: compact(h.installs) })}
                    </p>
                  </div>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => void native.openUrl(`https://skills.sh/${h.id}`)}
                    aria-label={t("ext.openPage")}
                    title={t("ext.openPage")}
                  >
                    <ExternalLink className="size-3.5" />
                  </Button>
                  {h.installable && installButton(h.name, h.id, () => void installHit(h))}
                </Row>
              ))
            )}
          </div>
        )}
      </Block>

      <Block
        icon={<Sparkles />}
        title={t("ext.installedCount", { count: skills.length })}
        hint={t("ext.skillsHint")}
      >
        {skills.length === 0 ? (
          <Empty text={t("ext.noSkills")} />
        ) : (
          <>
            {skills.length > 8 && (
              <Input
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                placeholder={t("ext.filterInstalled")}
                aria-label={t("ext.filterInstalled")}
                className="mb-2"
              />
            )}
            <div className="divide-y divide-border rounded-xl border border-border">
              {visible.length === 0 && <p className="px-3.5 py-4 text-center text-[13px] text-muted">{t("ext.noMatch")}</p>}
              {visible.map((s) => (
                <Row key={s.id + s.path}>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 text-[13px] font-medium">
                      {s.name}
                      {s.autoinvoke && (
                        <span className="rounded bg-accent-soft px-1.5 text-[10px] font-medium text-accent uppercase">
                          {t("ext.auto")}
                        </span>
                      )}
                    </div>
                    {s.description && <p className="mt-0.5 line-clamp-2 text-[12px] text-muted">{s.description}</p>}
                    <p className="mt-1 truncate font-mono text-[11px] text-faint" dir="ltr" title={s.path}>
                      {s.path}
                    </p>
                  </div>
                  {removable[s.path] && (
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label={t("ext.remove")}
                      title={t("ext.remove")}
                      onClick={() => void remove(s.path, s.name)}
                    >
                      <Trash2 className="size-3.5" />
                    </Button>
                  )}
                  <Button size="sm" onClick={() => pickSkill(s.id)}>
                    {t("ext.useSkill")}
                  </Button>
                </Row>
              ))}
            </div>
            {!showAll && !f && shown.length > PAGE && (
              <Button size="sm" variant="ghost" className="mt-2" onClick={() => setShowAll(true)}>
                {t("ext.showAll", { count: shown.length })}
              </Button>
            )}
          </>
        )}
      </Block>
    </>
  );
}

function Suggestions({
  picks,
  stacks,
  projectName,
  general,
  showAll,
  onShowAll,
  renderInstall,
  compact,
}: {
  picks: (SkillHit & { tag: string })[];
  stacks: string[];
  projectName: string;
  general: typeof GENERAL_SKILLS;
  showAll: boolean;
  onShowAll: () => void;
  renderInstall: (hit: SkillHit) => React.ReactNode;
  compact: (n: number) => string;
}) {
  const t = useT();
  const visibleGeneral = showAll ? general : general.slice(0, 5);
  if (!picks.length && !general.length) return null;
  const header = (text: string) => (
    <div className="border-b border-border bg-subtle px-3.5 py-2 text-[12px] font-medium text-muted">{text}</div>
  );
  return (
    <div className="mt-4 space-y-3">
      {picks.length > 0 && (
        <div className="overflow-hidden rounded-xl border border-border">
          {header(t("ext.suggestProject", { name: projectName, stack: stacks.map((s) => STACKS[s].label).join(", ") }))}
          <div className="divide-y divide-border">
            {picks.map((h) => (
              <Row key={h.id}>
                <Sparkles className="mt-0.5 size-4 shrink-0 text-accent" />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2 text-[13px] font-medium">
                    <span dir="ltr">{h.name}</span>
                    <span className="rounded bg-accent-soft px-1.5 text-[10px] font-medium text-accent">{STACKS[h.tag].label}</span>
                  </div>
                  <p className="mt-0.5 truncate text-[12px] text-muted">
                    <span dir="ltr">{h.source}</span> · {t("ext.installs", { n: compact(h.installs) })}
                  </p>
                </div>
                {renderInstall(h)}
              </Row>
            ))}
          </div>
        </div>
      )}
      {general.length > 0 && (
        <div className="overflow-hidden rounded-xl border border-border">
          {header(t("ext.suggestGeneral"))}
          <div className="divide-y divide-border">
            {visibleGeneral.map((g) => {
              const source = g.id.split("/").slice(0, 2).join("/");
              return (
                <Row key={g.id}>
                  <Sparkles className="mt-0.5 size-4 shrink-0 text-accent" />
                  <div className="min-w-0 flex-1">
                    <div className="text-[13px] font-medium" dir="ltr">
                      {g.name}
                    </div>
                    <p className="mt-0.5 text-[12px] text-muted">{t(`ext.why.${g.why}`)}</p>
                    <p className="mt-0.5 truncate text-[11px] text-faint" dir="ltr">
                      {source}
                    </p>
                  </div>
                  {renderInstall({ id: g.id, name: g.name, source, installs: 0, installable: true })}
                </Row>
              );
            })}
          </div>
          {!showAll && general.length > visibleGeneral.length && (
            <button
              type="button"
              onClick={onShowAll}
              className="w-full border-t border-border px-3.5 py-2 text-[12px] font-medium text-accent hover:bg-subtle"
            >
              {t("ext.showAll", { count: general.length })}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

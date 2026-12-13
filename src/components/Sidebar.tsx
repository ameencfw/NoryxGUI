import { memo, useMemo, useRef, useState } from "react";
import {
  Archive,
  Code,
  Clock,
  DiscordIcon,
  ArchiveRestore,
  ChevronsUpDown,
  CircleHelp,
  Folder,
  Globe,
  FolderPlus,
  MoreHorizontal,
  PanelLeftClose,
  RotateCcw,
  Search,
  Settings,
  SquarePen,
  Star,
  StarOff,
  Tokens,
  Trash2,
  Download,
  X,
  type Icon,
} from "@/components/icons";
import { useT } from "@/i18n";
import { useChat } from "@/store/chat";
import { useConnection } from "@/store/connection";
import { useSettings, type Project } from "@/store/settings";
import { modKey, useUi } from "@/store/ui";
import { native } from "@/lib/native";
import { dateBucket, formatRelative } from "@/lib/format";
import type { SessionInfo } from "@/lib/opencode/types";
import { confirmDialog, toast } from "./feedback";
import { IconButton, MenuItem, Popover, Spinner, cx } from "./ui";
import { Logo } from "./Logo";
import { UpdateBanner } from "./UpdateBanner";
import { openExport } from "./chat/ExportDialog";
import { BRAND } from "@/config/brand";
import { comboLabels, shortcutFor } from "@/lib/shortcuts";
import { NewBadge } from "./NewBadge";

export async function addProjectFlow(t: (k: string) => string) {
  const picked = await native.pickFolder(t("projects.pickTitle"), useSettings.getState().defaultProjectDir || undefined);
  if (!picked) return null;
  try {
    const path = await native.validateDirectory(picked);
    const project = useSettings.getState().addProject(path);
    void useConnection.getState().refreshCatalog();
    return project;
  } catch (e) {
    toast(`${t("projects.invalid")}: ${String(e)}`, "error");
    return null;
  }
}

function ProjectSwitcher() {
  const t = useT();
  const projects = useSettings((s) => s.projects);
  const active = useSettings((s) => s.activeProject);
  const [open, setOpen] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const current = projects.find((p) => p.path === active);

  const sorted = useMemo(
    () => [...projects].sort((a, b) => Number(b.favorite) - Number(a.favorite) || b.lastOpened - a.lastOpened),
    [projects],
  );

  const select = (p: Project) => {
    useSettings.getState().addProject(p.path);
    useChat.getState().newConversation();
    void useConnection.getState().refreshCatalog();
    setOpen(false);
  };

  return (
    <>
      <button
        ref={btn}
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="menu"
        aria-expanded={open}
        className="flex w-full items-center gap-2.5 rounded-lg border border-border bg-elevated px-2.5 py-2 text-start hover:border-border-strong"
      >
        <Folder className="size-4 shrink-0 text-muted" />
        <div className="min-w-0 flex-1">
          <div className="truncate text-[13px] font-medium">{current?.name ?? t("projects.none")}</div>
          {current && (
            <div className="truncate text-[11px] text-faint" dir="ltr" title={current.path}>
              {current.path}
            </div>
          )}
        </div>
        <ChevronsUpDown className="size-3.5 shrink-0 text-faint" />
      </button>
      <Popover anchor={btn.current} open={open} onClose={() => setOpen(false)} placement="bottom-start" className="w-72">
        <div role="menu" className="max-h-80 overflow-y-auto">
          {sorted.length === 0 && <div className="px-3 py-2 text-[13px] text-muted">{t("projects.empty")}</div>}
          {sorted.map((p) => (
            <div key={p.path} className="group flex items-center gap-1 rounded-lg hover:bg-hover">
              <button
                type="button"
                role="menuitem"
                onClick={() => select(p)}
                className="flex min-w-0 flex-1 items-center gap-2 px-2.5 py-1.5 text-start"
              >
                <Folder className={cx("size-4 shrink-0", p.path === active ? "text-accent" : "text-faint")} />
                <span className="min-w-0">
                  <span className="block truncate text-[13px]">{p.name}</span>
                  <span className="block truncate text-[11px] text-faint" dir="ltr">
                    {p.path}
                  </span>
                </span>
              </button>
              <IconButton
                size="sm"
                label={p.favorite ? t("projects.unfavorite") : t("projects.favorite")}
                onClick={() => useSettings.getState().toggleFavoriteProject(p.path)}
                className={cx(!p.favorite && "opacity-0 group-hover:opacity-100 focus:opacity-100")}
              >
                <Star variant={p.favorite ? "Bold" : "Linear"} className={cx("size-3.5", p.favorite && "text-warning")} />
              </IconButton>
              <IconButton
                size="sm"
                label={t("projects.remove")}
                className="opacity-0 group-hover:opacity-100 focus:opacity-100"
                onClick={async () => {
                  const { ok } = await confirmDialog({
                    title: t("projects.removeTitle"),
                    body: t("projects.removeBody", { name: p.name }),
                    confirmLabel: t("projects.remove"),
                  });
                  if (ok) useSettings.getState().removeProject(p.path);
                }}
              >
                <X className="size-3.5" />
              </IconButton>
            </div>
          ))}
        </div>
        <div className="mt-1 border-t border-border pt-1">
          <MenuItem
            icon={<FolderPlus />}
            onClick={async () => {
              setOpen(false);
              const p = await addProjectFlow(t);
              if (p) useChat.getState().newConversation();
            }}
          >
            {t("projects.add")}
          </MenuItem>
        </div>
      </Popover>
    </>
  );
}

const SessionItem = memo(function SessionItem({
  session,
  active,
  busy,
  favorite,
  archived,
}: {
  session: SessionInfo;
  active: boolean;
  busy: boolean;
  favorite: boolean;
  archived: boolean;
}) {
  const t = useT();
  const [menu, setMenu] = useState(false);
  const btn = useRef<HTMLButtonElement>(null);
  const title = session.title || t("chat.untitled");

  return (
    <div
      className={cx(
        "group relative flex items-center rounded-lg",
        active ? "bg-hover text-fg" : "text-muted hover:bg-hover/70 hover:text-fg",
      )}
    >
      <button
        type="button"
        onClick={() => void useChat.getState().open(session.id)}
        aria-current={active ? "page" : undefined}
        className="flex min-w-0 flex-1 items-center gap-2 py-1.5 ps-2.5 pe-1 text-start"
      >
        {busy ? (
          <Spinner className="size-3.5 shrink-0 text-accent" />
        ) : favorite ? (
          <Star variant="Bold" className="size-3.5 shrink-0 text-warning" />
        ) : null}
        <span className="min-w-0 flex-1 truncate text-[13px]">{title}</span>
        <span className="shrink-0 text-[11px] text-faint group-hover:hidden">
          {formatRelative(session.time.updated)}
        </span>
      </button>
      <IconButton
        ref={btn}
        size="sm"
        label={t("chat.actions")}
        onClick={() => setMenu((m) => !m)}
        className={cx("me-0.5 hidden group-hover:inline-flex focus:inline-flex", menu && "inline-flex")}
      >
        <MoreHorizontal className="size-4" />
      </IconButton>
      <Popover anchor={btn.current} open={menu} onClose={() => setMenu(false)} placement="bottom-end" className="w-52">
        <div role="menu">
          <MenuItem
            icon={favorite ? <StarOff /> : <Star />}
            onClick={() => {
              setMenu(false);
              useSettings.getState().toggleFavoriteSession(session.id);
            }}
          >
            {favorite ? t("chat.unfavorite") : t("chat.favorite")}
          </MenuItem>
          <MenuItem
            icon={archived ? <ArchiveRestore /> : <Archive />}
            onClick={() => {
              setMenu(false);
              useChat
                .getState()
                .archive(session.id, !archived)
                .catch((e) => toast(String(e), "error"));
            }}
          >
            {archived ? t("chat.unarchive") : t("chat.archive")}
          </MenuItem>
          <MenuItem
            icon={<Download />}
            onClick={() => {
              setMenu(false);
              openExport(session.id);
            }}
          >
            {t("export.menu")}
          </MenuItem>
          <MenuItem
            icon={<Trash2 />}
            danger
            onClick={async () => {
              setMenu(false);
              const { ok } = await confirmDialog({
                title: t("chat.deleteTitle"),
                body: t("chat.deleteBody", { title }),
                confirmLabel: t("common.delete"),
                danger: true,
              });
              if (ok) useChat.getState().remove(session.id).catch((e) => toast(String(e), "error"));
            }}
          >
            {t("common.delete")}
          </MenuItem>
        </div>
      </Popover>
    </div>
  );
});

/** Opens the code editor in its own window. */
function OpenIdeButton() {
  const t = useT();
  const custom = useSettings((s) => s.shortcuts);
  const keys = comboLabels(shortcutFor("editor", custom)).join("+");
  return (
    <span className="relative">
      <IconButton
        size="sm"
        label={`${t("ide.open")} (${keys})`}
        onClick={() => void native.openIde().catch((e) => toast(String(e), "error"))}
      >
        <Code className="size-4" />
      </IconButton>
      <NewBadge id="ide" corner />
    </span>
  );
}

export function Sidebar() {
  const t = useT();
  const sessions = useChat((s) => s.sessions);
  const archived = useChat((s) => s.archived);
  const activeId = useChat((s) => s.activeId);
  const busy = useChat((s) => s.busy);
  const loading = useChat((s) => s.sessionsLoading);
  const sessionsError = useChat((s) => s.sessionsError);
  const favorites = useSettings((s) => s.favoriteSessions);
  const activeProject = useSettings((s) => s.activeProject);
  const view = useUi((s) => s.sidebarView);
  const [allProjects, setAllProjects] = useState(false);
  const stream = useConnection((s) => s.stream);
  const discordUrl = BRAND.discord;

  const list = useMemo(() => {
    let source = view === "archived" ? archived : sessions;
    if (view === "favorites") source = [...sessions, ...archived].filter((s) => favorites.includes(s.id));
    if (!allProjects && view !== "favorites") source = source.filter((s) => s.location.directory === activeProject);
    return [...source].sort((a, b) => b.time.updated - a.time.updated);
  }, [view, sessions, archived, favorites, allProjects, activeProject]);

  const groups = useMemo(() => {
    if (view !== "recent") return [{ key: "all", items: list }];
    const g: Record<string, SessionInfo[]> = { today: [], yesterday: [], week: [], older: [] };
    for (const s of list) g[dateBucket(s.time.updated)].push(s);
    return Object.entries(g)
      .filter(([, items]) => items.length)
      .map(([key, items]) => ({ key, items }));
  }, [list, view]);

  const tabs: { id: typeof view; label: string; icon: Icon }[] = [
    { id: "recent", label: t("sidebar.recent"), icon: Clock },
    { id: "favorites", label: t("sidebar.favorites"), icon: Star },
    { id: "archived", label: t("sidebar.archived"), icon: Archive },
  ];

  return (
    <aside className="app-sidebar flex h-full w-[272px] shrink-0 flex-col border-e border-border bg-panel" aria-label={t("sidebar.label")}>
      <div className="flex items-center gap-2 px-3 pt-3 pb-2">
        <Logo className="size-6" />
        <span className="flex-1 text-[14px] font-semibold tracking-tight">{BRAND.name}</span>
        <OpenIdeButton />
        <IconButton label={`${t("sidebar.hide")} (${modKey}+B)`} size="sm" onClick={() => useUi.getState().toggleSidebar()}>
          <PanelLeftClose className="size-4 rtl:-scale-x-100" />
        </IconButton>
      </div>

      <div className="space-y-1.5 px-3 pb-2">
        <button
          type="button"
          onClick={() => {
            useChat.getState().newConversation();
            requestAnimationFrame(() => document.getElementById("composer-input")?.focus());
          }}
          className="flex h-9 w-full items-center gap-2 rounded-lg bg-accent px-3 text-[13px] font-medium text-accent-fg hover:opacity-90"
        >
          <SquarePen className="size-4" />
          <span className="flex-1 text-start">{t("sidebar.newChat")}</span>
          <span className="text-[11px] opacity-70">{modKey}+N</span>
        </button>
        <button
          type="button"
          onClick={() => useUi.getState().setSearch(true)}
          className="flex h-8 w-full items-center gap-2 rounded-lg px-3 text-[13px] text-muted hover:bg-hover hover:text-fg"
        >
          <Search className="size-4" />
          <span className="flex-1 text-start">{t("sidebar.search")}</span>
          <span className="text-[11px] text-faint">{modKey}+K</span>
        </button>
      </div>

      <div className="px-3 pb-2">
        <div className="mb-1.5 flex items-center gap-1.5 px-1 text-[11px] font-medium tracking-wide text-faint uppercase">
          <Folder className="size-3" />
          {t("sidebar.project")}
        </div>
        <ProjectSwitcher />
      </div>

      <div className="flex items-center gap-1 px-3 pt-1 pb-1.5" role="tablist">
        {tabs.map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={view === tab.id}
            onClick={() => {
              useUi.getState().setSidebarView(tab.id);
              if (tab.id !== "recent") void useChat.getState().loadArchived();
            }}
            className={cx(
              "flex min-w-0 items-center gap-1 rounded-md px-1.5 py-1 text-[12px] font-medium",
              view === tab.id ? "bg-hover text-fg" : "text-faint hover:text-fg",
            )}
          >
            <tab.icon className="size-3.5 shrink-0" variant={view === tab.id ? "Bold" : "Linear"} />
            <span className="truncate">{tab.label}</span>
          </button>
        ))}
        <span className="flex-1" />
        {view !== "favorites" && (
          <IconButton
            size="sm"
            active={allProjects}
            aria-pressed={allProjects}
            onClick={() => setAllProjects((v) => !v)}
            label={allProjects ? t("sidebar.showingAll") : t("sidebar.showingProject")}
          >
            {allProjects ? <Globe className="size-3.5" /> : <Folder className="size-3.5" />}
          </IconButton>
        )}
      </div>

      <nav className="min-h-0 flex-1 overflow-y-auto px-2 pb-2" aria-label={t("sidebar.conversations")}>
        {loading && sessions.length === 0 && (
          <div className="flex justify-center py-6">
            <Spinner />
          </div>
        )}
        {sessionsError && (
          <div className="mx-1 rounded-lg bg-danger-soft px-3 py-2 text-[12px] text-danger">
            {t("sidebar.loadError")}
            <button type="button" className="ms-1 underline" onClick={() => void useChat.getState().loadSessions()}>
              <RotateCcw className="inline size-3" /> {t("common.retry")}
            </button>
          </div>
        )}
        {!loading && list.length === 0 && !sessionsError && (
          <div className="px-3 py-6 text-center text-[12px] text-faint">
            {view === "favorites"
              ? t("sidebar.noFavorites")
              : view === "archived"
                ? t("sidebar.noArchived")
                : t("sidebar.noConversations")}
          </div>
        )}
        {groups.map((g) => (
          <div key={g.key} className="mb-2">
            {g.key !== "all" && (
              <div className="px-2.5 pt-2 pb-1 text-[11px] font-medium text-faint">{t(`sidebar.group.${g.key}`)}</div>
            )}
            {g.items.map((s) => (
              <SessionItem
                key={s.id}
                session={s}
                active={s.id === activeId}
                busy={!!busy[s.id]}
                favorite={favorites.includes(s.id)}
                archived={!!s.time.archived || view === "archived"}
              />
            ))}
          </div>
        ))}
      </nav>

      <UpdateBanner />
      <div className="flex items-center gap-1 border-t border-border px-2 py-2">
        <button
          type="button"
          onClick={() => useUi.getState().openSettings("opencode")}
          className="flex min-w-0 flex-1 items-center gap-2 rounded-lg px-2 py-1.5 text-[12px] text-muted hover:bg-hover"
          title={t(`connection.stream.${stream}`)}
        >
          <span
            className={cx(
              "size-2 shrink-0 rounded-full",
              stream === "open" ? "bg-success" : stream === "closed" ? "bg-danger" : "bg-warning animate-pulse",
            )}
          />
          <span className="truncate">{t(`connection.stream.${stream}`)}</span>
        </button>
        {discordUrl && (
          <IconButton label={t("about.join")} onClick={() => void native.openUrl(discordUrl)}>
            <DiscordIcon className="size-4" />
          </IconButton>
        )}
        <IconButton label={t("usage.title")} onClick={() => useUi.getState().openSettings("usage")}>
          <Tokens className="size-4" />
        </IconButton>
        <IconButton label={t("sidebar.help")} onClick={() => useUi.getState().openSettings("shortcuts")}>
          <CircleHelp className="size-4" />
        </IconButton>
        <IconButton label={`${t("sidebar.settings")} (${modKey}+,)`} onClick={() => useUi.getState().openSettings()}>
          <Settings className="size-4" />
        </IconButton>
      </div>
    </aside>
  );
}

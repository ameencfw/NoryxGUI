import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { FolderPlus, MessageSquare, Search, Settings, SquarePen } from "@/components/icons";
import { useT } from "@/i18n";
import { useChat } from "@/store/chat";
import { useConnection } from "@/store/connection";
import { folderName } from "@/store/settings";
import { modKey, useUi } from "@/store/ui";
import { formatRelative } from "@/lib/format";
import type { SessionInfo } from "@/lib/opencode/types";
import { Spinner, cx } from "./ui";
import { searchMessages, type MessageHit } from "@/lib/chatSearch";
import { addProjectFlow } from "./Sidebar";

type Item =
  | { kind: "action"; id: string; label: string; icon: typeof Search; hint?: string; run: () => void }
  | { kind: "session"; id: string; session: SessionInfo }
  | { kind: "hit"; id: string; session: SessionInfo; snippet: string };

export default function SearchDialog() {
  const t = useT();
  const close = () => useUi.getState().setSearch(false);
  const sessions = useChat((s) => s.sessions);
  const archived = useChat((s) => s.archived);
  const client = useConnection((s) => s.client);
  const [query, setQuery] = useState("");
  const [remote, setRemote] = useState<SessionInfo[]>([]);
  const [index, setIndex] = useState(0);
  const [hits, setHits] = useState<MessageHit[]>([]);
  const [searching, setSearching] = useState(false);

  // Inside the messages of recent conversations (read once, then cached).
  useEffect(() => {
    const q = query.trim();
    setHits([]);
    if (q.length < 2 || !client) return;
    const signal = { cancelled: false };
    const id = setTimeout(() => {
      setSearching(true);
      const all = new Map<string, SessionInfo>();
      for (const s of [...useChat.getState().sessions, ...useChat.getState().archived]) all.set(s.id, s);
      searchMessages(client, [...all.values()], q, signal)
        .then((h) => !signal.cancelled && setHits(h))
        .catch(() => {})
        .finally(() => !signal.cancelled && setSearching(false));
    }, 350);
    return () => {
      signal.cancelled = true;
      clearTimeout(id);
      setSearching(false);
    };
  }, [query, client]);

  // Server-side search (titles across all sessions), debounced.
  useEffect(() => {
    const q = query.trim();
    if (!q || !client) {
      setRemote([]);
      return;
    }
    const id = setTimeout(() => {
      client
        .listSessions({ search: q, limit: 30 })
        .then((r) => setRemote(r.data))
        .catch(() => setRemote([]));
    }, 200);
    return () => clearTimeout(id);
  }, [query, client]);

  const items = useMemo<Item[]>(() => {
    const q = query.trim().toLowerCase();
    const actions: Item[] = [
      {
        kind: "action",
        id: "new",
        label: t("sidebar.newChat"),
        icon: SquarePen,
        hint: `${modKey}+N`,
        run: () => useChat.getState().newConversation(),
      },
      { kind: "action", id: "project", label: t("projects.add"), icon: FolderPlus, run: () => void addProjectFlow(t) },
      {
        kind: "action",
        id: "settings",
        label: t("sidebar.settings"),
        icon: Settings,
        hint: `${modKey}+,`,
        run: () => useUi.getState().openSettings(),
      },
    ];
    const matchedActions = actions.filter((a) => a.kind === "action" && (!q || a.label.toLowerCase().includes(q)));
    const all = new Map<string, SessionInfo>();
    for (const s of [...sessions, ...archived, ...remote]) all.set(s.id, s);
    const local = [...all.values()]
      .filter((s) => !q || (s.title ?? "").toLowerCase().includes(q) || s.location.directory.toLowerCase().includes(q))
      .sort((a, b) => b.time.updated - a.time.updated)
      .slice(0, 40)
      .map((s): Item => ({ kind: "session", id: s.id, session: s }));
    const inMessages = hits.map((h): Item => ({ kind: "hit", id: h.session.id, session: h.session, snippet: h.snippet }));
    return [...matchedActions, ...local, ...inMessages];
  }, [query, sessions, archived, remote, hits, t]);

  useEffect(() => setIndex(0), [query]);

  const run = (item: Item | undefined) => {
    if (!item) return;
    close();
    if (item.kind === "action") item.run();
    else {
      // A match inside the messages opens the conversation with Find on that text.
      if (item.kind === "hit") useUi.setState({ chatFind: query.trim() });
      void useChat.getState().open(item.id);
    }
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setIndex((i) => Math.min(items.length - 1, i + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setIndex((i) => Math.max(0, i - 1));
    } else if (e.key === "Enter") {
      e.preventDefault();
      run(items[index]);
    } else if (e.key === "Escape") {
      e.preventDefault();
      close();
    }
  };

  useEffect(() => {
    document.getElementById(`search-item-${index}`)?.scrollIntoView({ block: "nearest" });
  }, [index]);

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/30 px-4 pt-[12vh] anim-backdrop"
      onMouseDown={(e) => e.target === e.currentTarget && close()}
    >
      <div role="dialog" aria-modal="true" aria-label={t("search.title")} className="anim-dialog w-full max-w-xl overflow-hidden rounded-2xl border border-border bg-elevated shadow-2xl">
        <div className="flex items-center gap-3 border-b border-border px-4">
          <Search className="size-4 text-faint" />
          <input
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={onKeyDown}
            placeholder={t("search.placeholder")}
            aria-label={t("search.title")}
            role="combobox"
            aria-expanded="true"
            aria-controls="search-results"
            aria-activedescendant={`search-item-${index}`}
            className="h-12 flex-1 bg-transparent text-[14px] outline-none placeholder:text-faint"
          />
          <kbd className="text-[11px] text-faint">Esc</kbd>
        </div>
        <div id="search-results" role="listbox" className="max-h-[50vh] overflow-y-auto p-1.5">
          {items.length === 0 && !searching && <div className="px-3 py-6 text-center text-[13px] text-faint">{t("search.noResults")}</div>}
          {items.map((item, i) => {
            const Icon = item.kind === "action" ? item.icon : item.kind === "hit" ? Search : MessageSquare;
            const firstHit = item.kind === "hit" && items[i - 1]?.kind !== "hit";
            return (
              <div key={item.kind + item.id}>
              {firstHit && <div className="px-3 pt-2 pb-1 text-[11px] font-medium text-faint">{t("search.inMessages")}</div>}
              <button
                id={`search-item-${i}`}
                type="button"
                role="option"
                aria-selected={i === index}
                onMouseMove={() => setIndex(i)}
                onClick={() => run(item)}
                className={cx("flex w-full items-center gap-3 rounded-lg px-3 py-2 text-start text-[13px]", i === index && "bg-hover")}
              >
                <Icon className="size-4 shrink-0 text-muted" />
                {item.kind === "action" ? (
                  <>
                    <span className="flex-1">{item.label}</span>
                    {item.hint && <span className="text-[11px] text-faint">{item.hint}</span>}
                  </>
                ) : item.kind === "hit" ? (
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">{item.session.title || t("chat.untitled")}</span>
                    <span className="block truncate text-[11.5px] text-muted">{item.snippet}</span>
                  </span>
                ) : (
                  <>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate">{item.session.title || t("chat.untitled")}</span>
                      <span className="block truncate text-[11px] text-faint">{folderName(item.session.location.directory)}</span>
                    </span>
                    <span className="shrink-0 text-[11px] text-faint">{formatRelative(item.session.time.updated)}</span>
                  </>
                )}
              </button>
              </div>
            );
          })}
          {searching && (
            <div className="flex items-center gap-2 px-3 py-2 text-[12px] text-faint">
              <Spinner className="size-3" />
              {t("search.searchingMessages")}
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { create } from "zustand";
import {
  Archive,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Clock,
  Pulse,
  RefreshCw,
  AtSign,
  CloudIcon,
  Columns,
  ListChecks,
  MessageSquare,
  RotateCcw,
  Search,
  Share,
  Brush,
  Cost,
  ImagePlus,
  Code,
  Download,
  ExternalLink,
  FilePen,
  Gauge,
  GitBranch,
  Keyboard,
  Languages,
  Layers,
  Magic,
  Server,
  ShieldCheck,
  Sparkles,
  Terminal,
  WifiOff,
  X,
  type Icon,
} from "@/components/icons";
import {
  LANGUAGES,
  dictionaries,
  isLanguage,
  langMeta,
  loadLanguage,
  translate,
  useLanguage,
  type Language,
  type TFunction,
} from "@/i18n";
import { BRAND } from "@/config/brand";
import { native } from "@/lib/native";
import { comboLabels, shortcutFor } from "@/lib/shortcuts";
import { useSettings } from "@/store/settings";
import { currentSince } from "@/lib/newFeatures";
import { useUi } from "@/store/ui";
import {
  RELEASE_NOTES,
  notesKey,
  notesVersion,
  shouldShowNotes,
  type NoteIcon,
  type ReleaseItem,
} from "@/lib/releaseNotes";
import { Button, IconButton, Select, cx } from "./ui";
import { Logo } from "./Logo";
import { FeaturePreview, NotesT } from "./whatsnew/Previews";
import { LanguageBadge } from "./LanguageBadge";
import { toast } from "./feedback";

const ICONS: Record<NoteIcon, Icon> = {
  offline: WifiOff,
  shield: ShieldCheck,
  puzzle: Sparkles,
  export: Download,
  brush: Brush,
  language: Languages,
  gauge: Gauge,
  code: Code,
  diff: FilePen,
  git: GitBranch,
  terminal: Terminal,
  server: Server,
  wand: Magic,
  command: Keyboard,
  layers: Layers,
  link: ExternalLink,
  image: ImagePlus,
  coin: Cost,
  cloud: CloudIcon,
  restore: RotateCcw,
  at: AtSign,
  prompt: MessageSquare,
  columns: Columns,
  replace: Search,
  tasks: ListChecks,
  share: Share,
  push: ArrowUp,
  history: Clock,
  drive: Archive,
  sync: RefreshCw,
  chart: Pulse,
};

const VERSIONS = Object.keys(RELEASE_NOTES);
/** The notes this version shows ("0.5.0" for 0.5.1). */
const NOTES_FOR = notesVersion(BRAND.version) ?? BRAND.version;

const useWhatsNew = create<{ open: boolean }>(() => ({ open: false }));

/** Opens the notes for the running version (Settings → About). */
export function openWhatsNew() {
  // The tour covers the whole window; Settings would only sit hidden behind it.
  useUi.setState({ settingsTab: null });
  useWhatsNew.setState({ open: true });
}

/**
 * Opens "What's new" by itself once a day for 7 days after an update (see shouldShowNotes),
 * and whenever it's opened from About.
 */
export function WhatsNewHost({ ready }: { ready: boolean }) {
  const open = useWhatsNew((s) => s.open);
  const loaded = useSettings((s) => s.loaded);
  const onboarded = useSettings((s) => s.onboarded);
  const version = BRAND.version;

  useEffect(() => {
    // Opens by itself only once the app is fully up (not over the loading screen).
    if (!loaded || !ready) return;
    const s = useSettings.getState();
    const now = Date.now();
    const show = shouldShowNotes({
      version,
      onboarded,
      auto: s.notesAuto,
      hidden: s.notesHidden,
      since: currentSince().at,
      lastShown: s.notesLastShown,
      now,
    });
    if (!show) return;
    s.set({ notesLastShown: now });
    useWhatsNew.setState({ open: true });
  }, [loaded, ready, onboarded, version]);

  if (!open || !notesVersion(version)) return null;
  return <Tour />;
}

function close() {
  useWhatsNew.setState({ open: false });
  const version = BRAND.version;
  if (useSettings.getState().lastSeenVersion !== version)
    useSettings.getState().set({ lastSeenVersion: version });
}

/** "Don't show this again": stops it opening by itself until the next update. */
function DontShowAgain({ t }: { t: TFunction }) {
  const hidden = useSettings((s) => s.notesHidden === NOTES_FOR);
  return (
    <label className="flex cursor-pointer items-center gap-2 text-[12.5px] text-muted select-none hover:text-fg">
      <input
        type="checkbox"
        className="size-3.5 accent-[var(--accent)]"
        checked={hidden}
        onChange={(e) =>
          useSettings
            .getState()
            .set({ notesHidden: e.target.checked ? NOTES_FOR : "" })
        }
      />
      {t("whatsNew.dontShow")}
    </label>
  );
}

/** Keys for an item, with "editor" turned into the user's Open IDE shortcut. */
function useKeys(item: ReleaseItem): string[][] {
  const custom = useSettings((s) => s.shortcuts);
  return (item.keys ?? []).map((combo) =>
    combo[0] === "editor" ? comboLabels(shortcutFor("editor", custom)) : combo,
  );
}

/**
 * A full-window tour of a release: the list of changes on the left, and the selected one
 * on the right with a drawing of it and a button that takes you there.
 */
const NOTES_LANG = "noryx.notesLang";

/**
 * The language the notes are read in. Starts as the app's language; picking another one
 * in the tour is remembered on this computer and doesn't change the app.
 */
function useNotesLanguage(): [Language, (l: Language) => void] {
  const appLang = useLanguage((s) => s.lang);
  const [lang, setLang] = useState<Language>(() => {
    try {
      const saved = localStorage.getItem(NOTES_LANG);
      if (isLanguage(saved)) return saved;
    } catch {
      /* storage unavailable */
    }
    return appLang;
  });
  // The last language whose strings are loaded (the app's own always is).
  const [ready, setReady] = useState<Language>(() =>
    dictionaries[lang] ? lang : appLang,
  );
  useEffect(() => {
    let live = true;
    void loadLanguage(lang).then(() => live && setReady(lang));
    return () => {
      live = false;
    };
  }, [lang]);
  const choose = (l: Language) => {
    setLang(l);
    try {
      if (l === appLang) localStorage.removeItem(NOTES_LANG);
      else localStorage.setItem(NOTES_LANG, l);
    } catch {
      /* storage unavailable: the choice lasts until the tour closes */
    }
  };
  // Until the strings have loaded, keep showing the last language that had them.
  return [ready === lang ? lang : ready, choose];
}

function Tour() {
  const [lang, setLang] = useNotesLanguage();
  const t = useCallback<TFunction>((k, v) => translate(lang, k, v), [lang]);
  const dir = langMeta(lang).dir;
  const titleId = useId();
  // A fix release (0.5.1) opens on the notes of the release it fixes (0.5.0).
  const [version, setVersion] = useState(() => notesVersion(BRAND.version) ?? VERSIONS[0]);
  const [index, setIndex] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const release = RELEASE_NOTES[version];
  const items = release.items;
  const item = items[Math.min(index, items.length - 1)];
  const key = notesKey(version);
  const keys = useKeys(item);
  const ItemIcon = ICONS[item.icon];
  const last = index >= items.length - 1;

  // Which way the last move went, so the next change slides in from that side.
  const [moveDir, setMoveDir] = useState<"next" | "back">("next");
  const go = (i: number) => {
    setMoveDir(i < index ? "back" : "next");
    setIndex(Math.max(0, Math.min(items.length - 1, i)));
  };

  // Keyboard: arrows move through the list, Esc closes, Tab stays inside.
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    root.current?.querySelector<HTMLElement>("[data-autofocus]")?.focus();
    const onKey = (e: KeyboardEvent) => {
      // A menu (the language list) is open: its keys are its own.
      if (root.current?.querySelector('[aria-expanded="true"]')) return;
      const typing =
        e.target instanceof Element &&
        !!e.target.closest("input, textarea, [contenteditable]");
      if (e.key === "Escape") {
        e.stopPropagation();
        close();
      } else if (
        !typing &&
        (e.key === "ArrowDown" || e.key === "ArrowRight" || e.key === "j")
      ) {
        e.preventDefault();
        setMoveDir("next");
        setIndex((i) =>
          Math.min(i + 1, RELEASE_NOTES[version].items.length - 1),
        );
      } else if (
        !typing &&
        (e.key === "ArrowUp" || e.key === "ArrowLeft" || e.key === "k")
      ) {
        e.preventDefault();
        setMoveDir("back");
        setIndex((i) => Math.max(i - 1, 0));
      } else if (e.key === "Tab" && root.current) {
        const all = Array.from(
          root.current.querySelectorAll<HTMLElement>(
            "button:not([disabled]), [href], input",
          ),
        );
        if (!all.length) return;
        const first = all[0];
        const end = all[all.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          end.focus();
        } else if (!e.shiftKey && document.activeElement === end) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener("keydown", onKey, true);
    return () => {
      document.removeEventListener("keydown", onKey, true);
      previous?.focus?.();
    };
  }, [version]);

  // Keep the selected row in view in the list.
  useEffect(() => {
    root.current
      ?.querySelector(`[data-index="${index}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [index, version]);

  const tryIt = () => {
    close();
    if (item.ide) {
      void native.openIde().catch((e) => toast(String(e), "error"));
    } else if (item.tab) {
      useUi.getState().openSettings(item.tab);
    }
  };

  const num = (i: number) => String(i + 1).padStart(2, "0");

  return createPortal(
    <div
      ref={root}
      role="dialog"
      aria-modal="true"
      aria-labelledby={titleId}
      dir={dir}
      lang={lang}
      className="wn-root fixed inset-0 z-50 flex flex-col bg-bg text-fg"
    >
      {/* Top bar */}
      <header className="flex h-14 shrink-0 items-center gap-3 border-b border-border px-5">
        <Logo className="size-6" />
        <span id={titleId} className="text-[14px] font-semibold tracking-tight">
          {t("whatsNew.menu")}
        </span>
        <div
          role="tablist"
          aria-label={t("whatsNew.releases")}
          className="ms-3 flex items-center gap-1 rounded-lg bg-subtle p-0.5"
        >
          {VERSIONS.map((v) => (
            <button
              key={v}
              type="button"
              role="tab"
              aria-selected={v === version}
              onClick={() => {
                setVersion(v);
                setIndex(0);
              }}
              className={cx(
                "flex h-7 items-center gap-1.5 rounded-md px-2.5 font-mono text-[12px] tabular-nums transition-colors",
                v === version
                  ? "bg-panel text-fg shadow-sm"
                  : "text-muted hover:text-fg",
              )}
            >
              {v}
              {RELEASE_NOTES[v].lts && (
                <span className="font-sans text-[10px] font-semibold text-success">
                  LTS
                </span>
              )}
            </button>
          ))}
        </div>
        <span className="flex-1" />
        <Select
          value={lang}
          onChange={setLang}
          label={t("whatsNew.language")}
          className="h-8 min-w-0 text-[13px]"
          options={LANGUAGES.map((l) => ({
            value: l.code,
            label: l.name,
            icon: <LanguageBadge code={l.code} />,
          }))}
        />
        <DontShowAgain t={t} />
        <Button
          variant="ghost"
          size="sm"
          onClick={() => void native.openUrl(`${BRAND.repository}/releases`)}
        >
          <ExternalLink className="size-3.5" />
          {t("whatsNew.changelog")}
        </Button>
        <IconButton label={`${t("common.close")} (Esc)`} onClick={close}>
          <X className="size-4" />
        </IconButton>
      </header>

      <NotesT.Provider value={t}>
        <div className="flex min-h-0 flex-1">
          {/* The list */}
          <nav
            className="hidden w-72 shrink-0 flex-col border-e border-border md:flex lg:w-80"
            aria-label={t("whatsNew.title", { version })}
          >
            <div className="px-5 pt-6 pb-4">
              <div
                key={version}
                className="font-mono text-[34px] leading-none font-semibold tracking-tight tabular-nums"
                aria-label={version}
              >
                {[...version].map((ch, i) => (
                  <span
                    key={i}
                    className="ld-letter"
                    style={{ animationDelay: `${i * 45}ms` }}
                    aria-hidden
                  >
                    {ch}
                  </span>
                ))}
              </div>
              <div className="mt-2 text-[12.5px] text-muted">
                {release.lts
                  ? t("whatsNew.ltsHint")
                  : t("whatsNew.count", { count: items.length })}
              </div>
            </div>
            <ol className="min-h-0 flex-1 overflow-y-auto px-2 pb-4">
              {items.map((it, i) => {
                const Ico = ICONS[it.icon];
                const selected = i === index;
                return (
                  <li
                    key={`${version}/${it.id}`}
                    className="wn-nav-in"
                    style={{ animationDelay: `${120 + i * 35}ms` }}
                  >
                    <button
                      type="button"
                      data-index={i}
                      aria-current={selected ? "step" : undefined}
                      onClick={() => go(i)}
                      className={cx(
                        "wn-item group relative flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-start transition-colors",
                        selected
                          ? "bg-hover text-fg"
                          : "text-muted hover:bg-hover/60 hover:text-fg",
                      )}
                    >
                      <span
                        className={cx(
                          "font-mono text-[11px] tabular-nums",
                          selected ? "text-accent" : "text-faint",
                        )}
                      >
                        {num(i)}
                      </span>
                      <span className="min-w-0 flex-1 truncate text-[13px] font-medium">
                        {t(`${key}.${it.id}.title`)}
                      </span>
                      <Ico
                        className={cx(
                          "size-4 shrink-0",
                          selected
                            ? "text-accent"
                            : "text-faint group-hover:text-muted",
                        )}
                      />
                    </button>
                  </li>
                );
              })}
            </ol>
          </nav>

          {/* The selected change */}
          <main className="min-w-0 flex-1 overflow-y-auto">
            <div
              key={`${version}/${item.id}`}
              data-dir={moveDir}
              className="wn-stage mx-auto flex max-w-4xl flex-col px-6 py-8 lg:px-12"
            >
              <div className="wn-preview-in h-[min(46vh,380px)] min-h-56">
                <FeaturePreview kind={item.preview} icon={<ItemIcon />} />
              </div>

              <div
                className="wn-rise mt-8 flex items-center gap-3 text-[12px] text-faint"
                style={{ animationDelay: "120ms" }}
              >
                <span className="font-mono tabular-nums">
                  <span className="text-accent">{num(index)}</span> /{" "}
                  {String(items.length).padStart(2, "0")}
                </span>
                {/* Progress through the release */}
                <span className="flex flex-1 gap-1" aria-hidden>
                  {items.map((it, i) => (
                    <span
                      key={it.id}
                      className={cx(
                        "h-0.5 flex-1 rounded-full transition-colors",
                        i <= index ? "bg-accent" : "bg-border",
                      )}
                    />
                  ))}
                </span>
              </div>

              <div
                className="wn-rise mt-5 flex flex-wrap items-start gap-x-4 gap-y-2"
                style={{ animationDelay: "170ms" }}
              >
                <h2 className="text-[26px] leading-tight font-semibold tracking-tight text-balance">
                  {t(`${key}.${item.id}.title`)}
                </h2>
                {keys.length > 0 && (
                  <div
                    className="mt-1.5 flex flex-wrap items-center gap-2"
                    dir="ltr"
                  >
                    {keys.map((combo) => (
                      <span
                        key={combo.join("+")}
                        className="flex items-center gap-0.5"
                      >
                        {combo.map((k) => (
                          <kbd key={k} className="wn-key">
                            {k}
                          </kbd>
                        ))}
                      </span>
                    ))}
                  </div>
                )}
              </div>
              <p
                className="wn-rise mt-3 max-w-2xl text-[14.5px] leading-relaxed text-muted text-pretty"
                style={{ animationDelay: "230ms" }}
              >
                {t(`${key}.${item.id}.body`)}
              </p>

              <div
                className="wn-rise mt-7 flex flex-wrap items-center gap-2"
                style={{ animationDelay: "290ms" }}
              >
                {(item.ide || item.tab) && (
                  <Button variant="primary" onClick={tryIt}>
                    {t("whatsNew.tryIt")}
                  </Button>
                )}
                <span className="flex-1" />
                <Button
                  variant="ghost"
                  disabled={index === 0}
                  onClick={() => go(index - 1)}
                  aria-label={t("whatsNew.previous")}
                >
                  <ArrowLeft className="size-4 rtl:-scale-x-100" />
                </Button>
                {last ? (
                  <Button variant="secondary" onClick={close} data-autofocus>
                    {t("whatsNew.done")}
                  </Button>
                ) : (
                  <Button
                    variant="secondary"
                    onClick={() => go(index + 1)}
                    data-autofocus
                  >
                    {t("whatsNew.next")}
                    <ArrowRight className="size-4 rtl:-scale-x-100" />
                  </Button>
                )}
              </div>
            </div>
          </main>
        </div>
      </NotesT.Provider>
    </div>,
    document.body,
  );
}

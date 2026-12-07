import { lazy, Suspense, useEffect, useRef } from "react";
import { useSettings } from "@/store/settings";
import { useConnection } from "@/store/connection";
import { useChat } from "@/store/chat";
import { useUi } from "@/store/ui";
import { Sidebar } from "@/components/Sidebar";
import { ChatView } from "@/components/chat/ChatView";
import { SetupScreen } from "@/components/setup/SetupScreen";
import { ConfirmHost, Toaster } from "@/components/feedback";
import { LoadingScreen } from "@/components/LoadingScreen";
import { cx } from "@/components/ui";
import { useT } from "@/i18n";
import { native } from "@/lib/native";
import { startDiscordPresence } from "@/store/discord";

const SettingsDialog = lazy(() => import("@/components/settings/SettingsDialog"));
const SearchDialog = lazy(() => import("@/components/SearchDialog"));

/** "Open with NoryxGUI": make the folder the active project and start a new conversation. */
function openFolder(path: string) {
  useSettings.getState().addProject(path);
  useUi.setState({ settingsTab: null, searchOpen: false });
  useChat.getState().newConversation();
  if (useConnection.getState().phase === "ready") void useConnection.getState().refreshCatalog();
}

function useGlobalShortcuts() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (!mod || e.altKey) return;
      const key = e.key.toLowerCase();
      const ready = useConnection.getState().phase === "ready" && useSettings.getState().onboarded;
      if (key === "n" && !e.shiftKey && ready) {
        e.preventDefault();
        useChat.getState().newConversation();
        useUi.setState({ searchOpen: false, settingsTab: null });
        requestAnimationFrame(() => document.getElementById("composer-input")?.focus());
      } else if (key === "k" && ready) {
        e.preventDefault();
        useUi.getState().setSearch(!useUi.getState().searchOpen);
      } else if (key === "," && useSettings.getState().onboarded) {
        e.preventDefault();
        const ui = useUi.getState();
        if (ui.settingsTab) ui.closeSettings();
        else ui.openSettings();
      } else if (key === "b" && ready) {
        e.preventDefault();
        useUi.getState().toggleSidebar();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}

function useAppearance() {
  const fontSize = useSettings((s) => s.fontSize);
  const reduceMotion = useSettings((s) => s.reduceMotion);
  const wrapCode = useSettings((s) => s.wrapCode);
  const theme = useSettings((s) => s.theme);
  useEffect(() => {
    const el = document.documentElement;
    el.classList.remove("font-sm", "font-md", "font-lg");
    el.classList.add(`font-${fontSize}`);
    el.classList.toggle("motion-off", reduceMotion === "on");
    el.classList.toggle("motion-on", reduceMotion === "off");
    el.classList.toggle("wrap-code", wrapCode);
  }, [fontSize, reduceMotion, wrapCode]);
  // Follow OS theme changes while in "system" mode.
  useEffect(() => {
    if (theme !== "system") return;
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const fn = () => document.documentElement.classList.toggle("dark", mq.matches);
    mq.addEventListener("change", fn);
    return () => mq.removeEventListener("change", fn);
  }, [theme]);
}

function MainLayout() {
  const sidebarOpen = useUi((s) => s.sidebarOpen);
  const phase = useConnection((s) => s.phase);
  const restored = useRef(false);

  useEffect(() => {
    if (phase !== "ready") return;
    const chat = useChat.getState();
    void chat.loadSessions().then(() => {
      if (restored.current) return;
      restored.current = true;
      const { restoreLastSession, lastSessionId } = useSettings.getState();
      if (restoreLastSession && lastSessionId && useChat.getState().sessions.some((s) => s.id === lastSessionId)) {
        void useChat.getState().open(lastSessionId);
      }
    });
  }, [phase]);

  return (
    <div className="flex h-full">
      {/* The sidebar slides closed instead of disappearing, and keeps its state. */}
      <div
        className={cx(
          "shrink-0 overflow-hidden transition-[width,opacity] duration-300 ease-[cubic-bezier(0.2,0.8,0.2,1)]",
          sidebarOpen ? "w-[272px] opacity-100" : "w-0 opacity-0",
        )}
        inert={!sidebarOpen}
        aria-hidden={!sidebarOpen}
      >
        <Sidebar />
      </div>
      <main className="flex min-w-0 flex-1 flex-col bg-bg">
        <ChatView />
      </main>
    </div>
  );
}

export default function App() {
  const loaded = useSettings((s) => s.loaded);
  const onboarded = useSettings((s) => s.onboarded);
  const phase = useConnection((s) => s.phase);
  const installation = useConnection((s) => s.installation);
  const t = useT();
  const settingsOpen = useUi((s) => s.settingsTab !== null);
  const searchOpen = useUi((s) => s.searchOpen);

  useGlobalShortcuts();
  useAppearance();
  useEffect(() => startDiscordPresence(), []);

  useEffect(() => {
    void useSettings
      .getState()
      .load()
      .then(async () => {
        const launchPath = await native.takeLaunchPath().catch(() => null);
        if (launchPath) openFolder(launchPath);
        await useConnection.getState().boot();
      });
    let off: (() => void) | undefined;
    void native.onOpenPath(openFolder).then((u) => (off = u));
    return () => off?.();
  }, []);

  let content;
  if (!loaded || phase === "booting") {
    content = <LoadingScreen status={t("loading.detecting")} />;
  } else if (phase === "starting") {
    content = (
      <LoadingScreen
        status={t("opencode.starting")}
        detail={installation ? t("loading.version", { version: installation.version }) : undefined}
      />
    );
  } else if (!onboarded || phase !== "ready") {
    content = <SetupScreen />;
  } else {
    content = <MainLayout />;
  }

  return (
    <>
      {content}
      <Suspense fallback={null}>
        {settingsOpen && <SettingsDialog />}
        {searchOpen && <SearchDialog />}
      </Suspense>
      <ConfirmHost />
      <Toaster />
    </>
  );
}

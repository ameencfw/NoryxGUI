import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { refreshAccount, useAccount, whenSignedOut } from "@/lib/cloud";
import { formatDateTime } from "@/lib/format";
import { startSettingsSync } from "@/lib/settingsSync";
import { startAutoBackup } from "@/lib/autoBackup";
import { startUsageStats } from "@/lib/usageStats";
import { useSettings } from "@/store/settings";
import { useConnection } from "@/store/connection";
import { useChat } from "@/store/chat";
import { useUi } from "@/store/ui";
import { Sidebar } from "@/components/Sidebar";
import { ChatView } from "@/components/chat/ChatView";
import { SetupScreen } from "@/components/setup/SetupScreen";
import { ConfirmHost, Toaster, confirmDialog, toast } from "@/components/feedback";
import { ExportHost } from "@/components/chat/ExportDialog";
import { WhatsNewHost } from "@/components/WhatsNew";
import { AppBackground, useCustomFonts } from "@/components/AppBackground";
import { UpdateRequired, useUpdateRequired } from "@/components/UpdateBanner";
import { cycleVariant } from "@/components/chat/Pickers";
import { variantLabel } from "@/components/VariantIcon";
import { startClaudeWatch } from "@/store/claude";
import { startBudgetWatch } from "@/store/budget";
import { useLiteClass } from "@/lib/lite";
import { useLightAgentSync } from "@/lib/lightAgent";
import { LoadingScreen } from "@/components/LoadingScreen";
import { useIdeBridge } from "@/lib/ideBridge";
import { cx } from "@/components/ui";
import { t, t as translateNow, useT } from "@/i18n";
import { native } from "@/lib/native";
import { startDiscordPresence } from "@/store/discord";
import { checkForUpdates, useUpdater } from "@/store/updater";
import { matchesCombo, shortcutFor, type ShortcutAction } from "@/lib/shortcuts";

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
      // The shortcut recorder in Settings handles its own keys, and nothing works behind the update screen.
      if (useUi.getState().recordingShortcut || useUpdater.getState().blocking) return;
      const custom = useSettings.getState().shortcuts;
      const is = (action: ShortcutAction) => matchesCombo(e, shortcutFor(action, custom));
      const ready = useConnection.getState().phase === "ready" && useSettings.getState().onboarded;
      if (is("newChat") && ready) {
        e.preventDefault();
        useChat.getState().newConversation();
        useUi.setState({ searchOpen: false, settingsTab: null });
        requestAnimationFrame(() => document.getElementById("composer-input")?.focus());
      } else if (is("search") && ready) {
        e.preventDefault();
        useUi.getState().setSearch(!useUi.getState().searchOpen);
      } else if (is("settings") && useSettings.getState().onboarded) {
        e.preventDefault();
        const ui = useUi.getState();
        if (ui.settingsTab) ui.closeSettings();
        else ui.openSettings();
      } else if (is("sidebar") && ready) {
        e.preventDefault();
        useUi.getState().toggleSidebar();
      } else if (is("variant") && ready) {
        e.preventDefault();
        cycleVariant()
          .then((v) => {
            if (v === null) toast(t("composer.noVariants"));
            else toast(t("composer.variantSet", { variant: v ? variantLabel(v) : t("composer.variantDefault") }));
          })
          .catch((err) => toast(String(err), "error"));
      } else if (is("editor") && ready) {
        e.preventDefault();
        void native.openIde().catch((err) => toast(String(err), "error"));
      } else if (is("usage") && ready) {
        e.preventDefault();
        const ui = useUi.getState();
        if (ui.settingsTab === "usage") ui.closeSettings();
        else ui.openSettings("usage");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}

export function useAppearance() {
  const fontSize = useSettings((s) => s.fontSize);
  const reduceMotion = useSettings((s) => s.reduceMotion);
  const wrapCode = useSettings((s) => s.wrapCode);
  const theme = useSettings((s) => s.theme);
  const accent = useSettings((s) => s.accent);
  const palette = useSettings((s) => s.palette);
  // Both windows: colors follow the settings (the IDE gets them from the main window).
  useEffect(() => {
    document.documentElement.dataset.accent = accent;
    document.documentElement.dataset.palette = palette;
  }, [accent, palette]);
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
  useIdeBridge();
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
      <main className="app-surface flex min-w-0 flex-1 flex-col bg-bg">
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
  const catalogReady = useConnection((s) => s.catalogReady);
  const t = useT();
  const settingsOpen = useUi((s) => s.settingsTab !== null);
  const searchOpen = useUi((s) => s.searchOpen);

  useGlobalShortcuts();
  useAppearance();
  useCustomFonts();
  useLightAgentSync();
  useEffect(() => startDiscordPresence(), []);
  useEffect(() => startClaudeWatch(), []);
  useEffect(() => startBudgetWatch(), []);
  // Google Drive belongs to this computer, not the NoryxGUI account, so no sign-in is needed.
  useEffect(() => startAutoBackup(), []);
  useEffect(() => {
    // A session that ends by itself (signed out elsewhere, expired) asks to sign in again.
    whenSignedOut(() => {
      void confirmDialog({ title: translateNow("account.signedOutTitle"), body: translateNow("account.signedOutBody"), confirmLabel: translateNow("account.signInAgain") }).then(
        ({ ok }) => ok && useUi.getState().openSettings("account"),
      );
    });
    void refreshAccount().then(() => {
      startUsageStats();
      startSettingsSync();
      // The Essential role ended: the cloud backup is deleted soon. Say so once per launch.
      const at = useAccount.getState().backupDeleteAt;
      if (at) {
        void confirmDialog({
          title: translateNow("backup.deleteWarnTitle"),
          body: translateNow("backup.deleteWarning", { date: formatDateTime(Date.parse(at)) }),
          confirmLabel: translateNow("backup.openAccount"),
        }).then(({ ok }) => ok && useUi.getState().openSettings("account"));
      }
    });
  }, []);
  useLiteClass();
  const updateRequired = useUpdateRequired();

  // Updates are required: the launch check blocks the app if a newer version exists.
  // Later checks (every 6 hours) show the sidebar card instead of interrupting work.
  useEffect(() => {
    void checkForUpdates({ silent: true, blocking: true });
    const id = setInterval(() => void checkForUpdates({ silent: true }), 6 * 3600_000);
    return () => clearInterval(id);
  }, []);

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
  let loading = false;
  if (updateRequired) {
    content = <UpdateRequired />;
  } else if (!loaded) {
    loading = true;
    content = <LoadingScreen stage="settings" />;
  } else if (phase === "booting") {
    loading = true;
    content = <LoadingScreen stage="detect" />;
  } else if (phase === "starting" || (phase === "ready" && onboarded && !catalogReady)) {
    loading = true;
    content = (
      <LoadingScreen
        stage={phase === "starting" ? "start" : "connect"}
        detail={installation ? t("loading.version", { version: installation.version }) : undefined}
      />
    );
  } else if (!onboarded || phase !== "ready") {
    content = <SetupScreen />;
  } else {
    content = <MainLayout />;
  }
  // When loading ends, the finished loading screen fades out over the app as it fades in.
  const leaving = useLeaving(loading, 380);
  if (!loading) content = <div className={cx("h-full", leaving && "app-enter")}>{content}</div>;

  return (
    <>
      <AppBackground />
      {content}
      {leaving && (
        <div className="loading-exit fixed inset-0 z-40">
          <LoadingScreen stage="connect" done />
        </div>
      )}
      {!updateRequired && (
        <Suspense fallback={null}>
          {settingsOpen && <SettingsDialog />}
          {searchOpen && <SearchDialog />}
        </Suspense>
      )}
      <ConfirmHost />
      <ExportHost />
      {/* Always mounted, so a model list refresh doesn't restart an open tour at its first page. */}
      {!updateRequired && <WhatsNewHost ready={phase === "ready" && onboarded && catalogReady} />}
      <Toaster />
    </>
  );
}

/** True for `ms` after `active` turns false, so something can fade out instead of vanishing. */
function useLeaving(active: boolean, ms: number): boolean {
  const [leaving, setLeaving] = useState(false);
  const was = useRef(active);
  useEffect(() => {
    if (was.current && !active) {
      setLeaving(true);
      const id = setTimeout(() => setLeaving(false), ms);
      was.current = active;
      return () => clearTimeout(id);
    }
    was.current = active;
  }, [active, ms]);
  return leaving;
}

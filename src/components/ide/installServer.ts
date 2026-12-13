// One-click install of a language server: runs its install command in a terminal, then
// waits for the server to appear and starts it, so errors and go to definition just work.

import { t } from "@/i18n";
import { docText, useEditor } from "@/store/editor";
import { useTerminal } from "@/store/terminal";
import { confirmDialog, toast } from "../feedback";
import { fetchInstallHint, installHint, languageOf, restartLanguage, runnableInstall, serverFound, type ServerId } from "./lsp";

const NAMES: Record<ServerId, string> = {
  typescript: "TypeScript",
  rust: "Rust",
  python: "Python",
  go: "Go",
  c: "C/C++",
  css: "CSS",
  html: "HTML",
  json: "JSON",
};

/** Open files that a server handles. */
function filesFor(id: ServerId): string[] {
  return useEditor
    .getState()
    .tabs.filter((tab) => tab.kind === "text" && languageOf(tab.path)?.[0] === id)
    .map((tab) => tab.path);
}

export function restartServer(id: ServerId) {
  void restartLanguage(id, filesFor(id), docText);
}

const watching = new Set<ServerId>();

export async function installServer(id: ServerId) {
  const name = NAMES[id];
  if (!name) return;
  const command = installHint(id) ?? (await fetchInstallHint(id));
  if (!command || !runnableInstall(command)) {
    toast(t("lspInstall.manual", { name, command: command ?? "" }), "info");
    return;
  }
  const { ok } = await confirmDialog({
    title: t("lspInstall.title", { name }),
    body: t("lspInstall.body", { command }),
    confirmLabel: t("lspInstall.install"),
  });
  if (!ok) return;
  await useTerminal.getState().add("", { name: t("lspInstall.terminal", { name }), command });
  if (watching.has(id)) return;
  watching.add(id);
  // Check every few seconds (for up to 10 minutes) and start the server once it's there.
  const started = Date.now();
  const check = async () => {
    if (await serverFound(id)) {
      watching.delete(id);
      restartServer(id);
      toast(t("lspInstall.ready", { name }), "success");
      return;
    }
    if (Date.now() - started < 600_000) setTimeout(() => void check(), 4000);
    else watching.delete(id);
  };
  setTimeout(() => void check(), 4000);
}

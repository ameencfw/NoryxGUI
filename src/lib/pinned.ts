// Pinned context: files and a note that go with the first message of every new
// conversation in a project, so the AI always starts with them (it keeps them for the rest
// of that conversation). Set per project from the pin button in the message box.

import { useSettings, type PinnedContext } from "@/store/settings";
import { ws, textAttachment } from "./workspace";
import type { OutgoingAttachment } from "@/store/chat";

export const EMPTY_PIN: PinnedContext = { on: true, files: [], note: "" };

export function pinnedFor(project: string | null | undefined): PinnedContext | null {
  if (!project) return null;
  const p = useSettings.getState().pinned[project];
  return p && p.on && (p.files.length || p.note.trim()) ? p : null;
}

/** Cleans a typed file list: one project-relative path per line, no duplicates. */
export function cleanPinnedFiles(text: string): string[] {
  const out: string[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const f = raw.trim().replace(/\\/g, "/").replace(/^\.\//, "").replace(/^\/+/, "");
    if (f && !f.split("/").includes("..") && !out.includes(f)) out.push(f);
  }
  return out.slice(0, 30);
}

/**
 * The attachments for a project's pinned context. Missing or non-text files are skipped
 * and named in `skipped`, so the message still goes out.
 */
export async function pinnedAttachments(project: string, maxBytes: number): Promise<{ files: OutgoingAttachment[]; skipped: string[] }> {
  const pin = pinnedFor(project);
  const files: OutgoingAttachment[] = [];
  const skipped: string[] = [];
  if (!pin) return { files, skipped };
  for (const rel of pin.files) {
    try {
      const f = await ws.read(project, rel);
      if (f.kind === "text" && f.text !== undefined && f.size <= maxBytes) files.push(textAttachment(rel, f.text));
      else skipped.push(rel);
    } catch {
      skipped.push(rel);
    }
  }
  if (pin.note.trim()) files.push(textAttachment("pinned-notes.md", pin.note.trim()));
  return { files, skipped };
}

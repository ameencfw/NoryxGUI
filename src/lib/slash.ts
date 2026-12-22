// Parsing for the "/" menu in the message box.

/**
 * While the caret is inside a leading "/word" token, returns the text typed after the
 * slash (possibly empty). Returns null when the slash menu should not be shown.
 */
export function slashQuery(text: string, caret: number): string | null {
  if (!text.startsWith("/")) return null;
  const head = text.slice(1, caret);
  if (/\s/.test(head)) return null;
  const end = text.search(/\s/);
  if (end !== -1 && caret > end) return null;
  return head;
}

/** Splits "/name rest of text" into a known command call, or null if it isn't one. */
export function parseCommand(text: string, names: Iterable<string>): { name: string; args: string } | null {
  const m = /^\/(\S+)(?:\s+([\s\S]*))?$/.exec(text.trim());
  if (!m) return null;
  const known = new Set(names);
  if (!known.has(m[1])) return null;
  return { name: m[1], args: (m[2] ?? "").trim() };
}

/** Case-insensitive match on name and description, best matches first. */
export function filterItems<T extends { name: string; description?: string }>(items: T[], query: string): T[] {
  const q = query.toLowerCase();
  if (!q) return items;
  const scored = items
    .map((item) => {
      const name = item.name.toLowerCase();
      const score = name.startsWith(q) ? 0 : name.includes(q) ? 1 : item.description?.toLowerCase().includes(q) ? 2 : -1;
      return { item, score };
    })
    .filter((s) => s.score >= 0)
    .sort((a, b) => a.score - b.score);
  return scored.map((s) => s.item);
}

/** The "@word" being typed at the caret: where it starts and what follows the "@". */
export interface MentionToken {
  start: number;
  query: string;
}

/**
 * While the caret is right after an "@token" (at the start of the text or after a space),
 * returns it. Email addresses like "me@site.com" don't count.
 */
export function mentionQuery(text: string, caret: number): MentionToken | null {
  const before = text.slice(0, caret);
  const m = /(^|\s)@([^\s@]*)$/.exec(before);
  if (!m) return null;
  return { start: caret - m[2].length - 1, query: m[2] };
}

/** Replaces the "@token" at `token` with "@value " and returns the new text and caret. */
export function insertMention(text: string, token: MentionToken, value: string): { text: string; caret: number } {
  const end = token.start + 1 + token.query.length;
  const insert = `@${value} `;
  const rest = text.slice(end).replace(/^ /, "");
  return { text: text.slice(0, token.start) + insert + rest, caret: token.start + insert.length };
}

/** Folders that contain the given files, each listed once, shortest first. */
export function foldersOf(files: string[]): string[] {
  const set = new Set<string>();
  for (const f of files) {
    let i = f.lastIndexOf("/");
    while (i > 0) {
      const dir = f.slice(0, i);
      if (set.has(dir)) break;
      set.add(dir);
      i = dir.lastIndexOf("/");
    }
  }
  return [...set].sort((a, b) => a.length - b.length || a.localeCompare(b));
}

// ── Saved prompts ──────────────────────────────────────────────────────────

/** Placeholders a saved prompt can hold, like {{file}}. */
const PLACEHOLDER = /\{\{\s*([\w.-]+)\s*\}\}/g;

/** Fills the placeholders the app knows; the others stay for the user to type over. */
export function fillPrompt(text: string, known: Record<string, string | undefined>): string {
  return text.replace(PLACEHOLDER, (all, name: string) => {
    const v = known[name.toLowerCase()];
    return v === undefined ? all : v;
  });
}

/** The next "{{...}}" at or after `from` (wrapping around), for Tab to select. */
export function nextPlaceholder(text: string, from: number): { start: number; end: number } | null {
  const all = [...text.matchAll(PLACEHOLDER)].map((m) => ({ start: m.index!, end: m.index! + m[0].length }));
  if (!all.length) return null;
  return all.find((p) => p.start >= from) ?? all[0];
}

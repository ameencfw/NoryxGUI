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

// Replace in files: works out the new text of a file from the search hits chosen for
// replacing. Kept free of the editor and the disk so it can be tested.

import type { SearchHit, SearchQuery } from "@/lib/workspace";

/** The text one match becomes. With regex on, $1 and $<name> refer to the match's groups. */
export function replacementFor(match: string, query: Pick<SearchQuery, "text" | "regex" | "caseSensitive">, replace: string): string {
  if (!query.regex) return replace;
  try {
    const re = new RegExp(query.text, query.caseSensitive ? "u" : "iu");
    return match.replace(re, replace);
  } catch {
    return replace;
  }
}

/** A stable key for one hit in one file, for the "skip this match" checkboxes. */
export const hitKey = (path: string, h: Pick<SearchHit, "line" | "col">) => `${path}:${h.line}:${h.col}`;

/**
 * Replaces the given hits in `text` ("\n" line ends). Hits whose text no longer matches
 * what was found (the file changed since the search) are left alone and counted as skipped.
 */
export function replaceHits(
  text: string,
  hits: Pick<SearchHit, "line" | "col" | "len">[],
  expected: (h: Pick<SearchHit, "line" | "col" | "len">, found: string) => string | null,
): { text: string; replaced: number; skipped: number } {
  const lines = text.split("\n");
  // Last hit first, so earlier positions on the same line stay right.
  const sorted = [...hits].sort((a, b) => b.line - a.line || b.col - a.col);
  let replaced = 0;
  let skipped = 0;
  let lastLine = -1;
  let lastCol = Infinity;
  for (const h of sorted) {
    const i = h.line - 1;
    const line = lines[i];
    // Overlapping hits (a regex can match inside another match) are skipped.
    if (line === undefined || h.col + h.len > line.length || (i === lastLine && h.col + h.len > lastCol)) {
      skipped++;
      continue;
    }
    const found = line.slice(h.col, h.col + h.len);
    const next = expected(h, found);
    if (next === null) {
      skipped++;
      continue;
    }
    lines[i] = line.slice(0, h.col) + next + line.slice(h.col + h.len);
    replaced++;
    lastLine = i;
    lastCol = h.col;
  }
  return { text: lines.join("\n"), replaced, skipped };
}

// Discord Rich Presence text templates. Pure functions so they can be unit-tested.

export const PLACEHOLDERS = [
  "model",
  "provider",
  "agent",
  "project",
  "conversation",
  "status",
  "tokens",
  "cost",
  "app",
  "version",
] as const;

export type Placeholder = (typeof PLACEHOLDERS)[number];
export type PresenceVars = Partial<Record<Placeholder, string>>;

export const DEFAULT_DETAILS = "Coding with {model}";
export const DEFAULT_STATE = "{status}";

const SEPARATORS = /^[\s·•|:\-–—,]+|[\s·•|:\-–—,]+$/g;

/**
 * Replaces `{name}` placeholders. Unknown names are left as typed; known ones without
 * a value become empty, and separators left dangling at the edges are trimmed, so
 * "{status} · {project}" with no project becomes just the status.
 */
export function fillTemplate(template: string, vars: PresenceVars): string {
  const known = new Set<string>(PLACEHOLDERS);
  const filled = template.replace(/\{(\w+)\}/g, (match, name: string) =>
    known.has(name) ? (vars[name as Placeholder] ?? "") : match,
  );
  // Split on "·", "•" and "|" separators and rejoin only the non-empty parts, so an
  // empty value in the middle doesn't leave "A |  | B".
  const pieces = filled.split(/\s*([·•|])\s*/);
  const out: string[] = [];
  let sep = "";
  for (let i = 0; i < pieces.length; i++) {
    if (i % 2 === 1) {
      sep = pieces[i];
      continue;
    }
    const text = pieces[i].replace(/\s{2,}/g, " ").trim();
    if (!text) continue;
    if (out.length) out.push(` ${sep} `);
    out.push(text);
  }
  return out.join("").replace(SEPARATORS, "").trim();
}

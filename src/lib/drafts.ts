// Unsent messages survive a crash, a closed window or switching conversations: the text in
// the message box is saved per conversation (or per project for a new chat) in localStorage.

const KEY = "noryx.drafts";
const MAX = 50;
const MAX_AGE = 30 * 24 * 60 * 60 * 1000;
const MAX_CHARS = 100_000;

type Drafts = Record<string, { text: string; at: number }>;

function read(): Drafts {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    return v && typeof v === "object" ? (v as Drafts) : {};
  } catch {
    return {};
  }
}

function write(d: Drafts) {
  try {
    localStorage.setItem(KEY, JSON.stringify(d));
  } catch {
    /* storage full or blocked: drafts just aren't kept */
  }
}

/** The draft's key: the conversation, or the project for a chat that isn't started yet. */
export function draftKey(sessionId: string | null | undefined, project: string | null | undefined): string | null {
  if (sessionId) return `s:${sessionId}`;
  if (project) return `p:${project}`;
  return null;
}

export function loadDraft(key: string | null): string {
  if (!key) return "";
  const d = read()[key];
  return d && typeof d.text === "string" ? d.text : "";
}

/** Saves (or, for empty text, removes) a draft. Old and extra drafts are dropped. */
export function saveDraft(key: string | null, text: string, now = Date.now()) {
  if (!key) return;
  const d = read();
  if (text.trim()) d[key] = { text: text.slice(0, MAX_CHARS), at: now };
  else delete d[key];
  const keep = Object.entries(d)
    .filter(([, v]) => v && now - v.at < MAX_AGE)
    .sort((a, b) => b[1].at - a[1].at)
    .slice(0, MAX);
  write(Object.fromEntries(keep));
}

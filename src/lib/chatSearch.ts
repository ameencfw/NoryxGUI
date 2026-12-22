// Search inside conversations (not only titles) for the Ctrl+K search. OpenCode only searches
// titles, so the text of recent conversations is read once and kept in memory; a
// conversation is read again only after it changes.

import type { OpenCodeClient } from "./opencode/client";
import type { Message, SessionInfo } from "./opencode/types";
import { messageText } from "@/components/chat/ChatFind";

const cache = new Map<string, { updated: number; text: string }>();
/** How many of the most recent conversations are searched. */
const RECENT = 80;

export interface MessageHit {
  session: SessionInfo;
  /** A bit of text around the first match. */
  snippet: string;
}

/** The match with some words around it, on one line. */
export function snippetAround(text: string, query: string, width = 90): string {
  const at = text.toLowerCase().indexOf(query.toLowerCase());
  if (at < 0) return "";
  const start = Math.max(0, at - Math.floor((width - query.length) / 2));
  const end = Math.min(text.length, start + width);
  const cut = text.slice(start, end).replace(/\s+/g, " ").trim();
  return `${start > 0 ? "…" : ""}${cut}${end < text.length ? "…" : ""}`;
}

async function textOf(client: OpenCodeClient, s: SessionInfo): Promise<string> {
  const hit = cache.get(s.id);
  if (hit && hit.updated === s.time.updated) return hit.text;
  const { data } = await client.listMessages(s.id, { limit: 200 });
  const text = (data as Message[]).map(messageText).filter(Boolean).join("\n");
  cache.set(s.id, { updated: s.time.updated, text });
  return text;
}

/** Conversations whose messages contain `query`, newest first. */
export async function searchMessages(client: OpenCodeClient, sessions: SessionInfo[], query: string, signal: { cancelled: boolean }): Promise<MessageHit[]> {
  const q = query.trim();
  if (q.length < 2) return [];
  const recent = [...sessions].sort((a, b) => b.time.updated - a.time.updated).slice(0, RECENT);
  const out: (MessageHit | null)[] = new Array(recent.length).fill(null);
  let next = 0;
  await Promise.all(
    Array.from({ length: 4 }, async () => {
      while (next < recent.length && !signal.cancelled) {
        const i = next++;
        const text = await textOf(client, recent[i]).catch(() => "");
        const snippet = snippetAround(text, q);
        if (snippet) out[i] = { session: recent[i], snippet };
      }
    }),
  );
  return out.filter((x): x is MessageHit => x !== null);
}

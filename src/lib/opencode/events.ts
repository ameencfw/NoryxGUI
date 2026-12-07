import type { OpenCodeClient } from "./client";
import type { ServerEvent } from "./types";

export type StreamStatus = "connecting" | "open" | "reconnecting" | "closed";

/** Splits an SSE byte stream into JSON events. Exported for tests. */
export class SseParser {
  private buffer = "";

  push(chunk: string, emit: (data: string) => void) {
    this.buffer += chunk.replace(/\r\n/g, "\n");
    let idx: number;
    while ((idx = this.buffer.indexOf("\n\n")) >= 0) {
      const raw = this.buffer.slice(0, idx);
      this.buffer = this.buffer.slice(idx + 2);
      const data = raw
        .split("\n")
        .filter((l) => l.startsWith("data:"))
        .map((l) => l.slice(5).replace(/^ /, ""))
        .join("\n");
      if (data) emit(data);
    }
  }
}

/**
 * Subscribes to GET /api/event. The stream is volatile (events during a disconnect are
 * lost), so after every reconnect `onResync` runs and callers refetch what they show.
 * Reconnects with exponential backoff; no polling happens while the stream is open.
 */
export function subscribe(
  client: OpenCodeClient,
  handlers: {
    onEvent: (ev: ServerEvent) => void;
    onStatus: (s: StreamStatus) => void;
    onResync: () => void;
  },
): () => void {
  let stopped = false;
  let controller: AbortController | null = null;
  let attempt = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let everOpened = false;

  const run = async () => {
    if (stopped) return;
    controller = new AbortController();
    handlers.onStatus(everOpened ? "reconnecting" : "connecting");
    try {
      const res = await fetch(client.url("/api/event"), {
        headers: { ...client.headers, accept: "text/event-stream" },
        signal: controller.signal,
      });
      if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      const parser = new SseParser();
      let opened = false;
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        parser.push(decoder.decode(value, { stream: true }), (data) => {
          let ev: ServerEvent;
          try {
            ev = JSON.parse(data);
          } catch {
            return;
          }
          if (ev.type === "server.connected" && !opened) {
            opened = true;
            attempt = 0;
            handlers.onStatus("open");
            if (everOpened) handlers.onResync();
            everOpened = true;
            return;
          }
          handlers.onEvent(ev);
        });
      }
    } catch (e) {
      if (stopped || (e as Error).name === "AbortError") return;
    }
    if (stopped) return;
    attempt++;
    handlers.onStatus("reconnecting");
    const delay = Math.min(30_000, 500 * 2 ** Math.min(attempt, 6)) * (0.8 + Math.random() * 0.4);
    timer = setTimeout(run, delay);
  };

  void run();

  return () => {
    stopped = true;
    clearTimeout(timer);
    controller?.abort();
    handlers.onStatus("closed");
  };
}

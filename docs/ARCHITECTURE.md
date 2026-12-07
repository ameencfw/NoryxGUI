# Architecture

## Overview

```
┌────────────────────────── NoryxGUI (Tauri 2) ──────────────────────────┐
│  WebView (React + TypeScript)            Rust core                     │
│  ─────────────────────────────           ─────────────────────────     │
│  UI, state (Zustand), i18n       invoke  detect.rs   find OpenCode     │
│  OpenCode HTTP client     ◄────────────► server.rs   spawn/stop server │
│  SSE event stream                        install.rs  verified install  │
│        │                                 settings.rs settings JSON     │
└────────┼───────────────────────────────────────────┼───────────────────┘
         │ HTTP + SSE (Basic auth, 127.0.0.1)          │ spawns
         ▼                                             ▼
   opencode serve --hostname 127.0.0.1 --port <free> (OPENCODE_SERVER_PASSWORD=<random>)
```

## OpenCode integration

NoryxGUI targets the **OpenCode v2 HTTP API** (`/api/*`). The endpoint and event shapes were taken
from the OpenAPI document that the server itself serves at `GET /openapi.json`, and were checked
against a live OpenCode 2.4.5 server. Calls used:

| Purpose | Endpoint |
| --- | --- |
| Server info / health | `GET /api/info` |
| Sessions | `GET/POST /api/session`, `GET/PATCH/DELETE /api/session/{id}` |
| History | `GET /api/session/{id}/message` (cursor-paginated) |
| Send message and attachments | `POST /api/session/{id}/prompt` (`files[].uri` = `data:` URL, ≤ 20 MB) |
| Cancel | `POST /api/session/{id}/interrupt` |
| Edit and resend | `POST /api/session/{id}/revert/stage` + `/revert/commit` |
| Model / agent per conversation | `POST /api/session/{id}/model`, `/agent` |
| Catalog | `GET /api/model`, `/api/model/default`, `/api/agent`, `/api/provider` |
| Provider sign-in | `/api/integration/*` (key, OAuth, external), `DELETE /api/credential/{id}` |
| Approvals | `/api/session/{id}/permission/*`, `/api/session/{id}/form/*` |
| Live updates | `GET /api/event` (server-sent events) |

The project directory is passed as `location: { directory }` when a session is created, and as the
`location[directory]` query parameter on catalog calls.

### Streaming

`/api/event` delivers `session.text.delta`, `session.reasoning.delta`, `session.tool.*`,
`session.step.*` and `session.execution.*` events. `src/lib/opencode/reduce.ts` folds them into
the message list. Deltas are queued and applied **once per animation frame**, and only the message
being streamed gets a new object, so memoized rows elsewhere don't re-render. When a run ends, the
conversation is refetched once to reconcile with stored history.

The event stream is volatile: events sent while disconnected are lost. After a reconnect (with
exponential backoff) the client refetches the session list and the open conversation.

### Version compatibility

OpenCode 1.x used a different API (no `/api` prefix). `detect.rs` reads `opencode --version`, and
anything older than 2.0.0 is reported as unsupported with an option to install a current version.

## Security model

- The server only listens on `127.0.0.1`, on a random free port.
- Each launch generates a 256-bit random password and passes it to OpenCode through
  `OPENCODE_SERVER_PASSWORD`. It is kept in memory only and is masked in the troubleshooting log.
- Provider credentials are sent straight to OpenCode, which stores them in its own credential store.
  NoryxGUI never writes API keys to disk.
- Only fixed arguments are ever passed to the OpenCode binary. A user-selected executable must be
  named `opencode`/`opencode.exe` and respond to `--version`.
- Project folders are canonicalized and checked to be real directories.
- Model output is rendered as sanitized Markdown (DOMPurify). Remote images are stripped, and links
  open in the system browser.
- The Content Security Policy limits network access to the local OpenCode server.
- Installer downloads must come from `registry.npmjs.org` over HTTPS and match the registry's
  SHA-512 integrity hash before extraction. Only the binary is extracted, and nothing is executed
  except `--version`.

## Performance notes

- No polling while connected. Updates arrive over a single SSE connection. The only timed check
  is the OAuth status endpoint, polled every 2 s while a sign-in dialog is open, because OpenCode
  doesn't publish that status as an event.
- The server process is watched through its stdout pipe; when the pipe closes, the process has exited.
- Long conversations are virtualized (`@tanstack/react-virtual`), and older history is paged in
  on scroll.
- Settings and Search are lazy-loaded chunks. Syntax highlighting registers only common languages.
- The release profile uses LTO, `opt-level = "s"` and stripped symbols.

Measured numbers are recorded in `docs/PERFORMANCE.md`.

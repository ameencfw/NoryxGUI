import type {
  AgentInfo,
  CommandInfo,
  McpServer,
  PluginInfo,
  SessionStats,
  SkillInfo,
  UsageLimits,
  Cursor,
  FileAttachmentInput,
  FormInfo,
  FormValue,
  IntegrationInfo,
  Message,
  ModelInfo,
  ModelRef,
  OAuthAttempt,
  OAuthStatus,
  PermissionRequest,
  ProviderInfo,
  SessionInfo,
} from "./types";

export interface Connection {
  url: string;
  username: string;
  password: string;
}

export class OpenCodeError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly tag?: string,
  ) {
    super(message);
    this.name = "OpenCodeError";
  }
}

type Query = Record<string, string | number | boolean | undefined | null>;

/**
 * Thin, typed client for the OpenCode v2 HTTP API. Endpoint shapes follow the
 * OpenAPI document served by `opencode serve` (GET /openapi.json).
 */
export class OpenCodeClient {
  private readonly auth: string;

  constructor(readonly conn: Connection) {
    this.auth = "Basic " + btoa(`${conn.username}:${conn.password}`);
  }

  get headers(): Record<string, string> {
    return { authorization: this.auth };
  }

  url(path: string, query?: Query, directory?: string): string {
    const u = new URL(path, this.conn.url);
    if (directory) u.searchParams.set("location[directory]", directory);
    for (const [k, v] of Object.entries(query ?? {})) {
      if (v !== undefined && v !== null && v !== "") u.searchParams.set(k, String(v));
    }
    return u.toString();
  }

  async request<T>(
    method: string,
    path: string,
    opts: { query?: Query; body?: unknown; directory?: string; signal?: AbortSignal } = {},
  ): Promise<T> {
    let res: Response;
    try {
      res = await fetch(this.url(path, opts.query, opts.directory), {
        method,
        headers: {
          ...this.headers,
          ...(opts.body !== undefined ? { "content-type": "application/json" } : {}),
        },
        body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
        signal: opts.signal,
      });
    } catch (e) {
      if ((e as Error).name === "AbortError") throw e;
      throw new OpenCodeError("network", 0, "NetworkError");
    }
    if (res.status === 204) return undefined as T;
    const text = await res.text();
    let json: unknown = undefined;
    try {
      json = text ? JSON.parse(text) : undefined;
    } catch {
      /* non-JSON body */
    }
    if (!res.ok) {
      const j = json as { message?: string; _tag?: string } | undefined;
      throw new OpenCodeError(j?.message || text || res.statusText, res.status, j?._tag);
    }
    return json as T;
  }

  // ── Server ─────────────────────────────────────────────────────────────
  info(signal?: AbortSignal) {
    return this.request<{ version: string; pid: number; urls: string[] }>("GET", "/api/info", { signal });
  }

  // ── Sessions ───────────────────────────────────────────────────────────
  listSessions(q: { limit?: number; search?: string; archived?: boolean; directory?: string; cursor?: string } = {}) {
    return this.request<{ data: SessionInfo[]; cursor: Cursor }>("GET", "/api/session", {
      query: {
        limit: q.limit ?? 50,
        order: q.cursor ? undefined : "desc",
        parentID: "null",
        search: q.search,
        archived: q.archived === undefined ? undefined : String(q.archived),
        directory: q.directory,
        cursor: q.cursor,
      },
    });
  }

  getSession(id: string) {
    return this.request<{ data: SessionInfo }>("GET", `/api/session/${id}`).then((r) => r.data);
  }

  createSession(input: { directory: string; agent?: string; model?: ModelRef; title?: string }) {
    return this.request<{ data: SessionInfo }>("POST", "/api/session", {
      body: {
        location: { directory: input.directory },
        agent: input.agent ?? null,
        model: input.model ?? null,
      },
    }).then((r) => r.data);
  }

  updateSession(id: string, patch: { archived?: boolean; metadata?: Record<string, unknown> }) {
    return this.request<void>("PATCH", `/api/session/${id}`, { body: patch });
  }

  deleteSession(id: string) {
    return this.request<void>("DELETE", `/api/session/${id}`);
  }

  listMessages(id: string, q: { limit?: number; cursor?: string } = {}) {
    return this.request<{ data: Message[]; cursor: Cursor }>("GET", `/api/session/${id}/message`, {
      query: { limit: q.limit ?? 80, order: q.cursor ? undefined : "desc", cursor: q.cursor },
    });
  }

  prompt(id: string, input: { text: string; files?: FileAttachmentInput[]; skills?: string[]; messageID?: string }) {
    return this.request<{ data: { id: string } }>("POST", `/api/session/${id}/prompt`, {
      body: {
        text: input.text,
        files: input.files?.length ? input.files : undefined,
        skills: input.skills?.length ? input.skills.map((s) => ({ id: s })) : undefined,
        id: input.messageID,
      },
    }).then((r) => r.data);
  }

  /** Runs a named OpenCode command (custom `/command`) with the rest of the message as its text. */
  runCommand(id: string, input: { name: string; text: string; files?: FileAttachmentInput[]; skills?: string[] }) {
    return this.request<void>("POST", `/api/session/${id}/command`, {
      body: {
        name: input.name,
        text: input.text,
        files: input.files?.length ? input.files : undefined,
        skills: input.skills?.length ? input.skills.map((s) => ({ id: s })) : undefined,
      },
    });
  }

  interrupt(id: string) {
    return this.request<{ interrupted: boolean }>("POST", `/api/session/${id}/interrupt`);
  }

  switchModel(id: string, model: ModelRef) {
    return this.request<void>("POST", `/api/session/${id}/model`, { body: { model } });
  }

  switchAgent(id: string, agent: string) {
    return this.request<void>("POST", `/api/session/${id}/agent`, { body: { agent } });
  }

  /** Rewinds the conversation to just before `messageID` (used for edit & resend). */
  async revertTo(id: string, messageID: string, files = false) {
    await this.request("POST", `/api/session/${id}/revert/stage`, { body: { messageID, files } });
    await this.request<void>("POST", `/api/session/${id}/revert/commit`);
  }

  // ── Permissions & forms ────────────────────────────────────────────────
  listPermissions(sessionID: string) {
    return this.request<{ data: PermissionRequest[] } | PermissionRequest[]>(
      "GET",
      `/api/session/${sessionID}/permission`,
    ).then((r) => (Array.isArray(r) ? r : r.data ?? []));
  }

  replyPermission(sessionID: string, requestID: string, decision: "once" | "always" | "reject") {
    return this.request<void>("POST", `/api/session/${sessionID}/permission/${requestID}/reply`, {
      body: { decision },
    });
  }

  listForms(sessionID: string) {
    return this.request<{ data: FormInfo[] } | FormInfo[]>("GET", `/api/session/${sessionID}/form`).then((r) =>
      Array.isArray(r) ? r : r.data ?? [],
    );
  }

  replyForm(sessionID: string, formID: string, answer: Record<string, FormValue>) {
    return this.request<void>("POST", `/api/session/${sessionID}/form/${formID}/reply`, { body: { answer } });
  }

  cancelForm(sessionID: string, formID: string) {
    return this.request<void>("DELETE", `/api/session/${sessionID}/form/${formID}`);
  }

  // ── Catalog ────────────────────────────────────────────────────────────
  listAgents(directory?: string) {
    return this.request<{ data: AgentInfo[] }>("GET", "/api/agent", { directory }).then((r) => r.data);
  }

  listCommands(directory?: string) {
    return this.request<{ data: CommandInfo[] }>("GET", "/api/command", { directory }).then((r) => r.data);
  }

  listSkills(directory?: string) {
    return this.request<{ data: SkillInfo[] }>("GET", "/api/skill", { directory }).then((r) => r.data);
  }

  listPlugins(directory?: string) {
    return this.request<{ data: PluginInfo[] }>("GET", "/api/plugin", { directory }).then((r) => r.data);
  }

  /** Asks package plugins whether updates exist; returns the refreshed list. */
  checkPlugins(directory?: string) {
    return this.request<{ data: PluginInfo[] }>("POST", "/api/plugin/check", { directory, body: { target: null } }).then(
      (r) => r.data,
    );
  }

  updatePlugins(targets: string[], directory?: string) {
    return this.request<void>("POST", "/api/plugin/update", { directory, body: { targets } });
  }

  listMcp(directory?: string) {
    return this.request<{ data: McpServer[] }>("GET", "/api/mcp", { directory }).then((r) => r.data);
  }

  setMcpConnected(name: string, connected: boolean, directory?: string) {
    return this.request<void>(
      "POST",
      `/api/experimental/mcp/${encodeURIComponent(name)}/${connected ? "connect" : "disconnect"}`,
      { directory },
    );
  }

  /** Usage across local sessions since `from` (ms since epoch; all time when omitted), up to `to` (now when omitted). */
  sessionStats(from?: number, to?: number) {
    return this.request<{ data: SessionStats }>("GET", "/api/experimental/session/stats", {
      query: {
        from: from ? String(from) : undefined,
        to: to ? String(to) : undefined,
        tools: "summary",
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      },
    }).then((r) => r.data);
  }

  /** OpenCode Console allowance and budgets, or null when not signed in to a workspace. */
  usageLimits() {
    return this.request<{ data: UsageLimits | null }>("GET", "/api/experimental/usage/limits").then((r) => r.data);
  }

  listModels(directory?: string) {
    return this.request<{ data: ModelInfo[] }>("GET", "/api/model", { directory }).then((r) => r.data);
  }

  defaultModel(directory?: string) {
    return this.request<{ data: ModelInfo | null }>("GET", "/api/model/default", { directory }).then((r) => r.data);
  }

  listProviders(directory?: string) {
    return this.request<{ data: ProviderInfo[] }>("GET", "/api/provider", { directory }).then((r) => r.data);
  }

  listIntegrations(directory?: string) {
    return this.request<{ data: IntegrationInfo[] }>("GET", "/api/integration", { directory }).then((r) => r.data);
  }

  connectKey(integrationID: string, key: string, answer?: Record<string, FormValue>) {
    return this.request<void>("POST", `/api/integration/${encodeURIComponent(integrationID)}/connect/key`, {
      body: { key, answer: answer ?? null },
    });
  }

  startOAuth(integrationID: string, methodID: string, answer?: Record<string, FormValue>) {
    return this.request<{ data: OAuthAttempt }>(
      "POST",
      `/api/integration/${encodeURIComponent(integrationID)}/connect/oauth`,
      { body: { methodID, answer: answer ?? null } },
    ).then((r) => r.data);
  }

  connectExternal(integrationID: string, methodID: string, answer?: Record<string, FormValue>) {
    return this.request<void>("POST", `/api/integration/${encodeURIComponent(integrationID)}/connect/external`, {
      body: { methodID, answer: answer ?? null },
    });
  }

  oauthStatus(integrationID: string, attemptID: string) {
    return this.request<{ data: OAuthStatus }>(
      "GET",
      `/api/integration/${encodeURIComponent(integrationID)}/connect/oauth/${attemptID}`,
    ).then((r) => r.data);
  }

  completeOAuth(integrationID: string, attemptID: string, code: string | null) {
    return this.request<void>(
      "POST",
      `/api/integration/${encodeURIComponent(integrationID)}/connect/oauth/${attemptID}/complete`,
      { body: { code } },
    );
  }

  cancelOAuth(integrationID: string, attemptID: string) {
    return this.request<void>(
      "DELETE",
      `/api/integration/${encodeURIComponent(integrationID)}/connect/oauth/${attemptID}`,
    );
  }

  removeCredential(credentialID: string) {
    return this.request<void>("DELETE", `/api/credential/${encodeURIComponent(credentialID)}`);
  }
}

// Types for the OpenCode v2 HTTP API (`/api/*`), derived from the OpenAPI document
// served by `opencode serve` at /openapi.json. Only the fields this client uses are typed.

export interface ModelRef {
  id: string;
  providerID: string;
  variant?: string;
}

export interface TokenUsage {
  input: number;
  output: number;
  reasoning: number;
  cache: { read: number; write: number };
}

export interface StructuredError {
  type: string;
  message: string;
  status?: number;
  retryAfterMs?: number;
}

export interface SessionInfo {
  id: string;
  parentID?: string;
  projectID: string;
  agent?: string;
  model?: ModelRef;
  cost: number;
  tokens: TokenUsage;
  outcome?: "succeeded" | "failed" | "interrupted";
  title?: string;
  time: {
    created: number;
    updated: number;
    busy?: number;
    idle?: number;
    viewed?: number;
    archived?: number;
  };
  location: { directory: string };
  metadata?: Record<string, unknown>;
}

export interface Cursor {
  previous?: string | null;
  next?: string | null;
}

export interface FileAttachmentInput {
  uri: string;
  name?: string;
  description?: string;
}

/** A file as stored in a message (inline base64 data). */
export interface StoredFile {
  data: string;
  mime: string;
  name?: string;
  description?: string;
  source: { type: "inline" } | { type: "uri"; uri: string };
}

export interface ToolTextContent {
  type: "text";
  text: string;
}
export interface ToolFileContent {
  type: "file";
  uri: string;
  mime: string;
  name?: string | null;
}
export type ToolContent = ToolTextContent | ToolFileContent;

export type ToolState =
  | { status: "streaming"; input: string }
  | { status: "running"; input: Record<string, unknown>; metadata?: Record<string, unknown> }
  | { status: "completed"; input: Record<string, unknown>; content: ToolContent[]; metadata?: Record<string, unknown> }
  | {
      status: "error";
      input: Record<string, unknown>;
      error: StructuredError;
      content?: ToolContent[];
      metadata?: Record<string, unknown>;
    };

export interface TextBlock {
  type: "text";
  text: string;
}
export interface ReasoningBlock {
  type: "reasoning";
  text: string;
  time?: { created: number; completed?: number };
}
export interface ToolBlock {
  type: "tool";
  id: string;
  name: string;
  executed?: boolean;
  state: ToolState;
  time: { created: number; ran?: number; completed?: number };
}
export type AssistantBlock = TextBlock | ReasoningBlock | ToolBlock;

interface MessageBase {
  id: string;
  time: { created: number; completed?: number; firstToken?: number; streamed?: number };
  metadata?: Record<string, unknown>;
}

export interface UserMessage extends MessageBase {
  type: "user";
  text: string;
  files?: StoredFile[];
  agents?: { name: string }[];
  skills?: { id: string }[];
}

export interface AssistantMessage extends MessageBase {
  type: "assistant";
  agent: string;
  model: ModelRef;
  content: AssistantBlock[];
  finish?: string;
  cost?: number;
  tokens?: TokenUsage;
  error?: StructuredError;
  retry?: { attempt: number; at: number; error: StructuredError };
}

export interface ShellMessage extends MessageBase {
  type: "shell";
  command: string;
  status: "running" | "exited" | "timeout" | "killed";
  exit?: number | string;
  output?: { output: string; truncated: boolean };
}

export interface NoticeMessage extends MessageBase {
  type: "system" | "synthetic" | "skill" | "location-switched";
  text?: string;
  description?: string;
}

export interface SwitchMessage extends MessageBase {
  type: "model-switched" | "agent-switched";
  model?: ModelRef;
  agent?: string;
}

export interface CompactionMessage extends MessageBase {
  type: "compaction";
  status?: string;
  text?: string;
}

export interface IdleMessage extends MessageBase {
  type: "idle";
  outcome: "succeeded" | "failed" | "interrupted";
  error?: StructuredError;
}

export type Message =
  | UserMessage
  | AssistantMessage
  | ShellMessage
  | NoticeMessage
  | SwitchMessage
  | CompactionMessage
  | IdleMessage;

export interface AgentInfo {
  id: string;
  name: string;
  mode: "subagent" | "primary" | "all";
  hidden: boolean;
  model?: ModelRef;
  color?: string;
}

export interface ModelInfo {
  id: string;
  modelID: string;
  providerID: string;
  name: string;
  family?: string;
  status: "alpha" | "beta" | "deprecated" | "active";
  enabled: boolean;
  capabilities: { tools: boolean; input: string[]; output: string[] };
  variants: { id: string }[];
  limit: { context: number; input?: number; output: number };
  cost: unknown[];
}

export interface ProviderInfo {
  id: string;
  integrationID?: string;
  name: string;
  activation: "auto" | "enabled" | "disabled";
  package: string;
}

export type FormField =
  | {
      type: "string";
      key: string;
      title?: string;
      description?: string;
      required?: boolean;
      hidden?: boolean;
      placeholder?: string;
      default?: string;
      options?: { value: string; label?: string; description?: string }[];
      custom?: boolean;
    }
  | { type: "number" | "integer"; key: string; title?: string; description?: string; required?: boolean; hidden?: boolean; default?: number }
  | { type: "boolean"; key: string; title?: string; description?: string; required?: boolean; hidden?: boolean; default?: boolean }
  | {
      type: "multiselect";
      key: string;
      title?: string;
      description?: string;
      required?: boolean;
      hidden?: boolean;
      options: { value: string; label?: string; description?: string }[];
      default?: string[];
    }
  | { type: "external"; key: string; url: string; title?: string; description?: string; hidden?: boolean };

export type FormValue = string | number | boolean | string[];

export interface FormInfo {
  id: string;
  sessionID: string;
  title: string;
  fields: FormField[];
}

export type IntegrationMethod =
  | { type: "key"; label?: string; form?: FormField[] }
  | { type: "oauth"; id: string; label: string; form?: FormField[] }
  | { type: "command"; id: string; label: string }
  | { type: "external"; id: string; label: string; form?: FormField[] }
  | { type: "env"; names: string[] };

export type ConnectionInfo =
  | { type: "credential"; id: string; label: string; method: "key" | "oauth" | "external"; status?: unknown }
  | { type: "env"; name: string; status?: unknown };

export interface IntegrationInfo {
  id: string;
  name: string;
  metadata?: { source?: string } & Record<string, unknown>;
  methods: IntegrationMethod[];
  connections: ConnectionInfo[];
}

export interface OAuthAttempt {
  attemptID: string;
  url: string;
  instructions: string;
  mode: "auto" | "code";
  paste?: boolean;
}

export type OAuthStatus = { status: "pending" | "complete" | "expired" } | { status: "failed"; message: string };

export interface PermissionRequest {
  id: string;
  sessionID: string;
  action: string;
  resources: string[];
  save?: string[];
  message?: string;
  metadata?: Record<string, unknown>;
}

export interface CommandInfo {
  name: string;
  description?: string;
}

export interface SkillInfo {
  id: string;
  name: string;
  description?: string;
  autoinvoke?: boolean;
  path: string;
}

export type PluginSource =
  | { type: "builtin" }
  | { type: "package"; target: string; version?: string; outdated?: true; updating?: true }
  | { type: "local"; path: string }
  | { type: "sdk" };

export interface PluginInfo {
  id?: string;
  source: PluginSource;
  features: { server?: true; tui?: true; rpc?: true; gui?: true };
  state: { status: "active" } | { status: "failed"; error: string; ref?: string };
}

export interface McpServer {
  name: string;
  integrationID?: string;
  status:
    | { status: "connected" | "pending" | "disabled" }
    | { status: "failed" | "needs_auth"; error: string };
}

export interface ServerEvent {
  id: string;
  type: string;
  created?: number;
  location?: { directory: string };
  data: Record<string, unknown> & { sessionID?: string };
}

export interface SessionStats {
  range: { from: number; to: number };
  sessions: number;
  subagents: number;
  prompts: number;
  steps: number;
  tokens: TokenUsage;
  cost: number;
  tools:
    | { mode: "none" }
    | { mode: "summary" | "detail"; totals: { calls: number; succeeded: number; failed: number; unfinished: number } };
  activeDays: number;
  streak: number;
  activity: { date: string; steps: number }[];
  models: { model: ModelRef; steps: number; tokens: TokenUsage; cost: number }[];
}

export interface UsageMeter {
  percent: number;
  limited: boolean;
  resetsAt: number;
}

export interface UsageLimits {
  workspace: { id: string; name?: string; usageURL: string };
  go?: { rolling: UsageMeter; weekly: UsageMeter; monthly: UsageMeter };
  budgets: { id: string; limit: number; spent: number; resetsAt: number; scope: string; per: string }[];
}

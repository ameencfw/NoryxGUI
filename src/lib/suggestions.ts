// Skills and plugins NoryxGUI suggests. The general picks are hand-chosen and checked to exist;
// project picks come from searching skills.sh for what the open project is built with.

import { native, type SkillHit } from "./native";

const stackCache = new Map<string, Promise<string[]>>();

/** What a project is built with, read once per folder while the app runs. */
export function projectStack(project: string): Promise<string[]> {
  let p = stackCache.get(project);
  if (!p) {
    p = native.projectStack(project).catch(() => {
      stackCache.delete(project);
      return [];
    });
    stackCache.set(project, p);
  }
  return p;
}

export interface SuggestedSkill {
  /** skills.sh id: owner/repo/skill. */
  id: string;
  name: string;
  /** Key under ext.why.* explaining what it's good for. */
  why: string;
}

export const GENERAL_SKILLS: SuggestedSkill[] = [
  { id: "mattpocock/skills/code-review", name: "code-review", why: "codeReview" },
  { id: "anthropics/skills/frontend-design", name: "frontend-design", why: "frontendDesign" },
  { id: "anthropics/skills/webapp-testing", name: "webapp-testing", why: "webappTesting" },
  { id: "vercel-labs/agent-browser/agent-browser", name: "agent-browser", why: "agentBrowser" },
  { id: "anthropics/skills/skill-creator", name: "skill-creator", why: "skillCreator" },
  { id: "anthropics/skills/mcp-builder", name: "mcp-builder", why: "mcpBuilder" },
  { id: "anthropics/skills/pdf", name: "pdf", why: "pdf" },
  { id: "anthropics/skills/docx", name: "docx", why: "docx" },
  { id: "anthropics/skills/xlsx", name: "xlsx", why: "xlsx" },
  { id: "anthropics/skills/pptx", name: "pptx", why: "pptx" },
];

export interface SuggestedPlugin {
  name: string;
  why: string;
  repo: string;
}

export const SUGGESTED_PLUGINS: SuggestedPlugin[] = [
  { name: "@tarquinen/opencode-dcp", why: "dcp", repo: "https://github.com/Tarquinen/opencode-dynamic-context-pruning" },
  { name: "opencode-pty", why: "pty", repo: "https://github.com/shekohex/opencode-pty" },
  { name: "@plannotator/opencode", why: "plannotator", repo: "https://github.com/backnotprop/plannotator" },
];

/** What to search skills.sh for, and how to name it, per project stack tag. */
export const STACKS: Record<string, { label: string; query: string }> = {
  nextjs: { label: "Next.js", query: "next.js" },
  react: { label: "React", query: "react" },
  "react-native": { label: "React Native", query: "react native" },
  vue: { label: "Vue", query: "vue" },
  svelte: { label: "Svelte", query: "svelte" },
  angular: { label: "Angular", query: "angular" },
  tailwind: { label: "Tailwind", query: "tailwind" },
  tauri: { label: "Tauri", query: "tauri" },
  electron: { label: "Electron", query: "electron" },
  typescript: { label: "TypeScript", query: "typescript" },
  "node-api": { label: "Node.js", query: "node.js backend" },
  database: { label: "Databases", query: "database" },
  testing: { label: "Testing", query: "testing" },
  rust: { label: "Rust", query: "rust" },
  python: { label: "Python", query: "python" },
  django: { label: "Django", query: "django" },
  fastapi: { label: "FastAPI", query: "fastapi" },
  flask: { label: "Flask", query: "flask" },
  go: { label: "Go", query: "golang" },
  flutter: { label: "Flutter", query: "flutter" },
  ruby: { label: "Ruby", query: "rails" },
  php: { label: "PHP", query: "laravel php" },
  java: { label: "Java", query: "java spring" },
  kotlin: { label: "Kotlin", query: "kotlin" },
  swift: { label: "Swift", query: "swift" },
  docker: { label: "Docker", query: "docker" },
  dotnet: { label: ".NET", query: ".net c#" },
};

/** Most specific stacks first, so "Next.js" beats "React" and "React" beats "TypeScript". */
const ORDER = Object.keys(STACKS);

export function rankStacks(tags: string[]): string[] {
  return tags.filter((t) => t in STACKS).sort((a, b) => ORDER.indexOf(a) - ORDER.indexOf(b));
}

/**
 * Picks project suggestions from per-stack search results: popular, installable, not installed,
 * not already a general pick, at most `perStack` each and `limit` in total.
 */
export function pickProjectSkills(
  results: { tag: string; hits: SkillHit[] }[],
  isInstalled: (name: string) => boolean,
  { perStack = 2, limit = 6, minInstalls = 500 } = {},
): (SkillHit & { tag: string })[] {
  const general = new Set(GENERAL_SKILLS.map((s) => s.id));
  const seen = new Set<string>();
  const out: (SkillHit & { tag: string })[] = [];
  for (const { tag, hits } of results) {
    let n = 0;
    for (const h of [...hits].sort((a, b) => b.installs - a.installs)) {
      if (n >= perStack || out.length >= limit) break;
      if (!h.installable || h.installs < minInstalls || general.has(h.id) || seen.has(h.id) || isInstalled(h.name)) continue;
      seen.add(h.id);
      out.push({ ...h, tag });
      n++;
    }
  }
  return out;
}

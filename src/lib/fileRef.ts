// File references in chat text: `src/App.tsx:42`, `C:\app\main.py:3:5`, `lib.rs#L10`.
// Pure functions, shared by the Markdown renderer and the chat → IDE link.

export interface FileRef {
  path: string;
  /** 1-based. */
  line?: number;
  /** 1-based, as people and compilers write it. */
  col?: number;
}

/** Extensions that make a bare `name.ext` worth turning into a link. */
const CODE_EXT = new Set(
  (
    "ts tsx js jsx mjs cjs json jsonc md mdx css scss sass less html htm vue svelte astro rs toml py pyi go java kt kts " +
    "c h cc cpp cxx hpp cs fs rb php swift mm dart lua sh bash zsh ps1 psm1 bat cmd sql graphql gql proto yml yaml " +
    "xml ini cfg conf lock txt csv gradle cmake mk tf hcl ex exs erl hs clj scala jl zig nim sol"
  ).split(" "),
);
/** Dotfiles worth linking even without a folder in front. */
const DOTFILES = /^\.(?:env(?:\.[\w-]+)?|gitignore|gitattributes|npmrc|nvmrc|editorconfig|prettierrc|eslintrc|dockerignore|babelrc)$/;
/** Files people mention without an extension. */
const BARE_NAMES = new Set(["Dockerfile", "Makefile", "Procfile", "Gemfile", "Rakefile", "Justfile", "LICENSE", "README"]);

const REF = /^(.+?)(?::(\d{1,7})(?::(\d{1,5}))?|#L(\d{1,7})(?:C(\d{1,5}))?)?$/;

/**
 * Reads a file reference such as `src/App.tsx`, `src/App.tsx:42`, `lib.rs:10:5`,
 * `C:\code\app\main.py:3` or `src/App.tsx#L42`. Returns null for things that only look
 * like files (`console.log`, `e.target`, URLs, sentences).
 */
export function parseFileRef(text: string): FileRef | null {
  const s = text.trim();
  if (!s || s.length > 300 || /\s/.test(s) || /^[a-z][\w+.-]*:\/\//i.test(s)) return null;
  const m = REF.exec(s);
  if (!m) return null;
  const path = m[1];
  if (!/^(?:[A-Za-z]:[\\/]|\.{0,2}[\\/])?[\w@.$+-]+(?:[\\/][\w@.$+-]+)*$/.test(path)) return null;
  const name = path.split(/[\\/]/).pop()!;
  const dot = name.lastIndexOf(".");
  const ext = dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
  const hasDir = /[\\/]/.test(path);
  const known = dot === 0 ? DOTFILES.test(name) || hasDir : CODE_EXT.has(ext) || (hasDir && BARE_NAMES.has(name));
  if (!known) return null;
  // `obj.json` alone is fine, but `foo.bar.ts` style member chains without a folder are rare
  // in code and common in prose about code, so a bare name needs a short stem too.
  if (!hasDir && name.split(".").length > 3) return null;
  const line = Number(m[2] ?? m[4]) || undefined;
  const col = Number(m[3] ?? m[5]) || undefined;
  return { path, line, col };
}

/**
 * The path inside `root` that the IDE uses ("src/App.tsx"), or null when it points outside
 * the project. Relative paths are taken as relative to the project.
 */
export function toProjectPath(root: string, path: string): string | null {
  const norm = (p: string) => p.replace(/\\/g, "/").replace(/\/+$/, "");
  let p = norm(path);
  const r = norm(root);
  const absolute = /^[A-Za-z]:\//.test(p) || p.startsWith("/");
  if (absolute) {
    const windows = /^[A-Za-z]:\//.test(r);
    const inside = windows ? p.toLowerCase().startsWith(`${r.toLowerCase()}/`) : p.startsWith(`${r}/`);
    if (!r || !inside) return null;
    p = p.slice(r.length + 1);
  }
  const parts: string[] = [];
  for (const part of p.split("/")) {
    if (!part || part === ".") continue;
    if (part === "..") {
      if (!parts.length) return null;
      parts.pop();
    } else parts.push(part);
  }
  return parts.length ? parts.join("/") : null;
}

/** The first changed line in a unified diff ("@@ -10,3 +12,4 @@" → 12). */
export function firstChangedLine(patch: string): number | undefined {
  const m = /@@ -\d+(?:,\d+)? \+(\d+)/.exec(patch);
  return m ? Math.max(1, Number(m[1])) : undefined;
}

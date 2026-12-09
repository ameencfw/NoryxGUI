// Finds and hides secrets (API keys, tokens, passwords, private keys) in text,
// so exports and shared logs don't leak them.

const PATTERNS: RegExp[] = [
  // Private key blocks.
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
  // Provider tokens with recognizable prefixes.
  /\b(?:sk-(?:ant-|proj-|or-)?|sk_(?:live|test)_|pk_live_|rk_live_|ghp_|gho_|ghu_|ghs_|ghr_|github_pat_|glpat-|xox[abprs]-|hf_|gsk_|pplx-|r8_|npm_|AIza|AKIA|ASIA)[A-Za-z0-9_\-.]{12,}/g,
  // JSON Web Tokens.
  /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g,
  // Authorization headers.
  /\b(Bearer|Basic)\s+[A-Za-z0-9+/=._-]{16,}/g,
  // Credentials inside URLs: https://user:password@host
  /\b([a-z][a-z0-9+.-]*:\/\/[^\s:/@]+:)[^\s@/]{3,}(@)/gi,
];

// key = value / "key": "value" pairs whose name says it's secret.
const ASSIGNMENT =
  /\b((?:api[_-]?key|apikey|secret|client[_-]?secret|token|access[_-]?token|refresh[_-]?token|auth[_-]?token|password|passwd|pwd|private[_-]?key)["']?\s*[:=]\s*["']?)([^\s"',;]{6,})/gi;

const MASK = "••••••";

/** `text` with secrets replaced by "••••••". Keeps a short prefix so the kind of key is still clear. */
export function redactSecrets(text: string): string {
  let out = text;
  out = out.replace(PATTERNS[0], `-----BEGIN PRIVATE KEY-----\n${MASK}\n-----END PRIVATE KEY-----`);
  out = out.replace(PATTERNS[1], (m) => `${m.slice(0, Math.min(7, m.length - 12))}${MASK}`);
  out = out.replace(PATTERNS[2], MASK);
  out = out.replace(PATTERNS[3], (_m, kind: string) => `${kind} ${MASK}`);
  out = out.replace(PATTERNS[4], (_m, start: string, at: string) => `${start}${MASK}${at}`);
  out = out.replace(ASSIGNMENT, (_m, key: string) => `${key}${MASK}`);
  return out;
}

/** True if `text` seems to contain a secret. */
export function hasSecrets(text: string): boolean {
  return redactSecrets(text) !== text;
}

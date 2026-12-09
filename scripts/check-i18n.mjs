// Verifies that every locale defines every key used by English, and that every
// static key referenced in the source exists in English. Plural keys (`key_one`,
// `key_other`, …) are compared by their base name. Run with: npm run check:i18n
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const root = new URL("..", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const load = (lang) => JSON.parse(readFileSync(join(root, "locales", lang, "translation.json"), "utf8"));

function flatten(obj, prefix = "", out = new Set()) {
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (typeof v === "string") out.add(key.replace(/_(zero|one|two|few|many|other)$/, ""));
    else flatten(v, key, out);
  }
  return out;
}

/** Placeholder names per base key, merged across plural forms. */
function vars(obj, prefix = "", out = new Map()) {
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (typeof v === "string") {
      const base = key.replace(/_(zero|one|two|few|many|other)$/, "");
      const set = out.get(base) ?? new Set();
      for (const m of v.matchAll(/\{(\w+)\}/g)) set.add(m[1]);
      out.set(base, set);
    } else vars(v, key, out);
  }
  return out;
}

const locales = readdirSync(join(root, "locales"));
const en = flatten(load("en"));
const enVars = vars(load("en"));
let failed = false;

for (const lang of locales.filter((l) => l !== "en")) {
  const keys = flatten(load(lang));
  const missing = [...en].filter((k) => !keys.has(k));
  const extra = [...keys].filter((k) => !en.has(k));
  if (missing.length) {
    failed = true;
    console.error(`[${lang}] missing ${missing.length} keys:\n  ${missing.join("\n  ")}`);
  }
  if (extra.length) console.warn(`[${lang}] unused keys:\n  ${extra.join("\n  ")}`);

  // Every {placeholder} English uses must survive translation. {count} may be left out
  // ("one day" instead of "1 day"), so only it is optional.
  const theirs = vars(load(lang));
  const bad = [];
  for (const [key, want] of enVars) {
    const got = theirs.get(key);
    if (!got) continue;
    const lost = [...want].filter((v) => !got.has(v) && v !== "count");
    const unknown = [...got].filter((v) => !want.has(v));
    if (lost.length || unknown.length) bad.push(`${key}: lost {${lost.join(", ")}} unknown {${unknown.join(", ")}}`);
  }
  if (bad.length) {
    failed = true;
    console.error(`[${lang}] placeholders differ in ${bad.length} keys:\n  ${bad.join("\n  ")}`);
  }
}

// Static keys used in source code: t("a.b.c")
function walk(dir, files = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, files);
    else if (/\.(ts|tsx)$/.test(name) && !name.endsWith(".test.ts")) files.push(p);
  }
  return files;
}
const used = new Set();
for (const file of walk(join(root, "src"))) {
  for (const m of readFileSync(file, "utf8").matchAll(/\bt\(\s*"([a-zA-Z0-9_.]+)"/g)) used.add(m[1]);
}
const unknown = [...used].filter((k) => !en.has(k));
if (unknown.length) {
  failed = true;
  console.error(`Keys used in source but missing from English:\n  ${unknown.join("\n  ")}`);
}

if (failed) process.exit(1);
console.log(`i18n OK: ${en.size} keys, ${locales.length} locales, ${used.size} static references checked.`);

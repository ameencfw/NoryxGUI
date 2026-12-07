import { create } from "zustand";
import en from "../../locales/en/translation.json";
import ar from "../../locales/ar/translation.json";
import ja from "../../locales/ja/translation.json";

export const LANGUAGES = [
  { code: "en", name: "English", dir: "ltr", intl: "en-US" },
  { code: "ar", name: "العربية", dir: "rtl", intl: "ar" },
  { code: "ja", name: "日本語", dir: "ltr", intl: "ja-JP" },
] as const;

export type Language = (typeof LANGUAGES)[number]["code"];
type Dict = { [key: string]: string | Dict };

const dictionaries: Record<Language, Dict> = { en, ar, ja };

export const useLanguage = create<{ lang: Language }>(() => ({ lang: "en" }));

export function isLanguage(v: unknown): v is Language {
  return LANGUAGES.some((l) => l.code === v);
}

export function langMeta(lang: Language) {
  return LANGUAGES.find((l) => l.code === lang)!;
}

export function setLanguage(lang: Language) {
  useLanguage.setState({ lang });
  const meta = langMeta(lang);
  document.documentElement.lang = lang;
  document.documentElement.dir = meta.dir;
}

function lookup(dict: Dict, key: string): string | undefined {
  let node: string | Dict | undefined = dict;
  for (const part of key.split(".")) {
    if (typeof node !== "object" || node === null) return undefined;
    node = node[part];
  }
  return typeof node === "string" ? node : undefined;
}

const pluralRules = new Map<Language, Intl.PluralRules>();

export type Vars = Record<string, string | number>;

/**
 * Translates `key` for `lang`, falling back to English. Supports `{name}` interpolation
 * and plural forms via `key_one`, `key_other`, `key_zero`, ... when `vars.count` is set.
 */
export function translate(lang: Language, key: string, vars?: Vars): string {
  const dict = dictionaries[lang];
  let str: string | undefined;
  if (vars && typeof vars.count === "number") {
    let rules = pluralRules.get(lang);
    if (!rules) pluralRules.set(lang, (rules = new Intl.PluralRules(langMeta(lang).intl)));
    const form = vars.count === 0 ? "zero" : rules.select(vars.count);
    str =
      lookup(dict, `${key}_${form}`) ??
      lookup(dict, `${key}_other`) ??
      lookup(dictionaries.en, `${key}_${rules.select(vars.count) === "one" ? "one" : "other"}`);
  }
  str ??= lookup(dict, key) ?? lookup(dictionaries.en, key) ?? key;
  if (!vars) return str;
  return str.replace(/\{(\w+)\}/g, (m, name: string) => {
    const v = vars[name];
    if (v === undefined) return m;
    return typeof v === "number" ? new Intl.NumberFormat(langMeta(lang).intl).format(v) : v;
  });
}

export type TFunction = (key: string, vars?: Vars) => string;

/** React hook returning a translator bound to the current language. Re-renders on change. */
export function useT(): TFunction {
  const lang = useLanguage((s) => s.lang);
  return (key, vars) => translate(lang, key, vars);
}

/** Non-hook translator for use outside components (stores, notifications). */
export function t(key: string, vars?: Vars): string {
  return translate(useLanguage.getState().lang, key, vars);
}

export function intlLocale(): string {
  return langMeta(useLanguage.getState().lang).intl;
}

/** Picks the best supported language from the OS/browser locale. */
export function detectLanguage(): Language {
  for (const l of navigator.languages ?? [navigator.language]) {
    const code = l.toLowerCase().split("-")[0];
    if (isLanguage(code)) return code;
  }
  return "en";
}

export { dictionaries };

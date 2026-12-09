import { useCallback } from "react";
import { create } from "zustand";
import en from "../../locales/en/translation.json";

/** Listed by name in their own language. English ships in the bundle; the rest load when picked. */
export const LANGUAGES = [
  { code: "en", name: "English", dir: "ltr", intl: "en-US" },
  { code: "es", name: "Español", dir: "ltr", intl: "es" },
  { code: "pt", name: "Português (Brasil)", dir: "ltr", intl: "pt-BR" },
  { code: "fr", name: "Français", dir: "ltr", intl: "fr-FR" },
  { code: "de", name: "Deutsch", dir: "ltr", intl: "de-DE" },
  { code: "it", name: "Italiano", dir: "ltr", intl: "it-IT" },
  { code: "pl", name: "Polski", dir: "ltr", intl: "pl-PL" },
  { code: "tr", name: "Türkçe", dir: "ltr", intl: "tr-TR" },
  { code: "id", name: "Bahasa Indonesia", dir: "ltr", intl: "id-ID" },
  { code: "vi", name: "Tiếng Việt", dir: "ltr", intl: "vi-VN" },
  { code: "ru", name: "Русский", dir: "ltr", intl: "ru-RU" },
  { code: "uk", name: "Українська", dir: "ltr", intl: "uk-UA" },
  { code: "ar", name: "العربية", dir: "rtl", intl: "ar" },
  { code: "hi", name: "हिन्दी", dir: "ltr", intl: "hi-IN" },
  { code: "zh", name: "简体中文", dir: "ltr", intl: "zh-CN" },
  { code: "ja", name: "日本語", dir: "ltr", intl: "ja-JP" },
  { code: "ko", name: "한국어", dir: "ltr", intl: "ko-KR" },
] as const;

export type Language = (typeof LANGUAGES)[number]["code"];
type Dict = { [key: string]: string | Dict };

const dictionaries: Partial<Record<Language, Dict>> = { en };

const loaders = import.meta.glob<{ default: Dict }>([
  "../../locales/*/translation.json",
  "!../../locales/en/translation.json",
]);

/** Loads a language's strings once. Unknown or broken files fall back to English. */
export async function loadLanguage(lang: Language): Promise<void> {
  if (dictionaries[lang]) return;
  const load = loaders[`../../locales/${lang}/translation.json`];
  if (!load) return;
  try {
    dictionaries[lang] = (await load()).default;
  } catch (e) {
    console.error("Could not load language", lang, e);
  }
}

export const useLanguage = create<{ lang: Language }>(() => ({ lang: "en" }));

export function isLanguage(v: unknown): v is Language {
  return LANGUAGES.some((l) => l.code === v);
}

export function langMeta(lang: Language) {
  return LANGUAGES.find((l) => l.code === lang)!;
}

let pending: Language | null = null;

export async function setLanguage(lang: Language) {
  pending = lang;
  await loadLanguage(lang);
  // A newer choice was made while this one loaded.
  if (pending !== lang) return;
  useLanguage.setState({ lang });
  void import("@/lib/native").then(({ native }) => native.setDialogLanguage(lang)).catch(() => {});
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
  const dict = dictionaries[lang] ?? dictionaries.en!;
  let str: string | undefined;
  if (vars && typeof vars.count === "number") {
    let rules = pluralRules.get(lang);
    if (!rules) pluralRules.set(lang, (rules = new Intl.PluralRules(langMeta(lang).intl)));
    const form = rules.select(vars.count);
    str =
      (vars.count === 0 ? lookup(dict, `${key}_zero`) : undefined) ??
      lookup(dict, `${key}_${form}`) ??
      lookup(dict, `${key}_other`) ??
      lookup(en, `${key}_${rules.select(vars.count) === "one" ? "one" : "other"}`);
  }
  str ??= lookup(dict, key) ?? lookup(en, key) ?? key;
  if (!vars) return str;
  return str.replace(/\{(\w+)\}/g, (m, name: string) => {
    const v = vars[name];
    if (v === undefined) return m;
    return typeof v === "number" ? new Intl.NumberFormat(langMeta(lang).intl).format(v) : v;
  });
}

export type TFunction = (key: string, vars?: Vars) => string;

/** React hook returning a translator bound to the current language. Re-renders on change. */
/**
 * React hook returning a translator bound to the current language. The function only
 * changes when the language does, so it is safe in effect dependencies.
 */
export function useT(): TFunction {
  const lang = useLanguage((s) => s.lang);
  return useCallback<TFunction>((key, vars) => translate(lang, key, vars), [lang]);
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
    // Belarusian and Kazakh speakers usually read Russian.
    if (code === "be" || code === "kk") return "ru";
    // Older systems report Indonesian as "in".
    if (code === "in") return "id";
  }
  return "en";
}

export { dictionaries };

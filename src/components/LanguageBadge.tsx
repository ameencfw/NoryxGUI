// A small badge in the language's own script. Used instead of flag emoji, which
// Windows doesn't render, and because languages aren't countries.
const GLYPH: Record<string, string> = {
  en: "En",
  es: "Es",
  pt: "Pt",
  fr: "Fr",
  de: "De",
  it: "It",
  pl: "Pl",
  tr: "Tr",
  id: "Id",
  vi: "Vi",
  ru: "Ру",
  uk: "Ук",
  ar: "ع",
  hi: "हि",
  zh: "中",
  ja: "あ",
  ko: "한",
};

export function LanguageBadge({ code }: { code: string }) {
  return (
    <span
      aria-hidden
      className="inline-flex size-4 items-center justify-center rounded bg-accent-soft text-[9px] leading-none font-bold text-accent"
    >
      {GLYPH[code] ?? code.slice(0, 2)}
    </span>
  );
}

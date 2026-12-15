export type Locale = "en" | "zh-CN" | "zh-TW" | "fr" | "ja" | "ko" | "es" | "de";

export const DEFAULT_LOCALE: Locale = "en";

export interface LocaleInfo {
  code: Locale;
  /** Native endonym displayed in the language switcher */
  nativeLabel: string;
  htmlLang: string;
}

export const LOCALES: readonly LocaleInfo[] = [
  { code: "en", nativeLabel: "English", htmlLang: "en" },
  { code: "zh-CN", nativeLabel: "简体中文", htmlLang: "zh-CN" },
  { code: "zh-TW", nativeLabel: "繁體中文", htmlLang: "zh-TW" },
  { code: "fr", nativeLabel: "Français", htmlLang: "fr" },
  { code: "ja", nativeLabel: "日本語", htmlLang: "ja" },
  { code: "ko", nativeLabel: "한국어", htmlLang: "ko" },
  { code: "es", nativeLabel: "Español", htmlLang: "es" },
  { code: "de", nativeLabel: "Deutsch", htmlLang: "de" },
] as const;

const LOCALE_SET = new Set<string>(LOCALES.map((l) => l.code));

export function isLocale(v: unknown): v is Locale {
  return typeof v === "string" && LOCALE_SET.has(v);
}

export function normalizeLocale(v: unknown): Locale {
  if (isLocale(v)) return v;
  if (typeof v === "string") {
    const low = v.trim().toLowerCase();
    if (low === "zh" || low === "zh-hans" || low.startsWith("zh-cn") || low.startsWith("zh-sg")) return "zh-CN";
    if (low === "zh-hant" || low.startsWith("zh-tw") || low.startsWith("zh-hk") || low.startsWith("zh-mo")) return "zh-TW";
    if (low.startsWith("en")) return "en";
    if (low.startsWith("fr")) return "fr";
    if (low.startsWith("ja")) return "ja";
    if (low.startsWith("ko")) return "ko";
    if (low.startsWith("es")) return "es";
    if (low.startsWith("de")) return "de";
  }
  return DEFAULT_LOCALE;
}

export function localeInfo(locale: Locale): LocaleInfo {
  return LOCALES.find((l) => l.code === locale) ?? LOCALES[0];
}

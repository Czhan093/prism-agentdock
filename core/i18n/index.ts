import { en, type MessageKey, type Messages } from "./en";
import { zhCN } from "./zh-CN";
import { zhTW } from "./zh-TW";
import { fr } from "./fr";
import { ja } from "./ja";
import { ko } from "./ko";
import { es } from "./es";
import { de } from "./de";
import {
  DEFAULT_LOCALE,
  LOCALES,
  isLocale,
  localeInfo,
  normalizeLocale,
  type Locale,
  type LocaleInfo,
} from "./types";

export {
  DEFAULT_LOCALE,
  LOCALES,
  isLocale,
  localeInfo,
  normalizeLocale,
  en,
  type Locale,
  type LocaleInfo,
  type MessageKey,
  type Messages,
};

export const CATALOGS: Record<Locale, Messages> = {
  en,
  "zh-CN": zhCN,
  "zh-TW": zhTW,
  fr,
  ja,
  ko,
  es,
  de,
};

export function getMessages(locale: Locale): Messages {
  return CATALOGS[locale] ?? en;
}

export function t(
  locale: Locale,
  key: MessageKey,
  vars?: Record<string, string | number>,
): string {
  const catalog = CATALOGS[locale] ?? en;
  let text = catalog[key] ?? en[key] ?? key;
  if (vars) {
    for (const [k, v] of Object.entries(vars)) {
      text = text.replaceAll(`{${k}}`, String(v));
    }
  }
  return text;
}

export function localizedDefaultPersona(locale: Locale) {
  return {
    key: "general",
    name: t(locale, "persona.defaultName"),
    summary: t(locale, "persona.defaultSummary"),
    text: t(locale, "persona.defaultText"),
  };
}

export function localizedStarters(locale: Locale): readonly string[] {
  return [
    t(locale, "persona.starter1"),
    t(locale, "persona.starter2"),
    t(locale, "persona.starter3"),
  ];
}

export function localizedGroupStarters(locale: Locale): readonly string[] {
  return [
    t(locale, "persona.groupStarter1"),
    t(locale, "persona.groupStarter2"),
    t(locale, "persona.groupStarter3"),
  ];
}

export function localizedBuiltinTool(id: string, locale: Locale): { label: string; short: string; summary: string } | null {
  switch (id.replace(/^builtin:/, "")) {
    case "web_search":
      return {
        label: t(locale, "tool.web_search.label"),
        short: t(locale, "tool.web_search.short"),
        summary: t(locale, "tool.web_search.summary"),
      };
    case "web_fetch":
      return {
        label: t(locale, "tool.web_fetch.label"),
        short: t(locale, "tool.web_fetch.short"),
        summary: t(locale, "tool.web_fetch.summary"),
      };
    case "read_files":
      return {
        label: t(locale, "tool.read_files.label"),
        short: t(locale, "tool.read_files.short"),
        summary: t(locale, "tool.read_files.summary"),
      };
    case "write_note":
      return {
        label: t(locale, "tool.write_note.label"),
        short: t(locale, "tool.write_note.short"),
        summary: t(locale, "tool.write_note.summary"),
      };
    default:
      return null;
  }
}

export function localizedPresetLabel(id: string, locale: Locale): string {
  switch (id) {
    case "manual":
      return t(locale, "preset.manual");
    case "anthropic":
      return t(locale, "preset.anthropic");
    case "deepseek":
      return t(locale, "preset.deepseek");
    case "gemini":
      return t(locale, "preset.gemini");
    case "openai":
      return t(locale, "preset.openai");
    case "qwen":
      return t(locale, "preset.qwen");
    case "ollama":
      return t(locale, "preset.ollama");
    default:
      return id;
  }
}

export function localizedQwenRegionLabel(id: string, locale: Locale): string {
  switch (id) {
    case "cn":
      return t(locale, "region.cn");
    case "intl":
      return t(locale, "region.intl");
    case "us":
      return t(locale, "region.us");
    case "hk":
      return t(locale, "region.hk");
    default:
      return id;
  }
}

export function formatDate(iso: string, locale: Locale): string {
  try {
    return new Date(iso).toLocaleDateString(localeInfo(locale).htmlLang);
  } catch {
    return iso;
  }
}

export function formatDateTime(iso: string, locale: Locale): string {
  try {
    return new Date(iso).toLocaleString(localeInfo(locale).htmlLang);
  } catch {
    return iso;
  }
}

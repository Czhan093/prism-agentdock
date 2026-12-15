"use client";
import { useCallback } from "react";
import {
  LOCALES,
  formatDate,
  formatDateTime,
  localeInfo,
  localizedBuiltinTool,
  localizedDefaultPersona,
  localizedGroupStarters,
  localizedPresetLabel,
  localizedQwenRegionLabel,
  localizedStarters,
  t as translate,
  type Locale,
  type MessageKey,
} from "@/core/i18n";
import { useStore } from "./store";

export function useI18n() {
  const locale = useStore((s) => s.locale);
  const setLocale = useStore((s) => s.setLocale);
  const t = useCallback(
    (key: MessageKey, vars?: Record<string, string | number>) => translate(locale, key, vars),
    [locale],
  );
  const fmtDate = useCallback((iso: string) => formatDate(iso, locale), [locale]);
  const fmtDateTime = useCallback((iso: string) => formatDateTime(iso, locale), [locale]);
  return {
    locale,
    setLocale,
    locales: LOCALES,
    info: localeInfo(locale),
    t,
    fmtDate,
    fmtDateTime,
    defaultPersona: localizedDefaultPersona(locale),
    starters: localizedStarters(locale),
    groupStarters: localizedGroupStarters(locale),
    builtinTool: (id: string) => localizedBuiltinTool(id, locale),
    presetLabel: (id: string) => localizedPresetLabel(id, locale),
    qwenRegionLabel: (id: string) => localizedQwenRegionLabel(id, locale),
  };
}

export { LOCALES, type Locale, type MessageKey };

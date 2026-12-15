import { afterAll, beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  CATALOGS,
  DEFAULT_LOCALE,
  LOCALES,
  en,
  isLocale,
  localizedDefaultPersona,
  normalizeLocale,
  t,
  type Locale,
} from "@/core/i18n";

let tmpDir = "";
let bootstrapRoute: typeof import("@/app/api/bootstrap/route");
let settingsRoute: typeof import("@/app/api/settings/route");

beforeAll(async () => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "aw-i18n-"));
  process.env.AW_DATA_DIR = tmpDir;
  bootstrapRoute = await import("@/app/api/bootstrap/route");
  settingsRoute = await import("@/app/api/settings/route");
});

afterAll(async () => {
  const { closeDb } = await import("@/server/db");
  closeDb();
  if (tmpDir) {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {}
  }
});

describe("Prism AgentDock i18n", () => {
  it("defaults to English and exposes 8 major languages labeled in their own native language", () => {
    expect(DEFAULT_LOCALE).toBe("en");
    expect(LOCALES.map((l) => [l.code, l.nativeLabel])).toEqual([
      ["en", "English"],
      ["zh-CN", "简体中文"],
      ["zh-TW", "繁體中文"],
      ["fr", "Français"],
      ["ja", "日本語"],
      ["ko", "한국어"],
      ["es", "Español"],
      ["de", "Deutsch"],
    ]);
  });

  it("has complete non-empty key coverage across all 8 language catalogs", () => {
    const enKeys = Object.keys(en).sort();
    for (const info of LOCALES) {
      const cat = CATALOGS[info.code];
      expect(Object.keys(cat).sort()).toEqual(enKeys);
      for (const k of enKeys) {
        const val = cat[k as keyof typeof en];
        expect(typeof val).toBe("string");
        expect(val.length, `${info.code}.${k} should not be empty`).toBeGreaterThan(0);
      }
    }
  });

  it("interpolates variables and normalizes locale variants", () => {
    expect(t("en", "onboarding.chatWithTitle", { name: "Marcus" })).toBe("Chat with Marcus");
    expect(t("zh-CN", "onboarding.chatWithTitle", { name: "小助" })).toBe("和 小助 的对话");
    expect(t("fr", "onboarding.chatWithTitle", { name: "Claire" })).toBe("Chat avec Claire");
    expect(t("ja", "onboarding.chatWithTitle", { name: "ケン" })).toBe("ケン とのチャット");
    expect(t("ko", "onboarding.chatWithTitle", { name: "민수" })).toBe("민수와(과)의 대화");

    expect(normalizeLocale(undefined)).toBe("en");
    expect(normalizeLocale("en-US")).toBe("en");
    expect(normalizeLocale("zh")).toBe("zh-CN");
    expect(normalizeLocale("zh-Hans")).toBe("zh-CN");
    expect(normalizeLocale("zh-HK")).toBe("zh-TW");
    expect(normalizeLocale("zh-Hant")).toBe("zh-TW");
    expect(normalizeLocale("fr-FR")).toBe("fr");
    expect(normalizeLocale("ja-JP")).toBe("ja");
    expect(normalizeLocale("ko-KR")).toBe("ko");
    expect(normalizeLocale("es-ES")).toBe("es");
    expect(normalizeLocale("de-DE")).toBe("de");
    expect(normalizeLocale("unknown-xx")).toBe("en");

    expect(isLocale("zh-CN")).toBe(true);
    expect(isLocale("en")).toBe(true);
    expect(isLocale("xx")).toBe(false);

    expect(localizedDefaultPersona("en").name).toBe("General Assistant");
    expect(localizedDefaultPersona("zh-CN").name).toBe("通用助理");
    expect(localizedDefaultPersona("ja").name).toBe("汎用アシスタント");
  });

  it("defaults /api/bootstrap to en and persists locale changes via /api/settings", async () => {
    const r0 = await bootstrapRoute.GET(
      new Request("http://127.0.0.1/api/bootstrap", { headers: { host: "127.0.0.1:3210", "x-aw-client": "1" } })
    );
    expect(r0.status).toBe(200);
    const b0 = (await r0.json()) as { locale: Locale };
    expect(b0.locale).toBe("en");

    const r1 = await settingsRoute.POST(
      new Request("http://127.0.0.1/api/settings", {
        method: "POST",
        headers: { host: "127.0.0.1:3210", "x-aw-client": "1", "content-type": "application/json" },
        body: JSON.stringify({ locale: "ja" }),
      })
    );
    expect(r1.status).toBe(200);
    const s1 = (await r1.json()) as { locale: Locale };
    expect(s1.locale).toBe("ja");

    const r2 = await bootstrapRoute.GET(
      new Request("http://127.0.0.1/api/bootstrap", { headers: { host: "127.0.0.1:3210", "x-aw-client": "1" } })
    );
    const b2 = (await r2.json()) as { locale: Locale };
    expect(b2.locale).toBe("ja");

    // Invalid locale does not overwrite saved setting
    const r3 = await settingsRoute.POST(
      new Request("http://127.0.0.1/api/settings", {
        method: "POST",
        headers: { host: "127.0.0.1:3210", "x-aw-client": "1", "content-type": "application/json" },
        body: JSON.stringify({ locale: "invalid" }),
      })
    );
    expect(r3.status).toBe(200);
    const s3 = (await r3.json()) as { locale: Locale };
    expect(s3.locale).toBe("ja");
  });
});

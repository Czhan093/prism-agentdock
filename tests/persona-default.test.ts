import { describe, expect, it } from "vitest";
import { DEFAULT_PERSONA_KEY, DEFAULT_PERSONA_TEXT, PERSONA_MAX, PERSONA_TEMPLATES, personaLengthError, startersFor } from "@/core/personas";
import { buildIdentity } from "@/core/context";
import { settleUsage } from "@/core/usage";

describe("平台默认人格", () => {
  it("只有一个系统自带人格“通用助理”，作为默认值", () => {
    expect(PERSONA_TEMPLATES).toHaveLength(1);
    expect(PERSONA_TEMPLATES[0]).toMatchObject({ key: DEFAULT_PERSONA_KEY, name: "通用助理" });
    expect(DEFAULT_PERSONA_TEXT).toBe(PERSONA_TEMPLATES[0].text);
  });

  it("设定少量、在长度上限内，不声称额外能力或权限", () => {
    expect(personaLengthError(DEFAULT_PERSONA_TEXT)).toBeNull();
    expect([...DEFAULT_PERSONA_TEXT].length).toBeLessThan(PERSONA_MAX / 50);
    expect(DEFAULT_PERSONA_TEXT.split("\n").length).toBeLessThanOrEqual(5);
    expect(DEFAULT_PERSONA_TEXT).not.toMatch(/联网|上网|搜索网页|执行代码|读取文件|插件|工具/);
  });

  it("人格文本不写入人格名，助手身份仍由助手名决定", () => {
    expect(DEFAULT_PERSONA_TEXT).not.toContain("通用助理");
    const identity = buildIdentity({ name: "小助手", persona: DEFAULT_PERSONA_TEXT, personaId: null, modelConfigId: null, providerId: "p", model: "m", temperature: null, color: "#000000" });
    expect(identity.startsWith("你是「小助手」。")).toBe(true);
    expect(identity).toContain("## 人格设定\n" + DEFAULT_PERSONA_TEXT);
  });

  it("开场建议对任何人格都给出同一组通用建议（不猜测用户自定义人格）", () => {
    expect(startersFor("任意自定义人格", null)).toEqual(startersFor(DEFAULT_PERSONA_TEXT, DEFAULT_PERSONA_KEY));
    expect(startersFor("x")).toHaveLength(3);
  });
});

describe("请求结束时的用量记录", () => {
  const base = { inputTokens: null, outputTokens: null, cachedInputTokens: null, source: "unknown" as const };
  it("提供商返回实际值：保留实际值", () => {
    const u = settleUsage({ inputTokens: 104, outputTokens: 42, cachedInputTokens: 0, source: "actual" }, { completed: true, estimatedInput: 90, text: "回答" });
    expect(u).toEqual({ inputTokens: 104, outputTokens: 42, cachedInputTokens: 0, source: "actual" });
  });
  it("被停止且已有生成文字：按上下文和文字估算，标为估算（不再是“未知”）", () => {
    const u = settleUsage(base, { completed: false, estimatedInput: 142, text: "已经生成的一部分回答内容" });
    expect(u.source).toBe("estimated");
    expect(u.inputTokens).toBe(142);
    expect(u.outputTokens).toBeGreaterThan(0);
  });
  it("没有生成任何文字的失败：保持“未知”，不当作 0", () => {
    const u = settleUsage(base, { completed: false, estimatedInput: 100, text: "" });
    expect(u.source).toBe("unknown");
    expect(u.outputTokens).toBeNull();
  });
  it("正常完成但提供商没有返回：估算", () => {
    const u = settleUsage({ ...base, source: "estimated", inputTokens: 90 }, { completed: true, estimatedInput: 90, text: "完整回答" });
    expect(u).toMatchObject({ source: "estimated", inputTokens: 90 });
    expect(u.outputTokens).toBeGreaterThan(0);
  });
});

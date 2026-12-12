import { beforeAll, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

let repo: typeof import("@/server/repo");
let parseAgent: typeof import("@/server/validate").parseAgent;

beforeAll(async () => {
  process.env.AW_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "aw-config-"));
  repo = await import("@/server/repo");
  parseAgent = (await import("@/server/validate")).parseAgent;
});

describe("连接 / 模型 / 人格 / 助手", () => {
  it("同一连接可配置多个模型；重复模型 ID 不重复创建", () => {
    const p = repo.createProvider({ kind: "mock", name: "M", baseUrl: "mock://local" });
    const a = repo.createModel({ providerId: p.id, modelId: "mock-1" });
    const b = repo.createModel({ providerId: p.id, modelId: "mock-fast", displayName: "快速" });
    const again = repo.createModel({ providerId: p.id, modelId: " mock-1 " });
    expect(a.existed).toBe(false);
    expect(again.existed).toBe(true);
    expect(again.model.id).toBe(a.model.id);
    expect(repo.listModels(p.id).map((m) => m.displayName)).toEqual(["mock-1", "快速"]);
    expect(b.model.params.temperature).toBe("unknown");
  });

  it("同一模型可创建多个不同人格的助手；快照从模型配置解析", () => {
    const p = repo.createProvider({ kind: "mock", name: "M2", baseUrl: "mock://local" });
    const m = repo.createModel({ providerId: p.id, modelId: "mock-1" }).model;
    const x = repo.saveAgent(null, parseAgent({ name: "研究员", modelConfigId: m.id, persona: "严谨", color: "#111111" }));
    const y = repo.saveAgent(null, parseAgent({ name: "导师", modelConfigId: m.id, persona: "耐心", color: "#222222" }));
    expect(x.modelConfigId).toBe(m.id);
    expect(y.modelConfigId).toBe(m.id);
    expect([x.persona, y.persona]).toEqual(["严谨", "耐心"]);
    expect(x.providerId).toBe(p.id);
    expect(x.model).toBe("mock-1");
  });

  it("未知或不支持的温度不会保存；声明支持后才保存", () => {
    const p = repo.createProvider({ kind: "mock", name: "M3", baseUrl: "mock://local" });
    const m = repo.createModel({ providerId: p.id, modelId: "t-1" }).model;
    expect(parseAgent({ name: "a", modelConfigId: m.id, temperature: 0.3 }).temperature).toBeNull();
    repo.updateModel(m.id, { params: { temperature: "unsupported" } });
    expect(parseAgent({ name: "a", modelConfigId: m.id, temperature: 0.3 }).temperature).toBeNull();
    repo.updateModel(m.id, { params: { temperature: "supported" } });
    expect(parseAgent({ name: "a", modelConfigId: m.id, temperature: 0.3 }).temperature).toBe(0.3);
  });

  it("停用的模型不能被新助手选择", () => {
    const p = repo.createProvider({ kind: "mock", name: "M4", baseUrl: "mock://local" });
    const m = repo.createModel({ providerId: p.id, modelId: "off" }).model;
    repo.updateModel(m.id, { enabled: false });
    expect(() => parseAgent({ name: "a", modelConfigId: m.id })).toThrow(/停用/);
  });

  it("修改人格模板不改变已有助手与会话快照", () => {
    const p = repo.createProvider({ kind: "mock", name: "M5", baseUrl: "mock://local" });
    const m = repo.createModel({ providerId: p.id, modelId: "mock-1" }).model;
    const persona = repo.savePersona(null, { name: "我的人格", text: "版本一" });
    const a = repo.saveAgent(null, parseAgent({ name: "A", modelConfigId: m.id, personaId: persona.id, persona: persona.text }));
    const c = repo.createConversation(a.id, "tab");
    repo.savePersona(persona.id, { name: "我的人格", text: "版本二" });
    expect(repo.getPersona(persona.id)!.text).toBe("版本二");
    expect(repo.getAgent(a.id)!.persona).toBe("版本一");
    expect(repo.getAgent(a.id)!.revision).toBe(1);
    expect(repo.getConversation(c.id)!.snapshot.persona).toBe("版本一");
  });
});

describe("复核缺陷 2026-11-03", () => {
  it("D3：人格在上限内完整保存（末尾规则不丢）", () => {
    const p = repo.createProvider({ kind: "mock", name: "D3", baseUrl: "mock://local" });
    const m = repo.createModel({ providerId: p.id, modelId: "mock-1" }).model;
    const text = "x".repeat(12000) + "IMPORTANT END RULE";
    const parsed = parseAgent({ name: "A", modelConfigId: m.id, persona: text });
    expect(parsed.persona).toBe(text);
    const saved = repo.saveAgent(null, parsed);
    expect(repo.getAgent(saved.id)!.persona.endsWith("IMPORTANT END RULE")).toBe(true);
  });

  it("D3：人格超过上限时明确拒绝（助手与人格模板一致），不截断", async () => {
    const { PERSONA_MAX } = await import("@/core/personas");
    const p = repo.createProvider({ kind: "mock", name: "D3b", baseUrl: "mock://local" });
    const m = repo.createModel({ providerId: p.id, modelId: "mock-1" }).model;
    const tooLong = "y".repeat(PERSONA_MAX + 1);
    expect(() => parseAgent({ name: "A", modelConfigId: m.id, persona: tooLong })).toThrow(/上限/);
    expect(() => repo.savePersona(null, { name: "长人格", text: tooLong })).toThrow(/上限/);
    const atLimit = "z".repeat(PERSONA_MAX);
    expect(parseAgent({ name: "A", modelConfigId: m.id, persona: atLimit }).persona).toBe(atLimit);
    expect(repo.savePersona(null, { name: "刚好", text: atLimit }).text).toBe(atLimit);
  });

  it("D2：旧会话快照仍使用的连接不能删除，并说明关联会话", async () => {
    const p1 = repo.createProvider({ kind: "mock", name: "old", baseUrl: "mock://local" });
    const m1 = repo.createModel({ providerId: p1.id, modelId: "mock-1" }).model;
    const a = repo.saveAgent(null, parseAgent({ name: "A", modelConfigId: m1.id, persona: "hello" }));
    const c = repo.createConversation(a.id, "旧的对话");
    const p2 = repo.createProvider({ kind: "mock", name: "new", baseUrl: "mock://local" });
    const m2 = repo.createModel({ providerId: p2.id, modelId: "mock-2" }).model;
    repo.saveAgent(a.id, parseAgent({ name: "A", modelConfigId: m2.id, persona: "hello" }));
    const { DELETE } = await import("@/app/api/providers/[id]/route");
    const del = () =>
      DELETE(new Request(`http://127.0.0.1:3210/api/providers/${p1.id}`, { method: "DELETE", headers: { host: "127.0.0.1:3210", "x-aw-client": "1" } }), {
        params: Promise.resolve({ id: p1.id }),
      });
    const res = await del();
    expect(res.status).toBe(409);
    const body = (await res.json()) as { error: string };
    expect(body.error).toContain("旧的对话");
    expect(repo.getProvider(p1.id)).not.toBeNull();
    expect(repo.getConversation(c.id)!.snapshot.providerId).toBe(p1.id); // 不擅自替旧会话换模型

    // 用户显式把旧会话改用新设定后，连接不再被引用，可以删除
    repo.updateConversation(c.id, { applyLatestAgent: true });
    expect((await del()).status).toBe(200);
    expect(repo.getProvider(p1.id)).toBeNull();
  });

  it("D2：已删除助手留下的历史会话同样阻止删除连接", async () => {
    const p = repo.createProvider({ kind: "mock", name: "orphan", baseUrl: "mock://local" });
    const m = repo.createModel({ providerId: p.id, modelId: "mock-1" }).model;
    const a = repo.saveAgent(null, parseAgent({ name: "B", modelConfigId: m.id, persona: "x" }));
    repo.createConversation(a.id, "孤立的对话");
    repo.deleteAgent(a.id);
    const { DELETE } = await import("@/app/api/providers/[id]/route");
    const res = await DELETE(new Request(`http://127.0.0.1:3210/api/providers/${p.id}`, { method: "DELETE", headers: { host: "127.0.0.1:3210", "x-aw-client": "1" } }), {
      params: Promise.resolve({ id: p.id }),
    });
    expect(res.status).toBe(409);
    expect(repo.getProvider(p.id)).not.toBeNull();
  });
});

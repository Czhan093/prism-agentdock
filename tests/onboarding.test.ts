import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/**
 * 引导流程：返回修改不重复创建。客户端步骤逻辑（lib/onboarding）通过 fetch 打到真实的路由处理器，
 * 数据落在临时数据库。
 */
type Handler = (req: Request, ctx: { params: Promise<{ id: string }> }) => Promise<Response>;
let routes: { re: RegExp; mod: Record<string, Handler> }[];
let flow: typeof import("@/lib/onboarding");
let repo: typeof import("@/server/repo");
let secrets: typeof import("@/server/secrets");

beforeAll(async () => {
  process.env.AW_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "aw-onboard-"));
  routes = [
    { re: /^\/api\/providers$/, mod: await import("@/app/api/providers/route") },
    { re: /^\/api\/providers\/([^/]+)$/, mod: await import("@/app/api/providers/[id]/route") },
    { re: /^\/api\/models$/, mod: await import("@/app/api/models/route") },
    { re: /^\/api\/models\/([^/]+)$/, mod: await import("@/app/api/models/[id]/route") },
    { re: /^\/api\/agents$/, mod: await import("@/app/api/agents/route") },
    { re: /^\/api\/agents\/([^/]+)$/, mod: await import("@/app/api/agents/[id]/route") },
    { re: /^\/api\/settings$/, mod: await import("@/app/api/settings/route") },
  ] as never;
  vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
    const u = new URL(url, "http://127.0.0.1:3210");
    for (const r of routes) {
      const m = r.re.exec(u.pathname);
      if (!m) continue;
      const method = (init.method ?? "GET").toUpperCase();
      const req = new Request(u, { ...init, method, headers: { ...(init.headers as Record<string, string>), host: "127.0.0.1:3210" } });
      return r.mod[method](req, { params: Promise.resolve({ id: m[1] }) });
    }
    throw new Error(`no route ${u.pathname}`);
  });
  flow = await import("@/lib/onboarding");
  repo = await import("@/server/repo");
  secrets = await import("@/server/secrets");
});
afterAll(() => vi.unstubAllGlobals());

const count = () => ({ providers: repo.listProviders().length, models: repo.listModels().length, agents: repo.listAgents().length });

describe("首次配置：返回修改不重复创建", () => {
  it("配置 API → 模型 → 助手，返回各步修改后仍只有一份实体", async () => {
    // 第一次走完
    let ids = await flow.providerStep({}, { kind: "mock", name: "演示", baseUrl: "", apiKey: "" }, null);
    let provider = repo.getProvider(ids.providerId!)!;
    let r = await flow.modelStep(ids, { modelId: "mock-1", displayName: "", temperature: "unknown" }, provider.id, null);
    ids = r.ids;
    const persona = { source: { kind: "template" as const, key: "researcher" }, text: "严谨" };
    let a = await flow.assistantStep(ids, { name: "Marcus", color: "#334155", modelConfigId: r.model.id, persona, temperature: null, memoryAuto: true, toolsEnabled: false, allowedToolIds: [] }, null);
    ids = a.ids;
    expect(count()).toEqual({ providers: 1, models: 1, agents: 1 });

    // 返回第 1 步改名：更新同一连接
    ids = await flow.providerStep(ids, { kind: "mock", name: "演示（改）", baseUrl: "", apiKey: "" }, provider);
    provider = repo.getProvider(ids.providerId!)!;
    expect(provider.name).toBe("演示（改）");

    // 返回第 2 步改模型 ID：更新同一模型配置；因已有助手使用，服务端拒绝修改 ID，需要先处理
    await expect(flow.modelStep(ids, { modelId: "mock-fast", displayName: "", temperature: "unknown" }, provider.id, repo.getModel(ids.modelConfigId!))).rejects.toThrow(/已有助手使用/);
    // 只改显示名称与参数：更新同一模型
    r = await flow.modelStep(ids, { modelId: "mock-1", displayName: "演示模型", temperature: "supported" }, provider.id, repo.getModel(ids.modelConfigId!));
    expect(r.modelChanged).toBe(false);
    expect(r.model.id).toBe(ids.modelConfigId);
    expect(r.model.displayName).toBe("演示模型");

    // 返回第 3 步改人格：同一助手生成新版本
    a = await flow.assistantStep(ids, { name: "Marcus", color: "#334155", modelConfigId: r.model.id, persona: { ...persona, text: "严谨且简洁" }, temperature: 0.5, memoryAuto: true, toolsEnabled: false, allowedToolIds: [] }, repo.getAgent(ids.assistantId!));
    expect(a.assistant.id).toBe(ids.assistantId);
    expect(a.assistant.revision).toBe(2);
    expect(a.assistant.persona).toBe("严谨且简洁");
    expect(a.assistant.temperature).toBe(0.5);

    expect(count()).toEqual({ providers: 1, models: 1, agents: 1 });
  });

  it("助手创建前返回修改模型 ID：同一模型配置更新 ID，不新建", async () => {
    const before = count();
    const ids = await flow.providerStep({}, { kind: "mock", name: "P2", baseUrl: "", apiKey: "" }, null);
    const r1 = await flow.modelStep(ids, { modelId: "mock-1", displayName: "", temperature: "unknown" }, ids.providerId!, null);
    const r2 = await flow.modelStep(r1.ids, { modelId: "mock-fast", displayName: "", temperature: "unknown" }, ids.providerId!, r1.model);
    expect(r2.model.id).toBe(r1.model.id);
    expect(r2.model.modelId).toBe("mock-fast");
    expect(r2.modelChanged).toBe(true);
    expect(count()).toEqual({ providers: before.providers + 1, models: before.models + 1, agents: before.agents });
  });

  it("引导草稿只保存实体 ID 与步骤号，密钥只进内存", async () => {
    const ids = await flow.providerStep({}, { kind: "openai", name: "OA", baseUrl: "https://api.openai.com/v1", apiKey: "sk-test-secret-123" }, null);
    await flow.persistDraft({ ...ids, junk: "sk-test-secret-123" } as never, 2);
    const saved = repo.getSetting("onboardingDraft")!;
    expect(JSON.parse(saved)).toEqual({ providerId: ids.providerId, step: 2 });
    expect(saved).not.toContain("sk-test");
    expect(secrets.getSecret(ids.providerId!)).toBe("sk-test-secret-123");
    const dbFile = fs.readFileSync(path.join(process.env.AW_DATA_DIR!, "workspace.db"));
    const wal = path.join(process.env.AW_DATA_DIR!, "workspace.db-wal");
    const all = Buffer.concat([dbFile, fs.existsSync(wal) ? fs.readFileSync(wal) : Buffer.alloc(0)]);
    expect(all.includes(Buffer.from("sk-test-secret-123"))).toBe(false);
  });
});

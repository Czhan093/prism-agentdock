import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { effectiveAgentToolIds } from "@/core/tools";

let repo: typeof import("@/server/repo");
let runs: typeof import("@/server/runs");
let secrets: typeof import("@/server/secrets");
let tools: typeof import("@/server/tools");
let mcp: typeof import("@/server/mcp");
let memChain: typeof import("@/server/memory-chain");
let handoffSummarize: typeof import("@/app/api/handoffs/summarize/route");

const tempDirs: string[] = [];
function mkTemp(prefix: string) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(d);
  return d;
}

beforeAll(async () => {
  process.env.AW_DATA_DIR = mkTemp("aw-next-");
  repo = await import("@/server/repo");
  runs = await import("@/server/runs");
  secrets = await import("@/server/secrets");
  tools = await import("@/server/tools");
  mcp = await import("@/server/mcp");
  memChain = await import("@/server/memory-chain");
  handoffSummarize = await import("@/app/api/handoffs/summarize/route");
});

afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.AW_VAULT_URL;
  delete process.env.AW_VAULT_TOKEN;
  secrets.resetVaultStateForTest();
});

afterAll(async () => {
  const { closeDb } = await import("@/server/db");
  closeDb();
  for (const d of tempDirs) {
    try {
      fs.rmSync(d, { recursive: true, force: true });
    } catch {}
  }
});

describe("1. 群聊动态增减成员、调整顺序与协作小组模板", () => {
  it("动态增减与调整群聊成员顺序：老成员保留快照，新成员用最新设定", () => {
    const p = repo.createProvider({ kind: "mock", name: "演示", baseUrl: "mock://local" });
    const m = repo.createModel({ providerId: p.id, modelId: "mock-1" }).model;
    const mk = (name: string) =>
      repo.saveAgent(null, { name, persona: `${name}设定`, personaId: null, modelConfigId: m.id, providerId: p.id, model: "mock-1", temperature: null, color: "#3b82f6" });
    const a1 = mk("研究员");
    const a2 = mk("设计师");
    const a3 = mk("评审员");

    const g = repo.createGroupConversation({ title: "产品群", groupGoal: "产出方案", agentIds: [a1.id, a2.id] });
    expect(g.participants.map((x) => x.agentId)).toEqual([a1.id, a2.id]);

    // 修改研究员人格但不同步群聊
    repo.saveAgent(a1.id, { ...repo.agentConfigOf(a1), persona: "新版研究员设定" });

    // 拉入评审员并调整顺序为：设计师 → 评审员 → 研究员
    const updated = repo.updateConversation(g.id, { participantAgentIds: [a2.id, a3.id, a1.id] });
    expect(updated.participants.map((x) => x.agentId)).toEqual([a2.id, a3.id, a1.id]);
    expect(updated.participants[2].agentRevision).toBe(1); // 老成员保留原快照
    expect(updated.participants[1].snapshot.name).toBe("评审员");

    // 保存为协作小组模板并验证增删改查
    const tpl = repo.saveGroupTemplate(null, { name: "产品铁三角", goal: "先设计再评审", agentIds: [a2.id, a3.id, a1.id] });
    expect(repo.listGroupTemplates().some((x) => x.id === tpl.id && x.agentIds.length === 3)).toBe(true);
    repo.deleteGroupTemplate(tpl.id);
    expect(repo.getGroupTemplate(tpl.id)).toBeNull();
  });
});

describe("2. 可选系统加密记住密钥（DPAPI 保险库协议）与专用辅助模型 / AI 交接摘要", () => {
  it("通过保险库保存密钥后，重启清空内存可自动恢复，清除后不再恢复", async () => {
    const encryptedStore = new Map<string, string>();
    const vaultToken = "test-vault-token-123";
    const srv = http.createServer((req, res) => {
      if (req.headers["x-aw-vault"] !== vaultToken) {
        res.writeHead(403);
        res.end();
        return;
      }
      const u = new URL(req.url || "/", "http://127.0.0.1");
      if (req.method === "GET") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ entries: Object.fromEntries(encryptedStore) }));
      } else if (req.method === "PUT") {
        let body = "";
        req.on("data", (c) => (body += c));
        req.on("end", () => {
          const { id, key } = JSON.parse(body);
          encryptedStore.set(id, key);
          res.writeHead(200);
          res.end('{"ok":true}');
        });
      } else if (req.method === "DELETE") {
        const id = u.searchParams.get("id");
        if (id) encryptedStore.delete(id);
        else encryptedStore.clear();
        res.writeHead(200);
        res.end('{"ok":true}');
      }
    });
    await new Promise<void>((r) => srv.listen(0, "127.0.0.1", () => r()));
    const port = (srv.address() as { port: number }).port;
    try {
      process.env.AW_VAULT_URL = `http://127.0.0.1:${port}`;
      process.env.AW_VAULT_TOKEN = vaultToken;
      secrets.resetVaultStateForTest();

      await secrets.saveSecret("prov-dpapi", "sk-remembered-999", true);
      expect(secrets.isRemembered("prov-dpapi")).toBe(true);
      expect(encryptedStore.get("prov-dpapi")).toBe("sk-remembered-999");

      // 模拟重启：清空内存与加载标记，再从保险库恢复
      secrets.setSecret("prov-dpapi", "");
      (globalThis as unknown as { __awSecrets?: Map<string, string> }).__awSecrets?.delete("prov-dpapi");
      secrets.resetVaultStateForTest();
      expect(secrets.hasSecret("prov-dpapi")).toBe(false);

      await secrets.ensureSecretsLoaded();
      expect(secrets.getSecret("prov-dpapi")).toBe("sk-remembered-999");
      expect(secrets.isRemembered("prov-dpapi")).toBe(true);

      // 清除全部记住的密钥
      await secrets.clearAllRemembered(true);
      expect(secrets.hasSecret("prov-dpapi")).toBe(false);
      expect(encryptedStore.size).toBe(0);
    } finally {
      srv.close();
    }
  });

  it("设置专用辅助模型后，记忆整理与 AI 交接摘要均优先使用它", async () => {
    const pMain = repo.createProvider({ kind: "mock", name: "主模型连接", baseUrl: "mock://local" });
    const mMain = repo.createModel({ providerId: pMain.id, modelId: "mock-main" }).model;
    const pCheap = repo.createProvider({ kind: "mock", name: "便宜模型连接", baseUrl: "mock://local" });
    const mCheap = repo.createModel({ providerId: pCheap.id, modelId: "mock-cheap" }).model;

    const a = repo.saveAgent(null, { name: "主助手", persona: "p", personaId: null, modelConfigId: mMain.id, providerId: pMain.id, model: "mock-main", temperature: null, color: "#111111" });
    const c = repo.createConversation(a.id, "长讨论");

    // 未指定时走主模型
    repo.setUtilityModelId(null);
    const a1 = memChain.resolveUtilityAccess(c);
    expect("model" in a1 && a1.model).toBe("mock-main");

    // 指定专用辅助模型后走便宜模型
    repo.setUtilityModelId(mCheap.id);
    const a2 = memChain.resolveUtilityAccess(c);
    expect("model" in a2 && a2.model).toBe("mock-cheap");

    // AI 提炼交接摘要接口也走辅助模型，并记录 handoff 用量
    repo.setSetting("locale", "zh-CN");
    const res = await handoffSummarize.POST(
      new Request("http://127.0.0.1/api/handoffs/summarize", {
        method: "POST",
        headers: { host: "127.0.0.1:3210", "x-aw-client": "1", "content-type": "application/json" },
        body: JSON.stringify({ sourceConversationId: c.id, content: "**研究员：**\n结论一：采用便携式设计。\n结论二：预算控制在 500 元内。", task: "设计外观" }),
      })
    );
    expect(res.status).toBe(200);
    const data = (await res.json()) as { summary: string; model: string };
    expect(data.model).toBe("mock-cheap");
    expect(data.summary).toContain("核心结论");
  });
});

describe("3. 内置工具安全沙盒、MCP 插件接入与群聊分头干活", () => {
  it("路径沙盒拦截越权目录与可执行文件写入；网址校验拦截内网/本机 SSRF", () => {
    const safeDir = mkTemp("aw-safe-dir-");
    const outsideDir = mkTemp("aw-outside-dir-");
    fs.writeFileSync(path.join(safeDir, "notes.md"), "项目计划：第一周完成原型", "utf8");
    fs.writeFileSync(path.join(outsideDir, "secret.txt"), "不应被读取", "utf8");

    expect(() => tools.resolveSafePath("notes.md", [])).toThrow(/还没有配置允许访问的本地文件夹/);
    expect(tools.resolveSafePath("notes.md", [safeDir])).toBe(fs.realpathSync(path.join(safeDir, "notes.md")));
    expect(() => tools.resolveSafePath(path.join(outsideDir, "secret.txt"), [safeDir])).toThrow(/无权访问/);
    expect(() => tools.resolveSafePath("../outside.txt", [safeDir])).toThrow(/无权访问/);
    expect(() => tools.resolveSafePath("evil.ps1", [safeDir], { forWrite: true })).toThrow(/不允许写入可执行/);

    expect(() => tools.validatePublicUrl("http://127.0.0.1:3210/api/bootstrap")).toThrow(/不允许访问本机或内网/);
    expect(() => tools.validatePublicUrl("http://192.168.1.1/admin")).toThrow(/不允许访问本机或内网/);
    expect(() => tools.validatePublicUrl("http://169.254.169.254/latest/meta-data")).toThrow(/不允许访问本机或内网/);
    expect(tools.validatePublicUrl("https://example.com/docs").hostname).toBe("example.com");
  });

  it("新增工具或插件默认不授权；仅当助手开启并勾选后才生效", () => {
    const settings = { enabledBuiltins: ["builtin:web_search", "builtin:read_files"] as ("builtin:web_search" | "builtin:read_files")[], allowedDirs: [] };
    const defaultAgent = { tools: undefined };
    expect(effectiveAgentToolIds(defaultAgent, settings, [])).toEqual([]);

    const scopedAgent = { tools: { enabled: true, allowedIds: ["builtin:read_files"] } };
    expect(effectiveAgentToolIds(scopedAgent, settings, [])).toEqual(["builtin:read_files"]);
  });

  it("HTTP MCP 服务器工具发现与调用", async () => {
    const srv = http.createServer((req, res) => {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        const rpc = JSON.parse(body) as { id: number; method: string; params?: { name?: string; arguments?: { topic?: string } } };
        res.writeHead(200, { "content-type": "application/json", "mcp-session-id": "sess-1" });
        if (rpc.method === "initialize") {
          res.end(JSON.stringify({ jsonrpc: "2.0", id: rpc.id, result: { protocolVersion: "2024-11-05", capabilities: {} } }));
        } else if (rpc.method === "tools/list") {
          res.end(
            JSON.stringify({
              jsonrpc: "2.0",
              id: rpc.id,
              result: { tools: [{ name: "lookup_kb", description: "查询知识库", inputSchema: { type: "object", properties: { topic: { type: "string" } } } }] },
            })
          );
        } else if (rpc.method === "tools/call") {
          res.end(JSON.stringify({ jsonrpc: "2.0", id: rpc.id, result: { content: [{ type: "text", text: `知识库命中：${rpc.params?.arguments?.topic}` }] } }));
        }
      });
    });
    await new Promise<void>((r) => srv.listen(0, "127.0.0.1", () => r()));
    const port = (srv.address() as { port: number }).port;
    try {
      const saved = repo.saveMcpServer(null, { name: "内部知识库", transport: "http", url: `http://127.0.0.1:${port}/mcp`, enabled: true });
      const discovered = await mcp.discoverMcpTools(saved);
      expect(discovered).toHaveLength(1);
      expect(discovered[0].name).toBe("lookup_kb");
      const updated = repo.updateMcpServerTools(saved.id, discovered, null)!;
      const out = await mcp.callMcpTool(updated, "lookup_kb", { topic: "定价策略" });
      expect(out).toBe("知识库命中：定价策略");
    } finally {
      srv.close();
    }
  });

  it("群聊分头干活：有读文件权限的助手自动调工具读本地文件，无权限的助手不触发工具调用", async () => {
    const safeDir = mkTemp("aw-group-files-");
    fs.writeFileSync(path.join(safeDir, "brief.md"), "核心目标：做一个极简咖啡工具", "utf8");
    repo.setToolsSettings({ enabledBuiltins: ["builtin:read_files"], allowedDirs: [safeDir] });

    const p = repo.createProvider({ kind: "mock", name: "演示工具", baseUrl: "mock://local" });
    const m = repo.createModel({ providerId: p.id, modelId: "mock-1" }).model;
    const reader = repo.saveAgent(null, {
      name: "资料员",
      persona: "负责读取本地文件",
      personaId: null,
      modelConfigId: m.id,
      providerId: p.id,
      model: "mock-1",
      temperature: null,
      color: "#3b82f6",
      tools: { enabled: true, allowedIds: ["builtin:read_files"] },
    });
    const reviewer = repo.saveAgent(null, {
      name: "评审员",
      persona: "只做方案评审，不操作本地文件",
      personaId: null,
      modelConfigId: m.id,
      providerId: p.id,
      model: "mock-1",
      temperature: null,
      color: "#ef4444",
      tools: { enabled: false, allowedIds: [] },
    });

    const g = repo.createGroupConversation({ title: "分工测试群", agentIds: [reader.id, reviewer.id] });
    const relay = runs.startGroupRelay({
      conversationId: g.id,
      clientRequestId: "tool-group-1",
      userMessage: { content: "请先读取本地目录里的文件，然后评审员给出建议" },
      speakerAgentIds: [reader.id, reviewer.id],
    });

    await new Promise<void>((res) => {
      relay.subscribe((e) => {
        if (e.type === "relay_done") res();
      });
    });

    const msgs = repo.listMessages(g.id).filter((x) => x.role === "assistant");
    expect(msgs).toHaveLength(2);
    // 资料员实际调用了 read_local_files 并把结果记录在 meta.toolCalls 中
    expect(msgs[0].meta.toolCalls?.length).toBe(1);
    expect(msgs[0].meta.toolCalls?.[0].name).toBe("read_local_files");
    expect(msgs[0].meta.toolCalls?.[0].ok).toBe(true);
    expect(msgs[0].meta.toolCalls?.[0].result).toContain(safeDir);
    // 评审员没有工具权限，不调用任何工具
    expect(msgs[1].meta.toolCalls).toBeUndefined();
  }, 15_000);
});

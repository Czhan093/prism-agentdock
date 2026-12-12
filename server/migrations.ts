import type { DatabaseSync } from "node:sqlite";
import { legacyPersonaText } from "@/core/personas";

type Row = Record<string, unknown>;
const now = () => new Date().toISOString();
const uid = () => crypto.randomUUID();

/**
 * v2：拆分 API 连接 / 模型配置 / 人格 / 助手。
 * - 为旧 Agent 使用过的 (连接, 模型 ID) 创建模型配置（保留原模型 ID，启用）。
 * - 每个旧 Agent 的角色与规则合并为一份同名人格，并写入助手配置。
 * - 助手当前版本原位补充新字段，不增加版本号：语义不变，避免已有会话被提示“设定已更新”。
 * - 会话快照、消息与历史不修改；旧快照继续按 role/rules 组装身份。
 */
export function migrateV2(db: DatabaseSync) {
  db.exec(`
    CREATE TABLE model_configs (
      id TEXT PRIMARY KEY, provider_id TEXT NOT NULL REFERENCES providers(id),
      model_id TEXT NOT NULL, display_name TEXT NOT NULL, enabled INTEGER NOT NULL DEFAULT 1,
      params TEXT NOT NULL DEFAULT '{"temperature":"unknown"}',
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
      UNIQUE (provider_id, model_id)
    );
    CREATE TABLE personas (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, text TEXT NOT NULL, template_key TEXT,
      deleted INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
  `);

  const t = now();
  const modelKey = new Map<string, string>();
  const ensureModel = (providerId: string, modelId: string, temperatureUsed: boolean) => {
    const k = `${providerId}\u0000${modelId}`;
    let id = modelKey.get(k);
    if (!id) {
      id = uid();
      modelKey.set(k, id);
      // 旧版曾对该模型设置过温度，则视为已确认支持；否则为未知
      const params = JSON.stringify({ temperature: temperatureUsed ? "supported" : "unknown" });
      db.prepare("INSERT INTO model_configs(id,provider_id,model_id,display_name,enabled,params,created_at,updated_at) VALUES(?,?,?,?,1,?,?,?)").run(
        id, providerId, modelId, modelId, params, t, t
      );
    } else if (temperatureUsed) {
      db.prepare(`UPDATE model_configs SET params='{"temperature":"supported"}' WHERE id=?`).run(id);
    }
    return id;
  };

  const providerIds = new Set((db.prepare("SELECT id FROM providers").all() as Row[]).map((r) => String(r.id)));
  const agents = db.prepare("SELECT id, revision, config FROM agents").all() as Row[];
  for (const a of agents) {
    const cfg = JSON.parse(String(a.config)) as Record<string, unknown>;
    const role = typeof cfg.role === "string" ? cfg.role : "";
    const rules = typeof cfg.rules === "string" ? cfg.rules : "";
    const providerId = String(cfg.providerId ?? "");
    const model = String(cfg.model ?? "");
    const modelConfigId = providerIds.has(providerId) && model ? ensureModel(providerId, model, cfg.temperature != null) : null;

    const personaText = legacyPersonaText(role, rules);
    let personaId: string | null = null;
    if (personaText) {
      personaId = uid();
      db.prepare("INSERT INTO personas(id,name,text,template_key,created_at,updated_at) VALUES(?,?,?,NULL,?,?)").run(
        personaId, `${String(cfg.name ?? "助手")} 的人格`, personaText, t, t
      );
    }
    // 保留 role/rules 原字段；新增 persona 字段供之后新建的会话使用
    const next = { ...cfg, persona: personaText, personaId, modelConfigId };
    const s = JSON.stringify(next);
    db.prepare("UPDATE agents SET config=? WHERE id=?").run(s, String(a.id));
    db.prepare("UPDATE agent_revisions SET config=? WHERE agent_id=? AND revision=?").run(s, String(a.id), Number(a.revision));
  }
}

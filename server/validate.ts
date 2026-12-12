import "server-only";
import type { AgentConfig } from "@/core/types";
import { getModel, getProvider } from "./repo";
import { personaLengthError } from "@/core/personas";

type AgentInput = Partial<AgentConfig>;

/**
 * 助手配置校验：必须选择一个已启用的模型配置；连接与模型 ID 由模型配置解析写入快照。
 * 温度只在模型配置声明“支持”时保存，未知/不支持的参数不会发送。
 */
export function parseAgent(b: AgentInput): AgentConfig {
  const name = (b.name ?? "").trim();
  if (!name) throw new Error("请给助手起个名字");
  if (name.length > 40) throw new Error("名字最多 40 个字符");
  if (!b.modelConfigId) throw new Error("请选择模型");
  const m = getModel(b.modelConfigId);
  if (!m) throw new Error("模型配置不存在");
  if (!m.enabled) throw new Error(`模型「${m.displayName}」已停用，请先在“模型与 API”中启用`);
  if (!getProvider(m.providerId)) throw new Error("模型所属的 API 连接不存在");
  const persona = b.persona ?? "";
  const tooLong = personaLengthError(persona);
  if (tooLong) throw new Error(tooLong);
  let temperature: number | null = null;
  if (b.temperature !== null && b.temperature !== undefined && m.params.temperature === "supported") {
    temperature = Number(b.temperature);
    if (!Number.isFinite(temperature) || temperature < 0 || temperature > 2) throw new Error("温度需在 0–2 之间");
  }
  const tools = b.tools
    ? {
        enabled: !!b.tools.enabled,
        allowedIds: Array.isArray(b.tools.allowedIds)
          ? [...new Set(b.tools.allowedIds.filter((x): x is string => typeof x === "string" && x.trim().length > 0))]
          : [],
      }
    : undefined;
  return {
    name,
    persona,
    personaId: b.personaId ?? null,
    modelConfigId: m.id,
    providerId: m.providerId,
    model: m.modelId,
    temperature,
    color: /^#[0-9a-f]{6}$/i.test(b.color ?? "") ? b.color! : "#6366f1",
    memory: { auto: b.memory?.auto !== false },
    ...(tools ? { tools } : {}),
  };
}

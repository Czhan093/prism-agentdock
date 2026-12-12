import * as repo from "@/server/repo";
import { handle, ok, type Ctx } from "@/server/http";
import { fetchModelList } from "@/server/providers";
import { getSecret } from "@/server/secrets";

export const dynamic = "force-dynamic";

/** 从提供商获取可用模型列表（不产生生成费用）；失败返回错误，成功为空返回 models: [] */
export const GET = handle(async (_req, { params }: Ctx) => {
  const { id } = await params;
  const p = repo.getProvider(id);
  if (!p) throw new Error("连接不存在");
  if (p.kind !== "mock" && p.kind !== "openai-compatible" && !getSecret(id)) throw new Error("密钥未加载：请先填写 API Key（重启后需重新输入）");
  const models = await fetchModelList(p, getSecret(id));
  return ok({ models });
});

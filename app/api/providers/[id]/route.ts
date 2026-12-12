import * as repo from "@/server/repo";
import { NextResponse } from "next/server";
import { handle, ok, type Ctx } from "@/server/http";
import { deleteSecret, ensureSecretsLoaded, forgetSecret, getSecret, saveSecret } from "@/server/secrets";
import { validateBaseUrl } from "@/server/providers";

function sameDestinationHost(a: string, b: string): boolean {
  try {
    const ua = new URL(a);
    const ub = new URL(b);
    return ua.protocol === ub.protocol && ua.host === ub.host;
  } catch {
    return a === b;
  }
}

/** 编辑连接：名称、Base URL、密钥（默认仅存内存，桌面版可选 DPAPI 加密记住）。服务商类型创建后固定。 */
export const PATCH = handle(async (req, { params }: Ctx) => {
  await ensureSecretsLoaded();
  const { id } = await params;
  const b = (await req.json()) as { apiKey?: string; name?: string; baseUrl?: string; remember?: boolean };
  const p = repo.getProvider(id);
  if (!p) throw new Error("连接不存在");
  const name = b.name !== undefined ? b.name.trim() : undefined;
  if (name !== undefined && !name) throw new Error("请填写连接名称");
  const baseUrl = b.baseUrl !== undefined ? validateBaseUrl(p.kind, b.baseUrl) : undefined;
  const hostChanged = baseUrl !== undefined && !sameDestinationHost(p.baseUrl, baseUrl);
  repo.updateProvider(id, { name, baseUrl });
  if (b.apiKey?.trim()) {
    await saveSecret(id, b.apiKey.trim(), b.remember);
  } else if (hostChanged) {
    deleteSecret(id); // 地址换了主机且未提供新密钥时清除旧密钥（含加密保险库），绝不转发到其他主机
  } else if (b.remember === true) {
    const cur = getSecret(id);
    if (cur) await saveSecret(id, cur, true);
  } else if (b.remember === false) {
    await forgetSecret(id, false);
  }
  return ok(repo.getProvider(id));
});

export const DELETE = handle(async (_req, { params }: Ctx) => {
  const { id } = await params;
  const refs = repo.providerReferences(id);
  if (refs.running > 0) return NextResponse.json({ error: "这个连接正在生成回答，请等待完成或先停止后再删除。" }, { status: 409 });
  if (refs.agents.length || refs.conversations.length) {
    const parts: string[] = [];
    if (refs.agents.length) parts.push(`助手「${refs.agents.join("」「")}」正在使用它（先在“助手”中改用其他模型）`);
    if (refs.conversations.length) {
      const names = refs.conversations.slice(0, 5).map((c) => `「${c.title}」`).join("");
      const more = refs.conversations.length > 5 ? ` 等 ${refs.conversations.length} 个对话` : "";
      parts.push(`对话 ${names}${more} 仍使用它（打开对话后点“将新设定用于此对话”，或在聊天历史中删除这些对话）`);
    }
    return NextResponse.json(
      { error: `不能删除：${parts.join("；")}。删除后这些对话将无法继续发送。`, references: refs },
      { status: 409 }
    );
  }
  deleteSecret(id);
  repo.deleteProvider(id);
  return ok({ ok: true });
});

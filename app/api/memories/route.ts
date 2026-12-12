import * as repo from "@/server/repo";
import { handle, ok } from "@/server/http";

export const GET = handle(async (req) => {
  const u = new URL(req.url);
  // 记忆库页面：全部记忆，或（blocked=1）“不再记住”名单
  if (u.searchParams.get("all") === "1") return ok(repo.listAllMemories(repo.defaultWorkspaceId(), u.searchParams.get("q") ?? "", { blocked: u.searchParams.get("blocked") === "1" }));
  const conv = repo.getConversation(u.searchParams.get("conversationId") ?? "");
  if (!conv) throw new Error("会话不存在");
  return ok(repo.searchMemories(conv.workspaceId, conv.agentId, u.searchParams.get("q") ?? ""));
});
export const POST = handle(async (req) => {
  const b = (await req.json()) as { conversationId?: string; agentId?: string; scope: "agent" | "workspace"; content: string; sourceMessageId?: string };
  if (!b.content?.trim()) throw new Error("记忆内容为空");
  const scope = b.scope === "workspace" ? "workspace" : "agent";
  let workspaceId: string;
  let agentId: string | null;
  if (b.conversationId) {
    const conv = repo.getConversation(b.conversationId);
    if (!conv) throw new Error("会话不存在");
    workspaceId = conv.workspaceId;
    agentId = b.agentId && repo.getAgent(b.agentId) ? b.agentId : conv.agentId;
  } else {
    // 记忆库页面直接添加：Agent 记忆需指定助手
    workspaceId = repo.defaultWorkspaceId();
    agentId = b.agentId && repo.getAgent(b.agentId) ? b.agentId : null;
    if (scope === "agent" && !agentId) throw new Error("请选择这条记忆属于哪个助手");
  }
  const id = repo.createMemory({ scope, workspaceId, agentId, content: b.content.trim().slice(0, 4000), sourceMessageId: b.sourceMessageId });
  return ok({ id });
});

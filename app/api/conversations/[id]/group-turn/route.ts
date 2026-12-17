import { handle, type Ctx } from "@/server/http";
import * as repo from "@/server/repo";
import { ensureSecretsLoaded } from "@/server/secrets";
import { MAX_RELAY_TURNS, startGroupRelay, type RunEvent } from "@/server/runs";

export const dynamic = "force-dynamic";

/**
 * 监督式推进群聊发言：
 * - 指定 speakerAgentIds：按指定列表依次发言（如点名某一位助手，或自定义顺序）
 * - 指定 rounds（1–3 轮）：让全部群成员按既定顺序依次互相对话推进 N 轮
 */
export const POST = handle(async (req, { params }: Ctx) => {
  await ensureSecretsLoaded();
  const { id } = await params;
  const b = (await req.json()) as { clientRequestId: string; speakerAgentIds?: string[]; rounds?: number; instruction?: string; plan?: import("@/core/types").PlanRequest };
  if (!b.clientRequestId) throw new Error("缺少请求标识");
  const conv = repo.getConversation(id);
  if (!conv) throw new Error("会话不存在");
  if (conv.kind !== "group") throw new Error("这不是协作群聊");

  let speakerAgentIds: string[] = [];
  if (b.plan !== undefined) {
    if (b.rounds !== undefined || b.speakerAgentIds !== undefined) throw new Error(repo.planError("plan.changed"));
  } else if (Array.isArray(b.speakerAgentIds) && b.speakerAgentIds.length) {
    speakerAgentIds = b.speakerAgentIds;
  } else {
    const rounds = Math.max(1, Math.min(3, Number(b.rounds) || 1));
    for (let r = 0; r < rounds; r++) {
      for (const p of conv.participants) speakerAgentIds.push(p.agentId);
    }
    if (speakerAgentIds.length > MAX_RELAY_TURNS) speakerAgentIds = speakerAgentIds.slice(0, MAX_RELAY_TURNS);
  }

  const run = startGroupRelay({
    conversationId: id,
    clientRequestId: b.clientRequestId,
    speakerAgentIds,
    instruction: b.instruction,
    plan: b.plan,
  });

  const enc = new TextEncoder();
  let unsub = () => {};
  const stream = new ReadableStream({
    start(controller) {
      const send = (e: RunEvent) => {
        try {
          controller.enqueue(enc.encode(JSON.stringify(e) + "\n"));
          if (e.type === "relay_done") {
            unsub();
            controller.close();
          }
        } catch {
          unsub();
        }
      };
      send(run.first);
      if (run.immediateDone) send(run.immediateDone);
      else unsub = run.subscribe(send);
    },
    cancel() {
      unsub();
    },
  });
  return new Response(stream, { headers: { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store" } });
});

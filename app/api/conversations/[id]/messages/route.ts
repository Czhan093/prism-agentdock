import { handle, type Ctx } from "@/server/http";
import * as repo from "@/server/repo";
import { parseMentions } from "@/core/context";
import { ensureSecretsLoaded } from "@/server/secrets";
import { startGroupRelay, startRun, type RunEvent } from "@/server/runs";

export const dynamic = "force-dynamic";

function ndjsonStream(run: { first: RunEvent; immediateDone?: RunEvent; subscribe: (fn: (e: RunEvent) => void) => () => void }) {
  const enc = new TextEncoder();
  let unsub = () => {};
  const stream = new ReadableStream({
    start(controller) {
      const send = (e: RunEvent) => {
        try {
          controller.enqueue(enc.encode(JSON.stringify(e) + "\n"));
          if (e.type === "done" || e.type === "relay_done") {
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
}

/** 发送消息并以 NDJSON 流返回事件。连接断开只取消订阅，不取消执行。 */
export const POST = handle(async (req, { params }: Ctx) => {
  await ensureSecretsLoaded();
  const { id } = await params;
  const b = (await req.json()) as { content: string; clientRequestId: string; memoryIds?: string[]; speakerAgentIds?: string[] };
  if (!b.content?.trim()) throw new Error("消息为空");
  if (!b.clientRequestId) throw new Error("缺少请求标识");
  const conv = repo.getConversation(id);
  if (conv?.kind === "group") {
    // 群聊支持显式指定发言人，或从 @提及 中自动解析；都未指定时仅发用户指导（由用户决定下一步谁发言）
    const speakers = b.speakerAgentIds !== undefined ? b.speakerAgentIds : parseMentions(b.content, conv.participants);
    const run = startGroupRelay({
      conversationId: id,
      clientRequestId: b.clientRequestId,
      userMessage: { content: b.content, memoryIds: b.memoryIds ?? [] },
      speakerAgentIds: speakers,
    });
    return ndjsonStream(run);
  }
  const run = startRun({ conversationId: id, content: b.content, clientRequestId: b.clientRequestId, memoryIds: b.memoryIds ?? [] });
  return ndjsonStream(run);
});

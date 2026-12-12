import * as repo from "@/server/repo";
import { handle, ok, type Ctx } from "@/server/http";
import { discoverMcpTools } from "@/server/mcp";

export const dynamic = "force-dynamic";

/** 连接 MCP 插件并拉取可用工具列表 */
export const POST = handle(async (_req, { params }: Ctx) => {
  const { id } = await params;
  const srv = repo.getMcpServer(id);
  if (!srv) throw new Error("MCP 插件不存在");
  try {
    const tools = await discoverMcpTools(srv);
    const updated = repo.updateMcpServerTools(id, tools, null);
    return ok({ server: updated, tools });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    repo.updateMcpServerTools(id, srv.tools, msg);
    throw new Error(`连接失败：${msg}`);
  }
});

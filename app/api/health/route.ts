import { NextResponse } from "next/server";
import { guard } from "@/server/http";
import { db } from "@/server/db";

export const dynamic = "force-dynamic";

/** 健康检查：数据库可打开即就绪。桌面模式下需携带实例凭证（由 guard 校验）。 */
export function GET(req: Request) {
  const blocked = guard(req);
  if (blocked) return blocked;
  db();
  return NextResponse.json({ ok: true, app: "agent-workspace" });
}

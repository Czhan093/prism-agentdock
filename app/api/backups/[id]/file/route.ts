import fs from "node:fs";
import { guard, type Ctx } from "@/server/http";
import { backupFilePath } from "@/server/backup";
import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

/** 下载备份文件（用于保存到其他位置或另一台电脑） */
export async function GET(req: Request, { params }: Ctx) {
  const blocked = guard(req);
  if (blocked) return blocked;
  try {
    const { id } = await params;
    const name = decodeURIComponent(id);
    const file = backupFilePath(name);
    const data = fs.readFileSync(file);
    return new Response(data, {
      headers: {
        "content-type": "application/vnd.sqlite3",
        "content-disposition": `attachment; filename="PrismAgentDock-${name}"`,
        "cache-control": "no-store",
      },
    });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 404 });
  }
}

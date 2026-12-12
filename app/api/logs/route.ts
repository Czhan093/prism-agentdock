import fs from "node:fs";
import path from "node:path";
import { handle, ok } from "@/server/http";
import { recentRuns } from "@/server/repo";

export const dynamic = "force-dynamic";

/** 日志：最近的请求记录（不含消息内容）＋桌面宿主日志末尾（仅桌面版存在） */
export const GET = handle(() => {
  const dataDir = process.env.AW_DATA_DIR;
  let desktop: string[] | null = null;
  if (dataDir) {
    const f = path.join(/*turbopackIgnore: true*/ dataDir, "..", "logs", "desktop.log");
    if (fs.existsSync(f)) desktop = fs.readFileSync(f, "utf8").split(/\r?\n/).filter(Boolean).slice(-200);
  }
  return ok({ runs: recentRuns(100), desktop });
});

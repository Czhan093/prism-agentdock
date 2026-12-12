import * as repo from "@/server/repo";
import { handle, ok } from "@/server/http";

export const dynamic = "force-dynamic";

/** 全部未发送的聊天草稿（记忆选择已按作用域重新校验） */
export const GET = handle(() => ok(repo.listDrafts()));

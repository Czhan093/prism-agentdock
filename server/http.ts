import "server-only";
import { NextResponse } from "next/server";
import { RunError } from "./runs";

const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);

/** 写操作校验 Host/Origin，避免其他网页直接调用本机接口。 */
export function guard(req: Request): NextResponse | null {
  // 桌面模式：宿主为本次实例生成随机凭证，由主进程注入请求头；其他本机程序无法调用
  const token = process.env.AW_DESKTOP_TOKEN;
  if (token && req.headers.get("x-aw-instance") !== token) return NextResponse.json({ error: "实例凭证无效" }, { status: 403 });
  const host = (req.headers.get("host") ?? "").replace(/:\d+$/, "");
  if (!LOCAL_HOSTS.has(host)) return NextResponse.json({ error: "仅允许本机访问" }, { status: 403 });
  if (req.method !== "GET") {
    const origin = req.headers.get("origin");
    if (origin) {
      try {
        if (!LOCAL_HOSTS.has(new URL(origin).hostname)) throw 0;
      } catch {
        return NextResponse.json({ error: "来源不被允许" }, { status: 403 });
      }
    }
    if (req.headers.get("x-aw-client") !== "1") return NextResponse.json({ error: "缺少客户端标识" }, { status: 403 });
  }
  return null;
}

export function handle<A extends unknown[]>(fn: (req: Request, ...a: A) => Promise<Response> | Response) {
  return async (req: Request, ...a: A) => {
    const blocked = guard(req);
    if (blocked) return blocked;
    try {
      return await fn(req, ...a);
    } catch (e) {
      const status = e instanceof RunError ? e.status : 400;
      return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status });
    }
  };
}

export const ok = (data: unknown) => NextResponse.json(data);
export type Ctx = { params: Promise<{ id: string }> };

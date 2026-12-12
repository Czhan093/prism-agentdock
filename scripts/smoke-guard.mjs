// 验收脚本的测试目录保护：只允许清理项目内 .local/aw-smoke* 且带标记的目录；拒绝用户数据、源码、安装目录等。
import fs from "node:fs";
import path from "node:path";

export const MARKER = ".aw-smoke-dir";
const NAME_RE = /^aw-smoke[-_.\w]*$/i;

/** 解析真实路径；不存在的部分按已存在的最近父目录解析（处理 junction/符号链接）。 */
export function realResolve(p) {
  let cur = path.resolve(p);
  const rest = [];
  while (!fs.existsSync(cur)) {
    const parent = path.dirname(cur);
    if (parent === cur) break;
    rest.unshift(path.basename(cur));
    cur = parent;
  }
  return path.join(fs.realpathSync.native(cur), ...rest);
}

const norm = (p) => realResolve(p).replace(/[\\/]+$/, "").toLowerCase();
const within = (child, parent) => child === parent || child.startsWith(parent + path.sep);

/**
 * 校验并返回可安全清理的测试目录（真实路径）。不满足条件直接抛错，不做任何删除。
 * 只允许项目内固定位置：<项目>/.local/aw-smoke*（.local 的直接子目录，按真实路径判断，junction 指向别处会被拒绝）。
 * @param {string} dir 传入的测试 userData 目录
 * @param {{ exe?: string, projectRoot: string, env?: NodeJS.ProcessEnv }} ctx
 */
export function assertSafeTestDir(dir, ctx) {
  if (!dir || !dir.trim()) throw new Error("未提供测试目录");
  if (!ctx?.projectRoot) throw new Error("缺少项目根目录");
  const env = ctx.env ?? process.env;
  const real = realResolve(dir);
  const r = real.toLowerCase();
  const project = norm(ctx.projectRoot);
  const allowedParent = path.join(project, ".local");

  if (!NAME_RE.test(path.basename(real))) throw new Error(`测试目录名必须以 aw-smoke 开头（实际：${path.basename(real)}）`);
  if (path.dirname(r) !== allowedParent)
    throw new Error(`测试目录必须直接位于 ${path.join(ctx.projectRoot, ".local")} 下（实际：${real}）`);

  // 防御：与真实用户数据、便携版数据、安装目录重叠一律拒绝（便携版 EXE 位于项目根时不把项目根当安装目录）
  const exeDir = ctx.exe ? norm(path.dirname(ctx.exe)) : null;
  const protectedRoots = [
    env.APPDATA && path.join(env.APPDATA, "agent-workspace"),
    env.APPDATA && path.join(env.APPDATA, "Agent Workspace"),
    env.APPDATA && path.join(env.APPDATA, "Prism AgentDock"),
    path.join(ctx.projectRoot, "user-data"),
    exeDir && exeDir !== project ? ctx.exe && path.dirname(ctx.exe) : null,
  ].filter(Boolean);
  for (const p of protectedRoots) {
    const n = norm(p);
    if (within(r, n) || within(n, r)) throw new Error(`拒绝：测试目录与受保护位置重叠（${p}）`);
  }

  // 已存在且非空的目录，必须带有本脚本创建的标记文件
  if (fs.existsSync(real)) {
    if (!fs.statSync(real).isDirectory()) throw new Error("测试路径已存在且不是目录");
    const entries = fs.readdirSync(real);
    if (entries.length && !entries.includes(MARKER)) throw new Error(`拒绝：目录非空且没有 ${MARKER} 标记，可能不是测试目录`);
  }
  return real;
}

/** 校验后清空并重建测试目录，写入标记。 */
export function resetTestDir(dir, ctx) {
  const real = assertSafeTestDir(dir, ctx);
  fs.rmSync(real, { recursive: true, force: true });
  fs.mkdirSync(real, { recursive: true });
  fs.writeFileSync(path.join(real, MARKER), "Prism AgentDock desktop smoke test data. Safe to delete.\n");
  return real;
}

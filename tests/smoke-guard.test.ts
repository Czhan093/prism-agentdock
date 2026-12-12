import { describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
// @ts-expect-error 纯 JS 脚本模块
import { assertSafeTestDir, resetTestDir, MARKER } from "../scripts/smoke-guard.mjs";

const base = fs.mkdtempSync(path.join(os.tmpdir(), "aw-guard-"));
const env = { APPDATA: path.join(base, "Roaming"), LOCALAPPDATA: path.join(base, "Local") };
const realData = path.join(env.APPDATA, "agent-workspace", "data");
fs.mkdirSync(realData, { recursive: true });
fs.writeFileSync(path.join(realData, "workspace.db"), "real");
const project = path.join(base, "project 项目");
const local = path.join(project, ".local");
fs.mkdirSync(path.join(project, "user-data"), { recursive: true });
fs.mkdirSync(path.join(project, "app"), { recursive: true });
fs.writeFileSync(path.join(project, "user-data", "workspace.db"), "portable");
fs.mkdirSync(local, { recursive: true });
const install = path.join(base, "Install", "Prism AgentDock");
fs.mkdirSync(install, { recursive: true });
const installedCtx = { env, exe: path.join(install, "Prism AgentDock.exe"), projectRoot: project };
const portableCtx = { env, exe: path.join(project, "Prism AgentDock.exe"), projectRoot: project };

describe("验收脚本目录保护 (F1，项目内 .local)", () => {
  it("允许 <项目>/.local/aw-smoke-*，写入标记，重复运行可清理（安装版与便携版 EXE 都可）", () => {
    for (const ctx of [installedCtx, portableCtx]) {
      const real = resetTestDir(path.join(local, "aw-smoke-ok"), ctx);
      expect(fs.existsSync(path.join(real, MARKER))).toBe(true);
      fs.writeFileSync(path.join(real, "junk"), "x");
      resetTestDir(path.join(local, "aw-smoke-ok"), ctx);
      expect(fs.existsSync(path.join(real, "junk"))).toBe(false);
    }
  });

  it("拒绝项目内其他位置：项目根、user-data、源码、.local 本身及更深层", () => {
    for (const d of [project, path.join(project, "user-data"), path.join(project, "app"), local, path.join(project, "aw-smoke"), path.join(project, "user-data", "aw-smoke"), path.join(local, "x", "aw-smoke")]) {
      expect(() => assertSafeTestDir(d, portableCtx), d).toThrow();
    }
    expect(fs.readFileSync(path.join(project, "user-data", "workspace.db"), "utf8")).toBe("portable");
  });

  it("拒绝项目外路径：真实用户数据、安装目录、临时目录、磁盘根", () => {
    for (const d of [path.join(env.APPDATA, "agent-workspace"), path.join(env.APPDATA, "aw-smoke"), path.join(install, "aw-smoke"), path.join(base, "aw-smoke"), path.parse(base).root, ""]) {
      expect(() => assertSafeTestDir(d, installedCtx), d).toThrow();
    }
  });

  it("名称不符或非空无标记目录被拒绝，且不删除内容", () => {
    const unmarked = path.join(local, "aw-smoke-unmarked");
    fs.mkdirSync(unmarked);
    fs.writeFileSync(path.join(unmarked, "keep.txt"), "x");
    expect(() => resetTestDir(unmarked, installedCtx)).toThrow(/标记/);
    expect(fs.existsSync(path.join(unmarked, "keep.txt"))).toBe(true);
    expect(() => resetTestDir(path.join(local, "notes"), installedCtx)).toThrow(/aw-smoke/);
  });

  it("位于 .local 下但通过 junction 指向真实数据目录的路径被拒绝", () => {
    const link = path.join(local, "aw-smoke-link");
    fs.symlinkSync(path.join(env.APPDATA, "agent-workspace"), link, "junction");
    expect(() => resetTestDir(link, installedCtx)).toThrow();
    expect(fs.existsSync(path.join(realData, "workspace.db"))).toBe(true);
  });

  it(".local 本身是指向项目外的 junction 时被拒绝", () => {
    const p2 = path.join(base, "p2");
    fs.mkdirSync(p2);
    const outside = path.join(base, "outside");
    fs.mkdirSync(outside);
    fs.symlinkSync(outside, path.join(p2, ".local"), "junction");
    expect(() => assertSafeTestDir(path.join(p2, ".local", "aw-smoke-x"), { env, projectRoot: p2 })).toThrow(/必须直接位于/);
  });

  it("缺少项目根时拒绝", () => {
    expect(() => assertSafeTestDir(path.join(local, "aw-smoke-ok"), { env } as never)).toThrow();
  });
});

import { createRequire } from "node:module";
import path from "node:path";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const { installedDataDir } = require("../electron/data-dir.cjs") as {
  installedDataDir: (o: { appData: string; argv?: string[]; portable?: boolean; exists?: (p: string) => boolean }) => string | null;
};

const appData = "C:\\Users\\u\\AppData\\Roaming";

describe("改名后的安装版数据目录", () => {
  it("已有旧目录时继续使用 agent-workspace，数据不会消失", () => {
    expect(installedDataDir({ appData, argv: [], exists: (p) => p.endsWith("agent-workspace") })).toBe(path.join(appData, "agent-workspace"));
  });
  it("全新安装使用 Prism AgentDock 目录", () => {
    expect(installedDataDir({ appData, argv: [], exists: () => false })).toBe(path.join(appData, "Prism AgentDock"));
  });
  it("便携版与显式 --user-data-dir 不受影响", () => {
    expect(installedDataDir({ appData, argv: [], portable: true, exists: () => true })).toBeNull();
    expect(installedDataDir({ appData, argv: ["--user-data-dir=C:\\x"], exists: () => true })).toBeNull();
    expect(installedDataDir({ appData, argv: ["--user-data-dir", "C:\\x"], exists: () => true })).toBeNull();
  });
});

import { createRequire } from "node:module";
import path from "node:path";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const { portableProfile } = require("../electron/portable-profile.cjs") as {
  portableProfile: (env: Record<string, string | undefined>, argv: string[]) => string | null;
};

describe("portable profile", () => {
  it("stores the profile beside the original portable EXE, not the extracted runtime", () => {
    expect(portableProfile({ PORTABLE_EXECUTABLE_DIR: "C:\\Portable 项目\\Prism AgentDock" }, ["C:\\Temp\\extract\\Prism AgentDock.exe"]))
      .toBe(path.resolve("C:\\Portable 项目\\Prism AgentDock\\user-data"));
  });
  it("follows the folder when the application is relocated", () => {
    const a = portableProfile({ PORTABLE_EXECUTABLE_DIR: "C:\\First" }, []);
    const b = portableProfile({ PORTABLE_EXECUTABLE_DIR: "D:\\Moved" }, []);
    expect(a).toBe(path.resolve("C:\\First\\user-data"));
    expect(b).toBe(path.resolve("D:\\Moved\\user-data"));
  });
  it("keeps installed builds on their existing profile", () => {
    expect(portableProfile({}, [])).toBeNull();
  });
  it.each([["--user-data-dir=C:\\aw-smoke-profile"], ["--user-data-dir", "C:\\aw-smoke-profile"]])("preserves an explicit test profile: %j", (...argv: string[]) => {
    expect(portableProfile({ PORTABLE_EXECUTABLE_DIR: "C:\\Portable" }, argv)).toBeNull();
  });
});

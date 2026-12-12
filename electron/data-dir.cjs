"use strict";
const path = require("node:path");
const fs = require("node:fs");

/**
 * 安装版的数据目录。改名后已有安装继续使用旧目录（%APPDATA%\agent-workspace），避免数据“消失”；
 * 只有全新安装才使用新目录。便携版或显式 --user-data-dir 时返回 null（保持原有行为）。
 */
function installedDataDir({ appData, argv = process.argv, portable = false, exists = fs.existsSync }) {
  if (portable) return null;
  if (argv.some((a) => a === "--user-data-dir" || a.startsWith("--user-data-dir="))) return null;
  const legacy = path.join(appData, "agent-workspace");
  return exists(legacy) ? legacy : path.join(appData, "Prism AgentDock");
}

module.exports = { installedDataDir };

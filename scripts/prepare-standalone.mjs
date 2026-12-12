// 将 Next standalone 产物整理为可搬移的服务目录：补齐静态资源，剔除不应随包发布的内容。
import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const sa = path.join(root, ".next", "standalone");
if (!fs.existsSync(path.join(sa, "server.js"))) throw new Error("缺少 .next/standalone/server.js，请先 next build");
// Every recursive cleanup below must remain in this project's generated standalone folder.
if (fs.realpathSync(sa).toLowerCase() !== path.resolve(root, ".next", "standalone").toLowerCase()) {
  throw new Error("standalone 目录实际路径超出项目生成目录，已停止整理");
}

fs.cpSync(path.join(root, ".next", "static"), path.join(sa, ".next", "static"), { recursive: true });
if (fs.existsSync(path.join(root, "public"))) fs.cpSync(path.join(root, "public"), path.join(sa, "public"), { recursive: true });

// 不打包：本地数据、环境文件、文档、测试、源码中不需要的部分
const banned = ["data", "user-data", "portable-data", "runtime-data", "backups", ".local", "docs", "tests", "release", "electron", "scripts"];
for (const b of banned) fs.rmSync(path.join(sa, b), { recursive: true, force: true });
for (const f of fs.readdirSync(sa)) if (f.endsWith(".md") || f.endsWith(".db") || f.endsWith(".exe") || f === ".env" || f.startsWith(".env.")) fs.rmSync(path.join(sa, f), { force: true });

// 检查符号链接（Windows 上可能指回开发机）
let links = 0;
(function walk(d) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isSymbolicLink()) {
      links++;
      const real = fs.realpathSync(p);
      fs.rmSync(p, { recursive: true, force: true });
      fs.cpSync(real, p, { recursive: true, dereference: true });
    } else if (e.isDirectory()) walk(p);
  }
})(sa);
console.log(`standalone ready${links ? `（已实体化 ${links} 个符号链接）` : ""}: ${sa}`);

// electron-builder 会剔除 extraResources 中的 node_modules；这里原样复制 standalone 服务目录。
const fs = require("node:fs");
const path = require("node:path");

exports.default = async function afterPack(ctx) {
  const src = path.join(ctx.packager.projectDir, ".next", "standalone");
  const dst = path.join(ctx.appOutDir, "resources", "server");
  if (!fs.existsSync(path.join(src, "server.js"))) throw new Error("缺少 standalone 产物，请先运行 npm run desktop:prepare");
  fs.rmSync(dst, { recursive: true, force: true });
  fs.cpSync(src, dst, { recursive: true, dereference: true });
  if (!fs.existsSync(path.join(dst, "node_modules", "next"))) throw new Error("服务依赖复制失败");
  console.log(`  • afterPack: server copied → ${dst}`);
};

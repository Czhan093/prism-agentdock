// 生成 Prism AgentDock 标志 SVG（主标 / 小图标 / 应用图标）。调整参数后重新运行：node assets/brand/make-brand.mjs
// 棱镜本体：四个切面 + 右下一条细高光，竖直居中。
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const dir = path.dirname(fileURLToPath(import.meta.url));
// 宝石顶点（以 256,256 为中心）：上 T、左 L、右 R、下 B、前腰点 M（上下约 55:45）
const T = [256, 73], L = [124, 275], R = [388, 275], B = [256, 439], M = [256, 309];
const p = (...pts) => pts.map((q) => q.join(",")).join(" ");

function gem(x) {
  const g = (id, a, b) => `<linearGradient id="${x}${id}" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient>`;
  return `<defs>
    ${g("ul", "#a3dfe7", "#80c5db")}
    ${g("ur", "#7fb8d4", "#6599bf")}
    ${g("ll", "#78bed8", "#62a3c9")}
    ${g("lr", "#5f96bc", "#5084ad")}
    <linearGradient id="${x}edge" x1="${M[0]}" y1="${M[1]}" x2="${R[0]}" y2="${R[1]}" gradientUnits="userSpaceOnUse">
      <stop offset="0" stop-color="#7ee8f2"/><stop offset=".55" stop-color="#a99cf5"/><stop offset="1" stop-color="#f2a7e6"/>
    </linearGradient>
  </defs>
  <polygon points="${p(T, L, M)}" fill="url(#${x}ul)"/>
  <polygon points="${p(T, R, M)}" fill="url(#${x}ur)"/>
  <polygon points="${p(L, B, M)}" fill="url(#${x}ll)"/>
  <polygon points="${p(R, B, M)}" fill="url(#${x}lr)"/>
  <polygon points="${p(M, R, [M[0], M[1] + 12])}" fill="url(#${x}edge)"/>`;
}

const svgMark = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" role="img" aria-label="Prism AgentDock">
  <!-- Prism AgentDock 主标。由 make-brand.mjs 生成 -->
  ${gem("pm-")}
</svg>
`;

// 小尺寸：裁掉留白让宝石更大，切面用纯色提高辨识度
const svgSmall = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="70 70 372 372" role="img" aria-label="Prism AgentDock">
  <!-- 小尺寸版（32px 及以下）：双色切面。由 make-brand.mjs 生成 -->
  <polygon points="${p(T, L, M)}" fill="#8bd0e2"/>
  <polygon points="${p(T, R, M)}" fill="#629fc5"/>
  <polygon points="${p(L, B, M)}" fill="#74b8d5"/>
  <polygon points="${p(R, B, M)}" fill="#5289b2"/>
</svg>
`;

const svgApp = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" role="img" aria-label="Prism AgentDock">
  <!-- 应用图标：深色圆角底 + 居中的棱镜。由 make-brand.mjs 生成 -->
  <rect width="512" height="512" rx="112" fill="#20242c"/>
  <g transform="translate(256 256) scale(0.8) translate(-256 -256)">
  ${gem("pa-")}
  </g>
</svg>
`;

// 小尺寸应用图标（32px 及以下）：同样的深色圆角底，棱镜更大、双色纯色，保证 16px 仍可辨认
const svgAppSmall = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" role="img" aria-label="Prism AgentDock">
  <!-- 由 make-brand.mjs 生成 -->
  <rect width="512" height="512" rx="104" fill="#20242c"/>
  <g transform="translate(256 256) scale(0.98) translate(-256 -256)">
    <polygon points="${p(T, L, M)}" fill="#8bd0e2"/>
    <polygon points="${p(T, R, M)}" fill="#629fc5"/>
    <polygon points="${p(L, B, M)}" fill="#74b8d5"/>
    <polygon points="${p(R, B, M)}" fill="#5289b2"/>
  </g>
</svg>
`;

fs.writeFileSync(path.join(dir, "prism-mark.svg"), svgMark);
fs.writeFileSync(path.join(dir, "prism-app-icon-small.svg"), svgAppSmall);
fs.writeFileSync(path.join(dir, "prism-mark-small.svg"), svgSmall);
fs.writeFileSync(path.join(dir, "prism-app-icon.svg"), svgApp);
// 界面使用的副本（Next.js public 目录，随 standalone 打包）
const pub = path.join(dir, "..", "..", "public", "brand");
fs.mkdirSync(pub, { recursive: true });
for (const n of ["prism-mark.svg", "prism-mark-small.svg", "prism-app-icon.svg", "prism-app-icon-small.svg"]) fs.copyFileSync(path.join(dir, n), path.join(pub, n));
// 浏览器标签页图标（Next.js 约定文件）
fs.copyFileSync(path.join(dir, "prism-mark.svg"), path.join(dir, "..", "..", "app", "icon.svg"));
console.log("ok");

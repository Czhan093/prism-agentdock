// 由 assets/brand 的 SVG 生成 EXE / 窗口图标：build/icon.ico（16–256 多尺寸）与 build/icon.png（512）。
// 用法：npx electron scripts/make-icons.cjs
"use strict";
const { app, BrowserWindow } = require("electron");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const brand = path.join(root, "assets", "brand");
const out = path.join(root, "build");
const SMALL = [16, 20, 24, 32]; // 小尺寸用放大的双色版
const LARGE = [40, 48, 64, 128, 256];

async function render(win, svgFile) {
  const svg = fs.readFileSync(path.join(brand, svgFile), "utf8").replace("<svg ", '<svg width="512" height="512" ');
  const html = `<!doctype html><html><body style="margin:0;background:transparent;overflow:hidden">${svg}</body></html>`;
  await win.loadURL("data:text/html;charset=utf-8," + encodeURIComponent(html));
  await new Promise((r) => setTimeout(r, 150));
  return win.webContents.capturePage({ x: 0, y: 0, width: 512, height: 512 });
}

function ico(images) {
  // PNG 内嵌 ICO：头 6 字节 + 每项 16 字节目录 + PNG 数据
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);
  const dir = Buffer.alloc(16 * images.length);
  let offset = 6 + dir.length;
  images.forEach(({ size, png }, i) => {
    const o = i * 16;
    dir.writeUInt8(size >= 256 ? 0 : size, o);
    dir.writeUInt8(size >= 256 ? 0 : size, o + 1);
    dir.writeUInt8(0, o + 2);
    dir.writeUInt8(0, o + 3);
    dir.writeUInt16LE(1, o + 4);
    dir.writeUInt16LE(32, o + 6);
    dir.writeUInt32LE(png.length, o + 8);
    dir.writeUInt32LE(offset, o + 12);
    offset += png.length;
  });
  return Buffer.concat([header, dir, ...images.map((x) => x.png)]);
}

app.disableHardwareAcceleration();
app.whenReady().then(async () => {
  const win = new BrowserWindow({ width: 512, height: 512, show: false, transparent: true, frame: false, useContentSize: true, webPreferences: { offscreen: true } });
  const big = await render(win, "prism-app-icon.svg");
  const small = await render(win, "prism-app-icon-small.svg");
  if (big.getSize().width !== 512) throw new Error(`截图尺寸异常：${JSON.stringify(big.getSize())}`);
  fs.mkdirSync(path.join(out, "icons"), { recursive: true });
  const images = [];
  for (const size of [...SMALL, ...LARGE]) {
    const src = SMALL.includes(size) ? small : big;
    const png = src.resize({ width: size, height: size, quality: "best" }).toPNG();
    fs.writeFileSync(path.join(out, "icons", `${size}.png`), png);
    images.push({ size, png });
  }
  fs.writeFileSync(path.join(out, "icon.ico"), ico(images));
  fs.writeFileSync(path.join(out, "icon.png"), big.toPNG());
  // 透明度检查：四角应完全透明
  const bmp = big.toBitmap(); // BGRA
  const alphaAt = (x, y) => bmp[(y * 512 + x) * 4 + 3];
  console.log(`icon.ico: ${images.map((i) => i.size).join("/")} px；四角 alpha=${[alphaAt(0, 0), alphaAt(511, 0), alphaAt(0, 511), alphaAt(511, 511)].join(",")}；中心 alpha=${alphaAt(256, 256)}`);
  app.quit();
});

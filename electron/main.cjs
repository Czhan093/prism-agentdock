// Prism AgentDock 桌面宿主：启动包内 Next.js standalone 服务（utilityProcess），并以隔离窗口加载。
"use strict";
const { app, BrowserWindow, utilityProcess, session, shell, dialog, Tray, Menu, nativeImage, safeStorage } = require("electron");
const path = require("node:path");
const fs = require("node:fs");
const http = require("node:http");
const net = require("node:net");
const crypto = require("node:crypto");
const { portableProfile } = require("./portable-profile.cjs");
const { installedDataDir } = require("./data-dir.cjs");

const isPackaged = app.isPackaged;
let win = null;
let server = null;
let vaultServer = null;
let vaultUrl = "";
let origin = "";
let quitting = false;
let tray = null;
const token = crypto.randomBytes(32).toString("hex");
const vaultToken = crypto.randomBytes(32).toString("hex");

// Portable mode keeps persistent state beside the original EXE, before Electron is ready.
// Installed builds and explicit --user-data-dir profiles retain their existing behavior.
const profile = portableProfile();
let profileError = null;
if (profile) {
  try {
    for (const dir of [profile, path.join(profile, "session"), path.join(profile, "crash-dumps")]) {
      fs.mkdirSync(dir, { recursive: true });
    }
    app.setPath("userData", profile);
    app.setPath("sessionData", path.join(profile, "session"));
    app.setPath("crashDumps", path.join(profile, "crash-dumps"));
  } catch (e) {
    profileError = e;
  }
}

// 安装版数据目录：改名后继续使用旧目录（%APPDATA%\agent-workspace），避免已有数据“消失”；
// 只有全新安装才使用新目录。便携版与显式 --user-data-dir 不受影响。
const installedDir = installedDataDir({ appData: app.getPath("appData"), portable: !!profile });
if (installedDir) app.setPath("userData", installedDir);

// 单实例：第二次启动只聚焦已有窗口，不再打开同一数据库
if (profileError) {
  app.whenReady().then(() => {
    dialog.showErrorBox("Unable to create portable data directory", `Please place the app in a writable folder and try again.\n${profileError.message}`);
    app.quit();
  });
} else if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => showWindow());
  app.whenReady().then(start);
}

function serverEntry() {
  // 打包后 standalone 位于 resources/server（asar 之外，真实文件路径）
  const dir = isPackaged ? path.join(process.resourcesPath, "server") : path.join(__dirname, "..", ".next", "standalone");
  return path.join(dir, "server.js");
}

function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.unref();
    s.on("error", reject);
    s.listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });
}

function log(line) {
  try {
    const dir = path.join(app.getPath("userData"), "logs");
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(path.join(dir, "desktop.log"), `[${new Date().toISOString()}] ${line}\n`);
  } catch {}
}

function vaultFile() {
  // 独立存放于 userData 根目录（在 data/ 与 backups/ 之外），备份导出永远不包含密钥
  return path.join(app.getPath("userData"), "secrets.dpapi.json");
}

function readEncryptedVault() {
  try {
    const raw = fs.readFileSync(vaultFile(), "utf8");
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function writeEncryptedVault(map) {
  const file = vaultFile();
  const keys = Object.keys(map);
  if (keys.length === 0) {
    fs.rmSync(file, { force: true });
    return;
  }
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(map), "utf8");
  fs.renameSync(tmp, file);
}

/** 启动仅限本机且受独立随机 Token 保护的 DPAPI 密钥保险库服务（供包内服务端安全读写加密密钥）。 */
async function startSecretVault() {
  if (!safeStorage.isEncryptionAvailable()) {
    log("safeStorage unavailable; secret vault disabled");
    return;
  }
  vaultServer = http.createServer((req, res) => {
    if (req.headers["x-aw-vault"] !== vaultToken) {
      res.writeHead(403, { "content-type": "application/json" });
      res.end('{"error":"forbidden"}');
      return;
    }
    const u = new URL(req.url || "/", "http://127.0.0.1");
    if (u.pathname !== "/secrets") {
      res.writeHead(404);
      res.end();
      return;
    }
    if (req.method === "GET") {
      const enc = readEncryptedVault();
      const entries = {};
      for (const [id, b64] of Object.entries(enc)) {
        if (typeof b64 !== "string") continue;
        try {
          entries[id] = safeStorage.decryptString(Buffer.from(b64, "base64"));
        } catch {
          // 跳过无法解密的条目（如更换系统用户）
        }
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ entries }));
      return;
    }
    if (req.method === "PUT") {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        try {
          const { id, key } = JSON.parse(body);
          if (typeof id !== "string" || !id || typeof key !== "string" || !key) throw new Error("invalid");
          const enc = readEncryptedVault();
          enc[id] = safeStorage.encryptString(key).toString("base64");
          writeEncryptedVault(enc);
          res.writeHead(200, { "content-type": "application/json" });
          res.end('{"ok":true}');
        } catch {
          res.writeHead(400, { "content-type": "application/json" });
          res.end('{"error":"failed"}');
        }
      });
      return;
    }
    if (req.method === "DELETE") {
      try {
        const id = u.searchParams.get("id");
        if (id) {
          const enc = readEncryptedVault();
          delete enc[id];
          writeEncryptedVault(enc);
        } else {
          writeEncryptedVault({});
        }
        res.writeHead(200, { "content-type": "application/json" });
        res.end('{"ok":true}');
      } catch {
        res.writeHead(500);
        res.end();
      }
      return;
    }
    res.writeHead(405);
    res.end();
  });
  await new Promise((resolve, reject) => {
    vaultServer.once("error", reject);
    vaultServer.listen(0, "127.0.0.1", () => {
      const addr = vaultServer.address();
      vaultUrl = `http://127.0.0.1:${addr.port}`;
      resolve();
    });
  });
}

async function startServer() {
  const entry = serverEntry();
  if (!fs.existsSync(entry)) throw new Error(`找不到服务入口：${entry}`);
  if (!vaultServer) await startSecretVault().catch((e) => log(`vault err: ${e.message}`));
  const port = await freePort();
  const dataDir = path.join(app.getPath("userData"), "data");
  fs.mkdirSync(dataDir, { recursive: true });
  server = utilityProcess.fork(entry, [], {
    cwd: path.dirname(entry),
    serviceName: "Prism AgentDock Server",
    stdio: "pipe",
    env: {
      ...process.env,
      NODE_ENV: "production",
      PORT: String(port),
      HOSTNAME: "127.0.0.1",
      AW_DATA_DIR: dataDir,
      AW_DESKTOP_TOKEN: token,
      ...(vaultUrl ? { AW_VAULT_URL: vaultUrl, AW_VAULT_TOKEN: vaultToken } : {}),
      NEXT_TELEMETRY_DISABLED: "1",
    },
  });
  // 只记录服务输出摘要，不记录请求内容
  server.stdout?.on("data", (d) => log(`server: ${String(d).trim().slice(0, 300)}`));
  server.stderr?.on("data", (d) => log(`server err: ${String(d).trim().slice(0, 300)}`));
  server.on("exit", (code) => {
    log(`server exit ${code}`);
    server = null;
    if (!quitting && win) {
      dialog.showMessageBox(win, { type: "error", message: "Local service stopped", detail: "Your existing content has been saved. Click OK to relaunch Prism AgentDock." }).then(() => {
        app.relaunch();
        app.exit(0);
      });
    }
  });
  origin = `http://127.0.0.1:${port}`;
  await waitHealthy(30000);
}

async function waitHealthy(timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  let last = "";
  while (Date.now() < deadline) {
    if (!server) throw new Error("服务进程启动后立即退出");
    try {
      const r = await fetch(`${origin}/api/health`, { headers: { "x-aw-instance": token } });
      const j = await r.json();
      if (r.ok && j.ok && j.app === "agent-workspace") return;
      last = `HTTP ${r.status}`;
    } catch (e) {
      last = e.message;
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`服务未就绪（${last}）`);
}

function loadingPage(msg) {
  const html = `<!doctype html><meta charset="utf-8"><body style="margin:0;height:100vh;display:grid;place-items:center;background:#fbfbfa;color:#6e6e73;font:14px 'Segoe UI','Microsoft YaHei UI',sans-serif">${msg}</body>`;
  return "data:text/html;charset=utf-8," + encodeURIComponent(html);
}

function createWindow() {
  win = new BrowserWindow({
    width: 1280,
    height: 840,
    minWidth: 760,
    minHeight: 520,
    backgroundColor: "#fbfbfa",
    title: "Prism AgentDock",
    icon: path.join(__dirname, "..", "build", "icon.png"),
    autoHideMenuBar: true,
    show: false,
    webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true, webSecurity: true, spellcheck: false },
  });
  win.once("ready-to-show", () => win.show());
  win.on("closed", () => (win = null));
  // 关闭窗口 = 隐藏到系统托盘；后台生成继续。只有托盘菜单“退出”才真正退出。
  win.on("close", (e) => {
    if (quitting) return;
    e.preventDefault();
    win.hide();
    trayHintOnce();
  });

  // 新窗口与导航限制：外部 http(s) 链接交给系统浏览器
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url) && !url.startsWith(origin)) void shell.openExternal(url);
    return { action: "deny" };
  });
  win.webContents.on("will-navigate", (e, url) => {
    if (!url.startsWith(origin)) {
      e.preventDefault();
      if (/^https?:\/\//i.test(url)) void shell.openExternal(url);
    }
  });
  return win;
}

function showWindow() {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

function createTray() {
  const icon = nativeImage.createFromPath(path.join(__dirname, "..", "build", "icon.ico"));
  tray = new Tray(icon.isEmpty() ? nativeImage.createFromPath(path.join(__dirname, "..", "build", "icon.png")).resize({ width: 16, height: 16 }) : icon);
  tray.setToolTip("Prism AgentDock");
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: "Open Prism AgentDock", click: showWindow },
      { type: "separator" },
      { label: "Quit", click: () => app.quit() },
    ])
  );
  tray.on("click", showWindow);
  tray.on("double-click", showWindow);
}

/** Show a one-time notification the first time the window minimizes to tray */
function trayHintOnce() {
  const flag = path.join(app.getPath("userData"), "tray-hint-shown");
  if (fs.existsSync(flag) || !tray) return;
  try {
    fs.writeFileSync(flag, new Date().toISOString());
  } catch {}
  tray.displayBalloon({ iconType: "info", title: "Prism AgentDock is still running", content: "Click the tray icon to reopen the window, or right-click and choose Quit to exit." });
}

async function start() {
  createTray();
  createWindow();
  await win.loadURL(loadingPage("Starting…"));
  for (;;) {
    try {
      await startServer();
      break;
    } catch (e) {
      log(`start failed: ${e.message}`);
      if (server) server.kill();
      const r = await dialog.showMessageBox(win, {
        type: "error",
        buttons: ["Retry", "Quit"],
        defaultId: 0,
        message: "Prism AgentDock failed to start",
        detail: `${e.message}\nLog: ${path.join(app.getPath("userData"), "logs", "desktop.log")}`,
      });
      if (r.response !== 0) return app.quit();
    }
  }
  // 实例凭证由主进程注入，只对本实例来源生效；渲染进程看不到
  session.defaultSession.webRequest.onBeforeSendHeaders({ urls: [`${origin}/*`] }, (d, cb) => {
    d.requestHeaders["x-aw-instance"] = token;
    cb({ requestHeaders: d.requestHeaders });
  });
  session.defaultSession.setPermissionRequestHandler((_wc, perm, cb) => cb(perm === "clipboard-sanitized-write"));
  await win.loadURL(origin);
}

function stopServer() {
  quitting = true;
  if (server) {
    server.kill();
    server = null;
  }
  if (vaultServer) {
    try {
      vaultServer.close();
    } catch {}
    vaultServer = null;
  }
}

app.on("window-all-closed", () => {
  // 正常情况下窗口只会隐藏；走到这里说明正在退出
  stopServer();
  app.quit();
});
// 退出前先让页面写完尚未保存的聊天草稿（最多等 1.5 秒），再停止本地服务，避免刚输入的内容丢失
let draftsFlushed = false;
app.on("before-quit", (e) => {
  if (!draftsFlushed && win && !win.isDestroyed() && server) {
    e.preventDefault();
    draftsFlushed = true;
    const flush = win.webContents
      .executeJavaScript("window.__awFlushDrafts ? window.__awFlushDrafts() : null", true)
      .catch(() => {});
    Promise.race([flush, new Promise((r) => setTimeout(r, 1500))]).finally(() => app.quit());
    return;
  }
  stopServer();
  if (tray) {
    tray.destroy();
    tray = null;
  }
});

// 托盘行为验收：关闭窗口（WM_CLOSE，与点击 × 相同）后隐藏到托盘、后台生成继续、再次启动恢复窗口、退出无残留。
// 用法：node scripts/desktop-tray.mjs "<exe>" .local\aw-smoke-<名称>
import { spawn, execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { resetTestDir } from "./smoke-guard.mjs";
import { testProcCount, testVisibleWindows, testCloseWindow } from "./desktop-procs.mjs";

const [exe, dir] = process.argv.slice(2);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const record = (name, ok, detail = "") => {
  results.push(!!ok);
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? " — " + detail : ""}`);
};
const ps = (cmd) => execSync(`powershell -NoProfile -Command "${cmd}"`).toString().trim();
// 只统计测试实例（命令行含 aw-smoke- 测试目录），用户正在使用的程序不计入、不受影响
const procs = () => testProcCount("aw-smoke-");
const visibleWindows = () => testVisibleWindows("aw-smoke-");
const closeWindow = () => testCloseWindow("aw-smoke-");

async function main() {
  if (procs() !== 0) throw new Error("已有测试实例（aw-smoke-*）在运行，请先关闭；用户自己的程序不受影响");
  const userData = resetTestDir(dir, { exe: path.resolve(exe), projectRoot: path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..") });
  spawn(exe, ["--remote-debugging-port=9391", `--user-data-dir=${userData}`], { stdio: "ignore" });
  let t;
  for (let i = 0; i < 120 && !t; i++) {
    await sleep(300);
    try {
      t = (await (await fetch("http://127.0.0.1:9391/json")).json()).find((x) => x.type === "page" && x.url.startsWith("http://127.0.0.1"));
    } catch {}
  }
  const ws = new WebSocket(t.webSocketDebuggerUrl);
  await new Promise((r) => (ws.onopen = r));
  let id = 0;
  const pending = new Map();
  ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) pending.get(m.id)(m), pending.delete(m.id); };
  const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  const ev = async (expr) => (await send("Runtime.evaluate", { expression: `(async()=>{${expr}})()`, awaitPromise: true, returnByValue: true })).result?.result?.value;
  const API = `const H={"content-type":"application/json","x-aw-client":"1"};const api=async(u,b,m)=>{const r=await fetch(u,{method:m??(b?"POST":"GET"),headers:H,body:b?JSON.stringify(b):undefined});const j=await r.json();if(!r.ok)throw new Error(j.error);return j};`;

  for (let i = 0; i < 30 && visibleWindows() === 0; i++) await sleep(300);
  record("启动后显示窗口", visibleWindows() === 1);

  // 准备会话并开始一段较长的生成
  const conv = await ev(`${API}
    const p=await api("/api/providers",{kind:"mock"}); const m=(await api("/api/models",{providerId:p.id,modelId:"mock-1"})).model;
    const a=await api("/api/agents",{name:"Tray",modelConfigId:m.id,persona:"测试"}); const c=await api("/api/conversations",{agentId:a.id,title:"托盘"});
    await api("/api/settings",{onboarded:true});
    fetch("/api/conversations/"+c.id+"/messages",{method:"POST",headers:H,body:JSON.stringify({content:"后台继续".repeat(80),clientRequestId:"tray-1"})});
    await new Promise(r=>setTimeout(r,300)); return c.id`);

  closeWindow();
  await sleep(1500);
  record("点击关闭后进程仍在运行（隐藏到托盘）", procs() > 0 && visibleWindows() === 0, `进程 ${procs()}，可见窗口 ${visibleWindows()}`);
  record("首次隐藏记录托盘提示（之后不再重复提示）", fs.existsSync(path.join(userData, "tray-hint-shown")));

  await sleep(3500);
  const st = await ev(`${API} const ms=(await api("/api/conversations/${conv}")).messages; return ms.at(-1).status`);
  record("窗口隐藏期间生成继续并正常完成", st === "complete", st);

  // 再次启动：单实例把已有窗口显示出来
  const second = spawn(exe, [`--user-data-dir=${userData}`], { stdio: "ignore" });
  const code = await new Promise((r) => second.on("exit", r));
  for (let i = 0; i < 20 && visibleWindows() === 0; i++) await sleep(250);
  record("隐藏后再次启动：恢复显示原窗口，不新开实例", visibleWindows() === 1, `第二个进程退出码 ${code}`);

  closeWindow();
  await sleep(1000);
  record("再次关闭仍隐藏到托盘", procs() > 0 && visibleWindows() === 0);

  // 退出（与托盘“退出”同为 app.quit 路径）
  void send("Browser.close");
  await sleep(300);
  ws.close();
  for (let i = 0; i < 40 && procs() > 0; i++) await sleep(300);
  record("退出后无残留进程（含后台服务）", procs() === 0);

  const bad = results.filter((x) => !x).length;
  console.log(`\n${results.length - bad}/${results.length} passed`);
  process.exit(bad ? 1 : 0);
}
main().catch((e) => {
  console.error("TRAY TEST ERROR", e);
  process.exit(2);
});

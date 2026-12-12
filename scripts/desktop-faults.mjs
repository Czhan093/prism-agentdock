// 安装版故障场景验收（F2 恢复轮询退避、F3 确认前新草稿），通过 CDP Fetch 拦截在真实窗口中注入故障。
// 用法：node scripts/desktop-faults.mjs "<安装目录>\Prism AgentDock.exe" .local\aw-smoke-<名称>
import { spawn, execSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { resetTestDir } from "./smoke-guard.mjs";
import { testProcCount, testVisibleWindows, testCloseWindow } from "./desktop-procs.mjs";

const [exe, dir] = process.argv.slice(2);
if (!exe || !dir) throw new Error("usage: desktop-faults.mjs <exe> <aw-smoke dir>");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const record = (name, ok, detail = "") => {
  results.push({ name, ok });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? " — " + detail : ""}`);
};
// 只统计测试实例（命令行含 aw-smoke- 测试目录），用户正在使用的程序不计入、不受影响
const procs = () => testProcCount("aw-smoke-");

async function connect(port) {
  let t;
  for (let i = 0; i < 100 && !t; i++) {
    await sleep(300);
    try {
      t = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).find((x) => x.type === "page" && x.url.startsWith("http://127.0.0.1"));
    } catch {}
  }
  if (!t) throw new Error("窗口未加载应用页面");
  const ws = new WebSocket(t.webSocketDebuggerUrl);
  await new Promise((r, j) => ((ws.onopen = r), (ws.onerror = j)));
  let id = 0;
  const pending = new Map();
  const listeners = new Set();
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) pending.get(m.id)(m), pending.delete(m.id);
    else if (m.method) listeners.forEach((l) => l(m));
  };
  const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  const ev = async (expr) => {
    const r = await send("Runtime.evaluate", { expression: `(async()=>{${expr}})()`, awaitPromise: true, returnByValue: true });
    if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description ?? "eval error");
    return r.result?.result?.value;
  };
  return { send, ev, on: (fn) => (listeners.add(fn), () => listeners.delete(fn)), close: () => ws.close() };
}

const API = `
  const H={"content-type":"application/json","x-aw-client":"1"};
  const api=async(u,b,m)=>{const r=await fetch(u,{method:m??(b?"POST":"GET"),headers:H,body:b?JSON.stringify(b):undefined});const j=await r.json();if(!r.ok)throw new Error(j.error);return j};
`;
const DOM = `
  const wait=async(fn,ms=15000)=>{const t=Date.now();while(Date.now()-t<ms){const v=fn();if(v)return v;await new Promise(r=>setTimeout(r,100));}return null};
  const setText=(t)=>{const ta=document.querySelector("textarea");Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(ta,t);ta.dispatchEvent(new Event("input",{bubbles:true}));};
  const stopBtn=()=>document.querySelector('[aria-label="停止生成"]');
`;

async function main() {
  if (procs() !== 0) throw new Error("已有测试实例（aw-smoke-*）在运行，请先关闭；用户自己的程序不受影响");
  const userData = resetTestDir(dir, { exe: path.resolve(exe), projectRoot: path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..") });
  spawn(exe, ["--remote-debugging-port=9361", `--user-data-dir=${userData}`], { stdio: "ignore" });
  const app = await connect(9361);

  const conv = await app.ev(`${API}
    const p=await api("/api/providers",{kind:"mock"});
    const m=(await api("/api/models",{providerId:p.id,modelId:"mock-1"})).model;
    const a=await api("/api/agents",{name:"Marcus",modelConfigId:m.id,persona:"研究员"});
    const c=await api("/api/conversations",{agentId:a.id,title:"故障测试"});
    await api("/api/settings",{onboarded:true}); return c.id`);
  await app.send("Page.reload");
  await sleep(1500);

  // ---------- F2：恢复轮询期间接口连续失败，恢复后收敛 ----------
  await app.ev(`${API} fetch("/api/conversations/${conv}/messages",{method:"POST",headers:H,body:JSON.stringify({content:"恢复测试".repeat(80),clientRequestId:"f2"})}); await new Promise(r=>setTimeout(r,300)); return 1`);
  await app.send("Page.reload");
  const resumed = await app.ev(`${DOM} return !!(await wait(stopBtn,8000))`);
  let failed = 0;
  let outage = true;
  await app.send("Fetch.enable", { patterns: [{ urlPattern: "*/api/conversations/*", requestStage: "Request" }] });
  const off = app.on((m) => {
    if (m.method !== "Fetch.requestPaused") return;
    const { requestId, request } = m.params;
    if (outage && request.method === "GET") {
      failed++;
      void app.send("Fetch.failRequest", { requestId, errorReason: "ConnectionRefused" });
    } else void app.send("Fetch.continueRequest", { requestId });
  });
  const during = await app.ev(`${DOM}
    const retry=await wait(()=>document.body.innerText.includes("正在重试"),9000);
    return {retry:!!retry, stillRunning:!!stopBtn()}`);
  for (let i = 0; i < 150 && failed < 3; i++) await sleep(100); // 至少连续失败 3 次（旧实现 2 次后停止）
  outage = false;
  const failedCount = failed;
  const after = await app.ev(`${DOM}
    const done=await wait(()=>!stopBtn(),15000);
    const H={"x-aw-client":"1"}; const ms=(await (await fetch("/api/conversations/${conv}",{headers:H})).json()).messages;
    const ids=ms.map(m=>m.id);
    return {converged:!!done, last:ms.at(-1).status, uniq:new Set(ids).size===ids.length, retryGone:!document.body.innerText.includes("正在重试")}`);
  record("F2 安装版：恢复请求连续失败时继续重试并提示", resumed && during.retry && during.stillRunning && failedCount >= 3, `失败请求 ${failedCount} 次，${JSON.stringify(during)}`);
  record("F2 安装版：接口恢复后收敛到终态、提示消失、消息不重复", after.converged && after.last === "complete" && after.uniq && after.retryGone, JSON.stringify(after));
  off();
  await app.send("Fetch.disable");

  // ---------- F3：发送确认前新写的草稿 ----------
  await app.send("Fetch.enable", { patterns: [{ urlPattern: "*/messages", requestStage: "Request" }] });
  let held = null;
  const off2 = app.on((m) => {
    if (m.method === "Fetch.requestPaused" && m.params.request.method === "POST") held = m.params.requestId;
    else if (m.method === "Fetch.requestPaused") void app.send("Fetch.continueRequest", { requestId: m.params.requestId });
  });
  const waitHeld = async () => { for (let i = 0; i < 50 && !held; i++) await sleep(100); const h = held; held = null; return h; };

  await app.ev(`${DOM} setText("第一条"); await new Promise(r=>setTimeout(r,100)); document.querySelector('[aria-label="发送"]').click(); return 1`);
  let rid = await waitHeld();
  await app.ev(`${DOM} setText("第二条草稿"); return 1`);
  await app.send("Fetch.continueRequest", { requestId: rid });
  const ok = await app.ev(`${DOM}
    await wait(()=>stopBtn(),3000); await wait(()=>!stopBtn(),15000);
    return {text:document.querySelector("textarea").value, sent:document.body.innerText.includes("第一条")}`);
  record("F3 安装版：确认后保留等待期间新写的草稿", rid && ok.text === "第二条草稿" && ok.sent, JSON.stringify(ok));

  await app.ev(`${DOM} setText("原消息"); await new Promise(r=>setTimeout(r,100)); document.querySelector('[aria-label="发送"]').click(); return 1`);
  rid = await waitHeld();
  await app.ev(`${DOM} setText("补充"); return 1`);
  await app.send("Fetch.fulfillRequest", {
    requestId: rid, responseCode: 400, responseHeaders: [{ name: "content-type", value: "application/json" }],
    body: Buffer.from(JSON.stringify({ error: "模拟发送失败" })).toString("base64"),
  });
  const fail = await app.ev(`${DOM} await wait(()=>document.body.innerText.includes("模拟发送失败"),5000); return document.querySelector("textarea").value`);
  record("F3 安装版：发送失败时原消息与新内容合并恢复", fail.includes("原消息") && fail.includes("补充"), JSON.stringify(fail));
  off2();
  await app.send("Fetch.disable");

  void app.send("Browser.close");
  await sleep(300);
  app.close();
  for (let i = 0; i < 30 && procs() > 0; i++) await sleep(300);
  record("退出后无残留进程", procs() === 0);
  const bad = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - bad}/${results.length} passed`);
  process.exit(bad ? 1 : 0);
}
main().catch((e) => {
  console.error("FAULT TEST ERROR", e);
  process.exit(2);
});

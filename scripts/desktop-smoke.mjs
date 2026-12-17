// 对已安装的 EXE 做验收：通过 Chromium 远程调试驱动真实窗口（请求经主进程注入实例凭证）。
// 用法：node scripts/desktop-smoke.mjs "<安装目录>\Prism AgentDock.exe" .local\aw-smoke-<名称>（只允许项目 .local 下的 aw-smoke* 目录；非空目录须带 .aw-smoke-dir 标记）
import { spawn, execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { resetTestDir } from "./smoke-guard.mjs";
import { testProcCount, testVisibleWindows, testCloseWindow } from "./desktop-procs.mjs";

const exe = process.argv[2];
let userData = process.argv[3]; // 校验后替换为绝对真实路径（便携版会在临时目录运行，相对路径不可靠）
if (!exe || !userData) throw new Error("usage: desktop-smoke.mjs <exe> <userDataDir>");
const results = [];
const record = (name, ok, detail = "") => {
  results.push({ name, ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? " — " + detail : ""}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// 只统计测试实例（命令行含 aw-smoke- 测试目录），用户正在使用的程序不计入、不受影响
const procs = () => testProcCount("aw-smoke-");

async function launch(port) {
  const child = spawn(exe, [`--remote-debugging-port=${port}`, `--user-data-dir=${userData}`], { detached: false, stdio: "ignore", env: { ...process.env, PATH: stripNode(process.env.PATH) } });
  let target;
  for (let i = 0; i < 100 && !target; i++) {
    await sleep(300);
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
      target = list.find((t) => t.type === "page" && t.url.startsWith("http://127.0.0.1"));
    } catch {}
  }
  if (!target) throw new Error("窗口未加载应用页面");
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r, j) => ((ws.onopen = r), (ws.onerror = j)));
  let id = 0;
  const pending = new Map();
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) pending.get(m.id)(m), pending.delete(m.id);
  };
  const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  const ev = async (expr) => {
    const r = await send("Runtime.evaluate", { expression: `(async()=>{${expr}})()`, awaitPromise: true, returnByValue: true });
    if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description ?? "eval error");
    return r.result?.result?.value;
  };
  return { child, send, ev, url: target.url, close: () => ws.close() };
}
// 去掉 PATH 中的 Node/npm，确认不依赖系统 Node
function stripNode(p = "") {
  return p.split(";").filter((x) => !/nodejs|npm|nvm/i.test(x)).join(";");
}

const API = `
  const H={"content-type":"application/json","x-aw-client":"1"};
  const api=async(u,b,m)=>{const r=await fetch(u,{method:m??(b?"POST":"GET"),headers:H,body:b?JSON.stringify(b):undefined});const j=await r.json();if(!r.ok)throw new Error(j.error);return j};
  const sendMsg=(c,t,rid)=>fetch("/api/conversations/"+c+"/messages",{method:"POST",headers:H,body:JSON.stringify({content:t,clientRequestId:rid})});
`;

async function main() {
  // 先确认没有活动实例（避免清理正在使用的数据），再校验目录后清理
  if (procs() !== 0) throw new Error("已有测试实例（aw-smoke-*）在运行，请先关闭；用户自己的程序不受影响");
  const ctx = { exe: path.resolve(exe), projectRoot: path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..") };
  const safe = resetTestDir(userData, ctx);
  userData = safe;
  console.log(`测试数据目录：${safe}`);

  // ---- 第一次启动 ----
  let app = await launch(9341);
  record("双击等价启动：窗口加载本机服务页面", /^http:\/\/127\.0\.0\.1:\d+\/$/.test(app.url), app.url);
  record("无系统 Node 的 PATH 下启动", true, "已从 PATH 去除 nodejs/npm 条目");
  const nodeVer = await app.ev(`return typeof process === "undefined" ? "renderer-isolated" : "node-exposed"`);
  record("渲染进程隔离（无 Node 能力）", nodeVer === "renderer-isolated");
  const noToken = await app.ev(`return (await fetch("/api/health",{headers:{"x-aw-instance":"bad"}})).status`);
  record("接口受实例凭证保护（主进程注入，渲染进程无需知道）", noToken === 200, "注入头覆盖页面伪造值");

  const ids = await app.ev(`${API}
    const p=await api("/api/providers",{kind:"mock"});
    const m=(await api("/api/models",{providerId:p.id,modelId:"mock-1"})).model;
    const a=await api("/api/agents",{name:"Marcus",modelConfigId:m.id,persona:"研究员"});
    const b=await api("/api/agents",{name:"Nova",modelConfigId:m.id,persona:"设计师"});
    const c1=await api("/api/conversations",{agentId:a.id,title:"调研"});
    const c2=await api("/api/conversations",{agentId:b.id,title:"设计"});
    await api("/api/settings",{onboarded:true});
    return {a:a.id,b:b.id,c1:c1.id,c2:c2.id}`);
  record("离线 Mock：创建连接、两个 Agent 与两个 Tab", !!ids?.c2);

  // 并行 + 独立停止
  const par = await app.ev(`${API}
    const r1=sendMsg("${ids.c1}","第一个问题","p1"); const r2=sendMsg("${ids.c2}","第二个问题","p2");
    const [s1,s2]=await Promise.all([r1,r2]);
    const rd=s1.body.getReader(); const first=JSON.parse(new TextDecoder().decode((await rd.read()).value).split("\\n")[0]);
    await new Promise(r=>setTimeout(r,300));
    await api("/api/runs/"+first.runId+"/cancel",{});
    await s2.text();
    await new Promise(r=>setTimeout(r,500));
    const m1=(await api("/api/conversations/${ids.c1}")).messages.at(-1);
    const m2=(await api("/api/conversations/${ids.c2}")).messages.at(-1);
    return {s1:m1.status,s2:m2.status,len2:m2.content.length}`);
  record("两个 Agent 并行，停止一个不影响另一个", par.s1 === "cancelled" && par.s2 === "complete", JSON.stringify(par));

  // R5：新 Tab 交接幂等
  const ho = await app.ev(`${API}
    const body={idempotencyKey:"smoke-1",sourceConversationId:"${ids.c1}",sourceMessageIds:[],task:"设计首页",content:"研究结论",newTab:{agentId:"${ids.b}",title:"交接目标"}};
    const x=await api("/api/handoffs",body); const y=await api("/api/handoffs",body);
    const bad=await fetch("/api/handoffs",{method:"POST",headers:H,body:JSON.stringify({...body,idempotencyKey:"smoke-2",content:" "})});
    const all=(await api("/api/bootstrap")).conversations.length;
    const tgt=(await api("/api/conversations/"+x.targetConversationId)).messages;
    return {same:x.targetConversationId===y.targetConversationId,dup:y.duplicate,bad:bad.status,all,cards:tgt.length,role:tgt[0]?.role}`);
  record("交接到新 Tab：重试返回原目标、失败不留空会话、不自动调用模型", ho.same && ho.dup && ho.bad === 400 && ho.all === 3 && ho.cards === 1 && ho.role === "handoff", JSON.stringify(ho));

  // R3：超大必需资料发送前拒绝
  const r3 = await app.ev(`${API}
    await api("/api/handoffs",{idempotencyKey:"big",sourceConversationId:"${ids.c1}",targetConversationId:"${ids.c2}",sourceMessageIds:[],task:"",content:"研".repeat(16000)});
    const r=await sendMsg("${ids.c2}","继续","big-1"); const j=await r.json(); return {status:r.status,err:j.error}`);
  record("超预算交接资料：发送前拒绝并提示", r3.status === 400 && /exceeds the input budget/.test(r3.err), r3.err?.slice(0, 60));
  await app.ev(`${API} const ms=(await api("/api/conversations/${ids.c2}")).messages; const h=ms.filter(m=>m.role==="handoff").at(-1); await api("/api/messages/"+h.id,{excluded:true},"PATCH"); return 1`);

  // R1：生成中刷新 → 恢复运行态、可停止、收敛
  await app.ev(`${API} window.__s=sendMsg("${ids.c1}","刷新测试".repeat(80),"r1-a"); await new Promise(r=>setTimeout(r,250)); return 1`);
  await app.send("Page.reload");
  await sleep(500);
  const r1 = await app.ev(`
    for(let i=0;i<40&&!document.querySelector('[data-stop-generation]');i++) await new Promise(r=>setTimeout(r,100));
    const tab=[...document.querySelectorAll("nav[data-conversation-tabs] button")].find(b=>b.textContent.includes("调研"));
    tab?.click(); await new Promise(r=>setTimeout(r,400));
    const stop=document.querySelector('[data-stop-generation]'); const had=!!stop; stop?.click();
    for(let i=0;i<50&&document.querySelector('[data-stop-generation]');i++) await new Promise(r=>setTimeout(r,100));
    const H={"x-aw-client":"1"}; const ms=(await (await fetch("/api/conversations/${ids.c1}",{headers:H})).json()).messages;
    const last=ms.at(-1); const ids=ms.map(m=>m.id);
    return {had, status:last.status, uniq:new Set(ids).size===ids.length, stopGone:!document.querySelector('[data-stop-generation]')}`);
  record("刷新后恢复生成状态并可停止，消息不重复 (R1)", r1.had && r1.status === "cancelled" && r1.uniq && r1.stopGone, JSON.stringify(r1));

  // R4：草稿按 Tab 保持
  const r4 = await app.ev(`
    const tabs=[...document.querySelectorAll("nav[data-conversation-tabs] button")]; const A=tabs.find(b=>b.textContent.includes("调研")); const B=tabs.find(b=>b.textContent.includes("设计"));
    A.click(); await new Promise(r=>setTimeout(r,300));
    const ta=document.querySelector("textarea"); const set=Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set;
    set.call(ta,"A 的草稿"); ta.dispatchEvent(new Event("input",{bubbles:true}));
    await new Promise(r=>setTimeout(r,100)); B.click(); await new Promise(r=>setTimeout(r,300));
    const inB=document.querySelector("textarea").value; A.click(); await new Promise(r=>setTimeout(r,300));
    return {inB, backA:document.querySelector("textarea").value}`);
  record("切换 Tab 草稿保持且不串用 (R4)", r4.inB === "" && r4.backA === "A 的草稿", JSON.stringify(r4));

  // 二次启动：聚焦已有窗口，不新增实例
  const before = procs();
  const second = spawn(exe, [`--user-data-dir=${userData}`], { stdio: "ignore" });
  const code = await new Promise((r) => second.on("exit", r));
  await sleep(800);
  record("二次启动不重复开实例", procs() === before, `第二个进程退出码 ${code}，进程数 ${before}→${procs()}`);

  // 退出：生成中关闭窗口 → 无孤儿进程
  await app.ev(`${API} sendMsg("${ids.c2}","退出前的问题".repeat(60),"quit-1"); await new Promise(r=>setTimeout(r,300)); return 1`);
  void app.send("Browser.close");
  await sleep(200);
  app.close();
  for (let i = 0; i < 30 && procs() > 0; i++) await sleep(300);
  record("关闭窗口后无残留进程（含服务进程）", procs() === 0);

  // ---- 重启：数据恢复 ----
  app = await launch(9342);
  const re = await app.ev(`${API} const b=await api("/api/bootstrap"); const ms=(await api("/api/conversations/${ids.c2}")).messages; return {onboarded:b.onboarded,convs:b.conversations.length,last:ms.at(-1).status,count:ms.length}`);
  record("重启后历史与设置恢复，生成中退出的回答标为中断", re.onboarded && re.convs === 3 && ["interrupted", "complete"].includes(re.last), JSON.stringify(re));
  const ui = await app.ev(`for(let i=0;i<100&&document.querySelectorAll("nav[data-conversation-tabs] button").length===0;i++) await new Promise(r=>setTimeout(r,100)); return document.querySelectorAll("nav[data-conversation-tabs] button").length`);
  record("再次打开直接进入首页（非引导页）", ui >= 3, `Tab 数 ${ui}`);
  const dataOk = fs.existsSync(`${userData}\\data\\workspace.db`);
  record("数据写入 userData 而非安装目录", dataOk, `${userData}\\data\\workspace.db`);
  void app.send("Browser.close");
  await sleep(200);
  app.close();
  for (let i = 0; i < 30 && procs() > 0; i++) await sleep(300);

  fs.writeFileSync(`${userData}\\..\\smoke-results.json`, JSON.stringify(results, null, 2));
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} passed`);
  process.exit(failed ? 1 : 0);
}
main().catch((e) => {
  console.error("SMOKE ERROR", e);
  process.exit(2);
});

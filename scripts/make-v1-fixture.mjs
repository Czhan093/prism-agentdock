// 用旧版（v1 结构）EXE 生成迁移测试数据：连接、带角色规则/温度的 Agent、会话、消息、交接、记忆。
// 用法：node scripts/make-v1-fixture.mjs "<旧版 exe>" .local\aw-smoke-<名称>
import { spawn, execSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { resetTestDir } from "./smoke-guard.mjs";

const [exe, dir] = process.argv.slice(2);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const procs = () => Number(execSync(`powershell -NoProfile -Command "(Get-CimInstance Win32_Process -Filter \\"Name='Prism AgentDock.exe' OR Name='Agent Workspace.exe'\\" | Measure-Object).Count"`).toString().trim());
if (procs() !== 0) throw new Error("已有 Prism AgentDock 进程在运行");
const userData = resetTestDir(dir, { exe: path.resolve(exe), projectRoot: path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..") });
spawn(exe, ["--remote-debugging-port=9381", `--user-data-dir=${userData}`], { stdio: "ignore" });
let t;
for (let i = 0; i < 120 && !t; i++) {
  await sleep(300);
  try {
    t = (await (await fetch("http://127.0.0.1:9381/json")).json()).find((x) => x.type === "page" && x.url.startsWith("http://127.0.0.1"));
  } catch {}
}
const ws = new WebSocket(t.webSocketDebuggerUrl);
await new Promise((r) => (ws.onopen = r));
const done = new Promise((r) => (ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id === 1) r(m); }));
ws.send(JSON.stringify({ id: 1, method: "Runtime.evaluate", params: { awaitPromise: true, returnByValue: true, expression: `(async()=>{
  const H={"content-type":"application/json","x-aw-client":"1"};
  const api=async(u,b,m)=>{const r=await fetch(u,{method:m??(b?"POST":"GET"),headers:H,body:b?JSON.stringify(b):undefined});const j=await r.json();if(!r.ok)throw new Error(j.error);return j};
  const p=await api("/api/providers",{kind:"mock",name:"旧演示连接"});
  const a=await api("/api/agents",{name:"旧研究员",providerId:p.id,model:"mock-1",role:"严谨的研究员",rules:"- 区分事实\\n- 结论先行",temperature:0.4,color:"#334155"});
  await api("/api/agents/"+a.id,{name:"旧研究员",providerId:p.id,model:"mock-1",role:"严谨的研究员",rules:"- 区分事实\\n- 结论先行\\n- 标注来源",temperature:0.4,color:"#334155"},"PUT");
  const b=await api("/api/agents",{name:"旧设计师",providerId:p.id,model:"mock-fast",role:"设计师",rules:"",temperature:null,color:"#ec4899"});
  const c1=await api("/api/conversations",{agentId:a.id,title:"旧调研"});
  const c2=await api("/api/conversations",{agentId:b.id,title:"旧设计"});
  for (const [c,t] of [[c1,"第一个问题"],[c2,"第二个问题"]]) { const r=await fetch("/api/conversations/"+c.id+"/messages",{method:"POST",headers:H,body:JSON.stringify({content:t,clientRequestId:crypto.randomUUID()})}); await r.text(); }
  await api("/api/handoffs",{idempotencyKey:"v1-fixture",sourceConversationId:c1.id,targetConversationId:c2.id,sourceMessageIds:[],task:"设计首页",content:"研究结论"});
  await api("/api/memories",{conversationId:c1.id,scope:"agent",content:"用户偏好简洁"});
  await api("/api/settings",{onboarded:true});
  return "ok";
})()` } }));
const r = await done;
console.log("fixture:", r.result?.result?.value ?? JSON.stringify(r.result?.exceptionDetails?.exception?.description));
ws.send(JSON.stringify({ id: 2, method: "Browser.close" }));
for (let i = 0; i < 40 && procs() > 0; i++) await sleep(300);
console.log(`v1 数据：${path.join(userData, "data", "workspace.db")}`);
process.exit(0);

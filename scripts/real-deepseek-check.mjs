// 真实 DeepSeek 小范围验收（会产生少量费用，需用户明确同意后运行）。
// Key 从当前用户环境变量 DEEPSEEK_API_KEY 读取，只交给隔离测试实例的内存；不打印、不写文件。
// 用法：node scripts/real-deepseek-check.mjs "<exe>" .local\aw-smoke-<名称>
import { spawn, execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { resetTestDir } from "./smoke-guard.mjs";
import { testProcCount } from "./desktop-procs.mjs";

const [exe, dir] = process.argv.slice(2);
if (!exe || !dir) throw new Error("usage: real-deepseek-check.mjs <exe> <.local/aw-smoke-dir>");
const KEY =
  process.env.DEEPSEEK_API_KEY ||
  execSync(`powershell -NoProfile -Command "[Environment]::GetEnvironmentVariable('DEEPSEEK_API_KEY','User')"`).toString().trim();
if (!KEY) throw new Error("没有找到 DEEPSEEK_API_KEY");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const procs = () => testProcCount("aw-smoke-");
const results = [];
const record = (name, ok, detail = "") => {
  const d = String(detail).split(KEY).join("[KEY]"); // 防止任何输出中出现密钥
  results.push({ name, ok: !!ok, detail: d });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${d ? " — " + d : ""}`);
};
const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const H = `
const sleep=(ms)=>new Promise(r=>setTimeout(r,ms));
const wait=async(fn,ms=8000)=>{const t=Date.now();while(Date.now()-t<ms){const v=fn();if(v)return v;await sleep(100);}return null};
const vis=(el)=>!!el&&el.offsetParent!==null;
const byText=(t,sel="button")=>[...document.querySelectorAll(sel)].find(b=>vis(b)&&b.textContent.trim().includes(t));
const setVal=(el,v)=>{const p=el.tagName==="TEXTAREA"?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;Object.getOwnPropertyDescriptor(p,"value").set.call(el,v);el.dispatchEvent(new Event("input",{bubbles:true}));};
const tab=async(t)=>{const b=await wait(()=>[...document.querySelectorAll('nav[aria-label="会话标签"] button')].find(x=>x.textContent.includes(t)));b.click();await sleep(400);};
const composer=()=>document.querySelector("main textarea[data-composer]");
const H2={"content-type":"application/json","x-aw-client":"1"};
const api=async(u,b,m)=>{const r=await fetch(u,{method:m??(b?"POST":"GET"),headers:H2,body:b?JSON.stringify(b):undefined});const j=await r.json().catch(()=>({}));if(!r.ok)throw new Error(j.error);return j};
const sendUI=async(text)=>{setVal(composer(),text);await sleep(150);document.querySelector('[aria-label="发送"]').click();};
const waitDone=async(ms=60000)=>{await wait(()=>document.querySelector('[aria-label="停止生成"]'),5000);await wait(()=>!document.querySelector('[aria-label="停止生成"]'),ms);};
`;

async function launch(userData, port) {
  spawn(exe, [`--remote-debugging-port=${port}`, `--user-data-dir=${userData}`], { stdio: "ignore" });
  let t;
  for (let i = 0; i < 150 && !t; i++) {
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
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) pending.get(m.id)(m), pending.delete(m.id);
  };
  const send = (method, params = {}, ms = 120000) =>
    new Promise((r, j) => {
      const i = ++id;
      const tm = setTimeout(() => (pending.delete(i), j(new Error(`CDP 超时：${method}`))), ms);
      pending.set(i, (m) => (clearTimeout(tm), r(m)));
      ws.send(JSON.stringify({ id: i, method, params }));
    });
  const ev = async (expr) => {
    const r = await send("Runtime.evaluate", { expression: `(async()=>{${H}${expr}})()`, awaitPromise: true, returnByValue: true });
    if (r.result?.exceptionDetails) throw new Error((r.result.exceptionDetails.exception?.description ?? "eval error").split(KEY).join("[KEY]"));
    return r.result?.result?.value;
  };
  return { send, ev, close: () => ws.close() };
}

async function main() {
  if (procs() !== 0) throw new Error("已有测试实例（aw-smoke-*）在运行，请先关闭；用户自己的程序不受影响");
  const userData = resetTestDir(dir, { exe: path.resolve(exe), projectRoot });
  const app = await launch(userData, 9441);
  const K = JSON.stringify(KEY);

  // 1 用 DeepSeek 预设建立连接，读取模型列表（不产生生成费用）
  let r = await app.ev(`
    const p=await api("/api/providers",{kind:"openai-compatible",name:"DeepSeek",baseUrl:"https://api.deepseek.com",apiKey:${K}});
    let list=null, err=null; try { list=(await api("/api/providers/"+p.id+"/remote-models")).models.map(m=>m.id); } catch(e){ err=e.message; }
    return {p:p.id, list, err}`);
  record("DeepSeek 预设连接：测试连接读取到模型列表", Array.isArray(r.list) && r.list.length > 0, r.list ? r.list.join(", ") : r.err);
  const pid = r.p;
  const modelId = r.list?.includes("deepseek-chat") ? "deepseek-chat" : r.list?.[0];
  if (!modelId) throw new Error("没有可用模型，停止后续收费测试");

  const ids = await app.ev(`
    const m=(await api("/api/models",{providerId:"${pid}",modelId:"${modelId}"})).model;
    const a=await api("/api/agents",{name:"研究员",modelConfigId:m.id,persona:"你是严谨的研究员。每次回答不超过 60 个汉字。"});
    const b=await api("/api/agents",{name:"产品顾问",modelConfigId:m.id,persona:"你是务实的产品顾问。每次回答不超过 80 个汉字。"});
    const w=await api("/api/agents",{name:"长文助手",modelConfigId:m.id,persona:"你是写作助手，按要求完整作答。"});
    const ca=await api("/api/conversations",{agentId:a.id,title:"调研"});
    const cw=await api("/api/conversations",{agentId:w.id,title:"长文"});
    const cb=await api("/api/conversations",{agentId:b.id,title:"需求"});
    await api("/api/settings",{onboarded:true});
    return {m:m.id,a:a.id,b:b.id,ca:ca.id,cb:cb.id,cw:cw.id}`);
  await app.send("Page.reload");
  await sleep(2000);

  // 2 短消息：流式显示、正常结束、实际用量
  r = await app.ev(`
    await tab("调研");
    let sawPartial=false; const t0=Date.now();
    await sendUI("用一句话说明什么是用户访谈。");
    await wait(()=>document.querySelector('[aria-label="停止生成"]'),8000);
    for(let i=0;i<300&&document.querySelector('[aria-label="停止生成"]');i++){ const ms=document.querySelectorAll(".prose-aw"); if(ms.length&&ms[ms.length-1].textContent.length>3) sawPartial=true; await sleep(100); }
    const msg=(await api("/api/conversations/${ids.ca}")).messages.at(-1);
    return {status:msg.status, content:msg.content, usage:msg.meta.usage, model:msg.meta.model, error:msg.meta.error, sawPartial, secs:((Date.now()-t0)/1000).toFixed(1)}`);
  record("短消息：正常结束，有回答内容", r.status === "complete" && r.content.trim().length > 0, `${r.secs}s：${(r.content || r.error || "").slice(0, 60)}`);
  record("短消息：生成过程中逐步显示（流式）", r.sawPartial);
  record("短消息：用量为提供商返回的实际值", r.usage?.source === "actual", JSON.stringify(r.usage));

  // 3 长回答中途停止（使用没有字数限制的助手，确保停止时仍在生成）
  r = await app.ev(`
    await tab("长文");
    await sendUI("请分十个部分详细介绍用户研究的方法，每部分至少两百字。");
    await wait(()=>{const ms=document.querySelectorAll(".prose-aw");return ms.length&&ms[ms.length-1].textContent.length>40;},30000);
    document.querySelector('[aria-label="停止生成"]')?.click();
    await wait(()=>!document.querySelector('[aria-label="停止生成"]'),15000); await sleep(800);
    const msg=(await api("/api/conversations/${ids.cw}")).messages.at(-1);
    return {status:msg.status, len:msg.content.length, usage:msg.meta.usage, shown:byText("已停止","main span")?.textContent}`);
  record("长回答中途停止：状态为“已停止”，已生成的内容保留", r.status === "cancelled" && r.len > 0, `状态 ${r.status}，保留 ${r.len} 字，界面显示「${r.shown ?? "无"}」，用量 ${JSON.stringify(r.usage)}`);

  // 4 交接给另一个助手，并显式开始
  r = await app.ev(`
    await api("/api/handoffs",{idempotencyKey:"ds-h1",sourceConversationId:"${ids.ca}",targetConversationId:"${ids.cb}",sourceMessageIds:[],task:"根据这条结论，提出一个产品改进点",content:"用户访谈发现：新用户在第一次配置时最容易卡在填写模型 ID 这一步。"});
    location.reload(); return 1`).catch(() => 1);
  await sleep(2200);
  r = await app.ev(`
    await tab("需求"); await sleep(400);
    const before=(await api("/api/conversations/${ids.cb}")).messages.filter(m=>m.role==="assistant").length;
    byText("按交接任务开始","main button").click(); await waitDone(); await sleep(500);
    const ms=(await api("/api/conversations/${ids.cb}")).messages; const last=ms.at(-1);
    return {before, status:last.status, content:last.content, mentions:/模型|配置|ID|新用户/.test(last.content)}`);
  record("交接后点“按交接任务开始”：在此之前没有自动生成", r.before === 0);
  record("交接任务由真实模型完成，回答结合了交接资料", r.status === "complete" && r.mentions, r.content.slice(0, 80));

  // 5 错误的密钥：报错是否可理解
  r = await app.ev(`
    const p=await api("/api/providers",{kind:"openai-compatible",name:"DeepSeek（错误密钥）",baseUrl:"https://api.deepseek.com",apiKey:"sk-invalid-test-key-000000000000"});
    const m=(await api("/api/models",{providerId:p.id,modelId:"${modelId}"})).model;
    const a=await api("/api/agents",{name:"错误密钥助手",modelConfigId:m.id,persona:"x"});
    const c=await api("/api/conversations",{agentId:a.id,title:"错误密钥"});
    location.reload(); return c.id`).catch(() => null);
  await sleep(2200);
  r = await app.ev(`
    await tab("错误密钥"); await sendUI("你好"); await sleep(500); await waitDone(20000); await sleep(800);
    const ms=(await api("/api/conversations/"+[...(await api("/api/bootstrap")).conversations].find(c=>c.title==="错误密钥").id)).messages;
    const last=ms.at(-1); const shown=[...document.querySelectorAll("main p")].map(p=>p.textContent).find(t=>/认证|密钥|Key|401/.test(t));
    return {status:last.status, error:last.meta.error, shown}`);
  record("错误密钥：明确报错，提示检查密钥", r.status === "error" && /认证|密钥/.test(r.error ?? ""), r.error);

  // 6 密钥不落盘
  const leaked = fs
    .readdirSync(path.join(userData, "data"))
    .filter((f) => f.startsWith("workspace"))
    .some((f) => fs.readFileSync(path.join(userData, "data", f)).includes(Buffer.from(KEY)));
  const logs = path.join(userData, "logs", "desktop.log");
  const leakedLog = fs.existsSync(logs) && fs.readFileSync(logs, "utf8").includes(KEY);
  record("真实密钥没有写入数据库或日志", !leaked && !leakedLog);

  // 用量汇总
  r = await app.ev(`return await api("/api/usage")`);
  console.log("用量汇总：" + JSON.stringify(r));

  void app.send("Browser.close").catch(() => {});
  await sleep(300);
  app.close();
  for (let i = 0; i < 40 && procs() > 0; i++) await sleep(300);
  const bad = results.filter((x) => !x.ok).length;
  console.log(`\n${results.length - bad}/${results.length} passed`);
  process.exit(bad ? 1 : 0);
}
main().catch((e) => {
  console.error("DEEPSEEK CHECK ERROR", String(e?.stack ?? e).split(KEY).join("[KEY]"));
  process.exit(2);
});

// 真实模型验证：记忆链能否让助手在长对话中记住早期信息（DeepSeek，会产生少量费用）。
// 测试实例使用较小的输入预算（AW_INPUT_BUDGET），用少量消息就让早期内容移出上下文。
// 用法：node scripts/real-memory-check.mjs "<exe>" .local\aw-smoke-<名称>
import { spawn, execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { resetTestDir } from "./smoke-guard.mjs";
import { testProcCount } from "./desktop-procs.mjs";

const [exe, dir] = process.argv.slice(2);
if (!exe || !dir) throw new Error("usage: real-memory-check.mjs <exe> <.local/aw-smoke-dir>");
const KEY =
  process.env.DEEPSEEK_API_KEY ||
  execSync(`powershell -NoProfile -Command "[Environment]::GetEnvironmentVariable('DEEPSEEK_API_KEY','User')"`).toString().trim();
if (!KEY) throw new Error("没有找到 DEEPSEEK_API_KEY");
const BUDGET = "1500";
const scrub = (x) => String(x).split(KEY).join("[KEY]");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const procs = () => testProcCount("aw-smoke-");
const results = [];
const record = (name, ok, detail = "") => {
  results.push({ name, ok: !!ok });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? " — " + scrub(detail).replace(/\s+/g, " ").slice(0, 200) : ""}`);
};
const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const H = `
const H2={"content-type":"application/json","x-aw-client":"1"};
const api=async(u,b,m)=>{const r=await fetch(u,{method:m??(b?"POST":"GET"),headers:H2,body:b?JSON.stringify(b):undefined});const j=await r.json().catch(()=>({}));if(!r.ok)throw new Error(j.error);return j};
const ask=async(cid,text)=>{const r=await fetch("/api/conversations/"+cid+"/messages",{method:"POST",headers:H2,body:JSON.stringify({content:text,clientRequestId:crypto.randomUUID()})});
  if(!r.ok) return {status:"error", content:"", error:(await r.json()).error}; await r.text();
  const m=(await api("/api/conversations/"+cid)).messages.at(-1); return {status:m.status, content:m.content, meta:m.meta};};
const sleep=(ms)=>new Promise(r=>setTimeout(r,ms));
`;

async function main() {
  if (procs() !== 0) throw new Error("已有测试实例（aw-smoke-*）在运行，请先关闭；用户自己的程序不受影响");
  const userData = resetTestDir(dir, { exe: path.resolve(exe), projectRoot });
  spawn(exe, ["--remote-debugging-port=9471", `--user-data-dir=${userData}`], { stdio: "ignore", env: { ...process.env, AW_INPUT_BUDGET: BUDGET } });
  let t;
  for (let i = 0; i < 150 && !t; i++) {
    await sleep(300);
    try {
      t = (await (await fetch("http://127.0.0.1:9471/json")).json()).find((x) => x.type === "page" && x.url.startsWith("http://127.0.0.1"));
    } catch {}
  }
  if (!t) throw new Error("窗口未加载应用页面");
  const ws = new WebSocket(t.webSocketDebuggerUrl);
  await new Promise((r) => (ws.onopen = r));
  let id = 0;
  const pending = new Map();
  ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && pending.has(m.id)) pending.get(m.id)(m), pending.delete(m.id); };
  const send = (method, params = {}) => new Promise((r, j) => { const i = ++id; const tm = setTimeout(() => j(new Error("CDP 超时")), 300000); pending.set(i, (m) => (clearTimeout(tm), r(m))); ws.send(JSON.stringify({ id: i, method, params })); });
  const ev = async (expr) => {
    const r = await send("Runtime.evaluate", { expression: `(async()=>{${H}${expr}})()`, awaitPromise: true, returnByValue: true });
    if (r.result?.exceptionDetails) throw new Error(scrub(r.result.exceptionDetails.exception?.description ?? "eval error"));
    return r.result?.result?.value;
  };
  const K = JSON.stringify(KEY);
  const ids = await ev(`
    const p=await api("/api/providers",{kind:"openai-compatible",name:"DeepSeek",baseUrl:"https://api.deepseek.com",apiKey:${K}});
    const list=(await api("/api/providers/"+p.id+"/remote-models")).models.map(m=>m.id);
    const m=(await api("/api/models",{providerId:p.id,modelId:list.includes("deepseek-chat")?"deepseek-chat":list[0]})).model;
    const iris=(await api("/api/bootstrap")).personaTemplates[0].text;
    const on=await api("/api/agents",{name:"David",modelConfigId:m.id,persona:iris,memory:{auto:true}});
    const off=await api("/api/agents",{name:"Owen",modelConfigId:m.id,persona:iris,memory:{auto:false}});
    const con=await api("/api/conversations",{agentId:on.id,title:"有记忆"});
    const coff=await api("/api/conversations",{agentId:off.id,title:"无记忆"});
    await api("/api/settings",{onboarded:true});
    return {con:con.id, coff:coff.id, model:m.modelId}`);
  console.log(`模型：${ids.model}；测试输入预算：${BUDGET} tokens`);

  const FACTS = "请记住关于我的三件事：我叫小林；我养了一只叫豆豆的橘猫；我对花生过敏。只需回答“记住了”。";
  const FILLER = ["介绍一下长城的历史，大约 300 字。", "解释一下光合作用，大约 300 字。", "推荐三本适合入门的经济学书，每本用一段话说明理由，共约 300 字。", "简单说说如何培养早起的习惯，大约 300 字。", "介绍一下太阳系的八大行星，大约 300 字。", "讲讲咖啡的起源，大约 300 字。"];
  const QUESTION = "我叫什么名字？我的猫叫什么？我对什么过敏？请分别简短回答，不知道就说不知道。";

  const run = async (cid) =>
    ev(`
      const cid="${cid}";
      await ask(cid, ${JSON.stringify(FACTS)});
      for (const q of ${JSON.stringify(FILLER)}) { await ask(cid, q); await sleep(1500); }
      // 等后台整理完成
      for (let i=0;i<20;i++){ const e=(await api("/api/conversations/"+cid+"/memory")).episodes; if(e.length) break; await sleep(1500); }
      const eps=(await api("/api/conversations/"+cid+"/memory")).episodes;
      const ans=await ask(cid, ${JSON.stringify(QUESTION)});
      return {eps:eps.length, summary:eps.at(-1)?.summary ?? "", answer:ans.content, used:ans.meta.memoryUsed, trimmed:ans.meta.trimmedCount, status:ans.status}`);

  const on = await run(ids.con);
  const off = await run(ids.coff);
  const hit = (s) => ({ name: /小林/.test(s), cat: /豆豆/.test(s), allergy: /花生/.test(s) });
  const hOn = hit(on.answer);
  const hOff = hit(off.answer);
  const mems = await ev(`return (await api("/api/memories?all=1")).filter(m=>m.origin==="auto").map(m=>m.content)`);

  record("长对话中较早的消息已移出上下文（无记忆助手的上下文里看不到开头）", (off.trimmed ?? 0) > 0, `无记忆助手本次有 ${off.trimmed} 条较早消息未发送`);
  record("记忆链生成了摘要（链）", on.eps > 0, `${on.eps} 段：${on.summary}`);
  record("自动记住了长期事实", mems.some((m) => /豆豆|花生|小林/.test(m)), mems.join(" ｜ "));
  record("开启长期记忆：回答用到了摘要或记忆", on.used && (on.used.summary || on.used.recalled > 0), JSON.stringify(on.used));
  record("开启长期记忆：三件事都答对", hOn.name && hOn.cat && hOn.allergy, on.answer);
  console.log(`对照（关闭长期记忆）：${JSON.stringify(hOff)} — ${scrub(off.answer).replace(/\s+/g, " ").slice(0, 160)}`);
  record("对照：关闭长期记忆的助手在同样长度下没能全部记住（说明效果来自记忆链）", !(hOff.name && hOff.cat && hOff.allergy));

  void send("Browser.close").catch(() => {});
  await sleep(300);
  ws.close();
  for (let i = 0; i < 40 && procs() > 0; i++) await sleep(300);

  // 用量：按用途分开统计（chat / memory）
  const d = new DatabaseSync(path.join(userData, "data", "workspace.db"), { readOnly: true });
  const rows = d
    .prepare(`SELECT r.purpose, c.title, COUNT(*) n, SUM(COALESCE(json_extract(r.usage,'$.inputTokens'),0)) i, SUM(COALESCE(json_extract(r.usage,'$.outputTokens'),0)) o FROM runs r JOIN conversations c ON c.id=r.conversation_id GROUP BY r.purpose, c.title`)
    .all();
  d.close();
  console.log("用量（按对话与用途）：" + JSON.stringify(rows));
  const leaked = fs.readdirSync(path.join(userData, "data")).filter((f) => f.startsWith("workspace")).some((f) => fs.readFileSync(path.join(userData, "data", f)).includes(Buffer.from(KEY)));
  record("密钥没有写入数据库", !leaked);
  const bad = results.filter((x) => !x.ok).length;
  console.log(`\n${results.length - bad}/${results.length} passed`);
  process.exit(bad ? 1 : 0);
}
main().catch((e) => {
  console.error("MEMORY CHECK ERROR", scrub(e?.stack ?? e));
  process.exit(2);
});

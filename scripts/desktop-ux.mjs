// 本批（2026-11-03）用户流程验收：在真实窗口中按用户操作检查输入保护、草稿恢复、交接流程、删除保护和文案。
// 用法：node scripts/desktop-ux.mjs "<exe>" .local\aw-smoke-<名称>
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { resetTestDir } from "./smoke-guard.mjs";
import { testProcCount } from "./desktop-procs.mjs";

const [exe, dir] = process.argv.slice(2);
if (!exe || !dir) throw new Error("usage: desktop-ux.mjs <exe> <.local/aw-smoke-dir>");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const procs = () => testProcCount("aw-smoke-");
const results = [];
const record = (name, ok, detail = "") => {
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? " — " + detail : ""}`);
};
const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const H = `
const sleep=(ms)=>new Promise(r=>setTimeout(r,ms));
const wait=async(fn,ms=8000)=>{const t=Date.now();while(Date.now()-t<ms){const v=fn();if(v)return v;await sleep(80);}return null};
const vis=(el)=>!!el&&el.offsetParent!==null;
const byText=(t,sel="button")=>[...document.querySelectorAll(sel)].find(b=>vis(b)&&b.textContent.trim().includes(t));
const click=async(t,sel)=>{const b=await wait(()=>{const x=byText(t,sel);return x&&!x.disabled?x:null});if(!b)throw new Error("找不到可点击的："+t);b.click();await sleep(250);return true};
const setVal=(el,v)=>{const p=el.tagName==="TEXTAREA"?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;Object.getOwnPropertyDescriptor(p,"value").set.call(el,v);el.dispatchEvent(new Event("input",{bubbles:true}));};
const nav=async(label)=>{document.querySelector('nav[aria-label="主导航"] button[title="'+label+'"]').click();await sleep(400);};
const tab=async(t)=>{const b=await wait(()=>[...document.querySelectorAll('nav[aria-label="会话标签"] button')].find(x=>x.textContent.includes(t)));b.click();await sleep(350);};
const composer=()=>[...document.querySelectorAll("main textarea")].find(t=>vis(t)&&(t.placeholder||"").startsWith("给 "));
const mainText=()=>document.querySelector("main").innerText;
const H2={"content-type":"application/json","x-aw-client":"1"};
const api=async(u,b,m)=>{const r=await fetch(u,{method:m??(b?"POST":"GET"),headers:H2,body:b?JSON.stringify(b):undefined});const j=await r.json().catch(()=>({}));if(!r.ok)throw new Error(j.error);return j};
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
  const send = (method, params = {}) => new Promise((r) => { const i = ++id; pending.set(i, r); ws.send(JSON.stringify({ id: i, method, params })); });
  const ev = async (expr) => {
    const r = await send("Runtime.evaluate", { expression: `(async()=>{${H}${expr}})()`, awaitPromise: true, returnByValue: true });
    if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description ?? "eval error");
    return r.result?.result?.value;
  };
  const shot = async (name) => {
    // 截图只作佐证：显示器休眠或锁屏时浏览器不出帧，截图会卡住，5 秒后跳过，不影响行为检查
    const r = await Promise.race([send("Page.captureScreenshot", { format: "png" }), new Promise((res) => setTimeout(() => res(null), 5000))]);
    if (!r) return console.log(`（截图 ${name} 跳过：窗口当前未绘制）`);
    if (r.result?.data) fs.writeFileSync(path.join(projectRoot, "docs", "reports", `ux-2026-11-03-${name}.png`), Buffer.from(r.result.data, "base64"));
  };
  return { send, ev, shot, close: () => ws.close() };
}
async function quit(app) {
  void app.send("Browser.close");
  await sleep(300);
  app.close();
  for (let i = 0; i < 40 && procs() > 0; i++) await sleep(300);
}

async function main() {
  if (procs() !== 0) throw new Error("已有测试实例（aw-smoke-*）在运行，请先关闭；用户自己的程序不受影响");
  const userData = resetTestDir(dir, { exe: path.resolve(exe), projectRoot });
  let app = await launch(userData, 9401);

  // ---------- 准备：演示连接、一个模型、两个不同人格的助手、两个对话、一条研究员私有记忆 ----------
  const ids = await app.ev(`
    const p=await api("/api/providers",{kind:"mock",name:"演示连接"});
    const m=(await api("/api/models",{providerId:p.id,modelId:"mock-1"})).model;
    const a=await api("/api/agents",{name:"研究员",modelConfigId:m.id,persona:"严谨的研究员"});
    const b=await api("/api/agents",{name:"产品顾问",modelConfigId:m.id,persona:"务实的产品顾问"});
    const ca=await api("/api/conversations",{agentId:a.id,title:"调研"});
    const cb=await api("/api/conversations",{agentId:b.id,title:"需求"});
    const mem=await api("/api/memories",{conversationId:ca.id,scope:"agent",content:"研究员私有：用户只看中文资料"});
    await api("/api/settings",{onboarded:true});
    return {p:p.id,m:m.id,a:a.id,b:b.id,ca:ca.id,cb:cb.id,mem:mem.id}`);
  await app.send("Page.reload");
  await sleep(1500);

  // ---------- U1：编辑助手后切页再返回 ----------
  let r = await app.ev(`
    await nav("助手");
    await click("产品顾问","aside button");
    const nameEl=await wait(()=>[...document.querySelectorAll("main input")].find(i=>vis(i)&&i.value==="产品顾问"));
    const saveBefore=[...document.querySelectorAll("main button")].find(b=>vis(b)&&b.textContent.trim()==="保存")?.disabled;
    setVal(nameEl,"产品顾问-未保存"); await sleep(200);
    const bar1=!!byText("有未保存的修改","main span");
    await nav("模型与 API"); await nav("助手");
    await click("研究员","aside button"); await click("产品顾问","aside button");
    const back=[...document.querySelectorAll("main input")].find(vis)?.value;
    const mark=!!byText("未保存","aside span");
    const rev=(await api("/api/bootstrap")).agents.find(a=>a.id==="${ids.b}").revision;
    return {saveBefore, bar1, back, mark, rev}`);
  record("编辑助手：未修改时“保存”不可用（不产生空版本）", r.saveBefore === true);
  record("编辑助手后切到其他页面和其他助手，再返回：未保存的修改仍在，并有“未保存”提示", r.back === "产品顾问-未保存" && r.bar1 && r.mark, JSON.stringify(r));
  record("未保存的草稿不会生成新版本、不改变助手", r.rev === 1, `版本 v${r.rev}`);
  await app.shot("01-unsaved-assistant");
  r = await app.ev(`await click("放弃修改"); return {name:[...document.querySelectorAll("main input")].find(vis)?.value, mark:!!byText("未保存","aside span")}`);
  record("“放弃修改”恢复为已保存内容", r.name === "产品顾问" && !r.mark, JSON.stringify(r));

  // ---------- D3（界面）：人格超过上限 ----------
  r = await app.ev(`
    const ta=document.querySelector('main textarea[aria-label="人格设定"]'); setVal(ta,"长".repeat(20001)); await sleep(250);
    const hint=[...document.querySelectorAll("main p")].find(p=>p.textContent.includes("超过上限"))?.textContent;
    const disabled=[...document.querySelectorAll("main button")].find(b=>vis(b)&&b.textContent.trim()==="保存")?.disabled;
    await click("放弃修改");
    return {hint, disabled}`);
  record("人格超过上限：明确提示且无法保存（不会截断）", !!r.hint && r.disabled === true, r.hint?.slice(0, 40));

  // ---------- U2：聊天草稿与记忆选择，刷新后恢复 ----------
  r = await app.ev(`
    await nav("聊天"); await tab("调研");
    setVal(composer(),"刷新前写到一半的问题"); await sleep(150);
    await click("记忆","main button");
    const item=await wait(()=>[...document.querySelectorAll("main button")].find(b=>vis(b)&&b.textContent.includes("研究员私有")));
    item.click(); await sleep(300);
    document.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape"}));
    const closeBtn=[...document.querySelectorAll('main button[aria-label="关闭"]')].find(vis); closeBtn?.click();
    await sleep(900);
    return {chip:!!byText("研究员私有","main span")}`);
  record("在研究员对话写草稿并选择私有记忆", r.chip);
  await app.send("Page.reload");
  await sleep(1800);
  r = await app.ev(`await tab("调研"); await sleep(300); return {text:composer()?.value, chip:!!byText("研究员私有","main span")}`);
  record("刷新后恢复未发送的草稿文字与所选记忆", r.text === "刷新前写到一半的问题" && r.chip, JSON.stringify(r));

  // 私有记忆：产品顾问不能选
  r = await app.ev(`
    await tab("需求"); await click("记忆","main button"); await sleep(600);
    const seen=[...document.querySelectorAll("main button")].some(b=>vis(b)&&b.textContent.includes("研究员私有"));
    const closeBtn=[...document.querySelectorAll('main button[aria-label="关闭"]')].find(vis); closeBtn?.click(); await sleep(200);
    return {seen}`);
  record("产品顾问的记忆列表里看不到研究员的私有记忆", r.seen === false);

  // ---------- 桌面重启后恢复草稿（端口变化）----------
  // 输入后 150ms 就退出（短于草稿保存的 400ms 防抖）：验证退出前会先写完草稿
  r = await app.ev(`await tab("需求"); setVal(composer(),"产品顾问这边已有的草稿"); await sleep(150); return location.port`);
  const port1 = r;
  await quit(app);
  record("退出应用（无残留测试进程）", procs() === 0);
  app = await launch(userData, 9402);
  r = await app.ev(`await wait(()=>document.querySelector('nav[aria-label="会话标签"]'),10000); await tab("调研"); await sleep(400);
    const a={text:composer()?.value, chip:!!byText("研究员私有","main span")}; await tab("需求"); await sleep(300);
    return {...a, b:composer()?.value, port:location.port}`);
  record("桌面重启后（端口已变化）两个对话的草稿与记忆选择都恢复", r.text === "刷新前写到一半的问题" && r.chip && r.b === "产品顾问这边已有的草稿" && r.port !== port1, `端口 ${port1} → ${r.port}`);

  // ---------- U3：交接面板，目标前置 + 具体按钮 ----------
  r = await app.ev(`
    await tab("调研");
    const ta=composer(); setVal(ta,"请总结用户访谈"); await sleep(100);
    document.querySelector('[aria-label="发送"]').click();
    await wait(()=>document.querySelector('[aria-label="停止生成"]'),4000); await wait(()=>!document.querySelector('[aria-label="停止生成"]'),20000);
    await click("交接"); await wait(()=>byText("打包交接","h3"));
    const aside=[...document.querySelectorAll("aside")].find(a=>a.textContent.includes("打包交接"));
    const order=[...aside.querySelectorAll("span,label")].map(s=>s.textContent.trim()).filter(t=>["交给谁","选择内容","交接任务","资料内容"].some(k=>t.startsWith(k))).map(t=>t.slice(0,4));
    const btn=[...aside.querySelectorAll("footer button")].pop();
    const before=btn.textContent.trim();
    const target=[...aside.querySelectorAll("button")].find(b=>b.textContent.includes("需求")); target.click(); await sleep(200);
    const after=[...aside.querySelectorAll("footer button")].pop().textContent.trim();
    const footer=aside.querySelector("footer").innerText;
    const task=[...aside.querySelectorAll("input")].find(i=>(i.placeholder||"").includes("首页结构")); setVal(task,"把访谈结论整理成需求清单"); await sleep(150);
    return {order, before, after, footer}`);
  record("交接面板先选“交给谁”，再选内容、填任务", r.order[0] === "交给谁", r.order.join(" → "));
  record("底部始终显示目标，按钮写明交给谁", /交接给 产品顾问/.test(r.after) && /交给/.test(r.footer) && /产品顾问/.test(r.footer), `按钮：${r.after}`);
  await app.shot("02-handoff-panel");
  r = await app.ev(`
    const aside=[...document.querySelectorAll("aside")].find(a=>a.textContent.includes("打包交接"));
    const btn=[...aside.querySelectorAll("footer button")].pop(); btn.click(); btn.click(); await sleep(1200);
    const ms=(await api("/api/conversations/${ids.cb}")).messages;
    return {cards:ms.filter(m=>m.role==="handoff").length, assistant:ms.filter(m=>m.role==="assistant").length, active:document.querySelector('nav[aria-label="会话标签"] button.bg-white')?.textContent}`);
  record("连点交接只投递一次，目标对话不会自动调用模型", r.cards === 1 && r.assistant === 0, JSON.stringify(r));

  // ---------- U4：目标侧显式开始 ----------
  r = await app.ev(`
    await tab("需求"); await sleep(400);
    const hasStart=!!byText("按交接任务开始","main button"); const hasAdd=!!byText("加入输入框","main button");
    const note=[...document.querySelectorAll("main p")].find(p=>p.textContent.includes("资料已加入上下文"))?.textContent;
    await click("加入输入框","main button");
    const merged=composer().value;
    return {hasStart, hasAdd, note, merged}`);
  record("目标对话提供“按交接任务开始”和“加入输入框”", r.hasStart && r.hasAdd, r.note);
  record("“加入输入框”与已有草稿合并，不覆盖", r.merged.includes("产品顾问这边已有的草稿") && r.merged.includes("把访谈结论整理成需求清单"), JSON.stringify(r.merged));
  await app.shot("03-handoff-target");
  r = await app.ev(`
    const b=byText("按交接任务开始","main button"); b.click(); b.click();
    await wait(()=>document.querySelector('[aria-label="停止生成"]'),4000); await wait(()=>!document.querySelector('[aria-label="停止生成"]'),20000); await sleep(300);
    const ms=(await api("/api/conversations/${ids.cb}")).messages;
    const note=[...document.querySelectorAll("main p")].find(p=>p.textContent.includes("资料已加入上下文"))?.textContent;
    return {users:ms.filter(m=>m.role==="user").map(m=>m.content), done:ms.at(-1).status, startGone:!byText("按交接任务开始","main button"), note, draft:composer().value}`);
  record("点击“按交接任务开始”才调用模型；连点只发送一次", r.users.length === 1 && r.users[0] === "把访谈结论整理成需求清单" && r.done === "complete", JSON.stringify(r.users));
  record("开始后资料卡改为“资料已加入上下文，之后的对话都会参考它”，开始按钮消失", r.startGone && /之后的对话都会参考它/.test(r.note ?? ""), r.note);
  record("用交接任务开始不清空输入框里的草稿", r.draft.includes("产品顾问这边已有的草稿"));

  // ---------- 旧设定提示与文案 ----------
  r = await app.ev(`
    await api("/api/agents/${ids.a}",{name:"研究员",modelConfigId:"${ids.m}",persona:"严谨的研究员（第二版）"},"PUT");
    await api("/api/bootstrap"); location.reload(); return 1`).catch(() => 1);
  await sleep(1800);
  r = await app.ev(`await tab("调研"); await sleep(300);
    const banner=byText("这个对话仍使用旧设定","main span")?.textContent; const btn=!!byText("将新设定用于此对话","main button");
    return {banner, btn, mock:/左侧“模型与 API”/.test(mainText()), oldPath:/右上角/.test(mainText())}`);
  record("助手更新后旧对话提示“这个对话仍使用旧设定”，按钮“将新设定用于此对话”", !!r.banner && r.btn, r.banner);
  record("演示回答中的入口指引为左侧“模型与 API”，不再出现“右上角”", r.mock && !r.oldPath);
  r = await app.ev(`await click("将新设定用于此对话","main button"); await sleep(600); return !byText("这个对话仍使用旧设定","main span")`);
  record("点击后此对话改用新设定，提示消失", r);

  // ---------- D2（界面）：删除仍被旧对话使用的连接 ----------
  r = await app.ev(`
    const p2=await api("/api/providers",{kind:"mock",name:"第二个连接"});
    const m2=(await api("/api/models",{providerId:p2.id,modelId:"mock-2"})).model;
    await api("/api/agents/${ids.a}",{name:"研究员",modelConfigId:m2.id,persona:"严谨的研究员"},"PUT");
    await api("/api/agents/${ids.b}",{name:"产品顾问",modelConfigId:m2.id,persona:"务实的产品顾问"},"PUT");
    await api("/api/bootstrap");
    location.reload(); return 1`).catch(() => 1);
  await sleep(1800);
  r = await app.ev(`
    await nav("模型与 API"); await click("演示连接","aside button"); await sleep(300);
    await click("删除","main button"); await click("确认删除","main button"); await sleep(700);
    const err=[...document.querySelectorAll("main p")].find(p=>p.textContent.startsWith("不能删除"))?.textContent;
    const still=(await api("/api/bootstrap")).providers.some(p=>p.id==="${ids.p}");
    return {err, still}`);
  record("删除仍被旧对话使用的连接：拒绝并列出对话和处理办法，连接保留", r.still && /需求|调研/.test(r.err ?? "") && /将新设定用于此对话/.test(r.err ?? ""), (r.err ?? "").slice(0, 80));
  await app.shot("04-delete-blocked");

  await quit(app);
  record("退出后无残留测试进程", procs() === 0);
  fs.writeFileSync(path.join(userData, "..", "ux-results.json"), JSON.stringify(results, null, 2));
  const bad = results.filter((x) => !x.ok).length;
  console.log(`\n${results.length - bad}/${results.length} passed`);
  process.exit(bad ? 1 : 0);
}
main().catch((e) => {
  console.error("UX TEST ERROR", e);
  process.exit(2);
});

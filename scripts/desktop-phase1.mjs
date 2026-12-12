// 第一阶段界面验收（真实窗口、Mock）：引导回退与防重复、模型配置、人格编辑、导航切换、旧数据迁移。
// 用法：node scripts/desktop-phase1.mjs "<exe>" .local\aw-smoke-<名称> [旧 workspace.db ...]（旧库只复制到 .local 测试目录后再打开）
import { spawn, execSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { resetTestDir } from "./smoke-guard.mjs";
import { testProcCount, testVisibleWindows, testCloseWindow } from "./desktop-procs.mjs";

const [exe, dir, ...legacyDbs] = process.argv.slice(2);
if (!exe || !dir) throw new Error("usage: desktop-phase1.mjs <exe> <.local/aw-smoke-dir> [legacy.db]");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const record = (name, ok, detail = "") => {
  results.push({ name, ok: !!ok });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? " — " + detail : ""}`);
};
// 只统计测试实例（命令行含 aw-smoke- 测试目录），用户正在使用的程序不计入、不受影响
const procs = () => testProcCount("aw-smoke-");
const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

async function launch(userData, port) {
  spawn(exe, [`--remote-debugging-port=${port}`, `--user-data-dir=${userData}`], { stdio: "ignore" });
  let t;
  for (let i = 0; i < 120 && !t; i++) {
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
    if (r.result?.data) fs.writeFileSync(path.join(projectRoot, "docs", "reports", `phase1-${name}.png`), Buffer.from(r.result.data, "base64"));
  };
  return { send, ev, shot, close: () => ws.close() };
}

// 页面内 DOM 助手
const H = `
const sleep=(ms)=>new Promise(r=>setTimeout(r,ms));
const wait=async(fn,ms=8000)=>{const t=Date.now();while(Date.now()-t<ms){const v=fn();if(v)return v;await sleep(80);}return null};
const vis=(el)=>!!el&&el.offsetParent!==null;
const byText=(t,sel="button")=>[...document.querySelectorAll(sel)].find(b=>vis(b)&&b.textContent.trim().includes(t));
const click=async(t,sel)=>{const b=await wait(()=>{const x=byText(t,sel);return x&&!x.disabled?x:null});if(!b)throw new Error("找不到可点击的："+t);b.click();await sleep(250);return true};
const inputBy=(ph)=>[...document.querySelectorAll("input,textarea")].find(i=>vis(i)&&(i.placeholder||"").includes(ph));
const setVal=(el,v)=>{const p=el.tagName==="TEXTAREA"?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;Object.getOwnPropertyDescriptor(p,"value").set.call(el,v);el.dispatchEvent(new Event("input",{bubbles:true}));};
const type=async(ph,v)=>{const el=await wait(()=>inputBy(ph));if(!el)throw new Error("找不到输入框："+ph);setVal(el,v);await sleep(120);return el};
const persona=()=>document.querySelector('textarea[aria-label="人格设定"]');
const api=async(u,b,m)=>{const r=await fetch(u,{method:m??(b?"POST":"GET"),headers:{"content-type":"application/json","x-aw-client":"1"},body:b?JSON.stringify(b):undefined});const j=await r.json();if(!r.ok)throw new Error(j.error);return j};
const counts=async()=>{const b=await api("/api/bootstrap");return {providers:b.providers.length,models:b.models.length,agents:b.agents.length,personas:b.personas.length,onboarded:b.onboarded}};
const heading=()=>document.querySelector("main h2, main h1")?.textContent?.trim();
`;

async function closeApp(app) {
  void app.send("Browser.close");
  await sleep(300);
  app.close();
  for (let i = 0; i < 40 && procs() > 0; i++) await sleep(300);
}

async function main() {
  if (procs() !== 0) throw new Error("已有测试实例（aw-smoke-*）在运行，请先关闭；用户自己的程序不受影响");
  const ctx = { exe: path.resolve(exe), projectRoot };
  const userData = resetTestDir(dir, ctx);

  // ================= 首次配置 =================
  let app = await launch(userData, 9371);
  let r = await app.ev(`await wait(()=>byText("开始配置")); return heading()`);
  record("首次打开显示引导页", r && r.includes("创建属于你的助手"), r);
  await app.shot("01-welcome");
  await app.ev(`await click("开始配置"); await click("试用演示模式"); await type("演示模式","我的演示连接"); return 1`).catch(async () => {
    // 演示模式名称框占位符为预设名称
    await app.ev(`const el=await wait(()=>[...document.querySelectorAll("input")].find(vis)); setVal(el,"我的演示连接"); return 1`);
  });
  await app.ev(`await click("继续"); await wait(()=>heading()==="添加模型"); return 1`);
  r = await app.ev(`await click("获取模型列表"); const ok=await wait(()=>byText("mock-fast")); return !!ok`);
  record("添加模型：可从提供商获取模型列表（Mock）", r);
  r = await app.ev(`const id=inputBy("gpt-4o-mini"); return id?.value`);
  record("演示连接自动填入 mock-1，同时保留手动输入框", r === "mock-1", r);
  await app.ev(`await type("mock-1","演示模型"); await click("继续"); await wait(()=>heading()==="创建助手"); return 1`);
  await app.shot("02-assistant-step");

  // 系统自带人格“通用助理”已预先选中并填入文本 → 修改 → 恢复默认
  r = await app.ev(`
    await type("例如 Marcus","Marcus");
    const preset=persona().value;
    await click("通用助理"); await sleep(150);
    const filled=persona().value;
    setVal(persona(), filled+"\\n- 回答控制在三段以内"); await sleep(150);
    const modifiedFlag=!!byText("已修改","span");
    await click("恢复默认");
    const restored=persona().value===filled;
    setVal(persona(), filled+"\\n- 回答控制在三段以内"); await sleep(150);
    return {preset:preset===filled, filled:filled.includes("先给结论"), modifiedFlag, restored}`);
  record("系统自带人格“通用助理”预先选中并填入；可修改并恢复默认", r.preset && r.filled && r.modifiedFlag && r.restored, JSON.stringify(r));

  // 上一步 → 保留输入
  r = await app.ev(`await click("上一步"); await wait(()=>heading()==="添加模型"); return {id:inputBy("gpt-4o-mini")?.value, name:inputBy("mock-1")?.value}`);
  record("“上一步”返回添加模型，保留已填内容", r.id === "mock-1" && r.name === "演示模型", JSON.stringify(r));
  // 点击已完成步骤 → 第 1 步
  r = await app.ev(`await click("配置 API","aside button"); await wait(()=>heading()==="配置 API 连接"); return [...document.querySelectorAll("main input")].filter(vis).map(i=>i.value)`);
  record("点击左侧已完成步骤返回配置 API，保留名称", Array.isArray(r) && r.includes("我的演示连接"), JSON.stringify(r));
  await app.shot("03-back-to-api");
  // 改名后逐步前进：更新而非创建
  r = await app.ev(`
    const nameInput=[...document.querySelectorAll("main input")].find(i=>vis(i)&&i.value==="我的演示连接"); setVal(nameInput,"演示连接（已修改）"); await sleep(100);
    await click("保存并继续"); await wait(()=>heading()==="添加模型");
    await click("保存并继续"); await wait(()=>heading()==="创建助手");
    const name=inputBy("例如 Marcus")?.value; const text=persona().value;
    return {name, kept:text.includes("回答控制在三段以内"), c:await counts()}`);
  record("前进时保留助手草稿与人格修改", r.name === "Marcus" && r.kept, JSON.stringify({ name: r.name, kept: r.kept }));
  record("返回修改后连接与模型均未重复创建", r.c.providers === 1 && r.c.models === 1 && r.c.agents === 0, JSON.stringify(r.c));
  r = await app.ev(`await click("创建","main button"); await wait(()=>heading()==="确认配置"); const txt=document.querySelector("main").innerText; return {txt, c:await counts()}`);
  record("完成前展示配置摘要（连接、模型、助手）", /演示连接（已修改）/.test(r.txt) && /演示模型/.test(r.txt) && /Marcus/.test(r.txt), r.txt.replace(/\s+/g, " ").slice(0, 120));
  await app.shot("04-summary");
  // 从摘要返回助手步骤再保存：同一助手新版本
  r = await app.ev(`
    const edit=[...document.querySelectorAll("main button")].filter(b=>b.textContent.trim()==="修改"); edit[2].click(); await wait(()=>heading()==="创建助手");
    await click("保存并继续"); await wait(()=>heading()==="确认配置");
    const b=await api("/api/bootstrap"); return {c:await counts(), rev:b.agents[0]?.revision}`);
  record("从摘要返回修改助手：不重复创建，生成新版本", r.c.agents === 1 && r.rev === 2, JSON.stringify(r));
  r = await app.ev(`await click("开始使用"); await wait(()=>document.querySelector('nav[aria-label="主导航"]')); await sleep(400);
    const tabs=[...document.querySelectorAll('nav[aria-label="会话标签"] button')].map(b=>b.textContent.trim());
    const draft=(await api("/api/bootstrap")).onboardingDraft; return {tabs, draft, c:await counts()}`);
  record("开始后进入首页聊天，打开第一个对话并清除引导草稿", r.tabs.length === 1 && r.draft === null && r.c.onboarded, JSON.stringify(r));
  await app.shot("05-chat");

  // ================= 导航 =================
  r = await app.ev(`
    const labels=[...document.querySelectorAll('nav[aria-label="主导航"] button')].map(b=>b.title);
    const seen={};
    for (const [label,expect] of [["助手","助手"],["模型与 API","API 连接"],["记忆库","记忆库"],["设置","设置"],["聊天",null]]) {
      document.querySelector('nav[aria-label="主导航"] button[title="'+label+'"]').click(); await sleep(350);
      seen[label]= expect ? !!(await wait(()=>[...document.querySelectorAll("main h1, main h2")].some(h=>vis(h)&&h.textContent.includes(expect)),3000)) : !!document.querySelector('nav[aria-label="会话标签"]')?.offsetParent;
    }
    return {labels, seen}`);
  record("左侧导航：聊天、助手、模型与 API、记忆库、设置均可切换", Object.values(r.seen).every(Boolean) && r.labels.join() === "聊天,助手,模型与 API,记忆库,设置", JSON.stringify(r));
  record("导航不显示插件等未实现入口", !r.labels.some((l) => /插件|任务|编排/.test(l)));

  // ================= 模型与 API =================
  r = await app.ev(`
    document.querySelector('nav[aria-label="主导航"] button[title="模型与 API"]').click(); await sleep(400);
    // 只有演示连接时，页面默认打开“新建连接”表单（按设计）；用户需先点选演示连接
    await click("演示连接","aside button"); await sleep(300);
    await click("添加模型"); await type("例如 gpt-4o-mini","mock-fast"); await type("例如 gpt-4o-mini","mock-fast");
    const addBtns=[...document.querySelectorAll("main button")].filter(b=>vis(b)&&b.textContent.trim()==="添加"); addBtns[0].click(); await sleep(600);
    await type("例如 gpt-4o-mini","mock-fast"); addBtns[0].click(); await sleep(600);
    const ms=(await api("/api/bootstrap")).models;
    return {count:ms.length, ids:ms.map(m=>m.modelId)}`);
  record("同一连接添加第二个模型；重复添加不产生重复", r.count === 2 && r.ids.includes("mock-fast"), JSON.stringify(r));
  r = await app.ev(`
    const sw=[...document.querySelectorAll('main [role="switch"]')]; const before=sw.map(s=>s.getAttribute("aria-checked"));
    sw[1].click(); await sleep(600);
    const ms=(await api("/api/bootstrap")).models; const fast=ms.find(m=>m.modelId==="mock-fast");
    const after=fast.enabled; [...document.querySelectorAll('main [role="switch"]')][1].click(); await sleep(600);
    const again=(await api("/api/bootstrap")).models.find(m=>m.modelId==="mock-fast").enabled;
    return {before, after, again}`);
  record("模型可停用与重新启用", r.after === false && r.again === true, JSON.stringify(r));
  r = await app.ev(`await click("获取模型列表"); return !!(await wait(()=>byText("已添加","main button span, main span")))`);
  record("获取列表时标记已添加的模型", r);
  r = await app.ev(`await click("测试连接"); return (await wait(()=>[...document.querySelectorAll("main span")].find(s=>s.textContent.includes("连接正常"))))?.textContent`);
  record("测试连接（读取模型列表，不产生生成费用）", r && r.includes("连接正常"), r);
  await app.shot("06-models");

  // ================= 助手：同一模型多人格 =================
  r = await app.ev(`
    document.querySelector('nav[aria-label="主导航"] button[title="助手"]').click(); await sleep(400);
    await click("新建"); await type("例如 Marcus","Mia");
    setVal(persona(),"你是一位耐心的导师。先了解对方的基础，再分步骤讲解，每个概念配一个例子。"); await sleep(150);
    const sel=[...document.querySelectorAll("main select")].find(vis); const mid=(await api("/api/bootstrap")).agents[0].modelConfigId;
    const p=HTMLSelectElement.prototype; Object.getOwnPropertyDescriptor(p,"value").set.call(sel,mid); sel.dispatchEvent(new Event("change",{bubbles:true})); await sleep(150);
    await click("创建助手"); await sleep(700);
    const ag=(await api("/api/bootstrap")).agents;
    return {n:ag.length, sameModel:ag[0].modelConfigId===ag[1]?.modelConfigId, personas:ag.map(a=>a.persona.split("\\n")[0])}`);
  record("同一模型创建第二个助手，使用自己写的人格", r.n === 2 && r.sameModel && r.personas[0] !== r.personas[1] && /耐心的导师/.test(r.personas[1]), JSON.stringify(r));

  // ================= 人格模板：另存、编辑、不影响已有助手 =================
  r = await app.ev(`
    await click("人格模板"); await sleep(300);
    const builtins=[...document.querySelectorAll("aside button")].filter(vis).map(b=>b.textContent.trim()).filter(t=>t.startsWith("通用助理"));
    // 从空白新建自己的人格并保存
    await click("新建","aside button"); await sleep(300);
    const nameEl=[...document.querySelectorAll("main input")].find(vis); setVal(nameEl,"Leo"); await sleep(100);
    setVal(persona(),"你是简洁直接的编程伙伴。先给可运行的方案，再指出边界情况。"); await sleep(150);
    await click("另存为我的人格"); await sleep(600);
    let b=await api("/api/bootstrap"); const saved=b.personas.find(p=>p.name==="Leo");
    // 在助手编辑中可以直接选中这个人格
    document.querySelector('nav[aria-label="主导航"] button[title="助手"]').click(); await sleep(300);
    [...document.querySelectorAll("main button")].find(x=>vis(x)&&x.textContent.trim()==="助手").click(); await sleep(300); await click("新建","aside button"); await sleep(300);
    const chip=[...document.querySelectorAll("main button")].find(x=>vis(x)&&x.textContent.trim()==="Leo"); chip?.click(); await sleep(200);
    const pickedText=persona()?.value;
    [...document.querySelectorAll("main button")].find(x=>vis(x)&&x.textContent.includes("放弃修改"))?.click();
    document.querySelector('nav[aria-label="主导航"] button[title="助手"]').click(); await sleep(200);
    await click("人格模板"); await sleep(300);
    [...document.querySelectorAll("aside button")].find(x=>vis(x)&&x.textContent.includes("Leo")).click(); await sleep(300);
    // 用这个人格建助手
    await api("/api/agents",{name:"Coder",modelConfigId:b.models[0].id,personaId:saved.id,persona:saved.text});
    // 编辑并保存人格
    setVal(persona(), saved.text+"\\n- 优先使用 TypeScript"); await sleep(100);
    await click("保存"); await sleep(600);
    b=await api("/api/bootstrap");
    const p2=b.personas.find(p=>p.id===saved.id); const coder=b.agents.find(a=>a.name==="Coder");
    return {builtins, saved:!!saved, selectable:!!chip&&pickedText===saved?.text, edited:p2.text.includes("TypeScript"), agentKept:!coder.persona.includes("TypeScript"), agentRev:coder.revision}`);
  record("平台只内置一个系统人格“通用助理”", r.builtins.length === 1, JSON.stringify(r.builtins));
  record("用户可从空白新建人格并保存，之后在助手编辑中直接选中", r.saved && r.selectable, JSON.stringify({ saved: r.saved, selectable: r.selectable }));
  record("编辑自己的人格不改变已有助手", r.edited && r.agentKept && r.agentRev === 1, JSON.stringify(r));
  await app.shot("07-personas");

  // ================= 记忆库 / 设置 =================
  r = await app.ev(`
    document.querySelector('nav[aria-label="主导航"] button[title="记忆库"]').click(); await sleep(400);
    await type("新增一条记忆","我偏好简洁的回答"); await click("添加"); await sleep(600);
    return !!byText("我偏好简洁的回答","main button")`);
  record("记忆库页面添加共享记忆", r);
  r = await app.ev(`
    document.querySelector('nav[aria-label="主导航"] button[title="设置"]').click(); await sleep(400);
    await click("用量","aside button"); const u=!!(await wait(()=>[...document.querySelectorAll("main h1")].some(h=>h.textContent==="用量")));
    await click("日志","aside button"); const l=!!(await wait(()=>[...document.querySelectorAll("main h1")].some(h=>h.textContent==="日志")));
    return {u,l}`);
  record("设置二级页面：用量与日志", r.u && r.l, JSON.stringify(r));

  // ================= 原有聊天与交接 =================
  r = await app.ev(`
    document.querySelector('nav[aria-label="主导航"] button[title="聊天"]').click(); await sleep(400);
    const ta=document.querySelector("textarea"); setVal(ta,"你好"); await sleep(100);
    document.querySelector('[aria-label="发送"]').click();
    await wait(()=>document.querySelector('[aria-label="停止生成"]'),3000); await wait(()=>!document.querySelector('[aria-label="停止生成"]'),15000);
    const txt=document.querySelector("main").innerText;
    return {reply:/演示模式/.test(txt)}`);
  record("聊天：发送消息并收到 Mock 回答（人格设定生效于新版本）", r.reply, JSON.stringify(r));
  r = await app.ev(`
    await click("交接"); await wait(()=>byText("打包交接","h3"));
    await click("新对话","aside button"); await sleep(200);
    const tutor=[...document.querySelectorAll("aside button")].find(b=>vis(b)&&b.textContent.includes("Mia")); tutor.click(); await sleep(150);
    const go=[...document.querySelectorAll("aside button")].find(b=>vis(b)&&b.textContent.trim().startsWith("交接")&&!b.disabled); go.click(); await sleep(900);
    const tabs=[...document.querySelectorAll('nav[aria-label="会话标签"] button')].map(b=>b.textContent.trim());
    return {tabs, card:/转入资料/.test(document.querySelector("main").innerText)}`);
  record("交接到新 Tab（选择另一个助手），目标显示资料卡", r.tabs.length === 2 && r.card, JSON.stringify(r));
  await app.shot("08-handoff");
  await closeApp(app);
  record("退出后无残留进程", procs() === 0);

  // ================= 旧数据迁移 =================
  // 读取旧库副本的实际内容作为期望，逐项对比；只操作 .local 测试目录中的副本
  for (const [i, legacy] of legacyDbs.entries()) {
    const tag = `[${path.basename(path.dirname(path.dirname(legacy)))}]`;
    const migDir = resetTestDir(path.join(path.dirname(userData), `aw-smoke-migrate-${i + 1}`), ctx);
    fs.mkdirSync(path.join(migDir, "data"), { recursive: true });
    for (const suffix of ["", "-wal", "-shm"]) if (fs.existsSync(legacy + suffix)) fs.copyFileSync(legacy + suffix, path.join(migDir, "data", "workspace.db" + suffix));
    const before = (() => {
      const d = new DatabaseSync(path.join(migDir, "data", "workspace.db"));
      const q = (sql) => d.prepare(sql).all();
      const out = {
        version: d.prepare("PRAGMA user_version").get().user_version,
        onboarded: d.prepare("SELECT value FROM settings WHERE key='onboarded'").get()?.value === "1",
        providers: q("SELECT id, name, base_url FROM providers"),
        agents: q("SELECT id, config FROM agents WHERE deleted=0").map((r) => ({ id: r.id, ...JSON.parse(r.config) })),
        convs: q("SELECT id, title, agent_revision, snapshot, (SELECT COUNT(*) FROM messages m WHERE m.conversation_id=c.id) AS n FROM conversations c"),
        handoffs: q("SELECT COUNT(*) AS n FROM handoffs")[0].n,
      };
      d.close(); // 只读取，不在测试外留下连接
      return out;
    })();
    app = await launch(migDir, 9372 + i);
    const after = await app.ev(`await wait(()=>document.querySelector('nav[aria-label="主导航"]')||byText("开始配置"),10000);
      const b=await api("/api/bootstrap"); const msgs={};
      for (const c of b.conversations) { const r=await api("/api/conversations/"+c.id); msgs[c.id]={n:r.messages.length, snapshot:r.conversation.snapshot, rev:r.conversation.agentRevision}; }
      return {b, msgs, home:!!document.querySelector('nav[aria-label="主导航"]')}`);
    const { b: bs, msgs, home } = after;
    const backups = fs.readdirSync(path.join(migDir, "data")).filter((x) => /backup/.test(x));
    record(`${tag} 迁移前生成备份（原版本 v${before.version}）`, before.version === 1 ? backups.length === 1 : backups.length === 0, backups.join(",") || "无需迁移");
    record(`${tag} 引导状态不变：已完成引导的直接进入首页，未完成的继续引导`, home === before.onboarded && bs.onboarded === before.onboarded, `onboarded=${before.onboarded}`);
    record(
      `${tag} API 连接保留（名称与 Base URL）`,
      before.providers.length === bs.providers.length && before.providers.every((p) => bs.providers.some((x) => x.id === p.id && x.name === p.name && x.baseUrl === p.base_url)),
      `${bs.providers.length} 个`
    );
    record(
      `${tag} 助手保留名称、原模型 ID、角色规则，并关联到原连接下的模型配置`,
      before.agents.length === bs.agents.length &&
        before.agents.every((o) => {
          const a = bs.agents.find((x) => x.id === o.id);
          const m = a && bs.models.find((x) => x.id === a.modelConfigId);
          return a && a.name === o.name && a.model === o.model && a.providerId === o.providerId && (a.role ?? "") === (o.role ?? "") && (a.rules ?? "") === (o.rules ?? "") && m && m.modelId === o.model && m.providerId === o.providerId;
        }),
      bs.agents.map((x) => `${x.name}→${x.model}`).join("，") || "无助手"
    );
    record(
      `${tag} 会话、历史消息与配置快照保留，未切换模型`,
      before.convs.length === bs.conversations.length &&
        before.convs.every((c) => msgs[c.id] && msgs[c.id].n === c.n && JSON.stringify(msgs[c.id].snapshot) === JSON.stringify(JSON.parse(c.snapshot)) && msgs[c.id].rev === c.agent_revision),
      `${bs.conversations.length} 个会话，${Object.values(msgs).reduce((s, x) => s + x.n, 0)} 条消息`
    );
    await app.shot(`09-migrated-${i + 1}`);
    await closeApp(app);
  }

  fs.writeFileSync(path.join(path.dirname(userData), "phase1-results.json"), JSON.stringify(results, null, 2));
  const bad = results.filter((x) => !x.ok).length;
  console.log(`\n${results.length - bad}/${results.length} passed`);
  process.exit(bad ? 1 : 0);
}
main().catch((e) => {
  console.error("PHASE1 ERROR", e);
  process.exit(2);
});

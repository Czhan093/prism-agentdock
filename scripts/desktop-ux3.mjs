// 首次配置的模型 ID 自动填入、长期记忆的开关 / 摘要 / 删除行为：用户流程验收。
// 用法：node scripts/desktop-ux3.mjs "<exe>" .local\aw-smoke-<名称>
// 模型服务是本机的模拟服务（scripts/mock-model-service.mjs），不访问网络、不产生费用；
// 它记录收到的每个请求，用来核对“这次回答实际发给模型的资料”和“后台整理有没有发生”。
// 测试实例使用较小的输入预算（AW_INPUT_BUDGET），十来条消息就能触发摘要整理。
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { resetTestDir } from "./smoke-guard.mjs";
import { testProcCount } from "./desktop-procs.mjs";
import { startMockService } from "./mock-model-service.mjs";

const [exe, dir] = process.argv.slice(2);
if (!exe || !dir) throw new Error("usage: desktop-ux3.mjs <exe> <.local/aw-smoke-dir>");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const procs = () => testProcCount("aw-smoke-");
const results = [];
const record = (name, ok, detail = "") => {
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? " — " + String(detail).replace(/\s+/g, " ").slice(0, 220) : ""}`);
};
const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SUMMARY = "较早对话的摘要";
const RECALL = "【参考资料｜记忆库】";

const H = `
const sleep=(ms)=>new Promise(r=>setTimeout(r,ms));
const wait=async(fn,ms=8000)=>{const t=Date.now();while(Date.now()-t<ms){const v=fn();if(v)return v;await sleep(80);}return null};
const until=async(fn,ms=20000)=>{const t=Date.now();while(Date.now()-t<ms){const v=await fn();if(v)return v;await sleep(200);}return null};
const vis=(el)=>!!el&&el.offsetParent!==null;
const byText=(t,sel="button")=>[...document.querySelectorAll(sel)].find(b=>vis(b)&&b.textContent.trim().includes(t));
const exact=(t,sel="button")=>[...document.querySelectorAll(sel)].find(b=>vis(b)&&b.textContent.trim()===t);
const click=async(t,sel)=>{const b=await wait(()=>{const x=byText(t,sel);return x&&!x.disabled?x:null});if(!b)throw new Error("找不到可点击的："+t);b.click();await sleep(250);return true};
const clickExact=async(t,sel)=>{const b=await wait(()=>{const x=exact(t,sel);return x&&!x.disabled?x:null});if(!b)throw new Error("找不到可点击的："+t);b.click();await sleep(250);return true};
const setVal=(el,v)=>{const p=el.tagName==="TEXTAREA"?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;Object.getOwnPropertyDescriptor(p,"value").set.call(el,v);el.dispatchEvent(new Event("input",{bubbles:true}));};
const nav=async(label)=>{document.querySelector('nav[aria-label="主导航"] button[title="'+label+'"]').click();await sleep(400);};
const tab=async(t)=>{const b=await wait(()=>[...document.querySelectorAll('nav[aria-label="会话标签"] button')].find(x=>x.textContent.includes(t)));b.click();await sleep(400);};
const heading=()=>[...document.querySelectorAll("main h1, main h2")].find(vis)?.textContent.trim();
const inputBy=(ph)=>[...document.querySelectorAll("input")].find(i=>vis(i)&&i.placeholder.includes(ph));
const modelInput=()=>inputBy("gpt-4o-mini");
const composer=()=>document.querySelector("main textarea[data-composer]");
const H2={"content-type":"application/json","x-aw-client":"1"};
const api=async(u,b,m)=>{const r=await fetch(u,{method:m??(b?"POST":"GET"),headers:H2,body:b?JSON.stringify(b):undefined});const j=await r.json().catch(()=>({}));if(!r.ok)throw new Error(j.error);return j};
const msgs=async(cid)=>(await api("/api/conversations/"+cid)).messages;
const mem=(cid)=>api("/api/conversations/"+cid+"/memory");
// 直接调用本机接口发消息（铺垫长对话用）
const ask=async(cid,text)=>{const r=await fetch("/api/conversations/"+cid+"/messages",{method:"POST",headers:H2,body:JSON.stringify({content:text,clientRequestId:crypto.randomUUID()})});if(!r.ok)throw new Error((await r.json()).error);await r.text();return (await msgs(cid)).at(-1)};
// 等后台整理结束（连续两次读取都不在整理中）
const settled=async(cid)=>{for(let i=0;i<80;i++){const a=await mem(cid);if(!a.organizing){await sleep(500);const b=await mem(cid);if(!b.organizing)return b;}await sleep(250);}throw new Error("后台整理一直没有结束")};
const fill=async(cid,n,tag)=>{for(let i=1;i<=n;i++)await ask(cid,tag+"第"+i+"个话题："+"随便聊聊天气和日常安排".repeat(10));};
const seed=async(cid)=>{await ask(cid,"我叫小林，我的猫叫豆豆。请记住。");await fill(cid,9,"前期");const s=await until(async()=>{const x=await mem(cid);return x.episodes.length?x:null},20000);if(!s)throw new Error("没有生成摘要");return settled(cid)};
// 在界面里输入并发送，等这条回答完成
const sendUI=async(cid,text)=>{const before=(await msgs(cid)).length;setVal(composer(),text);await sleep(200);const b=document.querySelector('[aria-label="发送"]');if(!b||b.disabled)throw new Error("发送按钮不可用");b.click();
  const last=await until(async()=>{const m=await msgs(cid);return m.length===before+2&&m.at(-1).status==="complete"?m.at(-1):null},20000);if(!last)throw new Error("回答没有完成");await sleep(700);
  const metaLine=[...document.querySelectorAll("main .group")].filter(vis).at(-1)?.innerText??"";return {meta:last.meta,metaLine}};
// 对话顶部关于摘要的提示（新旧界面都能读到）
const note=()=>[...document.querySelectorAll("main [data-memory-note], main details > summary")].filter(vis).map(x=>x.innerText).join(" ");
const statusBtn=()=>document.querySelector("main [data-memory-status]")?.innerText.trim()??"";
const panel=()=>[...document.querySelectorAll("[data-memory-panel]")].find(vis);
// 助手页：切换“长期记忆”开关并保存
const setAssistantMemory=async(name,on)=>{await nav("助手");await click(name,"aside button");await sleep(300);
  const sw=await wait(()=>[...document.querySelectorAll('button[role="switch"][aria-label="长期记忆"]')].find(vis));if(!sw)throw new Error("找不到长期记忆开关");
  if((sw.getAttribute("aria-checked")==="true")!==on){sw.click();await sleep(250);}await clickExact("保存","main button");await sleep(800);await nav("聊天");await sleep(300);};
`;

async function launch(userData, port) {
  spawn(exe, [`--remote-debugging-port=${port}`, `--user-data-dir=${userData}`], { stdio: "ignore", env: { ...process.env, AW_INPUT_BUDGET: "1500" } });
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
      const t = setTimeout(() => (pending.delete(i), j(new Error(`CDP 超时：${method}`))), ms);
      pending.set(i, (m) => (clearTimeout(t), r(m)));
      ws.send(JSON.stringify({ id: i, method, params }));
    });
  const ev = async (expr) => {
    const r = await send("Runtime.evaluate", { expression: `(async()=>{${H}${expr}})()`, awaitPromise: true, returnByValue: true });
    if (r.result?.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description ?? "eval error");
    return r.result?.result?.value;
  };
  const shot = async (name) => {
    // 截图只作佐证：显示器休眠或锁屏时不出帧，跳过而不影响行为检查
    const r = await send("Page.captureScreenshot", { format: "png" }, 5000).catch(() => (console.log(`（截图 ${name} 跳过：窗口当前未绘制）`), null));
    if (r?.result?.data) fs.writeFileSync(path.join(projectRoot, "docs", "reports", `ux3-2026-11-11-${name}.png`), Buffer.from(r.result.data, "base64"));
  };
  const reload = async (ms = 1800) => {
    await send("Page.reload");
    await sleep(ms);
  };
  return { send, ev, shot, reload, close: () => ws.close() };
}
async function quit(app) {
  void app.send("Browser.close").catch(() => {});
  await sleep(300);
  app.close();
  for (let i = 0; i < 40 && procs() > 0; i++) await sleep(300);
}
/** 一组检查出错时记为失败并继续后面的分组（旧版本上用来复现问题时，新界面的步骤会在这里失败） */
async function section(name, fn) {
  console.log(`\n== ${name}`);
  try {
    await fn();
  } catch (e) {
    record(`${name}：流程中断`, false, e.message);
  }
}

async function main() {
  if (procs() !== 0) throw new Error("已有测试实例（aw-smoke-*）在运行，请先关闭；用户自己的程序不受影响");
  const userData = resetTestDir(dir, { exe: path.resolve(exe), projectRoot });
  const service = await startMockService({ models: ["solo-model"] });
  const app = await launch(userData, 9431);
  const lastChat = () => service.chats().at(-1)?.text ?? "";
  let r;

  // ================= 一、首次配置：单模型自动填入不覆盖手填的模型 ID =================
  await section("首次配置：模型 ID 自动填入", async () => {
    service.state.modelsDelayMs = 6000; // 模型列表 6 秒后才返回，这期间手动填写
    await app.ev(`const p=await api("/api/providers",{kind:"openai-compatible",name:"本地模拟服务",baseUrl:"${service.baseUrl}"}); await api("/api/settings",{onboardingDraft:{providerId:p.id,step:2}}); return p.id`);
    await app.reload(1000);
    r = await app.ev(`
      await wait(()=>heading()==="添加模型",10000); const input=await wait(()=>modelInput());
      const loading=byText("获取模型列表")?.disabled===true; const empty=input.value==="";
      setVal(input,"my-manual-model");
      const listed=!!(await wait(()=>byText("solo-model","main button"),12000)); await sleep(400);
      return {loading, empty, listed, value:modelInput().value}`);
    record("列表返回前手填模型 ID，服务商随后只返回一个模型：保留手填的值", r.loading && r.empty && r.listed && r.value === "my-manual-model", JSON.stringify(r));
    r = await app.ev(`byText("solo-model","main button").click(); await sleep(200); const picked=modelInput().value; setVal(modelInput(),"my-manual-model"); return picked`);
    record("列表仍然显示，可以手动点选", r === "solo-model", r);

    service.state.modelsDelayMs = 1500;
    const reenter = `await click("配置 API","aside button"); await wait(()=>heading()==="配置 API 连接"); await click("添加模型","aside button"); await wait(()=>heading()==="添加模型");
      const before=modelInput().value; await wait(()=>byText("solo-model","main button"),8000); await sleep(400);`;
    r = await app.ev(`setVal(modelInput(),""); await sleep(150); ${reenter} return {before, value:modelInput().value}`);
    record("输入为空时：只返回一个模型会自动填入", r.before === "" && r.value === "solo-model", JSON.stringify(r));
    r = await app.ev(`setVal(modelInput(),"chosen-earlier"); await sleep(150); ${reenter} return {before, value:modelInput().value}`);
    record("返回上一步再进入：保留已有的选择，不被自动填入覆盖", r.before === "chosen-earlier" && r.value === "chosen-earlier", JSON.stringify(r));
    r = await app.ev(`await click("继续","main button"); await wait(()=>heading()==="创建助手",8000); const b=await api("/api/bootstrap"); return {h:heading(), models:b.models.map(m=>m.modelId)}`);
    record("继续后保存的是输入框里的模型 ID", r.h === "创建助手" && r.models.join() === "chosen-earlier", JSON.stringify(r));

    // 演示模式：进入时默认填入 mock-1，清空后不再被填回
    await app.ev(`const p=await api("/api/providers",{kind:"mock",name:"演示连接"}); await api("/api/settings",{onboardingDraft:{providerId:p.id,step:2}}); return 1`);
    await app.reload();
    r = await app.ev(`
      await wait(()=>heading()==="添加模型",10000); await wait(()=>modelInput()?.value==="mock-1",3000); const initial=modelInput().value;
      setVal(modelInput(),""); await sleep(700); const cleared=modelInput().value;
      setVal(modelInput(),"mock-fast"); await sleep(300);
      return {initial, cleared, typed:modelInput().value}`);
    record("演示模式默认填入 mock-1；清空后不会被重新填回，可以改填其他 ID", r.initial === "mock-1" && r.cleared === "" && r.typed === "mock-fast", JSON.stringify(r));
  });

  // ================= 准备长期记忆场景的数据 =================
  const ids = await app.ev(`
    const b=await api("/api/bootstrap"); const p=b.providers.find(x=>x.kind==="openai-compatible");
    const m=(await api("/api/models",{providerId:p.id,modelId:"solo-model"})).model;
    const a1=await api("/api/agents",{name:"Nora",modelConfigId:m.id,persona:"简洁",memory:{auto:true}});
    const a2=await api("/api/agents",{name:"Felix",modelConfigId:m.id,persona:"简洁",memory:{auto:true}});
    const c1=await api("/api/conversations",{agentId:a1.id,title:"关闭后的提示"});
    const c2=await api("/api/conversations",{agentId:a2.id,title:"记忆旅程"});
    await api("/api/settings",{onboarded:true,onboardingDraft:null});
    return {a1:a1.id,a2:a2.id,c1:c1.id,c2:c2.id}`);

  // ================= 二、关闭长期记忆并应用到旧对话：顶部提示与实际行为一致 =================
  await section("关闭长期记忆并应用到旧对话", async () => {
    await app.ev(`await seed("${ids.c1}"); return 1`);
    await app.reload();
    r = await app.ev(`await wait(()=>document.querySelector('nav[aria-label="主导航"]'),10000); await tab("关闭后的提示"); await wait(()=>note(),5000); return {note:note(), status:statusBtn()}`);
    record("开启时：对话顶部说明较早消息已整理为摘要、回答时会参考", /已整理为摘要/.test(r.note) && /回答时会参考它/.test(r.note), r.note);
    await app.ev(`await setAssistantMemory("Nora",false); await tab("关闭后的提示"); await click("将新设定用于此对话","main button"); await sleep(1500); return 1`);
    r = await app.ev(`return {note:note(), status:statusBtn(), toast:[...document.querySelectorAll(".fixed")].map(x=>x.innerText).join(" ")}`);
    record("关闭并点“将新设定用于此对话”后：顶部不再显示“回答时会参考它”", !/回答时会参考它/.test(r.note), r.note || "（没有提示）");
    record("顶部改为说明：已关闭，摘要保留但回答时不会参考、不再整理", /已关闭长期记忆/.test(r.note) && /不会参考/.test(r.note) && /不再整理/.test(r.note), r.note);
    record("输入框下方的状态按钮显示“长期记忆：已关闭”", r.status === "长期记忆：已关闭", r.status);
    const chains = service.chains().length;
    r = await app.ev(`const x=await sendUI("${ids.c1}","我的猫叫什么名字？"); const s=await settled("${ids.c1}"); return {...x, episodes:s.episodes.length}`);
    record("关闭后的下一次回答：没有发送摘要，也没有自动调用记忆", !lastChat().includes(SUMMARY) && !lastChat().includes(RECALL) && !r.meta.memoryUsed && !/参考了|调用/.test(r.metaLine), r.metaLine);
    record("关闭后不再后台整理；已有摘要仍保留", service.chains().length === chains && r.episodes > 0, `整理请求 ${chains} → ${service.chains().length}，摘要 ${r.episodes} 段`);
    await app.shot("01-memory-off-note");
  });

  // ================= 三、开启 → 生成摘要 → 删除单条记忆 → 修改 / 清除摘要 → 关闭并应用 =================
  await section("长期记忆旅程", async () => {
    const C = ids.c2;
    await app.ev(`await seed("${C}"); return 1`);
    await app.reload();
    r = await app.ev(`await wait(()=>document.querySelector('nav[aria-label="主导航"]'),10000); await tab("记忆旅程"); await wait(()=>note(),5000);
      const s=await mem("${C}"); return {note:note(), status:statusBtn(), summary:s.episodes.at(-1).summary, enabled:s.enabled}`);
    record("开启并生成摘要后：状态按钮显示“已开启”，顶部说明回答时会参考摘要", r.status === "长期记忆：已开启" && /长期记忆已开启/.test(r.note) && /回答时会参考它/.test(r.note) && r.enabled === true, `${r.status}｜${r.note}`);
    record("摘要里包含早期事实（猫叫豆豆）", /豆豆/.test(r.summary), r.summary);
    r = await app.ev(`return await sendUI("${C}","我的猫叫什么名字？")`);
    record("下一次回答实际使用：摘要 + 自动调用的 1 条记忆（回答下方也这样显示）", lastChat().includes(SUMMARY) && lastChat().includes(RECALL) && r.meta.memoryUsed?.summary === true && r.meta.memoryUsed?.recalled === 1 && /参考了较早对话的摘要、调用 1 条记忆/.test(r.metaLine), r.metaLine);

    // 记忆库：删除这条自动记忆，删除前说明影响范围
    r = await app.ev(`
      await nav("记忆库"); await clickExact("Felix","main button"); await sleep(400);
      const row=await wait(()=>[...document.querySelectorAll("main .group")].find(x=>vis(x)&&x.innerText.includes("豆豆")));
      row.querySelector('button[aria-label="删除"]').click(); await sleep(300);
      const confirm=row.querySelector("[data-delete-confirm]")?.innerText ?? "";
      const still=(await api("/api/memories?all=1")).filter(m=>m.content.includes("豆豆")).length;
      return {confirm, still, page:document.querySelector("main h1")?.parentElement.querySelector("p")?.innerText ?? ""}`);
    record("记忆库页面说明：删除只影响记忆库里的这一条，原文和对话摘要不会跟着改", /删除只影响记忆库里的这一条/.test(r.page) && /摘要/.test(r.page), r.page.slice(-90));
    record("点删除先说明影响范围（不再调用、原文不受影响、来源对话的摘要可能仍有同样内容、可能重新记住），此时还没有删除", /不会再调用/.test(r.confirm) && /聊天原文不受影响/.test(r.confirm) && /对话「记忆旅程」/.test(r.confirm) && /摘要/.test(r.confirm) && /重新自动记住/.test(r.confirm) && r.still === 2, r.confirm);
    await app.shot("02-delete-memory-scope");
    r = await app.ev(`
      const row=[...document.querySelectorAll("main .group")].find(x=>vis(x)&&x.innerText.includes("豆豆"));
      [...row.querySelectorAll("button")].find(b=>b.textContent.trim()==="确认删除").click();
      const n=await wait(()=>[...document.querySelectorAll("[data-delete-notice]")].find(vis),5000);
      const left=(await api("/api/memories?all=1")).filter(m=>m.content.includes("豆豆")).map(m=>m.agentId);
      return {notice:n?.innerText ?? "", left}`);
    record("确认后只删除这一条（另一位助手的同名记忆不受影响），并提示来源对话的摘要可能还有同样内容", /对话「记忆旅程」的摘要里可能还有同样的内容/.test(r.notice) && r.left.length === 1 && r.left[0] === ids.a1, r.notice);
    r = await app.ev(`await click("去管理这个对话的摘要","main button"); const p=await wait(()=>panel(),5000);
      return {open:!!p, state:p?.querySelector("[data-memory-state]")?.innerText, summary:p?.querySelector("[data-memory-summary]")?.innerText ?? "", activeTab:[...document.querySelectorAll('nav[aria-label="会话标签"] button')].find(b=>b.className.includes("bg-white"))?.textContent}`);
    record("从提示直接打开来源对话的“此对话的长期记忆”面板，能看到摘要里仍有这条内容", r.open && r.state === "已开启" && /豆豆/.test(r.summary) && /记忆旅程/.test(r.activeTab ?? ""), r.summary);
    await app.shot("03-conversation-memory-panel");
    r = await app.ev(`return await sendUI("${C}","我的猫叫什么名字呢？")`);
    record("删除记忆后的回答：不再调用这条记忆；摘要照常发送，其中仍有同一事实（与提示一致）", !lastChat().includes(RECALL) && lastChat().includes(SUMMARY) && lastChat().includes("豆豆") && r.meta.memoryUsed?.recalled === 0, r.metaLine);

    // 修改摘要
    r = await app.ev(`
      await click("修改摘要","[data-memory-panel] button"); const ta=await wait(()=>document.querySelector('[data-memory-panel] textarea[aria-label="摘要内容"]'));
      const hint=panel().innerText; setVal(ta,"用户叫小林，聊过天气和日常安排。"); await sleep(200); await click("保存修改","[data-memory-panel] button"); await sleep(900);
      const s=await mem("${C}"); return {hint, shown:panel().querySelector("[data-memory-summary]")?.innerText, episodes:s.episodes.map(e=>e.summary)}`);
    record("修改摘要：保存前说明“旧摘要一并删除、原文不受影响”；保存后只剩改后的文字", /之前整理的旧摘要一并删除/.test(r.hint) && /聊天原文不受影响/.test(r.hint) && r.shown === "用户叫小林，聊过天气和日常安排。" && r.episodes.join("|") === "用户叫小林，聊过天气和日常安排。", JSON.stringify(r.episodes));
    r = await app.ev(`return await sendUI("${C}","我们之前聊过什么？")`);
    record("修改后的回答：发送的是改后的摘要，被删掉的内容不再发给模型", lastChat().includes("用户叫小林，聊过天气和日常安排。") && !lastChat().includes("豆豆") && r.meta.memoryUsed?.summary === true, r.metaLine);

    // 清除摘要
    r = await app.ev(`await click("清除摘要","[data-memory-panel] button"); const c=await wait(()=>document.querySelector("[data-memory-clear-confirm]")); const s=await mem("${C}"); return {confirm:c?.innerText ?? "", episodes:s.episodes.length}`);
    record("清除前说明具体行为（不再参考、原文保留并按预算发送、不会自动重新整理、记忆库条目不删、无法恢复），此时还没有清除", /回答不再参考这份摘要/.test(r.confirm) && /聊天原文不受影响/.test(r.confirm) && /不会被自动重新整理/.test(r.confirm) && /记忆库里已经自动记住的条目不会被删除/.test(r.confirm) && /无法恢复/.test(r.confirm) && r.episodes === 1, r.confirm);
    await app.shot("04-clear-summary-confirm");
    const before = { chains: service.chains().length };
    r = await app.ev(`
      const total=(await msgs("${C}")).length;
      await click("确认清除","[data-memory-panel] button"); await sleep(900);
      const s=await mem("${C}"); const m=await msgs("${C}");
      return {empty:panel().querySelector("[data-memory-empty]")?.innerText ?? "", note:note(), episodes:s.episodes.length, clearedTo:s.clearedTo, kept:m.length===total && m[0].content.includes("豆豆")}`);
    record("清除后：面板和对话顶部都显示摘要已清除；聊天原文完整保留", /摘要已清除/.test(r.empty) && /不会被自动重新整理/.test(r.empty) && /摘要已清除/.test(r.note) && r.episodes === 0 && r.clearedTo > 0 && r.kept, `${r.empty}｜${r.note}`);
    r = await app.ev(`const x=await sendUI("${C}","我的猫叫什么名字来着？"); const s=await settled("${C}"); await sleep(1500); const s2=await settled("${C}");
      const mems=(await api("/api/memories?all=1")).filter(m=>m.agentId==="${ids.a2}").map(m=>m.content);
      return {...x, episodes:s2.episodes.length, clearedTo:s2.clearedTo, mems}`);
    record("清除后的下一次回答：没有发送摘要（回答下方不再显示“参考了摘要”）", !lastChat().includes(SUMMARY) && r.meta.memoryUsed?.summary === false && !/参考了较早对话的摘要/.test(r.metaLine), r.metaLine);
    record("后台整理没有立刻把刚清除的摘要写回来：没有新的整理请求、没有摘要、没有重新记住“豆豆”", service.chains().length === before.chains && r.episodes === 0 && r.clearedTo > 0 && !r.mems.some((m) => m.includes("豆豆")), `整理请求 ${before.chains} → ${service.chains().length}`);

    // 之后新增的对话会另外整理，但不带回已清除的内容
    r = await app.ev(`await fill("${C}",9,"后期"); const s=await until(async()=>{const x=await mem("${C}");return x.episodes.length?x:null},20000); const s2=await settled("${C}");
      return {episodes:s2.episodes.map(e=>e.summary), seqTo:s2.episodes.at(-1)?.seqTo, mems:(await api("/api/memories?all=1")).filter(m=>m.agentId==="${ids.a2}").map(m=>m.content)}`);
    const later = service.chains().slice(before.chains);
    record("之后新增的对话另外整理：新摘要从空白开始，不含已清除的内容，也没有重新记住它", r.episodes.length > 0 && !r.episodes.some((s) => s.includes("豆豆")) && later.length > 0 && later[0].text.includes("已有摘要：\n（无）") && !later.some((x) => x.text.includes("豆豆")) && !r.mems.some((m) => m.includes("豆豆")), r.episodes.at(-1));

    // 关闭并应用到这个旧对话
    await app.ev(`await api("/api/memories",{scope:"agent",agentId:"${ids.a2}",content:"用户的猫是橘猫"}); return 1`);
    await app.reload();
    await app.ev(`await wait(()=>document.querySelector('nav[aria-label="主导航"]'),10000); await setAssistantMemory("Felix",false); await tab("记忆旅程"); await sleep(400); return 1`);
    r = await app.ev(`
      const beforeApply={status:statusBtn(), note:note()};
      document.querySelector("main [data-memory-status]").click(); const p=await wait(()=>panel()); const pending=p.innerText;
      await click("将新设定用于此对话","main button"); await sleep(600);
      const toast=[...document.querySelectorAll(".fixed")].map(x=>x.innerText).join(" ");
      await sleep(900);
      return {beforeApply, pending, toast, status:statusBtn(), note:note(), panelText:panel()?.innerText ?? ""}`);
    record("助手已关闭但还没应用时：这个对话仍显示“已开启”，面板提示新设定尚未用于此对话", r.beforeApply.status === "长期记忆：已开启" && /现在的设定是关闭长期记忆，还没有用于这个对话/.test(r.pending), r.pending.replace(/\s+/g, " ").slice(0, 160));
    record("应用新设定时提示结果：长期记忆已关闭，已有摘要保留但不再使用", /长期记忆已关闭，已有摘要保留但不再使用/.test(r.toast), r.toast);
    record("应用后：状态按钮、顶部提示和面板都显示已关闭，不再声称回答会参考摘要", r.status === "长期记忆：已关闭" && /已关闭长期记忆/.test(r.note) && !/回答时会参考它/.test(r.note) && /这份摘要目前不会被使用/.test(r.panelText) && /手动选中的记忆，仍会随那一条消息发送/.test(r.panelText), `${r.status}｜${r.note}`);
    await app.shot("05-memory-off-panel");
    const chains = service.chains().length;
    r = await app.ev(`const x=await sendUI("${C}","我的猫是什么猫？"); await fill("${C}",9,"关闭后"); const s=await settled("${C}"); return {...x, episodes:s.episodes.length}`);
    const sent = service.chats().at(-10)?.text ?? ""; // sendUI 的那一次请求（之后又铺垫了 9 条）
    record("关闭后的回答：没有发送摘要，也没有自动调用记忆（记忆库里有一条相关的“橘猫”）", !sent.includes(SUMMARY) && !sent.includes(RECALL) && sent.includes("我的猫是什么猫？") && !r.meta.memoryUsed, r.metaLine);
    record("关闭后继续长聊也不再后台整理；已有摘要保留", service.chains().length === chains && r.episodes > 0, `整理请求 ${chains} → ${service.chains().length}，摘要 ${r.episodes} 段`);
  });

  await quit(app);
  await service.close();
  record("退出后无残留测试进程", procs() === 0);
  const bad = results.filter((x) => !x.ok).length;
  fs.writeFileSync(path.join(projectRoot, ".local", "ux3-results.json"), JSON.stringify({ exe: path.resolve(exe), at: new Date().toISOString(), results }, null, 2));
  console.log(`\n${results.length - bad}/${results.length} passed`);
  process.exit(bad ? 1 : 0);
}
main().catch((e) => {
  console.error("UX3 TEST ERROR", e);
  process.exit(2);
});

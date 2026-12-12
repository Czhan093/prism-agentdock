// 功能衔接批次（E1–E5）用户流程验收：密钥提示与就地填写、发送前预算提示、开场建议、历史搜索与重命名、备份恢复与导入。
// 用法：node scripts/desktop-ux2.mjs "<exe>" .local\aw-smoke-<名称>
// 注意：只使用明显的测试密钥值，且不会在真实连接上发送消息（不产生网络请求或费用）。
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { resetTestDir } from "./smoke-guard.mjs";
import { testProcCount } from "./desktop-procs.mjs";

const [exe, dir] = process.argv.slice(2);
if (!exe || !dir) throw new Error("usage: desktop-ux2.mjs <exe> <.local/aw-smoke-dir>");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const procs = () => testProcCount("aw-smoke-");
const results = [];
const record = (name, ok, detail = "") => {
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? " — " + detail : ""}`);
};
const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TEST_KEY = "sk-test-not-real-0000";

const H = `
const sleep=(ms)=>new Promise(r=>setTimeout(r,ms));
const wait=async(fn,ms=8000)=>{const t=Date.now();while(Date.now()-t<ms){const v=fn();if(v)return v;await sleep(80);}return null};
const vis=(el)=>!!el&&el.offsetParent!==null;
const byText=(t,sel="button")=>[...document.querySelectorAll(sel)].find(b=>vis(b)&&b.textContent.trim().includes(t));
const exact=(t,sel="button")=>[...document.querySelectorAll(sel)].find(b=>vis(b)&&b.textContent.trim()===t);
const click=async(t,sel)=>{const b=await wait(()=>{const x=byText(t,sel);return x&&!x.disabled?x:null});if(!b)throw new Error("找不到可点击的："+t);b.click();await sleep(250);return true};
const setVal=(el,v)=>{const p=el.tagName==="TEXTAREA"?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;Object.getOwnPropertyDescriptor(p,"value").set.call(el,v);el.dispatchEvent(new Event("input",{bubbles:true}));};
const nav=async(label)=>{document.querySelector('nav[aria-label="主导航"] button[title="'+label+'"]').click();await sleep(400);};
const tab=async(t)=>{const b=await wait(()=>[...document.querySelectorAll('nav[aria-label="会话标签"] button')].find(x=>x.textContent.includes(t)));b.click();await sleep(350);};
const composer=()=>document.querySelector("main textarea[data-composer]");
const sendBtn=()=>document.querySelector('[aria-label="发送"]');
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
  // 每个 CDP 调用都有超时：卡住时报出具体是哪一步，而不是无限等待
  const send = (method, params = {}, ms = 30000) =>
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
    // 截图只作佐证：显示器休眠或锁屏时浏览器不出帧，截图会卡住，此时跳过而不影响行为检查
    const r = await send("Page.captureScreenshot", { format: "png" }, 5000).catch(() => (console.log(`（截图 ${name} 跳过：窗口当前未绘制）`), null));
    if (!r) return;
    if (r.result?.data) fs.writeFileSync(path.join(projectRoot, "docs", "reports", `ux2-2026-11-03-${name}.png`), Buffer.from(r.result.data, "base64"));
  };
  return { send, ev, shot, close: () => ws.close() };
}
async function quit(app) {
  void app.send("Browser.close").catch(() => {});
  await sleep(300);
  app.close();
  for (let i = 0; i < 40 && procs() > 0; i++) await sleep(300);
}
const reload = async (app) => {
  await app.send("Page.reload");
  await sleep(1800);
};

async function main() {
  if (procs() !== 0) throw new Error("已有测试实例（aw-smoke-*）在运行，请先关闭；用户自己的程序不受影响");
  const userData = resetTestDir(dir, { exe: path.resolve(exe), projectRoot });
  const app = await launch(userData, 9421);

  const ids = await app.ev(`
    const mock=await api("/api/providers",{kind:"mock",name:"演示连接"});
    const mm=(await api("/api/models",{providerId:mock.id,modelId:"mock-1"})).model;
    const oa=await api("/api/providers",{kind:"openai",name:"测试云服务",baseUrl:"https://api.openai.com/v1",apiKey:"${TEST_KEY}"});
    const om=(await api("/api/models",{providerId:oa.id,modelId:"gpt-test"})).model;
    const a=await api("/api/agents",{name:"研究员",modelConfigId:mm.id,persona:"严谨的研究员"});
    const t=await api("/api/agents",{name:"Mia",modelConfigId:mm.id,persona:"你是一位耐心的导师。"});
    const c=await api("/api/agents",{name:"云端助手",modelConfigId:om.id,persona:"x"});
    const ca=await api("/api/conversations",{agentId:a.id,title:"调研"});
    const cc=await api("/api/conversations",{agentId:c.id,title:"云端对话"});
    await api("/api/settings",{onboarded:true});
    return {mock:mock.id,oa:oa.id,a:a.id,t:t.id,c:c.id,ca:ca.id,cc:cc.id}`);
  // 模拟“程序重启后密钥不在内存中”：重启测试实例
  await quit(app);
  const app2 = await launch(userData, 9422);

  // ---------- E2：密钥未加载 ----------
  let r = await app2.ev(`
    await wait(()=>document.querySelector('nav[aria-label="主导航"]'),10000); await sleep(500);
    const banner=[...document.querySelectorAll('[role="status"]')].find(vis)?.innerText ?? "";
    await tab("云端对话"); setVal(composer(),"你好"); await sleep(200);
    const btnLook=getComputedStyle(sendBtn()).backgroundColor;
    const notice=byText("API Key 尚未加载","main div")?.textContent ?? "";
    return {banner, notice, sendDisabled:sendBtn()?.disabled, btnLook}`);
  record("重启后集中提示需要重新填写密钥的连接（只列出被使用的连接）", /测试云服务/.test(r.banner) && !/演示连接/.test(r.banner), r.banner.replace(/\s+/g, " ").slice(0, 70));
  record("该连接的对话在输入框上方说明原因，发送按钮不可用且显示为灰色（不会发送后才报错）", /尚未加载/.test(r.notice) && r.sendDisabled === true && !/rgb(29, 29, 31)/.test(r.btnLook), r.btnLook);
  await app2.shot("01-missing-key");
  r = await app2.ev(`
    const dup=!![...document.querySelectorAll('[role="status"]')].find(vis);
    const input=[...document.querySelectorAll('main input[type="password"]')].find(vis);
    setVal(input,"${TEST_KEY}"); await sleep(100);
    await click("加载密钥","main button"); await sleep(900);
    await tab("调研"); await sleep(300);
    return {dup, banner:!![...document.querySelectorAll('[role="status"]')].find(vis), notice:!!byText("API Key 尚未加载","main div"), sendDisabled:sendBtn()?.disabled}`);
  record("当前对话已就地提示时，顶部不再重复同一连接的提示", r.dup === false);
  record("在输入框上方就地填写密钥后，两处提示都消失、可以发送", !r.banner && !r.notice, JSON.stringify(r));
  const leaked = fs
    .readdirSync(path.join(userData, "data"))
    .filter((f) => f.startsWith("workspace"))
    .some((f) => fs.readFileSync(path.join(userData, "data", f)).includes(Buffer.from(TEST_KEY)));
  record("填写的密钥没有写入本地数据库文件", !leaked);
  await app2.ev(`setVal(composer(),""); await sleep(600); return 1`);

  // ---------- E4：发送前预算提示 ----------
  await app2.ev(`await api("/api/handoffs",{idempotencyKey:"big-ux2",sourceConversationId:"${ids.cc}",targetConversationId:"${ids.ca}",sourceMessageIds:[],task:"",content:"研".repeat(10500)}); return 1`);
  await reload(app2);
  r = await app2.ev(`
    await tab("调研"); await sleep(400);
    const near=[...document.querySelectorAll("main div")].filter(d=>vis(d)&&d.textContent.startsWith("本次必需内容约")).pop()?.textContent ?? "";
    setVal(composer(),"补".repeat(2500)); await sleep(300);
    const over=byText("超过输入预算","main div")?.textContent ?? "";
    const disabled=sendBtn()?.disabled;
    return {near, over, disabled}`);
  record("交接资料接近预算时，发送前显示必需内容估算", /本次必需内容约/.test(r.near), r.near.slice(0, 40));
  record("超过预算时发送前说明原因与处理办法，发送按钮不可用", /移出上下文/.test(r.over) && r.disabled === true);
  await app2.shot("02-budget");
  r = await app2.ev(`
    const card=[...document.querySelectorAll("main button")].find(b=>b.textContent.includes("移出上下文")); card.click(); await sleep(900);
    return {over:!!byText("超过输入预算","main div"), disabled:sendBtn()?.disabled}`);
  record("把资料“移出上下文”后提示消失，可以发送", !r.over && r.disabled === false, JSON.stringify(r));
  await app2.ev(`setVal(composer(),""); await sleep(500); return 1`);

  // ---------- E5：开场建议 ----------
  r = await app2.ev(`
    const c=await api("/api/conversations",{agentId:"${ids.t}",title:"学习"});
    return c.id`);
  await reload(app2);
  r = await app2.ev(`
    await tab("学习"); await sleep(400);
    const chips=[...document.querySelectorAll("main button")].filter(b=>vis(b)&&b.hasAttribute("data-starter")).map(b=>b.textContent.trim());
    const first=chips[0]; byText(first,"main button").click(); await sleep(400);
    const ms=(await api("/api/conversations/${r}")).messages.length;
    return {chips, value:composer().value, focused:document.activeElement===composer(), ms}`);
  record("空对话给出三条通用开场建议（自定义人格也适用）", r.chips.length === 3 && /介绍一下你能帮我做什么/.test(r.chips.join("|")), r.chips.join(" | "));
  record("点击建议只放进输入框并聚焦，不自动发送", r.value === r.chips[0] && r.focused && r.ms === 0, JSON.stringify({ value: r.value, ms: r.ms }));

  // ---------- E3：历史搜索与重命名 ----------
  r = await app2.ev(`
    document.querySelector('button[aria-label="历史"]').click(); await sleep(500);
    const search=document.querySelector('input[aria-label="搜索对话"]'); setVal(search,"云端"); await sleep(250);
    const rows=[...document.querySelectorAll("aside .group")].filter(vis).map(x=>x.innerText.replace(/\\s+/g," "));
    setVal(search,""); await sleep(200);
    const row=[...document.querySelectorAll("aside .group")].find(x=>vis(x)&&x.innerText.includes("学习"));
    row.dispatchEvent(new MouseEvent("mouseover",{bubbles:true})); row.querySelector('button[aria-label="重命名"]').click(); await sleep(200);
    const input=document.querySelector('aside input[aria-label="对话名称"]'); setVal(input,"学习计划"); input.dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",bubbles:true})); await sleep(700);
    const tabs=[...document.querySelectorAll('nav[aria-label="会话标签"] button')].map(b=>b.textContent.trim());
    return {rows, tabs}`);
  record("历史侧栏按对话名或助手搜索", r.rows.length === 1 && /云端对话/.test(r.rows[0]), JSON.stringify(r.rows));
  record("历史中可直接重命名，Tab 同步更新", r.tabs.some((t) => t.includes("学习计划")), JSON.stringify(r.tabs));

  // ---------- E1：备份、恢复、导入 ----------
  r = await app2.ev(`
    await nav("设置"); await click("数据与备份","aside button"); await sleep(500);
    await click("立即备份","main button"); await sleep(1200);
    const okMsg=[...document.querySelectorAll("main p")].find(p=>p.textContent.startsWith("已备份"))?.textContent;
    const list=(await api("/api/backups")).backups;
    const b=list[0];
    const file=await fetch("/api/backups/"+encodeURIComponent(b.name)+"/file"); const size=(await file.arrayBuffer()).byteLength;
    return {okMsg, n:list.length, name:b.name, convs:b.conversations, size, status:file.status}`);
  record("设置 → 数据与备份：立即备份，显示对话与消息数量", /已备份/.test(r.okMsg ?? "") && r.n === 1 && r.convs === 3, r.okMsg);
  record("备份可导出为文件（下载接口返回完整数据库）", r.status === 200 && r.size > 4096, `${r.size} 字节`);
  const backupName = r.name;
  // 备份后再新建一个对话，然后恢复备份
  await app2.ev(`await api("/api/conversations",{agentId:"${ids.a}",title:"备份之后的对话"}); return 1`);
  await reload(app2);
  r = await app2.ev(`
    await nav("设置"); await click("数据与备份","aside button"); await sleep(600);
    const row=[...document.querySelectorAll("main .group")].find(x=>vis(x)&&x.innerText.includes("手动备份"));
    const btn=[...row.querySelectorAll("button")].find(b=>b.textContent.trim()==="恢复"); btn.click(); await sleep(200);
    const warn=row.innerText.includes("当前数据会先自动另存为");
    const confirm=[...row.querySelectorAll("button")].find(b=>b.textContent.trim()==="确认恢复"); confirm.click();
    return {warn}`);
  record("恢复前要求确认，并说明会先自动保留当前数据", r.warn);
  await sleep(3500);
  r = await app2.ev(`
    await wait(()=>document.querySelector('nav[aria-label="主导航"]'),10000); await sleep(400);
    const b=await api("/api/bootstrap"); const list=(await api("/api/backups")).backups;
    return {titles:b.conversations.map(c=>c.title), kinds:list.map(x=>x.kind), pre:list.find(x=>x.kind==="pre-restore")?.conversations}`);
  record("恢复后回到备份时的数据（备份之后的新对话不在了）", !r.titles.includes("备份之后的对话") && r.titles.length === 3, JSON.stringify(r.titles));
  record("恢复前的数据被自动保留为备份，可再恢复回来", r.kinds.includes("pre-restore") && r.pre === 4, `恢复前备份含 ${r.pre} 个对话`);
  console.log("…截图（恢复后）");
  await app2.shot("03-backups");
  console.log("…开始导入检查");

  // 导入：合格文件与错误文件（通过真实的文件选择框）
  const exported = path.join(userData, "..", `aw-smoke-ux2-export.db`);
  fs.copyFileSync(path.join(userData, "data", "backups", backupName), exported);
  const junk = path.join(userData, "..", `aw-smoke-ux2-junk.db`);
  fs.writeFileSync(junk, Buffer.alloc(8192, 7));
  const setFile = async (file) => {
    await app2.ev(`await nav("设置"); await click("数据与备份","aside button"); await sleep(400); return 1`);
    const doc = await app2.send("DOM.getDocument", {});
    const q = await app2.send("DOM.querySelector", { nodeId: doc.result.root.nodeId, selector: 'main input[type="file"]' });
    await app2.send("DOM.setFileInputFiles", { nodeId: q.result.nodeId, files: [file] });
    await sleep(1500);
    return app2.ev(`return [...document.querySelectorAll("main p")].find(p=>/导入|无法导入/.test(p.textContent))?.textContent ?? ""`);
  };
  r = await setFile(junk);
  record("导入损坏或非本应用的文件：明确拒绝，不加入列表", /无法导入/.test(r), r.slice(0, 50));
  r = await setFile(exported);
  const list = await app2.ev(`return (await api("/api/backups")).backups.map(b=>b.kind)`);
  record("导入有效的备份文件：加入列表，等待用户决定是否恢复", /已导入/.test(r) && list.includes("imported"), r.slice(0, 50));
  fs.rmSync(exported, { force: true });
  fs.rmSync(junk, { force: true });

  await quit(app2);
  record("退出后无残留测试进程", procs() === 0);
  const bad = results.filter((x) => !x.ok).length;
  console.log(`\n${results.length - bad}/${results.length} passed`);
  process.exit(bad ? 1 : 0);
}
main().catch((e) => {
  console.error("UX2 TEST ERROR", e);
  process.exit(2);
});

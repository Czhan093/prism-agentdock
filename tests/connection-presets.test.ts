import { afterEach, describe, expect, it, vi } from 'vitest';
import { chooseConnectionPreset, chooseQwenRegion, inferConnectionPreset, requiresKnownApiKey, type ConnectionDraft } from '@/core/connection-presets';
import { saveProvider } from '@/components/config';

const initial = (): ConnectionDraft => ({ kind: 'mock', name: '', baseUrl: '', apiKey: '' });
afterEach(() => vi.unstubAllGlobals());
describe('中立的模型服务配置', () => {
  it('手动配置没有品牌地址或上一次服务的密钥，保留用户自己的名称', () => {
    const old: ConnectionDraft = { kind: 'openai', name: '我的工作连接', baseUrl: 'https://api.openai.com/v1', apiKey: 'old-secret', presetId: 'openai' };
    expect(chooseConnectionPreset(old, 'manual')).toMatchObject({ kind: 'openai-compatible', name: '我的工作连接', baseUrl: '', apiKey: '', presetId: 'manual' });
    expect(old.apiKey).toBe('old-secret');
  });
  it('跨服务选择预设时清空密钥，并采用所选服务地址与格式', () => {
    const old = { ...chooseConnectionPreset(initial(), 'openai'), apiKey: 'must-not-transfer' };
    const next = chooseConnectionPreset(old, 'deepseek');
    expect(next).toMatchObject({ name: 'DeepSeek', baseUrl: 'https://api.deepseek.com', apiKey: '', kind: 'openai-compatible' });
    expect(chooseConnectionPreset(next, 'anthropic')).toMatchObject({ kind: 'anthropic', name: 'Claude / Anthropic', baseUrl: 'https://api.anthropic.com/v1' });
  });
  it('Qwen 不默认地区；更换密钥区域时同时切换地址并清空旧密钥', () => {
    const first = chooseConnectionPreset(initial(), 'qwen');
    expect(first.baseUrl).toBe('');
    expect(first.region).toBeUndefined();
    const cn = { ...chooseQwenRegion(first, 'cn'), apiKey: 'cn-key' };
    const intl = chooseQwenRegion(cn, 'intl');
    expect(intl).toMatchObject({ region: 'intl', baseUrl: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1', apiKey: '' });
    expect(chooseQwenRegion(intl, '').baseUrl).toBe('');
  });
  it('手动地址不会被猜成其他品牌；已知区域地址可恢复正确选项', () => {
    expect(inferConnectionPreset('https://my-model.example/v1')).toEqual({ presetId: 'manual' });
    expect(inferConnectionPreset('https://dashscope-us.aliyuncs.com/compatible-mode/v1/')).toEqual({ presetId: 'qwen', region: 'us' });
  });
  it('地址或地区缺失时在发送前明确拒绝，不偷偷使用默认服务', async () => {
    const fetch = vi.fn();vi.stubGlobal('fetch', fetch);
    await expect(saveProvider(chooseConnectionPreset(initial(), 'manual'), null)).rejects.toThrow(/Base URL|服务地址/);
    await expect(saveProvider(chooseConnectionPreset(initial(), 'qwen'), null)).rejects.toThrow(/region|区域/);
    await expect(saveProvider(chooseConnectionPreset(initial(), 'deepseek'), null)).rejects.toThrow(/API Key/);
    expect(fetch).not.toHaveBeenCalled();
  });
  it('快捷配置只影响表单，保存请求使用原有协议与字段', async () => {
    let sent: Record<string, unknown> = {};
    vi.stubGlobal('fetch',vi.fn(async (_url, init) => {sent = JSON.parse(init.body);return new Response(JSON.stringify({id:'new',...sent}),{headers:{'content-type':'application/json'}});}));
    const draft = { ...chooseConnectionPreset(initial(), 'gemini'), apiKey: 'test-not-real' };
    await saveProvider(draft, null);
    expect(sent).toMatchObject({kind:'openai-compatible',baseUrl:'https://generativelanguage.googleapis.com/v1beta/openai',apiKey:'test-not-real'});
    expect(sent).not.toHaveProperty('presetId');
    expect(sent).not.toHaveProperty('region');
  });
  it('编辑现有连接时留空密钥不会清除原密钥，也不会改变协议', async () => {
    let sent: Record<string, unknown> = {};
    vi.stubGlobal('fetch',vi.fn(async (_url,init) => {sent=JSON.parse(init.body);return new Response(JSON.stringify({id:'old'}),{headers:{'content-type':'application/json'}});}));
    await saveProvider({kind:'anthropic',name:'旧连接',baseUrl:'https://api.anthropic.com/v1',apiKey:''},{id:'old',kind:'anthropic',name:'旧连接',baseUrl:'https://api.anthropic.com/v1',hasSecret:true,createdAt:''});
    expect(sent).not.toHaveProperty('apiKey');
    expect(sent).not.toHaveProperty('kind');
  });
});

it("已保存云服务连接即使没有预设字段，重启后仍能识别需要密钥", () => {
  expect(requiresKnownApiKey({kind:"openai-compatible",baseUrl:"https://api.deepseek.com"})).toBe(true);
  expect(requiresKnownApiKey({kind:"openai-compatible",baseUrl:"https://dashscope-intl.aliyuncs.com/compatible-mode/v1"})).toBe(true);
  expect(requiresKnownApiKey({kind:"openai-compatible",baseUrl:"http://127.0.0.1:11434/v1"})).toBe(false);
});

it.each(['https://api.deepseek.com','https://my-model.example/v1'])('手动填写既接受已列出的服务，也接受其他地址：%s', async (baseUrl) => {
  let body: Record<string, unknown> = {};
  const request = vi.fn(async (_url, init) => {body = JSON.parse(init.body);return new Response(JSON.stringify({id:'manual'}),{headers:{'content-type':'application/json'}});});
  vi.stubGlobal('fetch', request);
  await saveProvider({kind:'openai-compatible',name:'手动连接',baseUrl,apiKey:'not-a-real-key',presetId:'manual'},null);
  expect(request).toHaveBeenCalledTimes(1);
  expect(body.baseUrl).toBe(baseUrl);
  expect(body.kind).toBe('openai-compatible');
});


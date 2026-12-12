import { afterEach, describe, expect, it, vi } from "vitest";
import { loadRemoteModels } from "@/lib/onboarding";

/**
 * 首次配置的“单模型自动填入”：以响应到达时的输入为准。
 * 复现的问题：进入“添加模型”后、列表返回前手填了模型 ID，服务商随后只返回一个模型，自动选择覆盖了手填的值。
 */
function deferredModels(models: { id: string; name: string }[]) {
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  vi.stubGlobal("fetch", async () => {
    await gate;
    return new Response(JSON.stringify({ models }), { status: 200, headers: { "content-type": "application/json" } });
  });
  return release;
}
afterEach(() => vi.unstubAllGlobals());

describe("模型列表：单模型自动填入", () => {
  const solo = [{ id: "solo-model", name: "Solo" }];

  it("响应到达时输入仍为空：自动填入唯一的模型", async () => {
    const release = deferredModels(solo);
    const pending = loadRemoteModels("p1", () => "");
    release();
    expect((await pending).autoPick).toEqual(solo[0]);
  });

  it("列表返回前已经手填：保留手填的值（请求发出时输入为空，返回时已有内容）", async () => {
    const release = deferredModels(solo);
    let input = "";
    const pending = loadRemoteModels("p1", () => input);
    input = "my-own-model"; // 等待期间用户手动填写
    release();
    const r = await pending;
    expect(r.autoPick).toBeNull();
    expect(r.models).toEqual(solo); // 列表仍然显示，可以手动点选
  });

  it("返回上一步再进入时已有选择：不重新覆盖", async () => {
    const release = deferredModels(solo);
    const pending = loadRemoteModels("p1", () => "earlier-choice");
    release();
    expect((await pending).autoPick).toBeNull();
  });

  it("只有空白字符视为没有填写；多个模型或未开启自动填入时不自动选择", async () => {
    let release = deferredModels(solo);
    let pending = loadRemoteModels("p1", () => "   ");
    release();
    expect((await pending).autoPick).toEqual(solo[0]);

    release = deferredModels([...solo, { id: "other", name: "Other" }]);
    pending = loadRemoteModels("p1", () => "");
    release();
    expect((await pending).autoPick).toBeNull();

    release = deferredModels(solo);
    pending = loadRemoteModels("p1"); // 模型页手动点“获取模型列表”：只展示，不自动填
    release();
    expect((await pending).autoPick).toBeNull();
  });
});

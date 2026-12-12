"use client";
import { useEditDrafts } from "./store";

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * 编辑草稿：value 为当前编辑内容（有未保存修改时取草稿，否则取已保存的 base）。
 * dirty 表示与已保存内容不同；discard 放弃修改；clear 在保存成功后调用。
 */
export function useEditDraft<T>(key: string, base: T) {
  const draft = useEditDrafts((s) => s.editDrafts[key]) as T | undefined;
  const setEdit = useEditDrafts((s) => s.setEdit);
  const value = draft ?? base;
  const dirty = draft !== undefined && !same(draft, base);
  return {
    value,
    dirty,
    set: (v: T) => setEdit(key, same(v, base) ? undefined : v),
    discard: () => setEdit(key, undefined),
    clear: () => setEdit(key, undefined),
  };
}

/** 某个键是否有未保存修改（用于列表上的提示点） */
export function useHasEditDraft(key: string) {
  return useEditDrafts((s) => key in s.editDrafts);
}

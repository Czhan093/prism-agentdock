import { describe, expect, it } from "vitest";
import { Semaphore } from "@/core/semaphore";

/** R2：5 个任务、上限 3；取消排队中的任意一个都不能让并发超过 3 */
async function scenario(cancelIndex: number) {
  const sem = new Semaphore(3);
  let active = 0;
  let peak = 0;
  const ctrls = Array.from({ length: 5 }, () => new AbortController());
  const releases: (() => void)[] = [];
  const results = ctrls.map((c) =>
    sem.acquire(c.signal).then((held) => {
      if (!held) return false;
      active++;
      peak = Math.max(peak, active);
      releases.push(() => {
        active--;
        sem.release();
      });
      return true;
    })
  );
  await Promise.resolve();
  expect(sem.inUse).toBe(3);
  expect(sem.waiting).toBe(2);
  ctrls[cancelIndex].abort();
  await new Promise((r) => setTimeout(r, 0));
  expect(sem.inUse).toBe(3);
  // 依次释放直到全部完成
  while (releases.length) {
    releases.shift()!();
    await new Promise((r) => setTimeout(r, 0));
    expect(active).toBeLessThanOrEqual(3);
  }
  const held = await Promise.all(results);
  return { sem, peak, held };
}

describe("Semaphore (R2)", () => {
  it.each([3, 4])("取消第 %i 号排队任务（队首/队尾）不超限", async (idx) => {
    const { sem, peak, held } = await scenario(idx);
    expect(peak).toBe(3);
    expect(held.filter(Boolean)).toHaveLength(4);
    expect(held[idx]).toBe(false);
    expect(sem.inUse).toBe(0);
    expect(sem.waiting).toBe(0);
  });

  it("队列中间取消不超限", async () => {
    const sem = new Semaphore(1);
    const c = [new AbortController(), new AbortController(), new AbortController(), new AbortController()];
    const p = c.map((x) => sem.acquire(x.signal));
    c[2].abort();
    await new Promise((r) => setTimeout(r, 0));
    expect(sem.waiting).toBe(2);
    sem.release();
    expect(await p[1]).toBe(true);
    expect(sem.inUse).toBe(1);
    sem.release();
    expect(await p[3]).toBe(true);
    expect(await p[2]).toBe(false);
    sem.release();
    expect(sem.inUse).toBe(0);
  });

  it("已取消的信号不获取额度", async () => {
    const sem = new Semaphore(1);
    const c = new AbortController();
    c.abort();
    expect(await sem.acquire(c.signal)).toBe(false);
    expect(sem.inUse).toBe(0);
  });
});

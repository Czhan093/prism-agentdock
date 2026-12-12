/** 公平计数信号量。取消等待者只移除队列项，不释放未持有的额度。 */
export class Semaphore {
  private active = 0;
  private waiters: { resolve: (ok: boolean) => void }[] = [];
  constructor(private readonly max: number) {}

  get inUse() {
    return this.active;
  }
  get waiting() {
    return this.waiters.length;
  }

  /** 返回 true 表示已持有额度（之后必须 release）；false 表示等待期间被取消，未持有额度。 */
  acquire(signal?: AbortSignal): Promise<boolean> {
    if (signal?.aborted) return Promise.resolve(false);
    if (this.active < this.max) {
      this.active++;
      return Promise.resolve(true);
    }
    return new Promise<boolean>((resolve) => {
      const w = {
        resolve: (ok: boolean) => {
          signal?.removeEventListener("abort", onAbort);
          resolve(ok);
        },
      };
      const onAbort = () => {
        const i = this.waiters.indexOf(w);
        if (i >= 0) {
          this.waiters.splice(i, 1);
          w.resolve(false);
        }
      };
      signal?.addEventListener("abort", onAbort, { once: true });
      this.waiters.push(w);
    });
  }

  release() {
    const next = this.waiters.shift();
    if (next) next.resolve(true); // 额度直接移交，active 不变
    else this.active = Math.max(0, this.active - 1);
  }
}

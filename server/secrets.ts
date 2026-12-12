import "server-only";

/**
 * API 密钥存储：
 * - 默认只保存在本地服务进程内存中，不写入数据库、日志或备份文件。
 * - 在 Windows 桌面版中，用户可按连接勾选“加密记住密钥”，由主进程通过 Electron safeStorage（Windows DPAPI）加密保存于独立文件，重启自动恢复。
 */
const g = globalThis as unknown as {
  __awSecrets?: Map<string, string>;
  __awRemembered?: Set<string>;
  __awVaultLoaded?: boolean;
  __awVaultLoading?: Promise<void> | null;
};

const store = () => (g.__awSecrets ??= new Map());
const rememberedSet = () => (g.__awRemembered ??= new Set());

function vaultConfig(): { url: string; token: string } | null {
  const url = process.env.AW_VAULT_URL?.trim();
  const token = process.env.AW_VAULT_TOKEN?.trim();
  return url && token ? { url: url.replace(/\/+$/, ""), token } : null;
}

export const vaultAvailable = () => vaultConfig() !== null;
export const isRemembered = (id: string) => rememberedSet().has(id);
export const rememberedCount = () => rememberedSet().size;

export const setSecret = (id: string, key: string) => void store().set(id, key);
export const getSecret = (id: string) => store().get(id) ?? null;
export const hasSecret = (id: string) => store().has(id);

export function deleteSecret(id: string) {
  store().delete(id);
  if (rememberedSet().delete(id)) void vaultDelete(id).catch(() => {});
}

async function vaultDelete(id?: string) {
  const v = vaultConfig();
  if (!v) return;
  const qs = id ? `?id=${encodeURIComponent(id)}` : "";
  await fetch(`${v.url}/secrets${qs}`, { method: "DELETE", headers: { "x-aw-vault": v.token } });
}

/** 启动后首次按需从桌面主进程 DPAPI 保险库解密加载已记住的密钥到内存。 */
export async function ensureSecretsLoaded(): Promise<void> {
  if (g.__awVaultLoaded) return;
  const v = vaultConfig();
  if (!v) {
    g.__awVaultLoaded = true;
    return;
  }
  if (!g.__awVaultLoading) {
    g.__awVaultLoading = (async () => {
      try {
        const res = await fetch(`${v.url}/secrets`, { headers: { "x-aw-vault": v.token } });
        if (!res.ok) return;
        const body = (await res.json()) as { entries?: Record<string, string> };
        for (const [id, key] of Object.entries(body.entries ?? {})) {
          if (typeof key === "string" && key) {
            if (!store().has(id)) store().set(id, key);
            rememberedSet().add(id);
          }
        }
        g.__awVaultLoaded = true;
      } catch {
        // 保险库暂时不可达时不阻塞主流程
      } finally {
        g.__awVaultLoading = null;
      }
    })();
  }
  await g.__awVaultLoading;
}

/** 将密钥写入内存，并在用户明确勾选“记住密钥”时通过 DPAPI 加密落盘。 */
export async function saveSecret(id: string, key: string, remember?: boolean): Promise<void> {
  store().set(id, key);
  if (remember === true) {
    const v = vaultConfig();
    if (!v) throw new Error("当前运行环境不支持系统加密记住密钥（仅 Windows 桌面版可用）");
    const res = await fetch(`${v.url}/secrets`, {
      method: "PUT",
      headers: { "content-type": "application/json", "x-aw-vault": v.token },
      body: JSON.stringify({ id, key }),
    });
    if (!res.ok) throw new Error("系统加密保存密钥失败，已仅保存在本次运行内存中");
    rememberedSet().add(id);
  } else if (remember === false && rememberedSet().has(id)) {
    rememberedSet().delete(id);
    await vaultDelete(id).catch(() => {});
  }
}

/** 取消记住某一条密钥（从系统加密文件移除；可选择是否保留本次内存中的密钥）。 */
export async function forgetSecret(id: string, clearMemory = false): Promise<void> {
  rememberedSet().delete(id);
  if (clearMemory) store().delete(id);
  await vaultDelete(id);
}

/** 清除全部已记住的系统加密密钥（可选同时清空内存）。 */
export async function clearAllRemembered(clearMemory = false): Promise<void> {
  const ids = [...rememberedSet()];
  rememberedSet().clear();
  if (clearMemory) for (const id of ids) store().delete(id);
  await vaultDelete();
}

/** 测试辅助：重置加载标记 */
export function resetVaultStateForTest() {
  g.__awVaultLoaded = false;
  g.__awVaultLoading = null;
  rememberedSet().clear();
}

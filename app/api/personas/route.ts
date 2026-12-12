import * as repo from "@/server/repo";
import { handle, ok } from "@/server/http";

export const POST = handle(async (req) => {
  const b = (await req.json()) as { name: string; text: string; templateKey?: string | null };
  return ok(repo.savePersona(null, { name: b.name ?? "", text: b.text ?? "", templateKey: b.templateKey ?? null }));
});

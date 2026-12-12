import { handle, ok } from "@/server/http";
import { createBackup, listBackups } from "@/server/backup";
import { dataDir } from "@/server/db";

export const dynamic = "force-dynamic";

export const GET = handle(() => ok({ dir: dataDir(), backups: listBackups() }));
export const POST = handle(() => ok(createBackup("backup")));

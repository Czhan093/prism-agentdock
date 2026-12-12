// Publish the local, double-clickable entry at the project root after a portable build.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
const built = path.join(root, "release", `PrismAgentDock-Portable-${pkg.version}-x64.exe`);
if (!fs.existsSync(built)) throw new Error(`Missing portable build: ${built}`);
const entry = path.join(root, "Prism AgentDock.exe");
fs.copyFileSync(built, entry);
const sha256 = crypto.createHash("sha256").update(fs.readFileSync(entry)).digest("hex").toUpperCase();
fs.writeFileSync(path.join(root, "release", "portable-manifest.json"), JSON.stringify({
  version: pkg.version, entry: "Prism AgentDock.exe", release: path.relative(root, built),
  profile: "user-data", bytes: fs.statSync(entry).size, sha256,
}, null, 2) + "\n");
console.log(`Portable entry: ${entry}\nSHA-256: ${sha256}`);

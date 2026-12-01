import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const executable = chromium.executablePath();

if (existsSync(executable)) {
  console.log("Chromium do Playwright já está disponível.");
  process.exit(0);
}

const playwrightCli = path.join(path.dirname(require.resolve("playwright")), "cli.js");
const isLinuxRoot = process.platform === "linux" && typeof process.getuid === "function" && process.getuid() === 0;
const args = [playwrightCli, "install", ...(isLinuxRoot ? ["--with-deps"] : []), "chromium"];

console.log("Instalando Chromium para o gerador local de cards...");
const result = spawnSync(process.execPath, args, { stdio: "inherit" });
if (result.error) throw result.error;
if (result.status !== 0) process.exit(result.status ?? 1);

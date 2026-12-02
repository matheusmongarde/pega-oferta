import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const UID = 10001;
const GID = 10001;
const diretorioDados = path.resolve(process.env.PEGA_DADOS_DIR || path.join(process.cwd(), "dados"));
fs.mkdirSync(diretorioDados, { recursive: true });

if (typeof process.getuid === "function" && process.getuid() === 0) {
  const resultado = spawnSync("chown", ["-R", `${UID}:${GID}`, diretorioDados], { stdio: "inherit" });
  if (resultado.error) throw resultado.error;
  if (resultado.status !== 0) throw new Error(`Não foi possível preparar o volume ${diretorioDados}.`);
  const permissoes = spawnSync("chmod", ["-R", "u+rwX,go-rwx", diretorioDados], { stdio: "inherit" });
  if (permissoes.error) throw permissoes.error;
  if (permissoes.status !== 0) throw new Error(`Não foi possível proteger o volume ${diretorioDados}.`);

  process.env.HOME = "/home/pegaoferta";
  process.setgroups([GID]);
  process.setgid(GID);
  process.setuid(UID);
}

process.umask(0o077);
fs.accessSync(diretorioDados, fs.constants.W_OK);
await import("./tudo.mjs");

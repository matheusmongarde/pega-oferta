import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { chromium } from "playwright";

const destino = path.resolve(process.argv[2] || path.join(os.homedir(), "pega-oferta-x-session.json"));
const temporario = `${destino}.${process.pid}.tmp`;
const prompt = createInterface({ input: stdin, output: stdout });
let navegador;
let fd;

try {
  if (fs.existsSync(destino)) {
    throw new Error(`O arquivo de destino já existe. Informe outro caminho: ${destino}`);
  }

  navegador = await chromium.launch({ headless: false, chromiumSandbox: true });
  const contexto = await navegador.newContext();
  const pagina = await contexto.newPage();
  await pagina.goto("https://x.com/home", { waitUntil: "domcontentloaded", timeout: 30_000 });
  stdout.write("Entre na sua própria conta do X na janela aberta e conclua qualquer etapa de autenticação.\n");
  await prompt.question("Quando terminar, volte aqui e pressione Enter para validar e exportar a sessão: ");

  await pagina.goto("https://x.com/compose/post", { waitUntil: "domcontentloaded", timeout: 30_000 });
  await pagina.locator('[data-testid="tweetTextarea_0"]').first().waitFor({ state: "visible", timeout: 20_000 });
  const state = await contexto.storageState();
  const token = state.cookies.find((cookie) => cookie.name === "auth_token" && /(?:^|\.)(?:x|twitter)\.com$/.test(cookie.domain.replace(/^\./, "")));
  if (!token || !token.httpOnly || !token.secure) {
    throw new Error("O X não forneceu um cookie de autenticação exportável. Nenhum arquivo foi criado.");
  }

  fs.mkdirSync(path.dirname(destino), { recursive: true, mode: 0o700 });
  fd = fs.openSync(temporario, "wx", 0o600);
  fs.writeFileSync(fd, JSON.stringify(state), "utf8");
  fs.fsyncSync(fd);
  fs.closeSync(fd);
  fd = undefined;
  fs.chmodSync(temporario, 0o600);
  if (fs.existsSync(destino)) throw new Error("O arquivo de destino já existe. Nenhum arquivo foi sobrescrito.");
  fs.renameSync(temporario, destino);
  stdout.write(`Sessão validada e exportada para: ${destino}\n`);
  stdout.write("Trate esse arquivo como uma senha: importe-o por HTTPS e apague-o depois.\n");
} catch (erro) {
  const mensagem = erro instanceof Error ? erro.message : "Falha ao exportar a sessão.";
  console.error(mensagem);
  process.exitCode = 1;
} finally {
  prompt.close();
  if (fd !== undefined) fs.closeSync(fd);
  try { fs.unlinkSync(temporario); } catch { /* não havia arquivo temporário */ }
  await navegador?.close().catch(() => undefined);
}

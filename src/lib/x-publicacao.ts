import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { chromium, type BrowserContext } from "playwright-core";
import { getDb } from "./db";
import { localizarNavegador } from "./navegador-local";

const COMPOSITOR = "https://x.com/compose/post";
const EDITOR = '[data-testid="tweetTextarea_0"]';
const perfil = path.resolve(process.env.PEGA_DADOS_DIR || path.join(process.cwd(), "dados"), "x-profile");
const estado = globalThis as typeof globalThis & {
  pegaX?: { login?: ChildProcess; contexto?: BrowserContext; ocupado?: boolean };
};
const x = estado.pegaX ??= {};

function ler(chave: string) {
  return (getDb().prepare("SELECT valor FROM configuracoes WHERE chave = ?").get(chave) as { valor: string } | undefined)?.valor || "";
}

function gravar(chave: string, valor: string) {
  getDb().prepare("INSERT OR REPLACE INTO configuracoes (chave, valor) VALUES (?, ?)").run(chave, valor);
}

export function statusX() {
  return { conectado: ler("x_sessao_confirmada") === "1" && fs.existsSync(path.join(perfil, "Local State")),
    login_aberto: Boolean(x.login), canal_url: ler("x_canal_url") };
}

export function salvarCanalX(canal: string) {
  if (canal) {
    const u = new URL(canal);
    if (u.protocol !== "https:" || u.username || u.password || /\s/.test(canal) || canal.length > 400) {
      throw new Error("Informe um link HTTPS válido para o canal.");
    }
  }
  gravar("x_canal_url", canal);
}

async function exclusivo<T>(fazer: () => Promise<T>) {
  if (x.ocupado) throw new Error("Já existe uma operação em andamento no X.");
  x.ocupado = true;
  try { return await fazer(); } finally { x.ocupado = false; }
}

export function abrirLoginX() {
  return exclusivo(async () => {
    if (x.login) return;
    const executavel = localizarNavegador(process.env.PEGA_X_BROWSER);
    await x.contexto?.close();
    fs.mkdirSync(perfil, { recursive: true });
    const login = spawn(executavel, [`--user-data-dir=${perfil}`, "--new-window", "https://x.com/home"], {
      detached: true, stdio: "ignore",
    });
    x.login = login;
    const liberar = () => { if (x.login === login) delete x.login; };
    login.once("exit", liberar);
    login.once("error", liberar);
    await new Promise<void>((resolve, reject) => { login.once("spawn", resolve); login.once("error", reject); });
    login.unref();
    gravar("x_sessao_confirmada", "0");
  });
}

async function abrirCompositor() {
  if (x.login) throw new Error("Feche a janela de login do X antes de continuar.");
  if (!fs.existsSync(path.join(perfil, "Local State"))) throw new Error("Abra o login e entre na sua conta do X primeiro.");
  if (!x.contexto) {
    const contexto = await chromium.launchPersistentContext(perfil, {
      executablePath: localizarNavegador(process.env.PEGA_X_BROWSER), chromiumSandbox: true, headless: false, timeout: 15_000,
    });
    x.contexto = contexto;
    contexto.on("close", () => { if (x.contexto === contexto) delete x.contexto; });
  }
  const page = x.contexto.pages()[0] || await x.contexto.newPage();
  try {
    await page.goto(COMPOSITOR, { waitUntil: "domcontentloaded", timeout: 25_000 });
    await page.locator(EDITOR).first().waitFor({ state: "visible", timeout: 15_000 });
    if (new URL(page.url()).origin !== "https://x.com") throw new Error("O X abriu uma página de autenticação.");
    return page;
  } catch {
    gravar("x_sessao_confirmada", "0");
    throw new Error("O compositor do X não abriu. Confira o login ou conclua a verificação pelo botão Entrar no X.");
  }
}

export function verificarLoginX() {
  return exclusivo(async () => {
    await abrirCompositor();
    gravar("x_sessao_confirmada", "1");
  });
}

export const ENVIO_X_INCERTO = "Publicação no X sem confirmação. Confira o perfil antes de tentar enviar de novo.";

export async function publicarOfertaX(texto: string, imagem?: Buffer) {
  let clicou = false;
  try {
    await exclusivo(async () => {
      if (!statusX().conectado) throw new Error("Confirme a sessão do X em Conexões antes de publicar.");
      const page = await abrirCompositor();
      await page.locator(EDITOR).first().fill(texto);
      if (imagem) {
          await page.locator('input[data-testid="fileInput"]').first().setInputFiles({
            name: "oferta.jpg", mimeType: "image/jpeg", buffer: imagem,
          }, { timeout: 15_000 });
          await page.locator('[data-testid="attachments"] img, [data-testid="tweetPhoto"] img').first()
            .waitFor({ state: "visible", timeout: 20_000 });
      }
      const postar = page.locator('[data-testid="tweetButton"]:visible, [data-testid="tweetButtonInline"]:visible').first();
      await postar.click({ timeout: 15_000, trial: true });
      const resposta = page.waitForResponse((r) => {
        const url = new URL(r.url());
        return r.request().method() === "POST" && /^(?:[a-z0-9-]+\.)?x\.com$/.test(url.hostname) &&
          /\/CreateTweet(?:\/|$)/i.test(url.pathname);
      }, { timeout: 30_000 }).catch(() => null);
      clicou = true;
      await postar.click({ timeout: 15_000 });
      const resultado = await resposta;
      const dados = await resultado?.json().catch(() => null);
      if (!resultado?.ok() || !dados?.data?.create_tweet?.tweet_results?.result?.rest_id) throw new Error(ENVIO_X_INCERTO);
    });
    return { ok: true as const };
  } catch (erro) {
    const mensagem = erro instanceof Error ? erro.message : "";
    const detalhe = /^(Já existe|Confirme|Feche|Abra o login|O compositor)/.test(mensagem)
      ? mensagem : "Não foi possível preparar a publicação no X. Confira a janela do compositor.";
    return { ok: false as const, erro: clicou ? ENVIO_X_INCERTO : detalhe };
  }
}
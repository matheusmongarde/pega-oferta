import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { chromium, type Browser, type BrowserContext, type BrowserContextOptions, type Page } from "playwright-core";
import { getDb } from "./db";
import { getDiretorioDados } from "./diretorio-dados";
import { localizarChromiumPlaywright, localizarNavegador } from "./navegador-local";
import {
  caminhoXStorageState,
  lerXStorageState,
  salvarXStorageState,
  validarXStorageState,
  type XStorageState,
} from "./x-storage-state";

const COMPOSITOR = "https://x.com/compose/post";
const EDITOR = '[data-testid="tweetTextarea_0"]';
const perfil = path.resolve(getDiretorioDados(), "x-profile");
const arquivoStorageState = caminhoXStorageState();
const ehDocker = process.env.PEGA_DOCKER === "1";

type EstadoSessaoX = "desconectado" | "validando" | "conectado" | "reautenticacao_necessaria" | "falha_infraestrutura";
type OrigemContextoX = "importado" | "perfil_local";

interface EstadoGlobalX {
  login?: ChildProcess;
  navegador?: Browser;
  contexto?: BrowserContext;
  origemContexto?: OrigemContextoX;
  ocupado?: boolean;
  atividade?: string;
}

const globalComX = globalThis as typeof globalThis & { pegaX?: EstadoGlobalX };
const x = globalComX.pegaX ??= {};

function registrarLogX(evento: string, campos: Record<string, string | number | boolean> = {}): void {
  console.info(JSON.stringify({ evento: `x.${evento}`, em: new Date().toISOString(), ...campos }));
}

export class ErroSessaoX extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

function ler(chave: string): string {
  return (getDb().prepare("SELECT valor FROM configuracoes WHERE chave = ?").get(chave) as { valor: string } | undefined)?.valor || "";
}

function gravar(chave: string, valor: string): void {
  getDb().prepare("INSERT INTO configuracoes (chave, valor) VALUES (?, ?) ON CONFLICT(chave) DO UPDATE SET valor = excluded.valor").run(chave, valor);
}

function marcarEstado(estado: EstadoSessaoX, validadoAgora = false): void {
  const anterior = ler("x_session_status");
  gravar("x_session_status", estado);
  gravar("x_sessao_confirmada", estado === "conectado" ? "1" : "0");
  if (validadoAgora) gravar("x_session_validated_at", new Date().toISOString());
  if (anterior !== estado) {
    registrarLogX(estado === "reautenticacao_necessaria" ? "sessao_reautenticacao_necessaria" : "estado_sessao", { estado });
  }
}

function estadoPersistido(): EstadoSessaoX {
  const salvo = ler("x_session_status");
  const temStorageState = fs.existsSync(arquivoStorageState);
  const temPerfilLocal = fs.existsSync(path.join(perfil, "Local State"));
  if (salvo === "conectado") return temStorageState || temPerfilLocal ? "conectado" : "desconectado";
  if (["desconectado", "validando", "reautenticacao_necessaria", "falha_infraestrutura"].includes(salvo)) {
    return salvo as EstadoSessaoX;
  }
  return temStorageState || temPerfilLocal
    ? "reautenticacao_necessaria"
    : "desconectado";
}

export function statusX() {
  const estado = x.ocupado && x.atividade === "validando" ? "validando" : estadoPersistido();
  return {
    conectado: estado === "conectado",
    estado,
    validado_em: ler("x_session_validated_at") || null,
    sessao_importada: fs.existsSync(arquivoStorageState),
    modo_docker: ehDocker,
    login_aberto: Boolean(x.login),
    canal_url: ler("x_canal_url"),
  };
}

export function salvarCanalX(canal: string): void {
  if (canal) {
    let u: URL;
    try { u = new URL(canal); } catch { throw new Error("Informe um link HTTPS válido para o canal."); }
    if (u.protocol !== "https:" || u.username || u.password || /\s/.test(canal) || canal.length > 400) {
      throw new Error("Informe um link HTTPS válido para o canal.");
    }
  }
  gravar("x_canal_url", canal);
}

async function exclusivo<T>(atividade: string, fazer: () => Promise<T>): Promise<T> {
  if (x.ocupado) throw new ErroSessaoX("Já existe uma operação em andamento no X.", 409);
  x.ocupado = true;
  x.atividade = atividade;
  try {
    return await fazer();
  } finally {
    x.ocupado = false;
    delete x.atividade;
  }
}

function ouvirContexto(contexto: BrowserContext, origem: OrigemContextoX): void {
  x.contexto = contexto;
  x.origemContexto = origem;
  contexto.on("close", () => {
    if (x.contexto === contexto) {
      delete x.contexto;
      delete x.origemContexto;
    }
  });
}

function ouvirNavegador(navegador: Browser): void {
  x.navegador = navegador;
  navegador.on("disconnected", () => {
    if (x.navegador === navegador) delete x.navegador;
  });
}

function caminhoChromiumImportado(): string {
  const canal = process.env.PEGA_X_BROWSER?.trim();
  return canal ? localizarNavegador(canal) : localizarChromiumPlaywright();
}

async function iniciarChromiumImportado(): Promise<Browser> {
  const inicio = Date.now();
  registrarLogX("chromium_iniciando", { headless: ehDocker });
  try {
    const navegador = await chromium.launch({
      executablePath: caminhoChromiumImportado(),
      headless: ehDocker,
      chromiumSandbox: true,
      timeout: 15_000,
    });
    registrarLogX("chromium_pronto", { duracao_ms: Date.now() - inicio });
    return navegador;
  } catch {
    registrarLogX("chromium_falhou", { duracao_ms: Date.now() - inicio });
    throw new ErroSessaoX("Chromium do Playwright indisponível. Confira a imagem e as permissões do container.", 503);
  }
}

async function fecharContextoX(): Promise<void> {
  const contexto = x.contexto;
  const navegador = x.navegador;
  delete x.contexto;
  delete x.origemContexto;
  delete x.navegador;
  await contexto?.close().catch(() => undefined);
  await navegador?.close().catch(() => undefined);
}

function paginaPedeLogin(page: Page): boolean {
  try {
    const u = new URL(page.url());
    return u.hostname === "x.com" && /\/(?:login|i\/flow\/(?:login|signup|challenge|verify)|account\/(?:access|login))(?:\/|$)/i.test(u.pathname);
  } catch {
    return false;
  }
}

async function confirmarCompositor(contexto: BrowserContext): Promise<Page> {
  const page = contexto.pages()[0] || await contexto.newPage();
  try {
    const resposta = await page.goto(COMPOSITOR, { waitUntil: "domcontentloaded", timeout: 25_000 });
    if (paginaPedeLogin(page)) {
      throw new ErroSessaoX("O X solicitou nova autenticação. Exporte e importe uma sessão atualizada.", 401);
    }
    if (resposta && resposta.status() >= 500) {
      throw new ErroSessaoX("O X está temporariamente indisponível. Tente validar novamente mais tarde.", 503);
    }
    const url = new URL(page.url());
    if (url.protocol !== "https:" || url.hostname !== "x.com") {
      throw new ErroSessaoX("O X redirecionou a sessão. Exporte e importe uma sessão atualizada.", 401);
    }
    await page.locator(EDITOR).first().waitFor({ state: "visible", timeout: 15_000 });
    return page;
  } catch (erro) {
    if (erro instanceof ErroSessaoX) throw erro;
    if (paginaPedeLogin(page)) {
      throw new ErroSessaoX("O X solicitou nova autenticação. Exporte e importe uma sessão atualizada.", 401);
    }
    throw new ErroSessaoX("Não foi possível abrir o compositor do X. Confira a rede ou tente validar novamente.", 503);
  }
}

async function novoContextoImportado(state: XStorageState): Promise<{ navegador: Browser; contexto: BrowserContext }> {
  let navegador: Browser;
  try {
    navegador = await iniciarChromiumImportado();
  } catch {
    throw new ErroSessaoX("Chromium do Playwright indisponível. Confira a imagem e as permissões do container.", 503);
  }
  try {
    const contexto = await navegador.newContext({ storageState: state as NonNullable<BrowserContextOptions["storageState"]> });
    return { navegador, contexto };
  } catch {
    await navegador.close().catch(() => undefined);
    throw new ErroSessaoX("Não foi possível iniciar o Chromium para validar a sessão do X.", 503);
  }
}

async function contextoAtual(): Promise<BrowserContext> {
  if (x.contexto) return x.contexto;

  const state = lerXStorageState();
  if (state) {
    let navegador: Browser;
    try {
      navegador = await iniciarChromiumImportado();
    } catch {
      throw new ErroSessaoX("Chromium headless indisponível. Confira a imagem Playwright e as permissões do container.", 503);
    }
    try {
      const contexto = await navegador.newContext({ storageState: state as NonNullable<BrowserContextOptions["storageState"]> });
      ouvirNavegador(navegador);
      ouvirContexto(contexto, "importado");
      return contexto;
    } catch {
      await navegador.close().catch(() => undefined);
      throw new ErroSessaoX("Não foi possível abrir a sessão salva do X.", 503);
    }
  }

  if (!fs.existsSync(path.join(perfil, "Local State"))) {
    throw new ErroSessaoX(ehDocker
      ? "Importe o arquivo de sessão do X para conectar no Docker."
      : "Entre no X ou importe um arquivo de sessão antes de validar.", 409);
  }
  if (x.login) throw new ErroSessaoX("Feche a janela de login do X antes de validar.", 409);

  try {
    fs.mkdirSync(perfil, { recursive: true, mode: 0o700 });
    fs.chmodSync(perfil, 0o700);
    const contexto = await chromium.launchPersistentContext(perfil, {
      executablePath: localizarNavegador(process.env.PEGA_X_BROWSER),
      chromiumSandbox: true,
      headless: ehDocker,
      timeout: 15_000,
    });
    ouvirContexto(contexto, "perfil_local");
    return contexto;
  } catch {
    throw new ErroSessaoX("Não foi possível abrir o perfil do X. Verifique o Chromium e as permissões do volume.", 503);
  }
}

async function persistirContextoImportado(contexto: BrowserContext): Promise<void> {
  if (x.origemContexto !== "importado") return;
  try {
    salvarXStorageState(await contexto.storageState());
  } catch {
    throw new ErroSessaoX("A sessão do X foi validada, mas não pôde ser atualizada no volume persistente.", 503);
  }
}

export function abrirLoginX(): Promise<void> {
  return exclusivo("validando", async () => {
    if (ehDocker) throw new ErroSessaoX("No Docker, use Importar sessão. O container não abre uma janela gráfica.", 409);
    if (fs.existsSync(arquivoStorageState)) {
      throw new ErroSessaoX("Desconecte a sessão importada antes de iniciar o login local.", 409);
    }
    if (x.login) return;
    let executavel: string;
    try {
      executavel = localizarNavegador(process.env.PEGA_X_BROWSER);
    } catch {
      throw new ErroSessaoX("Chrome ou Edge não está disponível para o login local.", 503);
    }
    await fecharContextoX();
    fs.mkdirSync(perfil, { recursive: true, mode: 0o700 });
    fs.chmodSync(perfil, 0o700);
    const login = spawn(executavel, [`--user-data-dir=${perfil}`, "--new-window", "https://x.com/home"], {
      detached: true,
      stdio: "ignore",
    });
    x.login = login;
    const liberar = () => { if (x.login === login) delete x.login; };
    login.once("exit", liberar);
    login.once("error", liberar);
    await new Promise<void>((resolve, reject) => { login.once("spawn", resolve); login.once("error", reject); });
    login.unref();
    marcarEstado("desconectado");
  });
}

/** Valida em contexto isolado; só troca o arquivo e o contexto após o compositor autenticar. */
export function importarSessaoX(entrada: unknown): Promise<void> {
  const inicio = Date.now();
  let state: XStorageState;
  try {
    state = validarXStorageState(entrada);
  } catch (erro) {
    registrarLogX("importacao_recusada", { motivo: "formato_ou_dominio", duracao_ms: Date.now() - inicio });
    throw erro instanceof Error ? new ErroSessaoX(erro.message, 400) : new ErroSessaoX("Arquivo de sessão inválido.", 400);
  }

  return exclusivo("validando", async () => {
    registrarLogX("importacao_iniciada", { tamanho_bytes: Buffer.byteLength(JSON.stringify(state), "utf8") });
    if (x.login) throw new ErroSessaoX("Feche a janela de login local antes de importar a sessão.", 409);
    try {
      const temporario = await novoContextoImportado(state);
      try {
        await confirmarCompositor(temporario.contexto);
        const estadoAtualizado = validarXStorageState(await temporario.contexto.storageState());
        salvarXStorageState(estadoAtualizado);
        await fecharContextoX();
        ouvirNavegador(temporario.navegador);
        ouvirContexto(temporario.contexto, "importado");
        marcarEstado("conectado", true);
      } catch (erro) {
        await temporario.contexto.close().catch(() => undefined);
        await temporario.navegador.close().catch(() => undefined);
        throw erro;
      }
      registrarLogX("importacao_concluida", { duracao_ms: Date.now() - inicio });
    } catch (erro) {
      registrarLogX("importacao_falhou", {
        resultado: erro instanceof ErroSessaoX && erro.status === 401 ? "reautenticacao_necessaria" : "infraestrutura_ou_validacao",
        duracao_ms: Date.now() - inicio,
      });
      if (erro instanceof ErroSessaoX) throw erro;
      throw new ErroSessaoX("Não foi possível validar a sessão importada. A sessão anterior foi preservada.", 503);
    }
  });
}

export function validarSessaoX(): Promise<void> {
  const inicio = Date.now();
  return exclusivo("validando", async () => {
    registrarLogX("validacao_iniciada");
    let contexto: BrowserContext;
    try {
      contexto = await contextoAtual();
      await confirmarCompositor(contexto);
      await persistirContextoImportado(contexto);
      marcarEstado("conectado", true);
      registrarLogX("validacao_concluida", { duracao_ms: Date.now() - inicio });
    } catch (erro) {
      if (erro instanceof ErroSessaoX && erro.status === 401) marcarEstado("reautenticacao_necessaria");
      else if (!(erro instanceof ErroSessaoX && erro.status === 409)) marcarEstado("falha_infraestrutura");
      registrarLogX("validacao_falhou", {
        resultado: erro instanceof ErroSessaoX && erro.status === 401
          ? "reautenticacao_necessaria"
          : erro instanceof ErroSessaoX && erro.status === 409
            ? "sessao_indisponivel"
            : "falha_infraestrutura",
        duracao_ms: Date.now() - inicio,
      });
      throw erro;
    }
  });
}

/** Compatibilidade com a ação antiga da API e com o botão de login local. */
export const verificarLoginX = validarSessaoX;

export function desconectarSessaoX(): Promise<void> {
  return exclusivo("desconectando", async () => {
    if (x.login) {
      try { x.login.kill(); } catch { /* processo já encerrado */ }
      delete x.login;
    }
    await fecharContextoX();
    try { fs.rmSync(path.dirname(arquivoStorageState), { recursive: true, force: true }); } catch {
      throw new ErroSessaoX("Não foi possível remover a sessão importada do volume.", 503);
    }
    try { fs.rmSync(perfil, { recursive: true, force: true }); } catch {
      throw new ErroSessaoX("Não foi possível remover o perfil local do X.", 503);
    }
    getDb().prepare("DELETE FROM configuracoes WHERE chave IN ('x_sessao_confirmada', 'x_session_validated_at')").run();
    marcarEstado("desconectado");
    registrarLogX("sessao_desconectada");
  });
}

export const ENVIO_X_INCERTO = "Publicação no X sem confirmação. Confira o perfil antes de tentar enviar de novo.";

export async function publicarOfertaX(texto: string, imagem?: Buffer) {
  let clicou = false;
  const inicio = Date.now();
  try {
    await exclusivo("publicando", async () => {
      registrarLogX("publicacao_iniciada");
      if (estadoPersistido() !== "conectado") {
        throw new ErroSessaoX("Valide a sessão do X em Conexões antes de publicar.", 409);
      }
      const contexto = await contextoAtual();
      const page = await confirmarCompositor(contexto).catch((erro: unknown) => {
        if (erro instanceof ErroSessaoX && erro.status === 401) marcarEstado("reautenticacao_necessaria");
        else if (erro instanceof ErroSessaoX && erro.status === 503) marcarEstado("falha_infraestrutura");
        throw erro;
      });
      await page.locator(EDITOR).first().fill(texto);
      if (imagem) {
        await page.locator('input[data-testid="fileInput"]').first().setInputFiles({
          name: "oferta.jpg",
          mimeType: "image/jpeg",
          buffer: imagem,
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
      if (paginaPedeLogin(page) || (resultado && [401, 403].includes(resultado.status()))) {
        marcarEstado("reautenticacao_necessaria");
        throw new Error(ENVIO_X_INCERTO);
      }
      const dados = await resultado?.json().catch(() => null);
      if (!resultado?.ok() || !dados?.data?.create_tweet?.tweet_results?.result?.rest_id) throw new Error(ENVIO_X_INCERTO);
      try {
        await persistirContextoImportado(contexto);
      } catch {
        // O envio foi confirmado: não o converter em falha para evitar tentativa duplicada.
        marcarEstado("falha_infraestrutura");
      }
      registrarLogX("publicacao_confirmada", { duracao_ms: Date.now() - inicio, imagem: Boolean(imagem) });
    });
    return { ok: true as const };
  } catch (erro) {
    const mensagem = erro instanceof Error ? erro.message : "";
    if (erro instanceof ErroSessaoX && erro.status === 401) marcarEstado("reautenticacao_necessaria");
    else if (erro instanceof ErroSessaoX && erro.status === 503 && !clicou) marcarEstado("falha_infraestrutura");
    registrarLogX("publicacao_falhou", {
      resultado: clicou ? "incerta" : erro instanceof ErroSessaoX && erro.status === 401 ? "reautenticacao_necessaria" : "erro_sanitizado",
      duracao_ms: Date.now() - inicio,
    });
    const detalhe = /^(Já existe|Valide|Feche|Entre no X|Importe|O X solicitou|O X redirecionou|Não foi possível abrir|Chromium|A sessão salva)/.test(mensagem)
      ? mensagem
      : clicou ? ENVIO_X_INCERTO : "Não foi possível preparar a publicação no X. Confira o compositor e tente validar a sessão.";
    return { ok: false as const, erro: clicou ? ENVIO_X_INCERTO : detalhe };
  }
}

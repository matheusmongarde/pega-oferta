import { metodoLinksMercadoLivre } from "./db-v4";
import { setTimeout as aguardar } from "node:timers/promises";
import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { chromium, type BrowserContext, type Page, type Route } from "playwright-core";
import { localizarNavegador } from "./navegador-local";
import { getDb } from "./db";

const BUILDER = "https://www.mercadolivre.com.br/afiliados/linkbuilder";
const API = "/affiliate-program/api/v2/affiliates/createLink";
const perfil = path.resolve(process.env.PEGA_DADOS_DIR || path.join(process.cwd(), "dados"), "mercado-livre");
const estado = globalThis as typeof globalThis & {
  pegaMercadoLivre?: BrowserContext;
  pegaMercadoLivrePagina?: Page;
  pegaMercadoLivreLogin?: ChildProcess;
  pegaMercadoLivreFila?: Promise<unknown>;
  pegaMercadoLivreAguardarAte?: number;
  pegaMercadoLivreUltimaConsulta?: number;
  pegaMercadoLivrePausas429?: number;
  pegaMercadoLivrePedeLogin?: boolean;
  pegaMercadoLivreSessaoRecusada?: boolean;
};

function tabelaLinks() {
  const db = getDb();
  db.exec(`CREATE TABLE IF NOT EXISTS mercado_livre_links (
    etiqueta TEXT NOT NULL, produto TEXT NOT NULL, curto TEXT NOT NULL,
    PRIMARY KEY (etiqueta, produto)
  );
  CREATE INDEX IF NOT EXISTS idx_ml_link_curto ON mercado_livre_links(etiqueta, curto)`);
  return db;
}

function naFila<T>(fazer: () => Promise<T>): Promise<T> {
  const anterior = estado.pegaMercadoLivreFila || Promise.resolve();
  const vez = anterior.then(fazer);
  estado.pegaMercadoLivreFila = vez.catch(() => {});
  return vez;
}

export function lerEstadoLinkbuilder() {
  if (estado.pegaMercadoLivrePedeLogin || estado.pegaMercadoLivreSessaoRecusada) {
    return { estado: "verificacao" };
  }
  const ate = estado.pegaMercadoLivreAguardarAte || 0;
  return ate > Date.now() ? { estado: "pausado", ate: new Date(ate).toISOString() } : { estado: "pronto" };
}

async function liberarConsultaMercadoLivre() {
  if (lerEstadoLinkbuilder().estado !== "pronto" || estado.pegaMercadoLivreLogin) return false;
  const espera = 5_000 - (Date.now() - (estado.pegaMercadoLivreUltimaConsulta || 0));
  if (espera > 0) await aguardar(espera);
  if (lerEstadoLinkbuilder().estado !== "pronto" || estado.pegaMercadoLivreLogin) return false;
  estado.pegaMercadoLivreUltimaConsulta = Date.now();
  return true;
}

export function esperaMercadoLivre429(retryAfter: string | null, tentativa: number, agora = Date.now()) {
  const segundos = retryAfter?.trim() || "";
  const indicada = /^\d+$/.test(segundos) ? Number(segundos) * 1_000 : Date.parse(segundos) - agora;
  return Math.max(Number.isFinite(indicada) ? indicada : 0, Math.min(15 * 60_000, 60_000 * 2 ** tentativa));
}

function pausarMercadoLivre(retryAfter: string | null) {
  const tentativa = estado.pegaMercadoLivrePausas429 || 0;
  estado.pegaMercadoLivrePausas429 = Math.min(tentativa + 1, 4);
  estado.pegaMercadoLivreAguardarAte = Date.now() + esperaMercadoLivre429(retryAfter, tentativa);
}

export async function consultarPaginaMercadoLivre(consultar: () => Promise<Response>) {
  return naFila(async () => {
    if (!await liberarConsultaMercadoLivre()) return;
    const resposta = await consultar();
    if (resposta.status === 429) pausarMercadoLivre(resposta.headers.get("retry-after"));
    return resposta;
  });
}

export function ehPaginaLinkbuilder(url: string) {
  try {
    const u = new URL(url);
    return u.protocol === "https:" && /^(www\.)?mercadolivre\.com\.br$/.test(u.hostname) &&
      !u.username && !u.password && !u.port && /^\/afiliados\/linkbuilder\/?$/.test(u.pathname);
  } catch {
    return false;
  }
}

async function pagina(): Promise<Page> {
  if (!estado.pegaMercadoLivre) {
    const contexto = await chromium.launchPersistentContext(perfil, {
      executablePath: localizarNavegador(process.env.PEGA_ML_BROWSER),
      headless: false,
      chromiumSandbox: true,
      timeout: 15_000,
    });
    estado.pegaMercadoLivre = contexto;
    contexto.on("close", () => {
      if (estado.pegaMercadoLivre === contexto) delete estado.pegaMercadoLivre;
    });
  }
  const contexto = estado.pegaMercadoLivre;
  const anterior = estado.pegaMercadoLivrePagina;
  if (anterior && !anterior.isClosed() && anterior.context() === contexto) return anterior;
  const paginas = contexto.pages();
  const ativa = paginas.find((p) => ehPaginaLinkbuilder(p.url())) || paginas[0] || await contexto.newPage();
  for (const extra of paginas) {
    if (extra !== ativa && extra.url() === "about:blank") await extra.close().catch(() => {});
  }
  estado.pegaMercadoLivrePagina = ativa;
  return ativa;
}

export async function abrirLoginMercadoLivre() {
  return naFila(async () => {
    if (estado.pegaMercadoLivreLogin) return "ja_aberto";
    const navegador = localizarNavegador(process.env.PEGA_ML_BROWSER);
    await estado.pegaMercadoLivre?.close();
    fs.mkdirSync(perfil, { recursive: true });
    const login = spawn(navegador, [`--user-data-dir=${perfil}`, "--new-window", BUILDER], {
      detached: true,
      stdio: "ignore",
    });
    estado.pegaMercadoLivreLogin = login;

    const liberarPerfil = () => {
      if (estado.pegaMercadoLivreLogin === login) delete estado.pegaMercadoLivreLogin;
    };
    login.once("exit", liberarPerfil);
    login.once("error", liberarPerfil);
    await new Promise<void>((resolve, reject) => {
      login.once("spawn", resolve);
      login.once("error", reject);
    });
    login.unref();
    estado.pegaMercadoLivrePedeLogin = false;
    estado.pegaMercadoLivreSessaoRecusada = false;
    return "aberto";
  });
}

export function extrairLinkCurtoMercadoLivre(payload: unknown, etiqueta: string, original: string): string | undefined {
  if (!payload || typeof payload !== "object") return;
  const chaves = ["short_url", "shortUrl", "shortened_url", "shortenedUrl", "affiliate_url", "affiliateUrl",
    "short_link", "shortLink", "generated_url", "generatedUrl", "link", "url"];
  const fila: Array<{ valor: object; nivel: number }> = [{ valor: payload, nivel: 0 }];
  let linkSec: string | undefined;
  for (const { valor, nivel } of fila) {
    const item = valor as Record<string, unknown>;
    if (item.tag && item.tag !== etiqueta) continue;
    for (const chave of chaves) {
      const texto = item[chave];
      if (typeof texto !== "string" || texto.trim() === original) continue;
      try {
        const url = new URL(texto.trim());
        if (url.protocol !== "https:" || url.username || url.password || url.port) continue;
        if (url.hostname === "meli.la" && /^\/[a-z0-9_-]+\/?$/i.test(url.pathname)) return url.href;
        if (/^(?:www\.)?mercadolivre\.com(?:\.br)?$/i.test(url.hostname) && /^\/sec\/[a-z0-9_-]+\/?$/i.test(url.pathname)) {
          linkSec ??= url.href;
        }
      } catch {
        // Outros valores do retorno não são links.
      }
    }
    if (nivel < 8) {
      for (const filho of Object.values(item)) {
        if (filho && typeof filho === "object") fila.push({ valor: filho, nivel: nivel + 1 });
      }
    }
  }
  return linkSec;
}

export async function gerarLinkCurtoMercadoLivre(urlProduto: string, etiqueta: string, somenteCache = false): Promise<string | undefined> {
  if (metodoLinksMercadoLivre() === "tags") return;
  let url: URL;
  try {
    url = new URL(urlProduto);
  } catch {
    return;
  }
  if (!etiqueta || url.protocol !== "https:" || !/(^|\.)mercadolivre\.com\.br$/i.test(url.hostname) ||
      !/\/(?:[^/]+\/)*p\/MLB\d+|\/MLB-?\d+/i.test(url.pathname) || url.username || url.password || url.port) return;
  for (const nome of [...url.searchParams.keys()]) {
    if (/^(matt_|utm_|tracking_id$|tracking_source$|mkt_tool$|mkt_word$)/i.test(nome)) url.searchParams.delete(nome);
  }
  url.hash = "";
  const produto = url.href;
  const db = tabelaLinks();
  const buscar = db.prepare("SELECT curto FROM mercado_livre_links WHERE etiqueta = ? AND produto = ?");
  const cache = () => (buscar.get(etiqueta, produto) as { curto: string } | undefined)?.curto;
  const anterior = cache();
  if (anterior || somenteCache) return anterior;
  if (!estado.pegaMercadoLivre && !fs.existsSync(path.join(perfil, "Local State"))) return;

  return naFila(async () => {
    const salvo = cache();
    if (salvo || !await liberarConsultaMercadoLivre()) return salvo;
    try {
      if (estado.pegaMercadoLivrePedeLogin || estado.pegaMercadoLivreSessaoRecusada) return;
      const page = await pagina();
      if (!ehPaginaLinkbuilder(page.url())) {
        const navegacao = await page.goto(BUILDER, { waitUntil: "domcontentloaded", timeout: 20_000 });
        if (navegacao?.status() === 429) {
          pausarMercadoLivre(await navegacao.headerValue("retry-after"));
          return;
        }
        if (navegacao?.status() === 401 || navegacao?.status() === 403) {
          estado.pegaMercadoLivrePedeLogin = true;
          return;
        }
      }
      if (!ehPaginaLinkbuilder(page.url())) {
        estado.pegaMercadoLivrePedeLogin = true;
        return;
      }
      const resposta = await page.evaluate(async ({ api, produto, etiqueta }) => {
        const res = await fetch(api, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ urls: [produto], tag: etiqueta }),
          signal: AbortSignal.timeout(12_000),
          redirect: "manual",
        });
        return { status: res.status, retryAfter: res.headers.get("retry-after"), redirecionado: res.type === "opaqueredirect", payload: res.ok ? await res.json() as unknown : null };
      }, { api: API, produto, etiqueta });
      if (resposta.status === 429) {
        pausarMercadoLivre(resposta.retryAfter);
        return;
      }
      if (resposta.redirecionado || resposta.status === 401 || resposta.status === 403) {
        estado.pegaMercadoLivreSessaoRecusada = true;
        estado.pegaMercadoLivrePedeLogin = true;
        return;
      }
      if (!resposta.payload) throw new Error("Linkbuilder indisponível.");
      const curto = extrairLinkCurtoMercadoLivre(resposta.payload, etiqueta, produto);
      if (curto) estado.pegaMercadoLivrePausas429 = 0;
      if (curto) db.prepare("INSERT OR IGNORE INTO mercado_livre_links VALUES (?, ?, ?)").run(etiqueta, produto, curto);
      return curto;
    } catch {
      estado.pegaMercadoLivreAguardarAte = Date.now() + 60_000;
    }
  });
}

function urlProdutoMercadoLivre(valor: string): URL | undefined {
  try {
    const u = new URL(valor);
    if (u.protocol !== "https:" || !/^(?:www\.|produto\.)?mercadolivre\.com\.br$/i.test(u.hostname)
      || u.username || u.password || u.port || !/\/(?:p\/MLB\d+|MLB-?\d+)(?:[-/]|$)/i.test(u.pathname)) return;
    u.hash = "";
    for (const chave of [...u.searchParams.keys()]) {
      if (/^(matt_|utm_|tracking)/i.test(chave)) u.searchParams.delete(chave);
    }
    return u;
  } catch {
    return;
  }
}

/** Lê a galeria do produto na aba da sessão, mantendo a mesma fila do Linkbuilder. */
export async function extrairFotoProdutoMercadoLivre(url: string): Promise<string> {
  const produto = urlProdutoMercadoLivre(url);
  if (!produto || !fs.existsSync(path.join(perfil, "Local State"))) return "";
  return naFila(async () => {
    if (!await liberarConsultaMercadoLivre()) return "";
    const filtrar = async (rota: Route) => {
      const pedido = rota.request();
      const u = new URL(pedido.url());
      if (u.protocol !== "https:" || !/(^|\.)(mercadolivre\.com\.br|mlstatic\.com)$/i.test(u.hostname)) {
        await rota.abort();
        return;
      }
      if (pedido.isNavigationRequest() && !urlProdutoMercadoLivre(u.href)) {
        if (/\/captcha\//i.test(u.pathname) || /^\/login(?:\/|$)/i.test(u.pathname)) {
          estado.pegaMercadoLivrePedeLogin = true;
        }
        await rota.abort();
        return;
      }
      await rota.continue();
    };
    let aba: Page | undefined;
    try {
      aba = await pagina();
      await aba.route("**/*", filtrar);
      const resposta = await aba.goto(produto.href, { waitUntil: "domcontentloaded", timeout: 10_000 });
      if (resposta?.status() === 429) {
        pausarMercadoLivre(await resposta.headerValue("retry-after"));
        return "";
      }
      if (resposta?.status() === 401 || resposta?.status() === 403 || /\/captcha\//i.test(aba.url())) {
        estado.pegaMercadoLivrePedeLogin = true;
        return "";
      }
      if (!resposta?.ok() || !urlProdutoMercadoLivre(aba.url())) return "";
      return await aba.evaluate(() =>
        document.querySelector<HTMLMetaElement>('meta[property="og:image:secure_url"], meta[property="og:image"]')?.content
        || document.querySelector<HTMLImageElement>("img.ui-pdp-gallery__figure__image, img#landingImage")?.currentSrc
        || document.querySelector<HTMLImageElement>("img.ui-pdp-gallery__figure__image, img#landingImage")?.src
        || "");
    } catch {
      return "";
    } finally {
      await aba?.unroute("**/*", filtrar).catch(() => {});
    }
  });
}

/** Encurta depois da seleção da etiqueta do destino, mantendo o link rastreado como alternativa. */
export async function preferirLinkCurtoMercadoLivre(url: string, somenteCache = false): Promise<string> {
  try {
    const etiqueta = new URL(url).searchParams.get("matt_word");
    return etiqueta ? (await gerarLinkCurtoMercadoLivre(url, etiqueta, somenteCache)) || url : url;
  } catch {
    return url;
  }
}

import sharp from "sharp";
import { formatoFotoOferta } from "./db-v4";
import { getDb, type Oferta } from "./db";
import { canalTelegramDaFonte } from "./telegram-publico";
import { ehPaginaComFotoDeProduto, extrairMetadadosUrl } from "./scraper-og";
import { extrairFotoProdutoMercadoLivre } from "./mercado-livre";
import { buscarFotoNaPreviaTelegram } from "./telegram-previas";
import { fetchSeguro, urlPublica } from "./rede-segura";

const LIMITE_BYTES = 15 * 1024 * 1024;

export async function baixarFotoProdutoJpeg(url: string): Promise<Buffer | undefined> {
  const res = await fetchSeguro(url, {
    signal: AbortSignal.timeout(15_000),
    headers: { Accept: "image/jpeg,image/png,image/webp,image/*" },
  });
  if (!res.ok || !res.body || Number(res.headers.get("content-length")) > LIMITE_BYTES ||
      !/^image\/(?:jpeg|png|webp|gif|avif|heic|heif|tiff|bmp)(?:;|$)/i.test(res.headers.get("content-type") || "")) {
    await res.body?.cancel();
    return;
  }
  const partes: Buffer[] = [];
  let tamanho = 0;
  const leitor = res.body.getReader();
  try {
    while (true) {
      const { done, value } = await leitor.read();
      if (done) break;
      tamanho += value.byteLength;
      if (tamanho > LIMITE_BYTES) {
        await leitor.cancel();
        return;
      }
      partes.push(Buffer.from(value));
    }
  } finally {
    leitor.releaseLock();
  }
  if (!tamanho) return;

  return normalizarFotoProdutoJpeg(Buffer.concat(partes, tamanho));
}

export async function normalizarFotoProdutoJpeg(bytes: Buffer): Promise<Buffer | undefined> {
  if (!bytes.length || bytes.length > LIMITE_BYTES) return;
  const imagem = sharp(bytes, { limitInputPixels: 40_000_000 });
  const { width, height, format } = await imagem.metadata();
  if (!width || !height || width < 32 || height < 32 || format === "svg") return;
  const jpeg = await imagem.autoOrient().flatten({ background: "#ffffff" })
    .jpeg({ quality: 96, chromaSubsampling: "4:4:4" })
    .toBuffer();
  if (jpeg.length > 10 * 1024 * 1024) return;
  return jpeg;
}
export async function imagemParaPublicar(oferta: Oferta): Promise<string> {
  const fonte = oferta.fonte_id ? getDb().prepare("SELECT url, tipo FROM fontes WHERE id = ?")
    .get(oferta.fonte_id) as { url: string; tipo: string } | undefined : undefined;
  const espelhada = /^(WhatsApp|Telegram) · /.test(oferta.origem_label || "")
    || fonte?.tipo === "espelho" || Boolean(fonte && canalTelegramDaFonte(fonte.url));
  if (!espelhada) return oferta.imagem_url;
  return recuperarFotoDaPagina(oferta);
}

type FotoEmCache<T> = { ate: number; valor: Promise<T> };
const consultasFoto = new Map<string, FotoEmCache<string>>();
const anexosFoto = new Map<string, FotoEmCache<Buffer | undefined>>();
const anexosQuadrados = new Map<string, FotoEmCache<Buffer | undefined>>();

function reutilizarFoto<T>(cache: Map<string, FotoEmCache<T>>, chave: string, fazer: () => Promise<T>): Promise<T> {
  const agora = Date.now();
  const anterior = cache.get(chave);
  if (anterior && anterior.ate > agora) return anterior.valor;
  for (const [id, item] of cache) if (item.ate <= agora) cache.delete(id);
  const maisAntiga = cache.keys().next().value;
  if (cache.size >= 24 && maisAntiga) cache.delete(maisAntiga);
  const item = { ate: agora + 5 * 60_000, valor: fazer() };
  cache.set(chave, item);
  void item.valor.then((valor) => {
    if (!valor) item.ate = Date.now() + 30_000;
  }, () => {
    if (cache.get(chave) === item) cache.delete(chave);
  });
  return item.valor;
}

const DURACAO_FOTO_DISCO = 48 * 60 * 60_000;

function bancoCacheFotos() {
  const db = getDb();
  db.exec(`CREATE TABLE IF NOT EXISTS cache_fotos_produto (
    chave TEXT PRIMARY KEY, valor BLOB NOT NULL, expira_em INTEGER NOT NULL
  )`);
  return db;
}

function lerFotoNoDisco(chave: string): string | Buffer | undefined {
  try {
    const row = bancoCacheFotos().prepare("SELECT valor FROM cache_fotos_produto WHERE chave = ? AND expira_em > ?")
      .get(chave, Date.now()) as { valor: string | Uint8Array } | undefined;
    return typeof row?.valor === "string" ? row.valor : row?.valor ? Buffer.from(row.valor) : undefined;
  } catch {
    return;
  }
}

function guardarFotoNoDisco(chave: string, valor: string | Buffer) {
  if (Buffer.byteLength(valor) > 512 * 1024) return;
  try {
    const db = bancoCacheFotos();
    const agora = Date.now();
    db.prepare("INSERT OR REPLACE INTO cache_fotos_produto VALUES (?, ?, ?)").run(chave, valor, agora + DURACAO_FOTO_DISCO);
    db.prepare(`DELETE FROM cache_fotos_produto WHERE expira_em <= ? OR chave IN (
      SELECT chave FROM cache_fotos_produto ORDER BY expira_em DESC, chave LIMIT -1 OFFSET 64
    )`).run(agora);
  } catch {
    // A foto segue disponível em memória quando o cache persistente estiver indisponível.
  }
}

function chaveDoProduto(url: string): string {
  const produto = new URL(url);
  produto.hash = "";
  for (const nome of [...produto.searchParams.keys()]) {
    if (/^(utm_|matt_|tag$|tracking_)/i.test(nome)) produto.searchParams.delete(nome);
  }
  produto.searchParams.sort();
  return produto.href;
}

async function recuperarFotoDaPagina(oferta: Oferta): Promise<string> {
  const produto = [oferta.url_original, oferta.url_afiliado].find(ehPaginaComFotoDeProduto);
  if (!produto) return "";
  const chave = "pagina:" + chaveDoProduto(produto);
  const imagem = await reutilizarFoto(consultasFoto, chave, async () => {
    const salva = lerFotoNoDisco(chave);
    if (typeof salva === "string") return salva;
    const { imagemUrl } = await extrairMetadadosUrl(produto, true);
    const foto = imagemUrl || await extrairFotoProdutoMercadoLivre(produto);
    if (!foto || !await urlPublica(foto)) return "";
    guardarFotoNoDisco(chave, foto);
    return foto;
  });
  if (imagem) getDb().prepare("UPDATE ofertas SET imagem_url = ? WHERE id = ? AND COALESCE(imagem_url, '') = ?")
    .run(imagem, oferta.id, oferta.imagem_url || "");
  return imagem;
}

const novasTentativasFoto = new Map<string, number>();
let recuperandoFila = false;

export async function recuperarFotosDaFila() {
  if (recuperandoFila) return;
  recuperandoFila = true;
  try {
    const agora = Date.now();
    for (const [id, tentativa] of novasTentativasFoto) {
      if (tentativa <= agora) novasTentativasFoto.delete(id);
    }
    const ofertas = getDb().prepare(`
      SELECT o.* FROM ofertas o
      WHERE o.status != 'descartada'
        AND (COALESCE(o.imagem_url, '') = '' OR o.origem_label LIKE 'Telegram · %' OR o.origem_label LIKE 'WhatsApp · %')
        AND EXISTS (SELECT 1 FROM grupo_esteira g WHERE g.oferta_id = o.id AND g.status = 'fila')
      ORDER BY o.criado_em DESC LIMIT 100
    `).all() as unknown as Oferta[];
    const pendentes = ofertas.filter((o) => !novasTentativasFoto.has(o.id)
      && [o.url_original, o.url_afiliado].some(ehPaginaComFotoDeProduto)).slice(0, 3);
    for (const oferta of pendentes) {
      novasTentativasFoto.set(oferta.id, agora + 5 * 60_000);
      const imagem = await recuperarFotoDaPagina(oferta).catch(() => "");
      if (imagem) await fotoParaAnexar(oferta, imagem).catch(() => undefined);
    }
  } finally {
    recuperandoFila = false;
  }
}

/** Se o CDN recusar a imagem encontrada, tenta outra imagem da galeria do produto. */
export async function enquadrarFotoQuadrada(jpeg: Buffer): Promise<Buffer> {
  return sharp(jpeg, { limitInputPixels: 40_000_000 })
    .resize(1080, 1080, { fit: "contain", background: "#ffffff" })
    .jpeg({ quality: 96, chromaSubsampling: "4:4:4" }).toBuffer();
}

export function fotoParaAnexar(oferta: Oferta, imagem: string, usarFormato = true): Promise<Buffer | undefined> {
  const produto = [oferta.url_original, oferta.url_afiliado].find(ehPaginaComFotoDeProduto);
  const chave = "jpeg-original:" + JSON.stringify([produto ? chaveDoProduto(produto) : oferta.id, imagem]);
  const original = reutilizarFoto(anexosFoto, chave, async () => {
    const salva = lerFotoNoDisco(chave);
    if (Buffer.isBuffer(salva)) return salva;
    const foto = await prepararAnexo(oferta, imagem);
    if (foto) guardarFotoNoDisco(chave, foto);
    return foto;
  });
  if (!usarFormato || formatoFotoOferta() === "original") return original;
  return reutilizarFoto(anexosQuadrados, chave, async () => {
    const foto = await original;
    return foto ? enquadrarFotoQuadrada(foto).catch(() => foto) : undefined;
  });
}

async function prepararAnexo(oferta: Oferta, imagem: string): Promise<Buffer | undefined> {
  const mercadoLivre = oferta.loja === "mercadolivre";
  const baixar = (url: string) => baixarFotoProdutoJpeg(url).catch(() => undefined);
  const direta = imagem ? await baixar(imagem) : undefined;
  if (direta) return direta;
  if (!mercadoLivre) {
    const bytes = await buscarFotoNaPreviaTelegram(oferta);
    return bytes ? normalizarFotoProdutoJpeg(bytes).catch(() => undefined) : undefined;
  }

  const alternativa = await extrairFotoProdutoMercadoLivre(oferta.url_original)
    || (oferta.url_original !== oferta.url_afiliado ? await extrairFotoProdutoMercadoLivre(oferta.url_afiliado) : "");
  if (alternativa && alternativa !== imagem && await urlPublica(alternativa)) {
    const foto = await baixar(alternativa);
    if (foto) {
      getDb().prepare("UPDATE ofertas SET imagem_url = ? WHERE id = ? AND (COALESCE(imagem_url, '') = '' OR imagem_url = ?)")
        .run(alternativa, oferta.id, imagem);
      return foto;
    }
  }
  return undefined;
}

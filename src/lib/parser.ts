import {
  converterLinkAfiliado,
  desencurtarUrl,
  extrairHashDedup,
  formatarMoeda,
  chegouNaLoja,
  NOMES_LOJAS,
  type LojaDetectada,
} from "./afiliado";
import type { Marca } from "./db";
import { extrairMetadadosUrl } from "./scraper-og";
import { finalizarLinkAfiliado } from "./finalizar-link-afiliado";

export interface OfertaParseada {
  titulo: string;
  loja: LojaDetectada;
  preco: number;
  preco_antigo: number | null;
  desconto_pct: number | null;
  cupom: string;
  url_original: string;
  url_afiliado: string;
  imagem_url: string;
  convertido: boolean;
  hash_dedup: string;
  preview_mensagem: string;
}

function parseNumeroBR(str: string): number {
  const limpo = str.replace(/\./g, "").replace(",", ".").replace(/[^\d.]/g, "");
  const n = Number(limpo);
  return Number.isFinite(n) ? n : 0;
}

/**
 * Valores que nao sao o preco do produto: parcela, frete, minimo de compra, cashback.
 * Frete so leva o valor colado nele ("frete R$ 15", "frete: R$ 15", "frete de R$ 15"). Qualquer outra
 * palavra no meio ("frete gratis por R$ 99") e o preco do produto e fica.
 */
const VALOR_QUE_NAO_E_PRECO =
  /(?:\d{1,2}\s*x\s*(?:de\s*)?|parcelas?\s+de\s*|frete\s*(?:fixo\s*)?(?:[:=-]\s*|de\s+|custa\s+|sai\s+(?:a\s+|por\s+)?)?|acima\s+de\s*|compras?\s+(?:a\s+partir\s+)?de\s*|m[ií]nimo\s+(?:de\s*)?|cashback\s+(?:de\s*)?|economi[az]e?\s+(?:de\s*)?)R\$\s*[\d.,]+/gi;

const RE_VALOR = /R\$\s*(\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?|\d+(?:,\d{1,2})?)/i;

export function extrairPrecos(texto: string): {
  preco: number;
  precoAntigo: number | null;
  descontoPct: number | null;
} {
  const limpo = texto.replace(VALOR_QUE_NAO_E_PRECO, " ");
  const comDesconto = (preco: number, antigo: number | null) => ({
    preco,
    precoAntigo: antigo && antigo > preco ? antigo : null,
    descontoPct: antigo && antigo > preco ? Math.round(((antigo - preco) / antigo) * 100) : null,
  });

  // "De R$ X por R$ Y" escrito na mensagem vale mais que qualquer chute
  const dePor = limpo.match(
    new RegExp(`\\bde\\s*:?\\s*~?${RE_VALOR.source}~?[\\s\\S]{0,40}?\\bpor\\s*:?\\s*\\*?${RE_VALOR.source}`, "i")
  );
  if (dePor) {
    const antigo = parseNumeroBR(dePor[1]);
    const preco = parseNumeroBR(dePor[2]);
    if (preco > 0) return comDesconto(preco, antigo);
  }

  const encontrados: number[] = [];
  for (const m of limpo.matchAll(new RegExp(RE_VALOR.source, "gi"))) {
    const val = parseNumeroBR(m[1]);
    if (val > 0) encontrados.push(val);
  }
  if (encontrados.length === 0) return { preco: 0, precoAntigo: null, descontoPct: null };
  if (encontrados.length === 1) return comDesconto(encontrados[0], null);

  // Varios valores sem "de/por": o menor e o atual e o maior o antigo, mas so se for um desconto
  // plausivel (ate 90%). Diferenca maior que isso e outra coisa (ex.: valor de outro produto).
  const sorted = [...encontrados].sort((a, b) => a - b);
  const preco = sorted[0];
  const antigo = sorted[sorted.length - 1];
  return comDesconto(preco, antigo > preco && preco >= antigo * 0.1 ? antigo : null);
}

/** Palavras que aparecem depois de "cupom"/"codigo" e nunca sao o codigo. */
const NAO_E_CUPOM = new Set([
  "DE", "DO", "DA", "POR", "PARA", "COM", "LINK", "LOJA", "OFERTA", "GRATIS", "ABAIXO", "ACIMA", "AQUI",
  "AGORA", "HOJE", "NO", "NA", "EXCLUSIVO", "EXCLUSIVA", "PROMOCIONAL", "DESCONTO", "DISPONIVEL", "VALIDO",
  "ATIVO", "APLICADO", "AUTOMATICO", "CARRINHO", "SITE", "APP", "PAGINA", "PRODUTO", "FRETE", "CUPOM",
  "CUPONS", "CODIGO", "NOVO", "NOVA", "SECRETO", "SECRETA", "ESPECIAL", "MELI", "SHOPEE", "AMAZON",
]);

/**
 * O texto capturado tem cara de codigo de cupom? Codigo de verdade e escrito em maiusculas ou tem
 * numero (MELI20, VALE10). "use o cupom abaixo" nao vira o cupom ABAIXO.
 */
export function pareceCodigoCupom(bruto: string): boolean {
  const c = (bruto || "").trim();
  if (c.length < 4 || c.length > 22) return false;
  if (!/^[A-Za-z0-9_-]+$/.test(c)) return false;
  if (NAO_E_CUPOM.has(c.toUpperCase())) return false;
  return /\d/.test(c) || c === c.toUpperCase();
}

export function extrairCupom(texto: string): string {
  const semUrls = texto.replace(/https?:\/\/\S+/gi, " ");
  const padroes = [
    /\b(?:cupom|c[oó]digo|use\s+o\s+cupom|aplicar)\s*[:\-]?\s*[`"'*]?([A-Za-z0-9_-]{4,22})[`"'*]?/gi,
    /🏷️?\s*(?:cupom:?\s*)?[`*]?([A-Z0-9]{5,18})\b/g,
  ];
  for (const r of padroes) {
    for (const m of semUrls.matchAll(r)) {
      if (m[1] && pareceCodigoCupom(m[1])) return m[1].toUpperCase();
    }
  }
  // Falou de cupom e tem um codigo em maiusculas com numero na mensagem (ex.: "codigo promocional VALE10")
  if (/\b(?:cupom|c[oó]digo)\b/i.test(semUrls)) {
    const m = semUrls.match(/\b([A-Z]{2,}\d+[A-Z0-9]*)\b/);
    if (m && pareceCodigoCupom(m[1])) return m[1];
  }
  return "";
}

/** Links que nunca sao da oferta: convite de grupo, rede social, etc. */
const HOST_NAO_E_OFERTA =
  /(^|\.)(chat\.whatsapp\.com|wa\.me|whatsapp\.com|t\.me|telegram\.me|instagram\.com|facebook\.com|fb\.me|youtube\.com|youtu\.be|tiktok\.com|twitter\.com|x\.com|linktr\.ee|discord\.gg)$/i;

function limparFimDoLink(u: string): string {
  return u.replace(/[.,;:!?*_~'"”’)\]]+$/, "");
}

/** Todos os links da mensagem, na ordem, sem convite de grupo/rede social. Aceita link sem "https://". */
export function extrairUrls(texto: string): string[] {
  const achados: Array<{ pos: number; url: string }> = [];
  for (const m of texto.matchAll(/https?:\/\/[^\s<>()]+/gi)) {
    achados.push({ pos: m.index ?? 0, url: limparFimDoLink(m[0]) });
  }
  // Grupo de WhatsApp costuma mandar o link sem "https://" (ex.: amzn.to/xyz, link.amazon/abc, meli.la/abc)
  const semEsquema =
    /(?:^|[\s(*_~])((?:[a-z0-9-]+\.)*(?:amzn\.[a-z]{2,3}|a\.co|[a-z0-9-]+\.amazon|amazon\.com(?:\.br)?|meli\.la|mercadoli[vb]re\.com(?:\.br)?|shopee\.com\.br|shope\.ee|shp\.ee|aliexpress\.com|bit\.ly|tinyurl\.com|cutt\.ly|tidd\.ly)\/[^\s<>()]+)/gi;
  for (const m of texto.matchAll(semEsquema)) {
    if (/https?:\/\/$/i.test(texto.slice(0, (m.index ?? 0) + m[0].indexOf(m[1])))) continue;
    achados.push({ pos: m.index ?? 0, url: `https://${limparFimDoLink(m[1])}` });
  }
  const vistos = new Set<string>();
  return achados
    .sort((a, b) => a.pos - b.pos)
    .map((a) => a.url)
    .filter((u) => {
      let host = "";
      try {
        host = new URL(u).hostname;
      } catch {
        return false;
      }
      if (HOST_NAO_E_OFERTA.test(host) || vistos.has(u)) return false;
      vistos.add(u);
      return true;
    });
}

export function extrairUrl(texto: string): string {
  return extrairUrls(texto)[0] || "";
}

/** Abre os links da mensagem (ate 4) e fica com o primeiro que chega numa loja oficial. */
export async function urlDaLojaNaMensagem(texto: string): Promise<{ encontrada: string; expandida: string }> {
  const urls = extrairUrls(texto).slice(0, 4);
  let primeiro = { encontrada: urls[0] || "", expandida: "" };
  for (const u of urls) {
    const exp = await desencurtarUrl(u);
    if (!primeiro.expandida) primeiro = { encontrada: u, expandida: exp };
    if (chegouNaLoja(exp)) return { encontrada: u, expandida: exp };
  }
  return primeiro;
}

export function limparTituloOferta(raw: string): string {
  return (raw || "")
    .replace(/[\uFE0F\u200D]/g, "")
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, "")
    .replace(/[*_~`]/g, "")
    .replace(/^[\s•\-–—|\]>]+|[\s•\-–—|\[]+$/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function limparUrlPlaceholder(urlStr: string): string {
  if (!urlStr) return "";
  try {
    const u = new URL(urlStr);
    const placeholders = new Set([
      "suatag-20",
      "sua_tag_ml",
      "an_seu_id_shopee",
      "seu_id_shopee",
      "seu_id_aliexpress",
      "seu_id_awin",
      "pegaoferta-20",
    ]);
    for (const [k, v] of Array.from(u.searchParams.entries())) {
      if (placeholders.has(v.toLowerCase())) {
        u.searchParams.delete(k);
      }
    }
    return u.toString();
  } catch {
    return urlStr;
  }
}

export function extrairTitulo(texto: string): string {
  const linhas = texto
    .split(/\r?\n/)
    .map((l) => limparTituloOferta(l.replace(/https?:\/\/\S+/gi, "")))
    .filter((l) => l.length >= 6);

  const candidata =
    linhas.find(
      (l) =>
        !/^(de\s+r\$|por\s+r\$|r\$|cupom|use\s+o\s+cupom|compre\s+aqui|link|loja)/i.test(
          l
        )
    ) ||
    linhas[0] ||
    "Oferta sem titulo";

  // Remove trechos de preco colados no fim da linha
  const limpa = candidata
    .replace(/\s*(?:de\s+)?R\$\s*[\d.,]+.*$/i, "")
    .replace(/\s*cupom\s*:?.*$/i, "")
    .trim();

  const finalStr = limpa.length >= 4 ? limpa : candidata;
  // Se estiver tudo em caixa alta, normaliza capitalizacao
  if (finalStr === finalStr.toUpperCase() && finalStr.length > 10) {
    return finalStr.charAt(0).toUpperCase() + finalStr.slice(1).toLowerCase();
  }
  return finalStr.slice(0, 140);
}

export function formatarMensagemOferta(
  oferta: {
    titulo: string;
    loja: string;
    preco: number;
    preco_antigo: number | null;
    desconto_pct: number | null;
    cupom: string;
    url_afiliado: string;
    imagem_url: string;
  },
  template: string,
  extras?: { marca?: string; vitrine?: string }
): string {
  const nomeLoja =
    NOMES_LOJAS[(oferta.loja as LojaDetectada) || "outra"] || oferta.loja;

  const temAntigo = Boolean(
    oferta.preco > 0 && oferta.preco_antigo && oferta.preco_antigo > oferta.preco
  );
  const economiaVal = temAntigo && oferta.preco_antigo ? oferta.preco_antigo - oferta.preco : 0;
  const economiaFmt = economiaVal > 0 ? formatarMoeda(economiaVal) : "";
  const parcelasFmt =
    oferta.preco >= 100 ? `10x de ${formatarMoeda(oferta.preco / 10)} sem juros` : "";

  let blocoPreco = "";
  if (temAntigo && oferta.preco_antigo) {
    const desc = oferta.desconto_pct ? ` (-${oferta.desconto_pct}%)` : "";
    blocoPreco = `De ~${formatarMoeda(oferta.preco_antigo)}~ por *${formatarMoeda(
      oferta.preco
    )}*${desc}`;
  } else if (oferta.preco > 0) {
    blocoPreco = `Por *${formatarMoeda(oferta.preco)}*`;
  }

  const blocoCupom = oferta.cupom ? `🏷️ Cupom: \`${oferta.cupom}\`` : "";
  const tituloLimpo = limparTituloOferta(oferta.titulo) || oferta.titulo;
  const linkLimpo = limparUrlPlaceholder(oferta.url_afiliado);

  const mapa: Record<string, string> = {
    "{{titulo}}": tituloLimpo,
    "{{preco}}": oferta.preco > 0 ? formatarMoeda(oferta.preco) : "",
    "{{preco_antigo}}": temAntigo && oferta.preco_antigo ? formatarMoeda(oferta.preco_antigo) : "",
    "{{desconto}}": oferta.desconto_pct ? `${oferta.desconto_pct}%` : "",
    "{{economia}}": economiaFmt,
    "{{parcelas}}": parcelasFmt,
    "{{cupom}}": oferta.cupom || "",
    "{{loja}}": nomeLoja,
    "{{link}}": linkLimpo,
    "{{bloco_preco}}": blocoPreco,
    "{{bloco_cupom}}": blocoCupom,
    "{{marca}}": extras?.marca || "",
    "{{vitrine}}": extras?.vitrine || "",
  };

  // Processa linha por linha: se uma linha continha variaveis opcionais que ficaram vazias, remove a linha inteira para nao deixar lixo visual
  const linhas = template.split(/\r?\n/);
  const saida: string[] = [];
  for (const linha of linhas) {
    const varsNaLinha = linha.match(/\{\{[a-z_]+\}\}/g) || [];
    let substituida = linha;
    for (const [k, v] of Object.entries(mapa)) {
      substituida = substituida.replaceAll(k, v);
    }
    if (varsNaLinha.length > 0) {
      const algumaPreenchida = varsNaLinha.some((v) => Boolean(mapa[v]));
      if (!algumaPreenchida) continue;
    }
    saida.push(substituida.replace(/[ \t]+$/g, ""));
  }

  return saida.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

export async function parsearTextoOferta(
  textoBruto: string,
  marca: Marca
): Promise<OfertaParseada> {
  const { encontrada: urlEncontrada, expandida: urlExpandida } = await urlDaLojaNaMensagem(textoBruto);
  const meta = urlExpandida ? await extrairMetadadosUrl(urlExpandida) : { imagemUrl: "", tituloPagina: "" };
  const { preco, precoAntigo, descontoPct } = extrairPrecos(textoBruto);
  const cupom = extrairCupom(textoBruto);
  const tituloExtraido = extrairTitulo(textoBruto);
  const titulo = tituloExtraido === "Oferta sem titulo" && meta.tituloPagina ? meta.tituloPagina.slice(0, 140) : tituloExtraido;

  const conv = urlExpandida
    ? await finalizarLinkAfiliado(converterLinkAfiliado(urlExpandida, marca), urlExpandida)
    : { urlAfiliado: "", loja: "outra" as LojaDetectada, convertido: false };

  const hashDedup = extrairHashDedup(urlExpandida || titulo, titulo);

  const preview = formatarMensagemOferta(
    {
      titulo,
      loja: conv.loja,
      preco,
      preco_antigo: precoAntigo,
      desconto_pct: descontoPct,
      cupom,
      url_afiliado: conv.urlAfiliado || urlEncontrada,
    imagem_url: meta.imagemUrl,
    },
    marca.template_mensagem
  );

  return {
    titulo,
    loja: conv.loja,
    preco,
    preco_antigo: precoAntigo,
    desconto_pct: descontoPct,
    cupom,
    url_original: urlExpandida || urlEncontrada,
    url_afiliado: conv.urlAfiliado || urlEncontrada,
    imagem_url: meta.imagemUrl,
    convertido: conv.convertido,
    hash_dedup: hashDedup,
    preview_mensagem: preview,
  };
}

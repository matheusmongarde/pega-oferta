/**
 * Rastreamento: venda por canal, sem link no meio.
 * Cada destino (grupo do WhatsApp ou canal das redes) tem a sua identificacao na loja.
 * Na hora do envio o link sai com ela; as vendas da Shopee e da Awin voltam pelas APIs
 * e sao ligadas ao canal pelo sub-ID.
 */
import { getConfigOperacao, getDb, type Marca, type Oferta } from "./db";
import { consultaShopee, credenciaisShopee, gerarLinkCurtoShopee } from "./shopee-api";
import { encurtarSeLigado } from "./link-proprio";
import { gerarLinkCurtoMercadoLivre, preferirLinkCurtoMercadoLivre } from "./mercado-livre";
import { fetchSeguro } from "./rede-segura";
import { etiquetaDoLinkML, limparSubId, linkComRastreio, subIdDoDestino, tagAmazonValida, type RastreioCanal } from "./rastreio-link";

let pronto = false;
function db() {
  const d = getDb();
  if (!pronto) {
    d.exec(`
      CREATE TABLE IF NOT EXISTS rastreio_destinos (
        jid TEXT PRIMARY KEY,
        amazon_tag TEXT NOT NULL DEFAULT '',
        ml_word TEXT NOT NULL DEFAULT '',
        ml_tool TEXT NOT NULL DEFAULT '',
        subid TEXT NOT NULL DEFAULT '',
        atualizado_em TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS vendas (
        id TEXT PRIMARY KEY,
        loja TEXT NOT NULL,
        subid TEXT NOT NULL DEFAULT '',
        produto TEXT NOT NULL DEFAULT '',
        valor REAL NOT NULL DEFAULT 0,
        comissao REAL NOT NULL DEFAULT 0,
        status TEXT NOT NULL DEFAULT '',
        comprado_em TEXT NOT NULL,
        sincronizado_em TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_vendas_data ON vendas(comprado_em);
    `);
    pronto = true;
  }
  return d;
}

export interface RastreioDestino extends RastreioCanal {
  jid: string;
  /** Sub-ID veio sozinho do nome (a pessoa nao trocou). */
  subid_automatico: boolean;
}

export function rastreioDoDestino(jid: string, nome: string): RastreioDestino {
  const r = db().prepare("SELECT * FROM rastreio_destinos WHERE jid = ?").get(jid) as
    | { amazon_tag: string; ml_word: string; ml_tool: string; subid: string }
    | undefined;
  const auto = subIdDoDestino(jid, nome);
  return {
    jid,
    amazon_tag: r?.amazon_tag || "",
    ml_word: r?.ml_word || "",
    ml_tool: r?.ml_tool || "",
    subid: r?.subid || auto,
    subid_automatico: !r?.subid,
  };
}

/** Guarda a identificacao do canal. Devolve o erro em vez de salvar algo que a loja nao aceita. */
export function salvarRastreio(
  jid: string,
  dados: { amazon_tag?: string; ml_link?: string; limpar_ml?: boolean; subid?: string }
): string | null {
  const atual = db().prepare("SELECT * FROM rastreio_destinos WHERE jid = ?").get(jid) as
    | { amazon_tag: string; ml_word: string; ml_tool: string; subid: string }
    | undefined;
  const amazon = dados.amazon_tag !== undefined ? dados.amazon_tag.trim() : atual?.amazon_tag || "";
  if (amazon && !tagAmazonValida(amazon)) return "Tag da Amazon inválida. Ela termina em -20 (ex.: seunome-ig-20).";
  let ml = { word: atual?.ml_word || "", tool: atual?.ml_tool || "" };
  if (dados.limpar_ml) ml = { word: "", tool: "" };
  else if (dados.ml_link?.trim()) {
    const lido = etiquetaDoLinkML(dados.ml_link);
    if (!lido) return "Cole o link longo gerado no ML com a etiqueta do canal (com matt_word= e matt_tool=).";
    ml = lido;
  }
  const subid = dados.subid !== undefined ? limparSubId(dados.subid) : atual?.subid || "";
  db()
    .prepare(
      `INSERT INTO rastreio_destinos (jid, amazon_tag, ml_word, ml_tool, subid, atualizado_em) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(jid) DO UPDATE SET amazon_tag = excluded.amazon_tag, ml_word = excluded.ml_word, ml_tool = excluded.ml_tool,
         subid = excluded.subid, atualizado_em = excluded.atualizado_em`
    )
    .run(jid, amazon, ml.word, ml.tool, subid, new Date().toISOString());
  return null;
}

// ---------- Link de cada canal na hora do envio ----------

const longoShopee = new Map<string, string>();

/** O link curto da Shopee leva ao produto; abre uma vez para gerar outro com o sub-ID do canal. */
async function produtoShopee(link: string): Promise<string> {
  const salvo = longoShopee.get(link);
  if (salvo) return salvo;
  const res = await fetchSeguro(link, { signal: AbortSignal.timeout(8000), headers: { "User-Agent": "Mozilla/5.0" } });
  const u = new URL(res.url);
  if (!/(^|\.)shopee\.com\.br$/i.test(u.hostname)) throw new Error("Link da Shopee não abriu o produto.");
  for (const p of Array.from(u.searchParams.keys())) {
    if (/^(utm_|af_|sp_atk|xptdk|mmp_pid|uls_trackid|gads_)/i.test(p)) u.searchParams.delete(p);
  }
  const limpo = u.toString();
  if (longoShopee.size > 2000) longoShopee.clear();
  longoShopee.set(link, limpo);
  return limpo;
}

/**
 * Link da oferta para um destino. Qualquer falha devolve o link de sempre, que continua
 * creditando a sua conta (so perde a separacao por canal).
 */
export async function linkDoDestino(
  oferta: Pick<Oferta, "id" | "url_afiliado" | "loja">,
  jid: string,
  nome: string,
  rede = "",
  etiquetaObrigatoria = "",
  somenteCache = false
): Promise<string> {
  const url = oferta.url_afiliado;
  let daLoja = url;
  try {
    const r = rastreioDoDestino(jid, nome);
    if (etiquetaObrigatoria) {
      daLoja = (await gerarLinkCurtoMercadoLivre(url, r.ml_word || etiquetaObrigatoria, somenteCache)) || "";
      if (!daLoja) return "";
    } else if (/(^|\.)shopee\.com\.br$/i.test(new URL(url).hostname) && credenciaisShopee() && r.subid) {
      const produto = await produtoShopee(url);
      const novo = await gerarLinkCurtoShopee(produto, credenciaisShopee(), ["pegaoferta", r.subid]);
      daLoja = novo.ok ? novo.link : url;
    } else {
      daLoja = linkComRastreio(url, r);
    }
  } catch {
    if (etiquetaObrigatoria) return "";
    daLoja = url;
  }
  if (oferta.loja === "mercadolivre" && !etiquetaObrigatoria) daLoja = await preferirLinkCurtoMercadoLivre(daLoja, somenteCache);
  // Story do Instagram nao tem link clicavel: quem clica vem pelo link na bio
  if (rede === "instagram") return daLoja;
  return encurtarSeLigado(oferta.id, jid, daLoja);
}

// ---------- Vendas que voltam das lojas ----------

function gravarVenda(v: { id: string; loja: string; subid: string; produto: string; valor: number; comissao: number; status: string; comprado_em: string }) {
  db()
    .prepare(
      `INSERT INTO vendas (id, loja, subid, produto, valor, comissao, status, comprado_em, sincronizado_em) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET subid = excluded.subid, produto = excluded.produto, valor = excluded.valor,
         comissao = excluded.comissao, status = excluded.status, sincronizado_em = excluded.sincronizado_em`
    )
    .run(v.id, v.loja, v.subid, v.produto.slice(0, 200), v.valor, v.comissao, v.status, v.comprado_em, new Date().toISOString());
}

type ResultadoSync = { ok: boolean; vendas: number; erro?: string; pulado?: string };

/** Awin: transacoes dos ultimos 30 dias (limite da API: 31 dias por consulta). */
async function sincronizarAwin(): Promise<ResultadoSync> {
  const token = (getConfigOperacao().awin_api_token || process.env.AWIN_API_TOKEN || "").trim();
  const marca = db().prepare("SELECT awin_id FROM marcas WHERE length(awin_id) > 0 ORDER BY criado_em ASC LIMIT 1").get() as
    | Pick<Marca, "awin_id">
    | undefined;
  const publisher = (marca?.awin_id || "").replace(/\D/g, "");
  if (!token || !publisher) return { ok: false, vendas: 0, pulado: "Sem token ou ID de publisher da Awin." };
  const data = (d: Date) => d.toISOString().slice(0, 19);
  const fim = new Date();
  const ini = new Date(fim.getTime() - 30 * 86_400_000);
  try {
    const res = await fetch(
      `https://api.awin.com/publishers/${publisher}/transactions/?startDate=${data(ini)}&endDate=${data(fim)}&timezone=UTC`,
      { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(20_000) }
    );
    if (res.status === 401 || res.status === 403) return { ok: false, vendas: 0, erro: "A Awin recusou o token." };
    if (!res.ok) return { ok: false, vendas: 0, erro: `Awin respondeu ${res.status}.` };
    const lista = (await res.json()) as Array<{
      id: number;
      transactionDate: string;
      commissionStatus?: string;
      advertiserId?: number;
      commissionAmount?: { amount?: number };
      saleAmount?: { amount?: number };
      clickRefs?: { clickRef?: string };
    }>;
    for (const t of lista) {
      gravarVenda({
        id: `awin:${t.id}`,
        loja: "awin",
        subid: limparSubId(t.clickRefs?.clickRef || ""),
        produto: t.advertiserId ? `Anunciante ${t.advertiserId}` : "Awin",
        valor: Number(t.saleAmount?.amount) || 0,
        comissao: Number(t.commissionAmount?.amount) || 0,
        status: t.commissionStatus || "",
        comprado_em: new Date(t.transactionDate).toISOString(),
      });
    }
    return { ok: true, vendas: lista.length };
  } catch (e) {
    return { ok: false, vendas: 0, erro: e instanceof Error ? e.message : "Falha ao falar com a Awin." };
  }
}

type NoShopee = {
  conversionId?: string | number;
  purchaseTime?: number;
  totalCommission?: string | number;
  utmContent?: string;
  orders?: Array<{ orderId?: string; orderStatus?: string; items?: Array<{ itemName?: string; itemPrice?: string | number; qty?: number }> }>;
};

/** Shopee: relatorio de conversoes dos ultimos 30 dias pela Open API. O sub-ID volta no utmContent. */
async function sincronizarShopee(subidsConhecidos: Set<string>): Promise<ResultadoSync> {
  if (!credenciaisShopee()) return { ok: false, vendas: 0, pulado: "Sem AppID e Secret da Shopee." };
  const fim = Math.floor(Date.now() / 1000);
  const ini = fim - 30 * 86_400;
  let scroll = "";
  let total = 0;
  for (let pagina = 0; pagina < 20; pagina++) {
    const r = await consultaShopee<{ conversionReport: { nodes: NoShopee[]; pageInfo: { hasNextPage: boolean; scrollId?: string } } }>(
      `{conversionReport(purchaseTimeStart:${ini},purchaseTimeEnd:${fim},limit:500${scroll ? `,scrollId:${JSON.stringify(scroll)}` : ""}){nodes{conversionId purchaseTime totalCommission utmContent orders{orderId orderStatus items{itemName itemPrice qty}}} pageInfo{hasNextPage scrollId}}}`
    );
    if (!r.ok) return { ok: false, vendas: total, erro: `Relatório da Shopee: ${r.erro}` };
    const { nodes, pageInfo } = r.data.conversionReport;
    for (const n of nodes) {
      // utmContent traz os sub-IDs juntos (ex.: "pegaoferta-igappkorely---"): fica o que for de um canal
      const partes = String(n.utmContent || "").split(/[-,|]/).map(limparSubId).filter(Boolean);
      const subid = partes.find((p) => subidsConhecidos.has(p)) || partes.find((p) => p !== "pegaoferta") || "";
      const itens = (n.orders || []).flatMap((o) => o.items || []);
      gravarVenda({
        id: `shopee:${n.conversionId}`,
        loja: "shopee",
        subid,
        produto: itens[0]?.itemName || "Pedido Shopee",
        valor: itens.reduce((t, i) => t + (Number(i.itemPrice) || 0) * (Number(i.qty) || 1), 0),
        comissao: Number(n.totalCommission) || 0,
        status: n.orders?.[0]?.orderStatus || "",
        comprado_em: new Date((Number(n.purchaseTime) || fim) * 1000).toISOString(),
      });
      total++;
    }
    if (!pageInfo?.hasNextPage || !pageInfo.scrollId) break;
    scroll = pageInfo.scrollId;
  }
  return { ok: true, vendas: total };
}

export async function sincronizarVendas(subidsConhecidos: Set<string>) {
  const [awin, shopee] = await Promise.all([sincronizarAwin(), sincronizarShopee(subidsConhecidos)]);
  db()
    .prepare("INSERT INTO configuracoes (chave, valor) VALUES ('rastreio_ultima_sync', ?) ON CONFLICT(chave) DO UPDATE SET valor = excluded.valor")
    .run(new Date().toISOString());
  return { awin, shopee };
}

export function ultimaSincronizacao(): string {
  return (db().prepare("SELECT valor FROM configuracoes WHERE chave = 'rastreio_ultima_sync'").get() as { valor: string } | undefined)?.valor || "";
}

export function vendasDesde(desde: string) {
  return db()
    .prepare("SELECT * FROM vendas WHERE comprado_em >= ? ORDER BY comprado_em DESC")
    .all(desde) as Array<{ id: string; loja: string; subid: string; produto: string; valor: number; comissao: number; status: string; comprado_em: string }>;
}

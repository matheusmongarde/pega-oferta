import { chegouNaLoja, converterLinkAfiliado, desencurtarUrl, linkComTagDoUsuario, linkDeLojaOficial } from "./afiliado";
import { credenciaisShopee } from "./shopee-api";
import type { Marca } from "./db";
import { getDbGrupos, MOTIVO_SEM_TAG, triarTodos } from "./grupos";
import { urlDaLojaNaMensagem } from "./parser";
import { finalizarLinkAfiliado } from "./finalizar-link-afiliado";

const MOTIVO_SEM_LINK = "Sem link oficial de loja";
const jaTentadas = new Set<string>();
/** Tentativa vale por oferta + tags salvas: trocou/salvou a tag, tenta de novo. */
function chave(ofertaId: string, marcaId: string): string {
  const m = getDbGrupos()
    .prepare("SELECT amazon_tag, mercadolivre_tag, shopee_id, aliexpress_id FROM marcas WHERE id = ?")
    .get(marcaId) as Record<string, string> | undefined;
  return `${ofertaId}|${m ? Object.values(m).join("|") : ""}`;
}

const AGREGADOR = /^https?:\/\/([a-z0-9-]+\.)*(promobit|pechinchou)\.com\.br\//i;
let rodando = false;

/**
 * Ofertas que cairam em "Sem link oficial de loja" (encurtador novo, vitrine do ML, link de outro
 * afiliado que nao abriu na hora): abre o link de novo, chega na loja, poe a SUA tag e devolve a
 * oferta pra esteira. Cada oferta e tentada uma vez por execucao do sistema. So ofertas dos
 * ultimos 3 dias, ate 15 por rodada.
 */
export async function religarLinksSemLoja(): Promise<{ religadas: number; tentadas: number }> {
  if (rodando) return { religadas: 0, tentadas: 0 };
  rodando = true;
  try {
    const db = getDbGrupos();
    const desde = new Date(Date.now() - 3 * 86_400_000).toISOString();
    const candidatas = (
      db
        .prepare(
          `SELECT DISTINCT o.id, o.marca_id, o.url_original, o.url_afiliado, COALESCE(o.texto_original, '') AS texto
           FROM ofertas o JOIN grupo_esteira x ON x.oferta_id = o.id
           WHERE x.motivo IN (?, ?) AND x.manual = 0 AND o.exemplo = 0 AND o.status != 'descartada' AND o.criado_em >= ?
           ORDER BY o.criado_em DESC LIMIT 60`
        )
        .all(MOTIVO_SEM_LINK, MOTIVO_SEM_TAG, desde) as Array<{
        id: string;
        marca_id: string;
        url_original: string;
        url_afiliado: string;
        texto: string;
      }>
    )
      .filter((c) => !jaTentadas.has(chave(c.id, c.marca_id)))
      .slice(0, 15);

    const marcaPorId = db.prepare("SELECT * FROM marcas WHERE id = ?");
    const primeiraMarca = db.prepare("SELECT * FROM marcas ORDER BY criado_em ASC LIMIT 1");
    const atualizar = db.prepare("UPDATE ofertas SET url_original = ?, url_afiliado = ?, loja = ? WHERE id = ?");
    const soltar = db.prepare("DELETE FROM grupo_esteira WHERE oferta_id = ? AND motivo IN (?, ?) AND manual = 0");

    let religadas = 0;
    for (const c of candidatas) {
      jaTentadas.add(chave(c.id, c.marca_id));
      if (religadas || jaTentadas.size > 1) await new Promise((r) => setTimeout(r, 800));
      const marca = (marcaPorId.get(c.marca_id) || primeiraMarca.get()) as Marca | undefined;
      if (!marca) continue;

      let loja = "";
      for (const origem of [c.url_original, c.url_afiliado]) {
        if (!origem || !/^https?:\/\//i.test(origem)) continue;
        // Agregador (Promobit/Pechinchou) bloqueia quem abre muitas paginas: a coleta dele cuida disso
        if (AGREGADOR.test(origem)) continue;
        const exp = await desencurtarUrl(origem);
        if (chegouNaLoja(exp)) {
          loja = exp;
          break;
        }
      }
      // Ultima chance: os links do texto original da mensagem (pode ter mais de um)
      if (!loja && c.texto && !AGREGADOR.test(c.url_original)) {
        const r = await urlDaLojaNaMensagem(c.texto);
        if (chegouNaLoja(r.expandida)) loja = r.expandida;
      }
      if (!loja) continue;

      const conv = await finalizarLinkAfiliado(converterLinkAfiliado(loja, marca), loja);
      if (!linkDeLojaOficial(conv.urlAfiliado)) continue;
      // So devolve pra fila se agora o link sai com a tag dele (senao travaria de novo no envio)
      if (!linkComTagDoUsuario(conv.urlAfiliado, marca, { shopeeApiAtiva: Boolean(credenciaisShopee()), urlOriginal: loja })) continue;
      atualizar.run(loja, conv.urlAfiliado, conv.loja, c.id);
      soltar.run(c.id, MOTIVO_SEM_LINK, MOTIVO_SEM_TAG);
      religadas++;
    }
    if (religadas) {
      triarTodos();
      console.log(`[links] ${religadas} oferta(s) que tinham caido por link ou tag voltaram pra esteira`);
    }
    return { religadas, tentadas: candidatas.length };
  } finally {
    rodando = false;
  }
}

import { lerTagMercadoLivre, type LojaDetectada } from "./afiliado";
import { gerarLinkCurtoMercadoLivre } from "./mercado-livre";
import { finalizarLinkShopee } from "./shopee-api";

export async function finalizarLinkAfiliado<
  T extends { urlAfiliado: string; loja: LojaDetectada; convertido: boolean; etiquetaMercadoLivre?: string },
>(conv: T, urlProduto: string): Promise<T> {
  if (conv.loja !== "mercadolivre") return finalizarLinkShopee(conv, urlProduto);
  const word = conv.etiquetaMercadoLivre || (conv.convertido ? lerTagMercadoLivre(conv.urlAfiliado).word : "");
  if (!word) return conv;
  const curto = await gerarLinkCurtoMercadoLivre(urlProduto, word);
  return curto ? { ...conv, urlAfiliado: curto, convertido: true } : conv;
}

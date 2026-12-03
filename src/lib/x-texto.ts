import type { Oferta } from "./db";

export const DESTINO_X = "x:perfil";

const moeda = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const LOJAS: Record<string, string> = { mercadolivre: "Mercado Livre", amazon: "Amazon", shopee: "Shopee", aliexpress: "AliExpress" };

function tamanhoX(texto: string) {
  const semUrls = texto.replace(/https?:\/\/[^\s]+/g, "x".repeat(23));
  return [...semUrls].reduce((total, letra) => total + (letra.codePointAt(0)! > 0x10ff ? 2 : 1), 0);
}

export function textoOfertaX(oferta: Pick<Oferta, "titulo" | "url_afiliado" | "preco" | "preco_antigo" | "cupom" | "loja">, canal = "") {
  const titulo = oferta.titulo.replace(/\s+/g, " ").trim();
  const link = oferta.url_afiliado.trim();
  if (!titulo || !/^https:\/\/\S+$/.test(link) || !Number.isFinite(oferta.preco) || oferta.preco <= 0) {
    throw new Error("A oferta precisa de título, preço e link HTTPS para publicar no X.");
  }
  const preco = moeda.format(oferta.preco);
  const linhaPreco = oferta.preco_antigo && oferta.preco_antigo > oferta.preco
    ? `De ${moeda.format(oferta.preco_antigo)} por ${preco}` : `Por ${preco}`;
  const cupom = oferta.cupom.replace(/\s+/g, " ").trim();
  const sufixo = [linhaPreco, cupom ? `🎟 Cupom: ${cupom}` : "", `${LOJAS[oferta.loja] || "Oferta"}: ${link}`, canal ? `Canal: ${canal}` : ""]
    .filter(Boolean).join("\n");
  let curto = titulo;
  while (curto && tamanhoX(`${curto}\n\n${sufixo}`) > 250) curto = [...curto].slice(0, -1).join("").trimEnd();
  if (!curto) throw new Error("O texto fixo da oferta é longo demais para o X.");
  return `${curto}\n\n${sufixo}`;
}
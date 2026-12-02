import "server-only";

import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";
import { getConfigOperacao } from "./db";
import { getDbV4 } from "./db-v4";
import { getDiretorioDados } from "./diretorio-dados";
import { fetchProductImage } from "./gerador-imagem-afiliados/http-image";
import { CardRenderer, type CamposCardOferta } from "./gerador-imagem-afiliados/render";

const MAX_PNG_BYTES = 8 * 1024 * 1024;
const LIMITE_POR_CICLO = 1;
const VERSAO_LAYOUT = "2";

type OfertaParaCriativo = {
  id: string;
  titulo: string;
  loja: string;
  preco: number;
  preco_antigo: number | null;
  desconto_pct: number | null;
  cupom: string;
  imagem_url: string;
  criativo_status: string | null;
  criativo_assinatura: string | null;
  criativo_tentar_apos: string | null;
};

function assinaturaOferta(oferta: OfertaParaCriativo, arroba: string) {
  return crypto
    .createHash("sha256")
    .update(JSON.stringify({
      layout: VERSAO_LAYOUT,
      titulo: oferta.titulo,
      loja: oferta.loja,
      preco: oferta.preco,
      preco_antigo: oferta.preco_antigo,
      desconto_pct: oferta.desconto_pct,
      cupom: oferta.cupom,
      imagem_url: oferta.imagem_url,
      arroba,
    }))
    .digest("hex");
}

let renderer: CardRenderer | null = null;
let rendererHtml: string | null = null;

async function getRenderer() {
  if (renderer && rendererHtml) return { renderer, html: rendererHtml };
  const templatePath = path.join(process.cwd(), "src", "lib", "gerador-imagem-afiliados", "index.html");
  const template = await fs.readFile(templatePath, "utf8");
  const html = template.replace(/<script src="https:\/\/cdnjs\.cloudflare\.com\/ajax\/libs\/html2canvas\/[^\"]+"><\/script>/, "");
  const novoRenderer = new CardRenderer();
  await novoRenderer.init();
  rendererHtml = html;
  renderer = novoRenderer;
  return { renderer: novoRenderer, html };
}

async function gerarPng(oferta: OfertaParaCriativo) {
  const preco = Number(oferta.preco);
  if (!(preco > 0)) throw new Error("A oferta precisa ter preço atual maior que zero para gerar o card.");
  const precoAntigo = Number(oferta.preco_antigo);
  const precoDe = precoAntigo > preco ? precoAntigo : preco;
  const productPng = oferta.imagem_url
    ? await fetchProductImage(oferta.imagem_url)
    : await sharp(await fs.readFile(path.join(process.cwd(), "public", "produto-sem-imagem.svg"))).png().toBuffer();
  const { renderer: localRenderer, html } = await getRenderer();
  const desconto = oferta.desconto_pct
    ? `-${oferta.desconto_pct}%`
    : precoDe > preco
      ? `-${Math.round((1 - preco / precoDe) * 100)}%`
      : "";
  const campos: CamposCardOferta = {
    nome_produto: oferta.titulo.trim() || "Oferta do dia",
    imagem_tamanho: 100,
    imagem_horizontal: 0,
    imagem_vertical: 0,
    preco_antigo: precoDe.toFixed(2).replace(".", ","),
    preco_atual: preco.toFixed(2).replace(".", ","),
    linha_pequena: "",
    desconto,
    parcelas: "",
    cupom: oferta.cupom.slice(0, 32),
    texto_botao: "PEGAR OFERTA",
    cor_tema: "#ff7a00",
  };
  const buffer = await localRenderer.render(campos, productPng, html);
  if (buffer.length > MAX_PNG_BYTES) throw new Error("O PNG gerado excede o limite de 8 MB.");
  if (buffer.length < 8 || !buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) {
    throw new Error("O gerador não devolveu um arquivo PNG válido.");
  }
  return buffer;
}

function nomeArquivo(ofertaId: string) {
  return `${crypto.createHash("sha256").update(ofertaId).digest("hex")}.png`;
}

let processando = false;

export async function processarFilaDeCriativos() {
  if (processando) return;
  processando = true;
  try {
    const db = getDbV4();
    const arroba = getConfigOperacao().arroba_marca || "@pegaoferta";
    const agora = new Date().toISOString();
    const marcaSalva = db.prepare("SELECT valor FROM configuracoes WHERE chave = 'criativos_arroba'").get() as { valor: string } | undefined;
    const layoutSalvo = db.prepare("SELECT valor FROM configuracoes WHERE chave = 'criativos_layout'").get() as { valor: string } | undefined;
    if (marcaSalva?.valor !== arroba || layoutSalvo?.valor !== VERSAO_LAYOUT) {
      db.prepare(`UPDATE oferta_criativos SET status = 'pendente', assinatura = '', tentativas = 0,
        tentar_apos = NULL, erro = '', atualizado_em = ?`).run(agora);
      db.prepare(`INSERT INTO configuracoes (chave, valor) VALUES ('criativos_arroba', ?)
        ON CONFLICT(chave) DO UPDATE SET valor = excluded.valor`).run(arroba);
      db.prepare(`INSERT INTO configuracoes (chave, valor) VALUES ('criativos_layout', ?)
        ON CONFLICT(chave) DO UPDATE SET valor = excluded.valor`).run(VERSAO_LAYOUT);
    }
    const arquivosOrfaos = db.prepare(`SELECT c.oferta_id, c.arquivo FROM oferta_criativos c
      LEFT JOIN ofertas o ON o.id = c.oferta_id WHERE o.id IS NULL`).all() as Array<{ oferta_id: string; arquivo: string }>;
    for (const orfao of arquivosOrfaos) {
      if (/^[a-f0-9]{64}\.png$/.test(orfao.arquivo)) {
        await fs.rm(path.join(getDiretorioDados(), "criativos", orfao.arquivo), { force: true }).catch(() => {});
      }
      db.prepare("DELETE FROM oferta_criativos WHERE oferta_id = ?").run(orfao.oferta_id);
    }
    db.prepare(`UPDATE oferta_criativos SET status = 'pendente', atualizado_em = ?
      WHERE status = 'gerando' AND atualizado_em < ?`).run(agora, new Date(Date.now() - 10 * 60_000).toISOString());

    const ofertasAlteradas = db.prepare(`
      SELECT o.id, o.titulo, o.loja, o.preco, o.preco_antigo, o.desconto_pct, o.cupom, o.imagem_url,
        c.status AS criativo_status, c.assinatura AS criativo_assinatura, c.tentar_apos AS criativo_tentar_apos
      FROM ofertas o
      LEFT JOIN oferta_criativos c ON c.oferta_id = o.id
      WHERE o.exemplo = 0 AND (c.oferta_id IS NULL OR c.assinatura = '')
      ORDER BY o.criado_em DESC
    `).all() as unknown as OfertaParaCriativo[];

    const atualizarAssinatura = db.prepare(`
      INSERT INTO oferta_criativos (oferta_id, status, assinatura, atualizado_em)
      VALUES (?, 'pendente', ?, ?)
      ON CONFLICT(oferta_id) DO UPDATE SET status = 'pendente', assinatura = excluded.assinatura,
        tentativas = 0, tentar_apos = NULL, erro = '', atualizado_em = excluded.atualizado_em
    `);
    for (const oferta of ofertasAlteradas) {
      const assinatura = assinaturaOferta(oferta, arroba);
      if (oferta.criativo_status === null || oferta.criativo_assinatura !== assinatura) {
        atualizarAssinatura.run(oferta.id, assinatura, agora);
      }
    }

    const pendentes = db.prepare(`
      SELECT o.id, o.titulo, o.loja, o.preco, o.preco_antigo, o.desconto_pct, o.cupom, o.imagem_url,
        c.status AS criativo_status, c.assinatura AS criativo_assinatura, c.tentar_apos AS criativo_tentar_apos
      FROM oferta_criativos c JOIN ofertas o ON o.id = c.oferta_id
      WHERE o.exemplo = 0
        AND (c.status = 'pendente' OR (c.status = 'erro' AND c.tentativas > 0 AND c.tentar_apos <= ?))
      ORDER BY o.criado_em DESC LIMIT ?
    `).all(agora, LIMITE_POR_CICLO) as unknown as OfertaParaCriativo[];

    const marcarGerando = db.prepare("UPDATE oferta_criativos SET status = 'gerando', erro = '', atualizado_em = ? WHERE oferta_id = ?");
    const sucesso = db.prepare(`UPDATE oferta_criativos SET status = 'pronto', arquivo = ?, tentativas = 0,
      tentar_apos = NULL, erro = '', atualizado_em = ? WHERE oferta_id = ?`);
    const falha = db.prepare(`UPDATE oferta_criativos SET status = 'erro', tentativas = ?, tentar_apos = ?, erro = ?, atualizado_em = ?
      WHERE oferta_id = ?`);

    for (const oferta of pendentes) {
      marcarGerando.run(new Date().toISOString(), oferta.id);
      try {
        const png = await gerarPng(oferta);
        const diretorio = path.join(getDiretorioDados(), "criativos");
        await fs.mkdir(diretorio, { recursive: true });
        const arquivo = nomeArquivo(oferta.id);
        const destino = path.join(diretorio, arquivo);
        const temporario = `${destino}.${crypto.randomUUID()}.tmp`;
        await fs.writeFile(temporario, png, { flag: "wx" });
        await fs.rename(temporario, destino);
        sucesso.run(arquivo, new Date().toISOString(), oferta.id);
      } catch (erro) {
        const tentativas = Number((db.prepare("SELECT tentativas FROM oferta_criativos WHERE oferta_id = ?").get(oferta.id) as { tentativas?: number } | undefined)?.tentativas || 0) + 1;
        const esperaMinutos = Math.min(360, 5 * 2 ** Math.min(tentativas - 1, 6));
        const mensagem = erro instanceof Error ? erro.message.slice(0, 500) : "Erro desconhecido ao gerar o card.";
        falha.run(tentativas, new Date(Date.now() + esperaMinutos * 60_000).toISOString(), mensagem, new Date().toISOString(), oferta.id);
        console.error(`[criativos] Falha ao gerar oferta ${oferta.id}: ${mensagem}`);
      }
    }
  } catch (erro) {
    console.error("[criativos] Falha ao processar fila:", erro);
  } finally {
    processando = false;
  }
}

export function enfileirarCriativo(ofertaId: string) {
  const db = getDbV4();
  const row = db.prepare("SELECT id FROM ofertas WHERE id = ?").get(ofertaId);
  if (!row) return false;
  db.prepare(`INSERT INTO oferta_criativos (oferta_id, status, atualizado_em) VALUES (?, 'pendente', ?)
    ON CONFLICT(oferta_id) DO UPDATE SET status = 'pendente', tentativas = 0, tentar_apos = NULL, erro = '', atualizado_em = excluded.atualizado_em`).run(ofertaId, new Date().toISOString());
  return true;
}

export function dadosCriativo(ofertaId: string) {
  const row = getDbV4().prepare("SELECT status, arquivo, erro, atualizado_em FROM oferta_criativos WHERE oferta_id = ?").get(ofertaId) as
    { status: string; arquivo: string; erro: string; atualizado_em: string } | undefined;
  return row || { status: "pendente", arquivo: "", erro: "", atualizado_em: "" };
}

export function anexarCriativo<T extends Record<string, unknown>>(oferta: T, req: Request) {
  const estado = dadosCriativo(String(oferta.id || ""));
  let imagemUrl = "";
  if (estado.arquivo) {
    let origem = new URL(req.url).origin;
    try {
      const forwardedHost = req.headers.get("x-forwarded-host");
      const forwardedProto = req.headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
      if (forwardedHost && forwardedProto === "https") origem = `https://${forwardedHost.split(",")[0].trim()}`;
    } catch {
      // Uma configuração incompleta não deve impedir as respostas de ofertas.
    }
    imagemUrl = new URL(`/media/ofertas/${encodeURIComponent(String(oferta.id))}.png?v=${encodeURIComponent(estado.atualizado_em)}`, origem).toString();
  }
  return {
    ...oferta,
    criativo: {
      status: estado.status,
      imagem_url: imagemUrl,
      atualizado_em: estado.atualizado_em,
      erro: estado.status === "erro" ? estado.erro : "",
    },
  };
}

export async function lerArquivoCriativo(ofertaId: string) {
  const db = getDbV4();
  if (!db.prepare("SELECT 1 FROM ofertas WHERE id = ?").get(ofertaId)) return null;
  const row = dadosCriativo(ofertaId);
  if (!row.arquivo || !/^[a-f0-9]{64}\.png$/.test(row.arquivo)) return null;
  try {
    return await fs.readFile(path.join(getDiretorioDados(), "criativos", row.arquivo));
  } catch {
    return null;
  }
}

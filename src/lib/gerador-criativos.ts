import "server-only";

import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { getConfigOperacao } from "./db";
import { getDbV4 } from "./db-v4";

const MAX_PNG_BYTES = 8 * 1024 * 1024;
const LIMITE_POR_CICLO = 2;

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

function urlBasePublica() {
  const base = process.env.PEGA_URL_PUBLICA || process.env.NEXT_PUBLIC_APP_URL || "";
  if (!base) throw new Error("Configure PEGA_URL_PUBLICA com o endereço HTTPS público do Pega Oferta.");
  const url = new URL(base);
  if (url.protocol !== "https:") throw new Error("PEGA_URL_PUBLICA precisa usar HTTPS para o gerador buscar imagens sem foto.");
  return url.origin;
}

function dadosMcp(resultado: Record<string, unknown>) {
  if (resultado.isError) {
    const conteudo = Array.isArray(resultado.content) ? resultado.content : [];
    const mensagem = conteudo.find((parte) => typeof parte === "object" && parte !== null && "text" in parte) as { text?: string } | undefined;
    throw new Error(mensagem?.text || "O gerador recusou a oferta.");
  }
  if (resultado.structuredContent && typeof resultado.structuredContent === "object") {
    return resultado.structuredContent as { imagem_url?: string };
  }
  const conteudo = Array.isArray(resultado.content) ? resultado.content : [];
  for (const parte of conteudo) {
    if (typeof parte !== "object" || parte === null || !("text" in parte)) continue;
    try {
      const parsed = JSON.parse(String((parte as { text: unknown }).text));
      if (parsed && typeof parsed === "object") return parsed as { imagem_url?: string };
    } catch {
      // O texto pode ser uma mensagem informativa em vez do JSON de sucesso.
    }
  }
  throw new Error("O gerador não devolveu a URL do card PNG.");
}

async function gerarPng(oferta: OfertaParaCriativo, arroba: string) {
  const endpoint = process.env.GERADOR_IMAGEM_MCP_URL || "https://gerador.isaaccelso.com.br/mcp";
  const apiKey = process.env.GERADOR_IMAGEM_API_KEY;
  if (!apiKey) throw new Error("Configure GERADOR_IMAGEM_API_KEY para ativar a geração automática de cards.");

  const endpointUrl = new URL(endpoint);
  if (endpointUrl.protocol !== "https:") throw new Error("GERADOR_IMAGEM_MCP_URL precisa usar HTTPS.");

  const imagem = oferta.imagem_url || new URL("/produto-sem-imagem.svg", urlBasePublica()).toString();
  const preco = Number(oferta.preco);
  if (!(preco > 0)) throw new Error("A oferta precisa ter preço atual maior que zero para gerar o card.");
  const precoAntigo = Number(oferta.preco_antigo);
  const precoDe = precoAntigo > preco ? precoAntigo : preco;

  const resposta = await fetch(endpointUrl, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: crypto.randomUUID(),
      method: "tools/call",
      params: {
        name: "gerar_card_oferta",
        arguments: {
          nome_produto: oferta.titulo.trim().slice(0, 90) || "Oferta do dia",
          imagem_url: imagem,
          preco_antigo: precoDe.toFixed(2).replace(".", ","),
          preco_atual: preco.toFixed(2).replace(".", ","),
          linha_pequena: `${oferta.loja.toUpperCase()} · ${arroba}`.slice(0, 40),
          desconto: oferta.desconto_pct
            ? `-${oferta.desconto_pct}%`
            : precoDe > preco
              ? `-${Math.round((1 - preco / precoDe) * 100)}%`
              : "",
          cupom: oferta.cupom.slice(0, 32),
          texto_botao: "PEGAR OFERTA",
          calcular_desconto_automatico: false,
        },
      },
    }),
    signal: AbortSignal.timeout(60_000),
  });
  if (!resposta.ok) throw new Error(`O gerador respondeu com HTTP ${resposta.status}.`);
  const rpc = (await resposta.json()) as Record<string, unknown>;
  if (rpc.error && typeof rpc.error === "object") {
    const message = (rpc.error as { message?: string }).message;
    throw new Error(message || "Falha na chamada MCP do gerador.");
  }
  const resultado = dadosMcp((rpc.result && typeof rpc.result === "object" ? rpc.result : {}) as Record<string, unknown>);
  if (!resultado.imagem_url) throw new Error("O gerador não devolveu imagem_url.");

  const imagemUrl = new URL(resultado.imagem_url);
  if (imagemUrl.origin !== endpointUrl.origin || !/^\/imagens\/[0-9a-f-]{36}\.png$/i.test(imagemUrl.pathname)) {
    throw new Error("O gerador devolveu um endereço de imagem inesperado.");
  }
  const pngResponse = await fetch(imagemUrl, { signal: AbortSignal.timeout(20_000) });
  if (!pngResponse.ok) throw new Error(`Não foi possível baixar o PNG gerado (HTTP ${pngResponse.status}).`);
  const buffer = Buffer.from(await pngResponse.arrayBuffer());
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
    if (marcaSalva?.valor !== arroba) {
      db.prepare(`UPDATE oferta_criativos SET status = 'pendente', assinatura = '', tentativas = 0,
        tentar_apos = NULL, erro = '', atualizado_em = ?`).run(agora);
      db.prepare(`INSERT INTO configuracoes (chave, valor) VALUES ('criativos_arroba', ?)
        ON CONFLICT(chave) DO UPDATE SET valor = excluded.valor`).run(arroba);
    }
    const arquivosOrfaos = db.prepare(`SELECT c.oferta_id, c.arquivo FROM oferta_criativos c
      LEFT JOIN ofertas o ON o.id = c.oferta_id WHERE o.id IS NULL`).all() as Array<{ oferta_id: string; arquivo: string }>;
    for (const orfao of arquivosOrfaos) {
      if (/^[a-f0-9]{64}\.png$/.test(orfao.arquivo)) {
        await fs.rm(path.join(process.cwd(), "dados", "criativos", orfao.arquivo), { force: true }).catch(() => {});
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

    // A configuração pode ser concluída depois do cadastro; pendências sem chave ficam visíveis no painel.
    if (!process.env.GERADOR_IMAGEM_API_KEY) {
      db.prepare(`UPDATE oferta_criativos SET status = 'erro', erro = ?, atualizado_em = ?
        WHERE status = 'pendente'`).run("Configure GERADOR_IMAGEM_API_KEY para gerar o card.", new Date().toISOString());
      return;
    }
    db.prepare(`UPDATE oferta_criativos SET status = 'pendente', erro = '', atualizado_em = ?
      WHERE status = 'erro' AND tentativas = 0 AND erro LIKE 'Configure GERADOR_IMAGEM_API_KEY%'`).run(new Date().toISOString());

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
        const png = await gerarPng(oferta, arroba);
        const diretorio = path.join(process.cwd(), "dados", "criativos");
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
      const base = process.env.PEGA_URL_PUBLICA;
      const forwardedHost = req.headers.get("x-forwarded-host");
      const forwardedProto = req.headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
      if (base) {
        const urlBase = new URL(base);
        if (urlBase.protocol === "https:") origem = urlBase.origin;
      }
      else if (forwardedHost && forwardedProto === "https") origem = `https://${forwardedHost.split(",")[0].trim()}`;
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
    return await fs.readFile(path.join(process.cwd(), "dados", "criativos", row.arquivo));
  } catch {
    return null;
  }
}

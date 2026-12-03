import { NextResponse } from "next/server";
import { gerarId, type Marca } from "@/lib/db";
import { getDbV4 } from "@/lib/db-v4";
import { parsearTextoOferta } from "@/lib/parser";
import { jaExisteRecente } from "@/lib/coletor";
import { dispararOferta } from "@/lib/disparador";
import { registrarCupomAutomatico } from "@/lib/scraper-og";
import { registrarPrecoHistorico } from "@/lib/db-v3";
import { autenticarApiV1 } from "@/lib/api-tokens";
import { classificarOfertasPendentes } from "@/lib/grupos";
import { classificarNichos } from "@/lib/nichos";
import { anexarCriativo } from "@/lib/gerador-criativos";

export const dynamic = "force-dynamic";

function normalizarOferta(oferta: Record<string, unknown>) {
  return {
    ...oferta,
    nichos: String(oferta.nichos || "")
      .split(",")
      .map((nicho) => nicho.trim())
      .filter(Boolean),
  };
}

function buscaParcial(valor: string) {
  return `%${valor.toLowerCase().replace(/[!%_]/g, "!$&")}%`;
}

export async function GET(req: Request) {
  if (!autenticarApiV1(req).ok) {
    return NextResponse.json({ erro: "Token de API invalido ou ausente. Envie Authorization: Bearer po_live_..." }, { status: 401 });
  }

  const db = getDbV4();
  const { searchParams } = new URL(req.url);
  const pagina = Number(searchParams.get("pagina") || 1);
  const limite = Number(searchParams.get("limite") || 50);

  if (!Number.isInteger(pagina) || pagina < 1) {
    return NextResponse.json({ erro: "O parametro pagina deve ser um inteiro maior que zero." }, { status: 400 });
  }
  if (!Number.isInteger(limite) || limite < 1 || limite > 100) {
    return NextResponse.json({ erro: "O parametro limite deve ser um inteiro entre 1 e 100." }, { status: 400 });
  }

  const where: string[] = [];
  const params: string[] = [];
  const adicionarBusca = (coluna: string, valor: string) => {
    where.push(`LOWER(COALESCE(${coluna}, '')) LIKE ? ESCAPE '!'`);
    params.push(buscaParcial(valor));
  };

  const id = searchParams.get("id")?.trim();
  const titulo = searchParams.get("titulo")?.trim();
  const loja = searchParams.get("loja")?.trim();
  const nicho = searchParams.get("nicho")?.trim();
  const status = searchParams.get("status")?.trim();
  const q = searchParams.get("q")?.trim();

  if (status && !["nova", "aprovada", "enviada", "descartada"].includes(status)) {
    return NextResponse.json({ erro: "Status invalido. Use nova, aprovada, enviada ou descartada." }, { status: 400 });
  }

  classificarOfertasPendentes();

  if (id) {
    where.push("id = ?");
    params.push(id);
  }
  if (titulo) adicionarBusca("titulo", titulo);
  if (loja) adicionarBusca("loja", loja);
  if (nicho) adicionarBusca("nichos", nicho);
  if (status) {
    where.push("status = ?");
    params.push(status);
  }
  if (q) {
    const termo = buscaParcial(q);
    where.push("(LOWER(COALESCE(titulo, '')) LIKE ? ESCAPE '!' OR LOWER(id) LIKE ? ESCAPE '!' OR LOWER(COALESCE(loja, '')) LIKE ? ESCAPE '!' OR LOWER(COALESCE(nichos, '')) LIKE ? ESCAPE '!')");
    params.push(termo, termo, termo, termo);
  }

  const filtroSql = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const total = Number(
    (db.prepare(`SELECT COUNT(*) AS total FROM ofertas ${filtroSql}`).get(...params) as { total: number }).total
  );
  const ofertas = db
    .prepare(`SELECT * FROM ofertas ${filtroSql} ORDER BY criado_em DESC LIMIT ? OFFSET ?`)
    .all(...params, limite, (pagina - 1) * limite)
    .map((oferta) => anexarCriativo(normalizarOferta(oferta as Record<string, unknown>), req));
  const totalPaginas = Math.ceil(total / limite);

  return NextResponse.json({
    ofertas,
    paginacao: {
      pagina,
      limite,
      total,
      total_paginas: totalPaginas,
      tem_anterior: pagina > 1 && total > 0,
      tem_proxima: pagina < totalPaginas,
    },
  });
}

export async function POST(req: Request) {
  const auth = autenticarApiV1(req);
  if (!auth.ok) {
    return NextResponse.json({ erro: "Token de API invalido ou ausente. Envie Authorization: Bearer po_live_..." }, { status: 401 });
  }
  const db = getDbV4();
  const body = (await req.json()) as {
    texto?: string;
    marca_id?: string;
    disparar?: boolean;
    origem_label?: string;
    imagem_url?: string;
    criado_em?: string;
  };

  if (!body.texto?.trim()) {
    return NextResponse.json({ erro: "Campo texto obrigatorio." }, { status: 400 });
  }

  const marca = (
    body.marca_id
      ? db.prepare("SELECT * FROM marcas WHERE id = ?").get(body.marca_id)
      : db.prepare("SELECT * FROM marcas ORDER BY criado_em ASC LIMIT 1").get()
  ) as Marca | undefined;

  if (!marca) {
    return NextResponse.json({ erro: "Marca nao encontrada." }, { status: 404 });
  }

  const parseada = await parsearTextoOferta(body.texto, marca);
  if (jaExisteRecente(parseada.hash_dedup)) {
    return NextResponse.json({ duplicada: true, parseada }, { status: 409 });
  }

  const id = gerarId("ofr");
  const origemLabel = (body.origem_label || "").trim() || "API / Extensao";
  const imagem = (body.imagem_url || "").trim() || parseada.imagem_url;
  const statusInicial = body.disparar ? "aprovada" : "nova";

  const criadoEm =
    body.criado_em && !Number.isNaN(Date.parse(body.criado_em))
      ? new Date(body.criado_em).toISOString()
      : new Date().toISOString();

  db.prepare(`
    INSERT INTO ofertas (
      id, marca_id, fonte_id, titulo, loja, preco, preco_antigo, desconto_pct,
      cupom, url_original, url_afiliado, imagem_url, hash_dedup, status,
      cliques, exemplo, texto_original, origem_label, criado_em, enviada_em, nichos
    ) VALUES (?, ?, 'api_v1', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?, ?, NULL, ?)
  `).run(
    id,
    marca.id,
    parseada.titulo,
    parseada.loja,
    parseada.preco,
    parseada.preco_antigo,
    parseada.desconto_pct,
    parseada.cupom,
    parseada.url_original,
    parseada.url_afiliado,
    imagem,
    parseada.hash_dedup,
    statusInicial,
    body.texto.trim(),
    origemLabel,
    criadoEm,
    classificarNichos(parseada.titulo).join(",")
  );

  if (parseada.cupom) registrarCupomAutomatico(parseada.cupom, parseada.loja, parseada.titulo);
  registrarPrecoHistorico(parseada.hash_dedup, parseada.preco);
  const disparo = body.disparar ? await dispararOferta(id) : null;
  if (auth.origem === "interno" && origemLabel.startsWith("WhatsApp · ")) {
    const servidor = globalThis as typeof globalThis & { __enviarOfertaEspelhada?: () => void };
    servidor.__enviarOfertaEspelhada?.();
  }
  const oferta = db.prepare("SELECT * FROM ofertas WHERE id = ?").get(id) as Record<string, unknown> | undefined;
  return NextResponse.json({ oferta: oferta ? anexarCriativo(oferta, req) : null, disparo }, { status: 201 });
}

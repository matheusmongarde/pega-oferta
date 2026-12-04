import { NextResponse } from "next/server";
import { NICHOS } from "@/lib/nichos";
import {
  adicionarGrupo,
  atualizarGrupo,
  enviarDoGrupo,
  esteiraDoGrupo,
  esteiraUnica,
  listarGrupos,
  moverNaEsteira,
  removerGrupo,
  resumoDosGrupos,
  type ModoGrupo,
} from "@/lib/grupos";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const params = new URL(req.url).searchParams;
  const jid = params.get("esteira");
  if (jid) return NextResponse.json(esteiraDoGrupo(jid));
  if (params.get("painel")) {
    const origem = params.get("origem");
    return NextResponse.json(esteiraUnica(params.get("grupo"), undefined,
      origem === "espelho" || origem === "demais" ? origem : undefined));
  }
  const resumo = new Map(resumoDosGrupos().map((r) => [r.jid, r]));
  return NextResponse.json({
    grupos: listarGrupos().map((g) => ({
      ...g,
      postadas_hoje: resumo.get(g.jid)?.postadas_hoje ?? 0,
      na_fila: resumo.get(g.jid)?.na_fila ?? 0,
      descartadas: resumo.get(g.jid)?.descartadas ?? 0,
    })),
    nichos: NICHOS.map((n) => ({ id: n.id, nome: n.nome })),
  });
}

export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as {
    acao?: string;
    jid?: string;
    nome?: string;
    instancia?: string;
    oferta_id?: string;
    ofertas?: string[];
    quantidade?: number;
  };
  const jid = String(body.jid || "").trim();
  if (!jid) return NextResponse.json({ ok: false, erro: "Grupo sem identificador." }, { status: 400 });

  if (body.acao === "enviar") {
    const r = await enviarDoGrupo(jid, {
      ofertaId: body.oferta_id || undefined,
      ofertas: Array.isArray(body.ofertas)
        ? body.ofertas.filter((id): id is string => typeof id === "string" && id.length > 0).slice(0, 30)
        : undefined,
      quantidade: body.quantidade !== undefined ? Number(body.quantidade) : undefined,
    });
    return NextResponse.json({ ok: r.enviadas > 0, ...r });
  }
  if ((body.acao === "descartar" || body.acao === "voltar") && body.oferta_id) {
    moverNaEsteira(jid, body.oferta_id, body.acao === "descartar" ? "descartada" : "fila");
    return NextResponse.json({ ok: true });
  }

  const grupo = adicionarGrupo(jid, String(body.nome || ""), String(body.instancia || ""));
  return NextResponse.json({ ok: true, grupo });
}

export async function PATCH(req: Request) {
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const jid = String(body.jid || "").trim();
  const n = (k: string) => (body[k] !== undefined && body[k] !== "" ? Number(body[k]) : undefined);
  const grupo = atualizarGrupo(jid, {
    nome: typeof body.nome === "string" ? body.nome : undefined,
    instancia: typeof body.instancia === "string" ? body.instancia : undefined,
    nichos: Array.isArray(body.nichos) ? body.nichos.map(String) : undefined,
    modo: body.modo === "auto" || body.modo === "manual" ? (body.modo as ModoGrupo) : undefined,
    desconto_min: n("desconto_min"),
    por_ciclo: n("por_ciclo"),
    intervalo_envio_min: n("intervalo_envio_min"),
    lojas: Array.isArray(body.lojas) ? (body.lojas.map(String) as never) : undefined,
    preco_min: n("preco_min"),
    preco_max: n("preco_max"),
    ativo: typeof body.ativo === "boolean" ? body.ativo : undefined,
  });
  if (!grupo) return NextResponse.json({ ok: false, erro: "Grupo nao encontrado." }, { status: 404 });
  return NextResponse.json({ ok: true, grupo });
}

export async function DELETE(req: Request) {
  const jid = new URL(req.url).searchParams.get("jid");
  if (jid) removerGrupo(jid);
  return NextResponse.json({ ok: true });
}

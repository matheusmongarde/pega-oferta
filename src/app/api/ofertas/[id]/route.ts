import { getDbV4 } from "@/lib/db-v4";
import { anexarCriativo } from "@/lib/gerador-criativos";
import { NextResponse } from "next/server";

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const db = getDbV4();
  const body = (await req.json()) as {
    status?: string;
    titulo?: string;
    preco?: number;
    cupom?: string;
  };

  const existente = db.prepare("SELECT id FROM ofertas WHERE id = ?").get(id);
  if (!existente) {
    return NextResponse.json({ erro: "Oferta nao encontrada." }, { status: 404 });
  }

  if (body.status !== undefined && !["nova", "aprovada", "enviada", "descartada"].includes(body.status)) {
    return NextResponse.json({ erro: "Status invalido." }, { status: 400 });
  }
  if (typeof body.preco === "number" && !(Number.isFinite(body.preco) && body.preco >= 0)) {
    return NextResponse.json({ erro: "Preco invalido." }, { status: 400 });
  }
  if (body.status) {
    db.prepare("UPDATE ofertas SET status = ? WHERE id = ?").run(body.status, id);
  }
  if (typeof body.titulo === "string") {
    db.prepare("UPDATE ofertas SET titulo = ? WHERE id = ?").run(body.titulo, id);
  }
  if (typeof body.preco === "number") {
    db.prepare("UPDATE ofertas SET preco = ? WHERE id = ?").run(body.preco, id);
  }
  if (typeof body.cupom === "string") {
    db.prepare("UPDATE ofertas SET cupom = ? WHERE id = ?").run(body.cupom, id);
  }

  const oferta = db.prepare("SELECT * FROM ofertas WHERE id = ?").get(id);
  return NextResponse.json({ oferta });
}

export async function GET(req: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const oferta = getDbV4().prepare("SELECT * FROM ofertas WHERE id = ?").get(id) as Record<string, unknown> | undefined;
  if (!oferta) return NextResponse.json({ erro: "Oferta nao encontrada." }, { status: 404 });
  return NextResponse.json({ oferta: anexarCriativo(oferta, req) });
}

export async function DELETE(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const db = getDbV4();
  db.prepare("DELETE FROM ofertas WHERE id = ?").run(id);
  return NextResponse.json({ ok: true });
}

import { NextResponse } from "next/server";
import { autenticarApiV1 } from "@/lib/api-tokens";
import { getDbV4 } from "@/lib/db-v4";
import { classificarOfertasPendentes } from "@/lib/grupos";
import { anexarCriativo } from "@/lib/gerador-criativos";

export const dynamic = "force-dynamic";

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  if (!autenticarApiV1(req).ok) {
    return NextResponse.json(
      { erro: "Token de API invalido ou ausente. Envie Authorization: Bearer po_live_..." },
      { status: 401 }
    );
  }

  const { id } = await context.params;
  classificarOfertasPendentes();
  const db = getDbV4();
  const oferta = db.prepare("SELECT * FROM ofertas WHERE id = ?").get(id) as Record<string, unknown> | undefined;

  if (!oferta) {
    return NextResponse.json({ erro: "Oferta nao encontrada." }, { status: 404 });
  }

  return NextResponse.json({
    oferta: {
      ...anexarCriativo(oferta, req),
      nichos: String(oferta.nichos || "")
        .split(",")
        .map((nicho) => nicho.trim())
        .filter(Boolean),
    },
  });
}

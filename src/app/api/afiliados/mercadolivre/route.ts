import { NextResponse } from "next/server";
import { abrirLoginMercadoLivre, lerEstadoLinkbuilder } from "@/lib/mercado-livre";

export const dynamic = "force-dynamic";

export function GET() {
  return NextResponse.json(lerEstadoLinkbuilder());
}

export async function POST() {
  try {
    const acesso = await abrirLoginMercadoLivre();
    return NextResponse.json({ ok: true, acesso });
  } catch {
    return NextResponse.json({ erro: "Não foi possível abrir o Linkbuilder no Chrome ou Edge do servidor." }, { status: 502 });
  }
}

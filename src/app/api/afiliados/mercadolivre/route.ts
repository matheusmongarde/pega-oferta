import { NextResponse } from "next/server";
import { abrirLoginMercadoLivre } from "@/lib/mercado-livre";

export async function POST() {
  try {
    const acesso = await abrirLoginMercadoLivre();
    return NextResponse.json({ ok: true, acesso });
  } catch {
    return NextResponse.json({ erro: "Não foi possível abrir o Linkbuilder no Chrome ou Edge do servidor." }, { status: 502 });
  }
}

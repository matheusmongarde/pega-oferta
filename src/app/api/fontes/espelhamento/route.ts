import { NextResponse } from "next/server";
import { intervaloEspelhamentoSegundos, salvarIntervaloEspelhamento } from "@/lib/db-v4";

export const dynamic = "force-dynamic";

export function GET() {
  return NextResponse.json({ segundos: intervaloEspelhamentoSegundos() });
}

export async function PATCH(req: Request) {
  const dados = await req.json().catch(() => null);
  if (!salvarIntervaloEspelhamento(dados?.segundos)) {
    return NextResponse.json({ erro: "Informe um intervalo de 10 segundos a 240 minutos." }, { status: 400 });
  }
  return GET();
}

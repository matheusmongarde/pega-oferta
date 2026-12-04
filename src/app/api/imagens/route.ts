import { NextResponse } from "next/server";
import { formatoFotoOferta, salvarFormatoFotoOferta } from "@/lib/db-v4";

export const dynamic = "force-dynamic";

export function GET() {
  return NextResponse.json({ formato: formatoFotoOferta() });
}

export async function PATCH(req: Request) {
  const dados = await req.json().catch(() => null);
  if (!salvarFormatoFotoOferta(dados?.formato)) {
    return NextResponse.json({ erro: "Escolha um formato válido." }, { status: 400 });
  }
  return NextResponse.json({ formato: formatoFotoOferta() });
}

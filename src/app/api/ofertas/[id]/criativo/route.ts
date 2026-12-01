import { NextResponse } from "next/server";
import { enfileirarCriativo } from "@/lib/gerador-criativos";

export async function POST(_req: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  if (!enfileirarCriativo(id)) return NextResponse.json({ erro: "Oferta nao encontrada." }, { status: 404 });
  return NextResponse.json({ status: "pendente" }, { status: 202 });
}

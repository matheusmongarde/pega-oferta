import { NextResponse } from "next/server";
import { abrirLoginX, salvarCanalX, statusX, verificarLoginX } from "@/lib/x-publicacao";

export const dynamic = "force-dynamic";

export function GET() {
  return NextResponse.json(statusX());
}

export async function POST(req: Request) {
  const body = await req.json().catch(() => ({}));
  try {
    switch (body?.acao) {
      case "login": await abrirLoginX(); break;
      case "verificar": await verificarLoginX(); break;
      case "salvar": salvarCanalX(String(body.canal_url || "").trim()); break;
      default: return NextResponse.json({ erro: "Ação inválida." }, { status: 400 });
    }
    return NextResponse.json(statusX());
  } catch (erro) {
    const mensagem = erro instanceof Error ? erro.message : "";
    return NextResponse.json({ erro: /^(Já existe|Feche|Abra|O compositor|Informe|Google Chrome)/.test(mensagem)
      ? mensagem : body?.acao === "salvar" ? "Informe um link HTTPS válido para o canal." : "Não foi possível acessar o X." }, { status: 400 });
  }
}
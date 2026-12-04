import { NextResponse } from "next/server";
import {
  confirmarTelegram, desconectarTelegramPrevias, enviarCodigoTelegram, statusTelegramPrevias,
} from "@/lib/telegram-previas";

export const dynamic = "force-dynamic";

export function GET() {
  return NextResponse.json(statusTelegramPrevias());
}

export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  try {
    switch (body?.acao) {
      case "codigo":
        await enviarCodigoTelegram(Number(body.apiId), String(body.apiHash || "").trim(), String(body.telefone || ""));
        break;
      case "confirmar": {
        const resultado = await confirmarTelegram(String(body.codigo || "").trim(), String(body.senha || ""));
        return NextResponse.json({ ...statusTelegramPrevias(), ...resultado });
      }
      case "desconectar":
        await desconectarTelegramPrevias();
        break;
      default:
        return NextResponse.json({ erro: "Ação inválida." }, { status: 400 });
    }
    return NextResponse.json(statusTelegramPrevias());
  } catch (erro) {
    const mensagem = erro instanceof Error ? erro.message : "";
    const detalhe = /PHONE_CODE_INVALID/.test(mensagem) ? "Código inválido. Confira o código no Telegram."
      : /PHONE_CODE_EXPIRED/.test(mensagem) ? "Código expirado. Solicite outro."
      : /PASSWORD_HASH_INVALID/.test(mensagem) ? "Senha de duas etapas incorreta."
      : /^(Informe|Solicite|Preencha|Telegram ocupado)/.test(mensagem) ? mensagem
      : "O Telegram não concluiu a conexão. Confira as credenciais e tente novamente.";
    return NextResponse.json({ erro: detalhe }, { status: 400 });
  }
}

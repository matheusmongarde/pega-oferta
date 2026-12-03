import { NextResponse } from "next/server";
import {
  confirmarTelegram, desconectarTelegram, enviarCodigoTelegram, gruposTelegram, listarFontesTelegram,
  selecionarTelegram, statusTelegram,
} from "@/lib/telegram-espelho";

import { intervaloRecuperacaoTelegram, salvarIntervaloRecuperacaoTelegram } from "@/lib/db-v4";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    const params = new URL(req.url).searchParams;
    if (params.has("config")) return NextResponse.json({ intervalo: intervaloRecuperacaoTelegram() });
    const destinos = params.has("destinos");
    if (params.has("grupos") && !destinos) {
      const fontes = await listarFontesTelegram();
      return NextResponse.json({ ...statusTelegram(), ...fontes });
    }
    const grupos = destinos ? await gruposTelegram(true) : undefined;
    return NextResponse.json({ ...statusTelegram(), grupos });
  } catch (erro) {
    const ocupado = erro instanceof Error && erro.message.startsWith("Telegram ocupado");
    return NextResponse.json({
      erro: ocupado ? "A coleta está usando a conexão com o Telegram. Tente atualizar a lista em instantes."
        : "Não foi possível atualizar os grupos do Telegram. Confira a sessão conectada.",
    }, { status: ocupado ? 503 : 502 });
  }
}

export async function POST(req: Request) {
  const body = await req.json().catch(() => null);
  try {
    switch (body?.acao) {
      case "config":
        if (!salvarIntervaloRecuperacaoTelegram(body.intervalo)) {
          return NextResponse.json({ erro: "Informe um intervalo inteiro entre 5 e 60 segundos." }, { status: 400 });
        }
        return NextResponse.json({ intervalo: intervaloRecuperacaoTelegram() });
      case "codigo": {
        const codigo_no_app = await enviarCodigoTelegram(Number(body.apiId), String(body.apiHash || "").trim(), String(body.telefone || "").trim());
        return NextResponse.json({ ...statusTelegram(), codigo_no_app });
      }
      case "confirmar": {
        const resultado = await confirmarTelegram(String(body.codigo || "").trim(), String(body.senha || ""));
        return NextResponse.json({ ...statusTelegram(), ...resultado });
      }
      case "selecionar":
        if (typeof body.ativo !== "boolean") throw new Error("Seleção de grupo inválida.");
        await selecionarTelegram(String(body.id || ""), body.ativo);
        break;
      case "desconectar":
        await desconectarTelegram();
        break;
      default:
        throw new Error("Ação inválida.");
    }
    return NextResponse.json(statusTelegram());
  } catch (erro) {
    const mensagem = erro instanceof Error ? erro.message : "";
    const detalhe = [
      [/API_ID_INVALID|API_HASH_INVALID/, "O Telegram recusou o API ID ou API Hash. Use os dois valores do mesmo aplicativo em my.telegram.org."],
      [/API_ID_PUBLISHED_FLOOD/, "O Telegram bloqueou esse API ID. Confira as credenciais do seu próprio aplicativo em my.telegram.org."],
      [/PHONE_NUMBER_INVALID/, "O Telegram recusou o número. Confira o código do país, DDD e telefone."],
      [/PHONE_NUMBER_BANNED/, "O Telegram informou que esse número está bloqueado."],
      [/FLOOD_WAIT|PHONE_NUMBER_FLOOD|PHONE_PASSWORD_FLOOD/i, "O Telegram limitou as tentativas. Aguarde antes de solicitar outro código."],
      [/UPDATE_APP_TO_LOGIN/, "O Telegram exige uma versão mais recente do cliente para esse login."],
      [/PHONE_CODE_EXPIRED/, "O código expirou. Solicite outro código do Telegram."],
      [/PHONE_CODE_INVALID/, "Código inválido. Confira o código recebido no Telegram."],
      [/PASSWORD_HASH_INVALID/, "A senha de verificação em duas etapas está incorreta."],
      [/SMS_CODE_CREATE_FAILED|SEND_CODE_UNAVAILABLE/, "O Telegram não conseguiu enviar o código neste momento."],
      [/AUTH_RESTART|Request was unsuccessful/, "O Telegram não concluiu a solicitação. Tente novamente mais tarde."],
      [/ETIMEDOUT|ECONNRESET|ECONNREFUSED|ENETUNREACH|timeout|Not connected/i, "O servidor do pega não conseguiu manter a conexão com o Telegram."],
    ] as const;
    const reconhecido = detalhe.find(([padrao]) => padrao.test(mensagem))?.[1];
    const erroLocal = /^(Telegram ocupado|Informe|Solicite|Preencha|Use uma conta|Grupo|Conecte|Seleção|Ação|O Telegram não retornou)/.test(mensagem);
    if (!reconhecido && !erroLocal) {
      console.warn("[Telegram] Falha sem classificação no espelhamento.");
    }
    return NextResponse.json({
      erro: reconhecido || (erroLocal ? mensagem : (body?.acao === "selecionar" ? "Não foi possível salvar o grupo para espelhamento. Atualize a lista e tente novamente." : "Falha inesperada ao falar com o Telegram.")),
    }, { status: reconhecido || erroLocal ? 400 : 502 });
  }
}

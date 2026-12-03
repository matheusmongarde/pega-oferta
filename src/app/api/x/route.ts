import { NextResponse } from "next/server";
import { usuarioAtual } from "@/lib/auth";
import {
  abrirLoginX,
  desconectarSessaoX,
  importarSessaoX,
  salvarCanalX,
  statusX,
  validarSessaoX,
} from "@/lib/x-publicacao";
import { LIMITE_X_STORAGE_STATE } from "@/lib/x-storage-state";
import { ErroApiX, lerJsonLimitado, origemPainelValida, permitirAcaoX } from "@/lib/x-seguranca";
import { ErroSessaoX } from "@/lib/x-publicacao";

export const dynamic = "force-dynamic";

function resposta(dados: Record<string, unknown>, status = 200) {
  return NextResponse.json(dados, { status, headers: { "Cache-Control": "no-store, max-age=0" } });
}

export async function GET() {
  const usuario = await usuarioAtual();
  if (!usuario) return resposta({ erro: "Faça login para consultar a conexão do X." }, 401);
  return resposta(statusX());
}

export async function POST(req: Request) {
  const usuario = await usuarioAtual();
  if (!usuario) return resposta({ erro: "Faça login para gerenciar a conexão do X." }, 401);
  if (!origemPainelValida(req)) {
    return resposta({ erro: "A requisição precisa vir do painel pela mesma origem e usar HTTPS." }, 403);
  }
  if (!permitirAcaoX(usuario.id)) {
    return resposta({ erro: "Muitas operações no X. Aguarde alguns minutos e tente novamente." }, 429);
  }

  try {
    const acaoUrl = new URL(req.url).searchParams.get("acao");
    if (acaoUrl === "importar") {
      const state = await lerJsonLimitado(req, LIMITE_X_STORAGE_STATE);
      await importarSessaoX(state);
      return resposta({ ...statusX(), mensagem: "Sessão validada e importada com segurança." });
    }

    const body = await lerJsonLimitado(req, 16 * 1024) as { acao?: unknown; canal_url?: unknown };
    switch (body?.acao) {
      case "login":
        await abrirLoginX();
        break;
      case "verificar":
      case "validar":
        await validarSessaoX();
        break;
      case "desconectar":
        await desconectarSessaoX();
        break;
      case "salvar":
        salvarCanalX(typeof body.canal_url === "string" ? body.canal_url.trim() : "");
        break;
      default:
        return resposta({ erro: "Ação inválida." }, 400);
    }
    return resposta(statusX());
  } catch (erro) {
    if (erro instanceof ErroApiX || erro instanceof ErroSessaoX) {
      return resposta({ erro: erro.message, ...statusX() }, erro.status);
    }
    const linkInvalido = erro instanceof Error && erro.message === "Informe um link HTTPS válido para o canal.";
    return resposta({
      erro: linkInvalido ? erro.message : "Não foi possível concluir a operação do X.",
      ...statusX(),
    }, linkInvalido ? 400 : 500);
  }
}

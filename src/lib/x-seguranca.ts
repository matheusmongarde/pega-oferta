export class ErroApiX extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

function primeiroCabecalho(valor: string | null): string {
  return (valor || "").split(",")[0].trim();
}

/** Exige POST same-origin. Em produção também exige HTTPS visto pelo proxy e pelo navegador. */
export function origemPainelValida(req: Request): boolean {
  const origemTexto = req.headers.get("origin");
  if (!origemTexto) return false;

  let origem: URL;
  let destino: URL;
  try {
    origem = new URL(origemTexto);
    destino = new URL(req.url);
  } catch {
    return false;
  }
  if (origem.origin !== origemTexto || (origem.protocol !== "https:" && origem.protocol !== "http:")) return false;

  const hosts = [req.headers.get("host"), primeiroCabecalho(req.headers.get("x-forwarded-host"))]
    .filter((host): host is string => Boolean(host))
    .map((host) => host.toLowerCase());
  if (!hosts.includes(origem.host.toLowerCase())) return false;

  const protocoloProxy = primeiroCabecalho(req.headers.get("x-forwarded-proto")).toLowerCase();
  const protocolo = protocoloProxy || destino.protocol.replace(":", "");
  if (origem.protocol !== `${protocolo}:`) return false;
  if (process.env.NODE_ENV === "production" && protocolo !== "https") return false;
  return true;
}

const JANELA_MS = 15 * 60_000;
const MAX_ACOES = 10;
const tentativas = new Map<string, number[]>();

/** Limite em memória por conta autenticada para importações, validações e demais ações do X. */
export function permitirAcaoX(usuarioId: string): boolean {
  const agora = Date.now();
  const recentes = (tentativas.get(usuarioId) || []).filter((instante) => agora - instante < JANELA_MS);
  if (recentes.length >= MAX_ACOES) {
    tentativas.set(usuarioId, recentes);
    return false;
  }
  recentes.push(agora);
  tentativas.set(usuarioId, recentes);
  if (tentativas.size > 1000) {
    for (const [id, instantes] of tentativas) {
      if (!instantes.some((instante) => agora - instante < JANELA_MS)) tentativas.delete(id);
    }
  }
  return true;
}

export async function lerJsonLimitado(req: Request, maxBytes: number): Promise<unknown> {
  const contentType = (req.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
  if (contentType !== "application/json") throw new ErroApiX("Envie um arquivo JSON válido.", 415);

  const informado = Number(req.headers.get("content-length") || 0);
  if (informado > maxBytes) throw new ErroApiX("O arquivo excede o limite de 1 MB.", 413);

  const reader = req.body?.getReader();
  if (!reader) throw new ErroApiX("O corpo da requisição está vazio.", 400);
  const partes: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new ErroApiX("O arquivo excede o limite de 1 MB.", 413);
      }
      partes.push(value);
    }
  } catch (erro) {
    if (erro instanceof ErroApiX) throw erro;
    throw new ErroApiX("Não foi possível ler o arquivo enviado.", 400);
  }

  try {
    const bytes = Buffer.concat(partes.map((parte) => Buffer.from(parte)));
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)) as unknown;
  } catch {
    throw new ErroApiX("O arquivo não contém JSON válido.", 400);
  }
}

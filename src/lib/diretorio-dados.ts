import path from "node:path";

/** Pasta persistente do aplicativo; por padrão continua sendo ./dados. */
export function getDiretorioDados(): string {
  const configurado = (process.env.PEGA_DADOS_DIR || "").trim();
  return path.resolve(configurado || path.join(process.cwd(), "dados"));
}

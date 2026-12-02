import fs from "node:fs";
import path from "node:path";

const diretorioDados = path.resolve(process.env.PEGA_DADOS_DIR || path.join(process.cwd(), "dados"));
const segredoEnv = (process.env.WHATSAPP_TOKEN || process.env.PEGA_SEGREDO_INTERNO || "").trim();
const segredoArquivo = path.join(diretorioDados, "segredo-interno");
const token = segredoEnv || fs.readFileSync(segredoArquivo, "utf8").trim();
const whatsappUrl = (process.env.WHATSAPP_URL || "http://127.0.0.1:4320").replace(/\/+$/, "");

try {
  const respostas = await Promise.all([
    fetch("http://127.0.0.1:3000/api/auth", { signal: AbortSignal.timeout(5_000) }),
    fetch(`${whatsappUrl}/status`, {
      headers: { "x-whatsapp-token": token },
      signal: AbortSignal.timeout(5_000),
    }),
  ]);
  if (respostas.some((resposta) => !resposta.ok)) process.exit(1);
} catch {
  process.exit(1);
}

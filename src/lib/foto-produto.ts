import sharp from "sharp";
import { fetchSeguro } from "./rede-segura";

const LIMITE_BYTES = 15 * 1024 * 1024;

export async function baixarFotoProdutoJpeg(url: string): Promise<Buffer | undefined> {
  const res = await fetchSeguro(url, {
    signal: AbortSignal.timeout(15_000),
    headers: { Accept: "image/jpeg,image/png,image/webp,image/*" },
  });
  if (!res.ok || !res.body || Number(res.headers.get("content-length")) > LIMITE_BYTES ||
      !/^image\/(?:jpeg|png|webp|gif|avif|heic|heif|tiff|bmp)(?:;|$)/i.test(res.headers.get("content-type") || "")) {
    await res.body?.cancel();
    return;
  }
  const partes: Buffer[] = [];
  let tamanho = 0;
  const leitor = res.body.getReader();
  try {
    while (true) {
      const { done, value } = await leitor.read();
      if (done) break;
      tamanho += value.byteLength;
      if (tamanho > LIMITE_BYTES) {
        await leitor.cancel();
        return;
      }
      partes.push(Buffer.from(value));
    }
  } finally {
    leitor.releaseLock();
  }
  if (!tamanho) return;

  return normalizarFotoProdutoJpeg(Buffer.concat(partes, tamanho));
}

export async function normalizarFotoProdutoJpeg(bytes: Buffer): Promise<Buffer | undefined> {
  if (!bytes.length || bytes.length > LIMITE_BYTES) return;
  const imagem = sharp(bytes, { limitInputPixels: 40_000_000 });
  const { width, height, format } = await imagem.metadata();
  if (!width || !height || width < 32 || height < 32 || format === "svg") return;
  const jpeg = await imagem.autoOrient()
    .resize(1080, 1080, { fit: "contain", background: "#ffffff" })
    .flatten({ background: "#ffffff" })
    .jpeg({ quality: 92 })
    .toBuffer();
  if (jpeg.length > 10 * 1024 * 1024) return;
  return jpeg;
}
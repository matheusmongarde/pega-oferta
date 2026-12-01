import dns from "node:dns/promises";
import https from "node:https";
import ipaddr from "ipaddr.js";
import sharp from "sharp";

const MAX_DOWNLOAD_BYTES = 8 * 1024 * 1024;
const MAX_REDIRECTS = 3;
const FETCH_TIMEOUT_MS = 12_000;

function validarIpPublico(address: string) {
  let parsed: ipaddr.IPv4 | ipaddr.IPv6;
  try {
    parsed = ipaddr.process(address);
  } catch {
    throw new Error("O endereço da imagem não pôde ser validado.");
  }
  if (parsed.range() !== "unicast") throw new Error("A imagem precisa estar hospedada em um endereço público.");
}

async function resolverHostPublico(hostname: string) {
  const respostas = await dns.lookup(hostname, { all: true, verbatim: true });
  if (!respostas.length) throw new Error("Não foi possível localizar o servidor da imagem.");
  for (const resposta of respostas) validarIpPublico(resposta.address);
  return respostas[0];
}

function baixarImagem(url: URL, endereco: Awaited<ReturnType<typeof resolverHostPublico>>) {
  return new Promise<{ body?: Buffer; redirect?: string }>((resolve, reject) => {
    const lookup: NonNullable<https.RequestOptions["lookup"]> = (_hostname, options, callback) => {
      if (typeof options === "object" && options.all) callback(null, [endereco]);
      else callback(null, endereco.address, endereco.family);
    };
    const request = https.get(url, {
      lookup,
      headers: { "User-Agent": "GeradorImagemAfiliados/1.0", Accept: "image/png,image/jpeg,image/webp" },
      timeout: FETCH_TIMEOUT_MS,
    }, (response) => {
      const status = response.statusCode ?? 0;
      if ([301, 302, 303, 307, 308].includes(status)) {
        response.resume();
        resolve({ redirect: response.headers.location });
        return;
      }
      if (status !== 200) {
        response.resume();
        reject(new Error(`O servidor da imagem respondeu com HTTP ${status}.`));
        return;
      }
      if (Number(response.headers["content-length"] ?? 0) > MAX_DOWNLOAD_BYTES) {
        response.destroy(new Error("A imagem excede o limite de 8 MB."));
        return;
      }
      const chunks: Buffer[] = [];
      let size = 0;
      response.on("data", (chunk: Buffer) => {
        size += chunk.length;
        if (size > MAX_DOWNLOAD_BYTES) {
          response.destroy(new Error("A imagem excede o limite de 8 MB."));
          return;
        }
        chunks.push(chunk);
      });
      response.on("end", () => resolve({ body: Buffer.concat(chunks) }));
      response.on("error", reject);
    });
    request.on("timeout", () => request.destroy(new Error("A busca da imagem expirou.")));
    request.on("error", reject);
  });
}

export async function fetchProductImage(input: string) {
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    throw new Error("imagem_url precisa ser uma URL válida.");
  }
  for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects += 1) {
    if (url.protocol !== "https:" || url.username || url.password || !url.hostname) {
      throw new Error("A imagem precisa usar uma URL HTTPS pública.");
    }
    const address = await resolverHostPublico(url.hostname);
    const resultado = await baixarImagem(url, address);
    if (resultado.redirect) {
      if (redirects === MAX_REDIRECTS) throw new Error("A imagem excedeu o limite de redirecionamentos.");
      url = new URL(resultado.redirect, url);
      continue;
    }
    try {
      return await sharp(resultado.body!, { limitInputPixels: 8_000_000, failOn: "error" })
        .rotate()
        .resize({ width: 1800, height: 1800, fit: "inside", withoutEnlargement: true })
        .png()
        .toBuffer();
    } catch {
      throw new Error("A URL não contém uma imagem PNG, JPEG ou WebP válida.");
    }
  }
  throw new Error("Não foi possível baixar a imagem.");
}

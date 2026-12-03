import fs from "node:fs";
import path from "node:path";
import { getDiretorioDados } from "./diretorio-dados";

export const LIMITE_X_STORAGE_STATE = 1024 * 1024;
const MAX_COOKIES = 500;
const MAX_ORIGENS = 20;
const MAX_ITENS_LOCAL_STORAGE = 500;

export interface XStorageCookie {
  name: string;
  value: string;
  domain: string;
  path: string;
  expires: number;
  httpOnly: boolean;
  secure: boolean;
  sameSite: "Strict" | "Lax" | "None";
}

export interface XStorageOrigin {
  origin: string;
  localStorage: Array<{ name: string; value: string }>;
}

export interface XStorageState {
  cookies: XStorageCookie[];
  origins: XStorageOrigin[];
}

function ehHostX(host: string): boolean {
  const normalizado = host.toLowerCase().replace(/^\./, "");
  return normalizado === "x.com" || normalizado.endsWith(".x.com") ||
    normalizado === "twitter.com" || normalizado.endsWith(".twitter.com");
}

function ehRegistro(valor: unknown): valor is Record<string, unknown> {
  return Boolean(valor) && typeof valor === "object" && !Array.isArray(valor);
}

function textoLimitado(valor: unknown, limite: number): valor is string {
  return typeof valor === "string" && valor.length <= limite && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(valor);
}

/** Aceita apenas cookies e localStorage de X/Twitter e remove entradas expiradas não essenciais. */
export function validarXStorageState(entrada: unknown): XStorageState {
  if (!ehRegistro(entrada) || Object.keys(entrada).some((k) => k !== "cookies" && k !== "origins") ||
      !Array.isArray(entrada.cookies) || !Array.isArray(entrada.origins) ||
      entrada.cookies.length > MAX_COOKIES || entrada.origins.length > MAX_ORIGENS) {
    throw new Error("O arquivo não tem um formato Playwright válido para uma sessão do X.");
  }

  const agora = Date.now() / 1000;
  const cookies: XStorageCookie[] = [];
  let temTokenAutenticacao = false;

  for (const item of entrada.cookies) {
    if (!ehRegistro(item) || !textoLimitado(item.name, 256) || !item.name ||
        !textoLimitado(item.value, 64 * 1024) || !textoLimitado(item.domain, 253) ||
        !item.domain || !ehHostX(item.domain) || !textoLimitado(item.path, 2048) ||
        !item.path.startsWith("/") || typeof item.expires !== "number" || !Number.isFinite(item.expires) ||
        typeof item.httpOnly !== "boolean" || typeof item.secure !== "boolean" ||
        !["Strict", "Lax", "None"].includes(String(item.sameSite))) {
      throw new Error("O arquivo contém cookies inválidos ou de um domínio que não pertence ao X.");
    }

    const cookie: XStorageCookie = {
      name: item.name,
      value: item.value,
      domain: item.domain,
      path: item.path,
      expires: item.expires,
      httpOnly: item.httpOnly,
      secure: item.secure,
      sameSite: item.sameSite as XStorageCookie["sameSite"],
    };
    if (cookie.name === "auth_token") {
      if (!cookie.value || !cookie.httpOnly || !cookie.secure || (cookie.expires > 0 && cookie.expires <= agora)) {
        throw new Error("A sessão do X está expirada ou não contém o cookie de autenticação esperado.");
      }
      temTokenAutenticacao = true;
    }
    if (cookie.expires <= 0 || cookie.expires > agora) cookies.push(cookie);
  }

  if (!temTokenAutenticacao) {
    throw new Error("O arquivo não contém um cookie de autenticação válido do X.");
  }

  const origins: XStorageOrigin[] = [];
  let totalItensLocalStorage = 0;
  for (const item of entrada.origins) {
    if (!ehRegistro(item) || !textoLimitado(item.origin, 512) || !Array.isArray(item.localStorage)) {
      throw new Error("O arquivo contém dados de origem inválidos.");
    }
    let origem: URL;
    try {
      origem = new URL(item.origin);
    } catch {
      throw new Error("O arquivo contém uma origem inválida.");
    }
    if (origem.protocol !== "https:" || !ehHostX(origem.hostname) || origem.origin !== item.origin ||
        (origem.port && origem.port !== "443") || item.localStorage.length > MAX_ITENS_LOCAL_STORAGE) {
      throw new Error("O arquivo contém dados fora dos domínios autorizados do X.");
    }
    totalItensLocalStorage += item.localStorage.length;
    if (totalItensLocalStorage > MAX_ITENS_LOCAL_STORAGE) {
      throw new Error("O arquivo contém dados locais em excesso.");
    }
    const localStorage = item.localStorage.map((par) => {
      if (!ehRegistro(par) || !textoLimitado(par.name, 1024) || !textoLimitado(par.value, 64 * 1024)) {
        throw new Error("O arquivo contém dados locais inválidos.");
      }
      return { name: par.name, value: par.value };
    });
    origins.push({ origin: item.origin, localStorage });
  }

  return { cookies, origins };
}

export function caminhoXStorageState(): string {
  return path.join(getDiretorioDados(), "x-session", "storage-state.json");
}

/** Cria arquivo 0600 por rename atômico, preservando a sessão anterior se a gravação falhar. */
export function salvarXStorageState(entrada: unknown): void {
  const state = validarXStorageState(entrada);
  const conteudo = JSON.stringify(state);
  if (Buffer.byteLength(conteudo, "utf8") > LIMITE_X_STORAGE_STATE) {
    throw new Error("A sessão do X excede o limite de armazenamento.");
  }
  const destino = caminhoXStorageState();
  const diretorio = path.dirname(destino);
  fs.mkdirSync(diretorio, { recursive: true, mode: 0o700 });
  fs.chmodSync(diretorio, 0o700);

  const temporario = path.join(diretorio, `.storage-state-${process.pid}-${Date.now()}.tmp`);
  let fd: number | undefined;
  try {
    fd = fs.openSync(temporario, "wx", 0o600);
    fs.writeFileSync(fd, conteudo, "utf8");
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = undefined;
    fs.chmodSync(temporario, 0o600);
    fs.renameSync(temporario, destino);
  } catch {
    if (fd !== undefined) fs.closeSync(fd);
    try { fs.unlinkSync(temporario); } catch { /* arquivo temporário pode não existir */ }
    throw new Error("Não foi possível proteger e persistir a sessão do X.");
  }
}

export function lerXStorageState(): XStorageState | null {
  const arquivo = caminhoXStorageState();
  if (!fs.existsSync(arquivo)) return null;
  try {
    const stat = fs.lstatSync(arquivo);
    if (!stat.isFile() || stat.size > LIMITE_X_STORAGE_STATE) {
      throw new Error("invalid");
    }
    if (process.platform !== "win32") {
      fs.chmodSync(path.dirname(arquivo), 0o700);
      fs.chmodSync(arquivo, 0o600);
    }
    return validarXStorageState(JSON.parse(fs.readFileSync(arquivo, "utf8")) as unknown);
  } catch {
    throw new Error("A sessão salva do X está inválida. Importe um arquivo novo.");
  }
}

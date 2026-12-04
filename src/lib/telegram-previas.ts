import { setTimeout as aguardar } from "node:timers/promises";
import { Api, TelegramClient } from "telegram";
import { StringSession } from "telegram/sessions";
import { LogLevel } from "telegram/extensions/Logger";
import { getDb, type Oferta } from "./db";
import { detectarLoja, ehPaginaDeProduto } from "./afiliado";

type Conta = { apiId: number; apiHash: string; session: string };
type Login = { conta: Conta; telefone: string; hash: string; expira: number; senha?: boolean };
const estado = globalThis as typeof globalThis & {
  pegaTelegramLogin?: Login;
  pegaTelegramOcupado?: boolean;
};

function banco() {
  const db = getDb();
  db.exec(`CREATE TABLE IF NOT EXISTS telegram_conta (
    id INTEGER PRIMARY KEY CHECK (id = 1), credenciais TEXT NOT NULL
  )`);
  return db;
}

function contaSalva(): Conta | undefined {
  const linha = banco().prepare("SELECT credenciais FROM telegram_conta WHERE id = 1").get() as { credenciais: string } | undefined;
  return linha ? JSON.parse(linha.credenciais) : undefined;
}

export function statusTelegramPrevias() {
  return { conectado: Boolean(contaSalva()) };
}

export async function desconectarTelegramPrevias() {
  return exclusivo(async () => {
    banco().prepare("DELETE FROM telegram_conta").run();
    delete estado.pegaTelegramLogin;
  });
}

async function comTelegram<T>(conta: Conta, fazer: (client: TelegramClient, session: StringSession) => Promise<T>) {
  const session = new StringSession(conta.session);
  const client = new TelegramClient(session, conta.apiId, conta.apiHash, {
    // A troca de datacenter consome uma tentativa antes do reenvio.
    connectionRetries: 2, requestRetries: 3, floodSleepThreshold: 0, autoReconnect: false,
  });
  client.setLogLevel(LogLevel.NONE);
  try {
    await client.connect();
    return await fazer(client, session);
  } finally {
    await client.destroy();
  }
}

async function exclusivo<T>(fazer: () => Promise<T>, esperaMs = 0) {
  const prazo = Date.now() + esperaMs;
  while (estado.pegaTelegramOcupado && Date.now() < prazo) await aguardar(200);
  if (estado.pegaTelegramOcupado) throw new Error("Telegram ocupado. Tente novamente em instantes.");
  estado.pegaTelegramOcupado = true;
  try {
    return await fazer();
  } finally {
    estado.pegaTelegramOcupado = false;
  }
}

export async function enviarCodigoTelegram(apiId: number, apiHash: string, telefoneInformado: string) {
  const telefone = telefoneInformado.replace(/[\s().-]/g, "");
  if (!Number.isSafeInteger(apiId) || apiId <= 0 || apiId > 2147483647 || !/^[a-f0-9]{32}$/i.test(apiHash) || !/^\+[1-9]\d{7,14}$/.test(telefone)) {
    throw new Error("Informe o API ID, o API Hash e o telefone com código do país.");
  }
  return exclusivo(async () => {
    const conta = { apiId, apiHash, session: "" };
    const { login, codigoNoApp } = await comTelegram(conta, async (client, session) => {
      const { phoneCodeHash, isCodeViaApp } = await client.sendCode(conta, telefone);
      if (!phoneCodeHash) throw new Error("O Telegram não retornou um código compatível com este fluxo.");
      return {
        login: { conta: { ...conta, session: session.save() }, telefone, hash: phoneCodeHash, expira: Date.now() + 300_000 },
        codigoNoApp: isCodeViaApp,
      };
    });
    estado.pegaTelegramLogin = login;
    return codigoNoApp;
  });
}

export async function confirmarTelegram(codigo: string, senha: string) {
  return exclusivo(async () => {
    const login = estado.pegaTelegramLogin;
    if (!login || login.expira < Date.now()) throw new Error("Solicite um novo código do Telegram.");
    if (login.senha ? !senha : !/^\d{4,8}$/.test(codigo)) throw new Error("Preencha o código ou a senha solicitada.");
    return comTelegram(login.conta, async (client, session) => {
      try {
        if (login.senha) {
          await client.signInWithPassword(login.conta, { password: async () => senha, onError: (erro) => { throw erro; } });
        } else {
          const auth = await client.invoke(new Api.auth.SignIn({
            phoneNumber: login.telefone, phoneCodeHash: login.hash, phoneCode: codigo,
          }));
          if (!(auth instanceof Api.auth.Authorization)) throw new Error("Use uma conta do Telegram já cadastrada.");
        }
      } catch (erro) {
        if (erro instanceof Error && erro.message.includes("SESSION_PASSWORD_NEEDED")) {
          login.senha = true;
          login.conta.session = session.save();
          return { precisa_senha: true };
        }
        throw erro;
      }
      banco().prepare("INSERT OR REPLACE INTO telegram_conta (id, credenciais) VALUES (1, ?)")
        .run(JSON.stringify({ ...login.conta, session: session.save() }));
      delete estado.pegaTelegramLogin;
      return { precisa_senha: false };
    });
  });
}

function urlShopeeBrasil(valor: string) {
  try {
    const url = new URL(valor);
    return url.protocol === "https:" && /^(?:www\.|s\.)?shopee\.com\.br$/.test(url.hostname)
      && !url.username && !url.password && !url.port;
  } catch {
    return false;
  }
}

function urlProdutoAmazon(valor: string) {
  try {
    const url = new URL(valor);
    return url.protocol === "https:" && !url.username && !url.password && !url.port &&
      detectarLoja(valor) === "amazon" && ehPaginaDeProduto(valor);
  } catch {
    return false;
  }
}

async function fotoDaPreviaProduto(client: TelegramClient, oferta: Oferta) {
  if (oferta.loja !== "shopee" && oferta.loja !== "amazon") return;
  const amazon = oferta.loja === "amazon";
  const afiliado = oferta.url_afiliado;
  const original = oferta.url_original;
  const afiliadoCurto = urlShopeeBrasil(afiliado) && /^https:\/\/s\.shopee\.com\.br\/[a-z0-9_-]+\/?(?:[?#]|$)/i.test(afiliado);
  const links = amazon ? [afiliado, original].filter(urlProdutoAmazon) : [
    afiliadoCurto || (urlShopeeBrasil(afiliado) && ehPaginaDeProduto(afiliado)) ? afiliado : "",
    urlShopeeBrasil(original) && ehPaginaDeProduto(original) ? original : "",
  ].filter(Boolean);
  for (const link of new Set(links)) {
    const tentativa = await client.invoke(new Api.messages.GetWebPagePreview({ message: link })).catch(() => undefined);
    const media = tentativa?.media;
    if (!(media instanceof Api.MessageMediaWebPage) || !(media.webpage instanceof Api.WebPage) ||
        !(amazon ? urlProdutoAmazon(media.webpage.url) : urlShopeeBrasil(media.webpage.url)) || !(media.webpage.photo instanceof Api.Photo)) continue;
    const bytes = await client.downloadMedia(new Api.MessageMediaPhoto({ photo: media.webpage.photo })).catch(() => undefined);
    if (Buffer.isBuffer(bytes) && bytes.length > 0) return bytes;
  }
}


export async function buscarFotoNaPreviaTelegram(oferta: Oferta) {
  if (oferta.loja !== "amazon" && oferta.loja !== "shopee") return;
  if (!contaSalva()) return;
  return exclusivo(async () => {
    const conta = contaSalva();
    if (conta) return comTelegram(conta, (client) => fotoDaPreviaProduto(client, oferta));
  }, 15_000).catch(() => undefined);
}

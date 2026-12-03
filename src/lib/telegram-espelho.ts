import { setTimeout as aguardar } from "node:timers/promises";
import { Api, TelegramClient } from "telegram";
import { NewMessage } from "telegram/events";
import { StringSession } from "telegram/sessions";
import { LogLevel } from "telegram/extensions/Logger";
import { HTMLParser } from "telegram/extensions/html";
import { extrairUrls } from "./parser";
import { getDb, type Oferta } from "./db";
import { detectarLoja, ehPaginaDeProduto } from "./afiliado";
import { extrairMetadadosUrl } from "./scraper-og";
import { formatarParaTelegram } from "./telegram-formatacao";
import { urlPublica } from "./rede-segura";
import { CustomFile } from "telegram/client/uploads";
import { baixarFotoProdutoJpeg, normalizarFotoProdutoJpeg } from "./foto-produto";
import { CABECALHO_INTERNO, segredoInterno } from "./segredo-interno";

type GrupoTelegram = { id: string; nome: string; tipo: string; participantes?: number; admin: boolean };
type FonteTelegram = GrupoTelegram & { username?: string };
type DialogoTelegram = Awaited<ReturnType<TelegramClient["getDialogs"]>>[number];
type Conta = { apiId: number; apiHash: string; session: string };
type Login = { conta: Conta; telefone: string; hash: string; expira: number; senha?: boolean };

const estado = globalThis as typeof globalThis & {
  pegaTelegramLogin?: Login;
  pegaTelegramOcupado?: boolean;
  pegaTelegramColetando?: boolean;
  pegaTelegramMonitor?: { sessao: string; client: TelegramClient };
  pegaTelegramColetaPendente?: boolean;
  pegaTelegramDialogos?: { sessao: string; expira: number; grupos: Map<string, DialogoTelegram> };
  pegaTelegramErro?: string;
  pegaTelegramFontes?: { sessao: string; expira: number; grupos: FonteTelegram[] };
  pegaTelegramDestinos?: { sessao: string; expira: number; grupos: GrupoTelegram[] };
};

function inicioEspelhamento() {
  return Math.floor(Date.now() / 1000) - 60;
}

let esquemaTelegramPronto = false;

function banco() {
  const db = getDb();
  if (esquemaTelegramPronto) return db;
  db.exec(`
    CREATE TABLE IF NOT EXISTS telegram_conta (
      id INTEGER PRIMARY KEY CHECK (id = 1), credenciais TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS telegram_espelho (
      chat_id TEXT PRIMARY KEY, nome TEXT NOT NULL, ultima_mensagem INTEGER NOT NULL,
      desde_mensagem INTEGER NOT NULL DEFAULT 0
    )
  `);
  const colunas = db.prepare("PRAGMA table_info(telegram_espelho)").all();
  if (!colunas.some((coluna) => coluna.name === "desde_mensagem")) {
    db.exec("ALTER TABLE telegram_espelho ADD COLUMN desde_mensagem INTEGER NOT NULL DEFAULT 0");
  }
  db.prepare("UPDATE telegram_espelho SET desde_mensagem = ? WHERE desde_mensagem = 0").run(inicioEspelhamento());
  esquemaTelegramPronto = true;
  return db;
}

function contaSalva(): Conta | undefined {
  const linha = banco().prepare("SELECT credenciais AS valor FROM telegram_conta WHERE id = 1").get() as
    | { valor: string }
    | undefined;
  return linha ? JSON.parse(linha.valor) : undefined;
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

export function statusTelegram() {
  return {
    conectado: Boolean(contaSalva()),
    selecionados: banco().prepare("SELECT chat_id AS id, nome FROM telegram_espelho ORDER BY nome").all(),
    erro_coleta: estado.pegaTelegramErro || "",
  };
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
      const db = banco();
      db.exec("BEGIN");
      try {
        db.prepare("DELETE FROM telegram_espelho").run();
        db.prepare("INSERT OR REPLACE INTO telegram_conta (id, credenciais) VALUES (1, ?)")
          .run(JSON.stringify({ ...login.conta, session: session.save() }));
        db.exec("COMMIT");
      } catch (erro) {
        db.exec("ROLLBACK");
        throw erro;
      }
      delete estado.pegaTelegramLogin;
      delete estado.pegaTelegramErro;
      return { precisa_senha: false };
    });
  });
}

export async function desconectarTelegram() {
  return exclusivo(async () => {
    banco().prepare("DELETE FROM telegram_conta").run();
    banco().prepare("DELETE FROM telegram_espelho").run();
    delete estado.pegaTelegramLogin;
    delete estado.pegaTelegramErro;
    delete estado.pegaTelegramDestinos;
    delete estado.pegaTelegramFontes;
    delete estado.pegaTelegramDialogos;
    await fecharMonitorTelegram();
  });
}

function destinosTelegram() {
  const db = banco();
  const destinos = new Set((db.prepare("SELECT TRIM(destino) AS destino FROM conexoes WHERE tipo = 'telegram' AND ativa = 1")
    .all() as Array<{ destino: string }>).map((c) => c.destino.toLowerCase()));
  if (db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'grupos_auto'").get()) {
    const grupos = db.prepare("SELECT jid FROM grupos_auto WHERE jid LIKE 'telegram:%'").all() as Array<{ jid: string }>;
    for (const { jid } of grupos) destinos.add(jid.slice("telegram:".length));
  }
  return destinos;
}

function ehDestino(grupo: { id?: unknown; entity?: unknown }, destinos: Set<string>) {
  const entidade = grupo.entity;
  return destinos.has(String(grupo.id)) || Boolean(
    entidade instanceof Api.Channel && entidade.username && destinos.has(`@${entidade.username.toLowerCase()}`)
  );
}

async function dialogos(client: TelegramClient, conta: Conta) {
  const conversas = (await client.getDialogs({})).filter(({ entity }) => !(entity instanceof Api.Chat && entity.migratedTo));
  estado.pegaTelegramDialogos = {
    sessao: conta.session,
    expira: Date.now() + 300_000,
    grupos: new Map(conversas.map((g) => [String(g.id), g])),
  };
  return conversas;
}

async function resolverDestinoTelegram(client: TelegramClient, conta: Conta, id: string) {
  const cache = estado.pegaTelegramDialogos;
  const anterior = cache?.sessao === conta.session ? cache.grupos.get(id) : undefined;
  if (anterior && cache && cache.expira > Date.now()) return anterior;
  try {
    return (await dialogos(client, conta)).find((g) => String(g.id) === id);
  } catch (erro) {
    if (anterior && cache && Date.now() - cache.expira < 15 * 60_000) return anterior;
    throw erro;
  }
}

function podeEnviar(entidade: unknown) {
  if (entidade instanceof Api.Channel) {
    if (entidade.left) return false;
    if (entidade.creator) return true;
    if (entidade.broadcast) return Boolean(entidade.adminRights?.postMessages);
    if (entidade.adminRights) return true;
    return !entidade.bannedRights?.sendMessages && !entidade.bannedRights?.sendPlain &&
      !entidade.defaultBannedRights?.sendMessages && !entidade.defaultBannedRights?.sendPlain;
  }
  if (!(entidade instanceof Api.Chat) || entidade.left || entidade.deactivated) return false;
  return Boolean(entidade.creator || entidade.adminRights ||
    (!entidade.defaultBannedRights?.sendMessages && !entidade.defaultBannedRights?.sendPlain));
}

function gruposFonteTelegram() {
  const linhas = banco().prepare("SELECT chat_id FROM telegram_espelho").all() as Array<{ chat_id: string }>;
  return new Set(linhas.map((g) => g.chat_id));
}

function destinosRecentes(sessao: string) {
  const recentes = estado.pegaTelegramDestinos;
  if (!recentes || recentes.sessao !== sessao || recentes.expira <= Date.now()) return;
  const fontes = gruposFonteTelegram();
  return recentes.grupos.filter((g) => !fontes.has(g.id));
}

export async function confirmarDestinoTelegram(id: string) {
  const conta = contaSalva();
  if (!conta || !/^-\d{1,20}$/.test(id) || gruposFonteTelegram().has(id)) return;
  const destinos = destinosRecentes(conta.session) ?? await gruposTelegram(true);
  if (contaSalva()?.session !== conta.session || gruposFonteTelegram().has(id)) return;
  return destinos.find((g) => g.id === id);
}

function fonteEhDestino(fonte: FonteTelegram, destinos: Set<string>) {
  return destinos.has(fonte.id) || Boolean(fonte.username && destinos.has(fonte.username));
}

function fontesRecentes(sessao: string) {
  const recentes = estado.pegaTelegramFontes;
  return recentes?.sessao === sessao && recentes.expira > Date.now() ? recentes.grupos : undefined;
}

function mapearConversasTelegram(conversas: Awaited<ReturnType<typeof dialogos>>, paraEnvio: boolean): FonteTelegram[] {
  const fontes = paraEnvio ? gruposFonteTelegram() : null;
  return conversas
    .filter((g) => g.id && (g.isGroup || g.isChannel) && (!fontes || (!fontes.has(String(g.id)) && podeEnviar(g.entity))))
    .map((g) => {
      const entidade = g.entity;
      return {
        id: String(g.id),
        nome: g.name || String(g.id),
        tipo: g.isGroup ? "Grupo" : "Canal",
        username: entidade instanceof Api.Channel && entidade.username ? `@${entidade.username.toLowerCase()}` : undefined,
        participantes: entidade instanceof Api.Chat || entidade instanceof Api.Channel ? entidade.participantsCount : undefined,
        admin: Boolean((entidade instanceof Api.Chat || entidade instanceof Api.Channel) && (entidade.creator || entidade.adminRights)),
      };
    });
}

function salvarFontesTelegram(conta: Conta, grupos: FonteTelegram[]) {
  estado.pegaTelegramFontes = { sessao: conta.session, expira: Date.now() + 120_000, grupos };
  return grupos;
}

async function listarConversasTelegram(conta: Conta, paraEnvio: boolean) {
  return exclusivo(() => comTelegram(conta, async (client) => mapearConversasTelegram(await dialogos(client, conta), paraEnvio)));
}

async function atualizarFontesTelegram(conta: Conta) {
  return salvarFontesTelegram(conta, await listarConversasTelegram(conta, false));
}

export async function listarFontesTelegram() {
  const conta = contaSalva();
  if (!conta) return { grupos: [], lista_anterior: false };
  let grupos = fontesRecentes(conta.session);
  let lista_anterior = false;
  try {
    grupos ??= await atualizarFontesTelegram(conta);
  } catch (erro) {
    const anterior = estado.pegaTelegramFontes;
    if (!anterior || anterior.sessao !== conta.session) throw erro;
    grupos = anterior.grupos;
    lista_anterior = true;
  }
  const destinos = destinosTelegram();
  return { grupos: grupos.filter((g) => !fonteEhDestino(g, destinos)).map(({ username, ...g }) => g), lista_anterior };
}

export async function gruposTelegram(paraEnvio = false): Promise<GrupoTelegram[]> {
  const conta = contaSalva();
  if (!conta) return [];
  if (paraEnvio) {
    if (estado.pegaTelegramOcupado) {
      const recentes = destinosRecentes(conta.session);
      if (recentes) return recentes;
    }
    const grupos = (await listarConversasTelegram(conta, true)).map(({ username, ...g }) => g);
    estado.pegaTelegramDestinos = { sessao: conta.session, expira: Date.now() + 120_000, grupos };
    return grupos;
  }

  return (await listarFontesTelegram()).grupos;
}

export async function selecionarTelegram(id: string, ativo: boolean) {
  if (!/^-\d{1,20}$/.test(id)) throw new Error("Grupo ou canal inválido.");
  const db = banco();
  if (!ativo) {
    db.prepare("DELETE FROM telegram_espelho WHERE chat_id = ?").run(id);
    return;
  }
  const conta = contaSalva();
  if (!conta) throw new Error("Conecte sua conta do Telegram.");
  const desde = inicioEspelhamento();
  const grupos = fontesRecentes(conta.session) ?? await atualizarFontesTelegram(conta);
  if (contaSalva()?.session !== conta.session) throw new Error("Conecte sua conta do Telegram.");
  const grupo = grupos.find((g) => g.id === id);
  if (!grupo) throw new Error("Grupo ou canal indisponível na conta conectada. Atualize a lista.");
  if (fonteEhDestino(grupo, destinosTelegram())) throw new Error("Grupo já usado como destino do pega.");
  db.prepare("INSERT OR IGNORE INTO telegram_espelho (chat_id, nome, ultima_mensagem, desde_mensagem) VALUES (?, ?, 0, ?)").run(id, grupo.nome, desde);
}

async function imagemParaTelegram(oferta: Oferta) {
  if (oferta.imagem_url) return oferta.imagem_url;
  const url = oferta.url_original;
  if (!ehPaginaDeProduto(url)) return "";
  const metadados = await extrairMetadadosUrl(url);
  const imagem = metadados.imagemUrl;
  if (!imagem || !await urlPublica(imagem)) return "";
  getDb().prepare("UPDATE ofertas SET imagem_url = ? WHERE id = ? AND imagem_url = ''").run(imagem, oferta.id);
  return imagem;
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
    const { media } = await client.invoke(new Api.messages.GetWebPagePreview({ message: link }));
    if (!(media instanceof Api.MessageMediaWebPage) || !(media.webpage instanceof Api.WebPage) ||
        !(amazon ? urlProdutoAmazon(media.webpage.url) : urlShopeeBrasil(media.webpage.url)) || !(media.webpage.photo instanceof Api.Photo)) continue;
    const bytes = await client.downloadMedia(new Api.MessageMediaPhoto({ photo: media.webpage.photo }));
    if (Buffer.isBuffer(bytes)) {
      const jpeg = await normalizarFotoProdutoJpeg(bytes);
      if (jpeg) return jpeg;
    }
  }
}

const fotosRecentes = new Map<string, { expira: number; foto: Promise<Buffer | undefined> }>();

async function prepararFotoDaOferta(oferta: Oferta) {
  const imagem = await imagemParaTelegram(oferta).catch(() => "");
  const direta = imagem ? await baixarFotoProdutoJpeg(imagem).catch(() => undefined) : undefined;
  if (direta || (oferta.loja !== "amazon" && oferta.loja !== "shopee")) return direta;
  const conta = contaSalva();
  if (!conta) return;
  return exclusivo(() => comTelegram(conta, (conexao) => fotoDaPreviaProduto(conexao, oferta)), 15_000)
    .catch(() => undefined);
}

export function resolverFotoDaOferta(oferta: Oferta): Promise<Buffer | undefined> {
  const chave = `${oferta.id}:${oferta.url_afiliado}`;
  const agora = Date.now();
  const anterior = fotosRecentes.get(chave);
  if (anterior && anterior.expira > agora) return anterior.foto;
  for (const [id, item] of fotosRecentes) {
    if (item.expira <= agora) fotosRecentes.delete(id);
  }
  if (fotosRecentes.size >= 16) {
    const maisAntiga = fotosRecentes.keys().next().value;
    if (maisAntiga) fotosRecentes.delete(maisAntiga);
  }
  const item = { expira: agora + 120_000, foto: prepararFotoDaOferta(oferta).catch(() => undefined) };
  fotosRecentes.set(chave, item);
  void item.foto.then((foto) => {
    if (!foto && fotosRecentes.get(chave) === item) fotosRecentes.delete(chave);
  });
  return item.foto;
}

export async function enviarOfertaTelegram(destino: string, mensagem: string, oferta: Oferta) {
  const id = destino.slice("telegram:".length);
  const conta = contaSalva();
  if (!conta) return { ok: false, erro: "Conecte sua conta do Telegram em Fontes & Espelho." };
  let etapa = "preparar a oferta";
  try {
    const [texto, formattingEntities] = HTMLParser.parse(formatarParaTelegram(mensagem).html);
    const foto = texto.length <= 1024 ? await resolverFotoDaOferta(oferta) : undefined;
    etapa = "localizar o destino";
    await exclusivo(() => comTelegram(conta, async (client) => {
      if (contaSalva()?.session !== conta.session) throw new Error("SESSION_REVOKED");
      if (banco().prepare("SELECT 1 FROM telegram_espelho WHERE chat_id = ?").get(id)) {
        throw new Error("GRUPO_FONTE");
      }
      const grupo = await resolverDestinoTelegram(client, conta, id);
      if (!grupo) throw new Error("DESTINO_NAO_ENCONTRADO");
      if (!podeEnviar(grupo.entity)) throw new Error("SEM_PERMISSAO");
      const erroDeFoto = /WEBPAGE_(CURL_FAILED|MEDIA_EMPTY)|PHOTO_INVALID_DIMENSIONS|MEDIA_INVALID|CHAT_SEND_PHOTOS_FORBIDDEN|CHAT_SEND_MEDIA_FORBIDDEN/;
      if (foto) {
          try {
            etapa = "enviar a foto";
            await client.sendFile(grupo.inputEntity, { file: new CustomFile("oferta.jpg", foto.length, "", foto), caption: texto, formattingEntities });
            return;
          } catch (erro) {
            if (!(erro instanceof Error) || !erroDeFoto.test(erro.message)) throw erro;
          }
      }
      etapa = "publicar a mensagem";
      await client.sendMessage(grupo.inputEntity, { message: texto, formattingEntities });
    }), 15_000);
    return { ok: true };
  } catch (erro) {
    const mensagem = erro instanceof Error ? erro.message : "";
    if (mensagem === "GRUPO_FONTE") return { ok: false, erro: "Desative o espelhamento deste grupo antes de usá-lo como destino." };
    const codigo = mensagem.match(/\b(?:[A-Z][A-Z0-9]*_)+[A-Z0-9]+\b/)?.[0];
    const erros: Array<[RegExp, string]> = [
      [/DESTINO_NAO_ENCONTRADO|CHANNEL_PRIVATE|PEER_ID_INVALID/, "O canal cadastrado não está acessível pela conta conectada no Telegram."],
      [/SEM_PERMISSAO|CHAT_(WRITE|ADMIN|SEND_PLAIN)_FORBIDDEN|CHAT_ADMIN_REQUIRED|USER_BANNED_IN_CHANNEL/, "A conta conectada não tem permissão para publicar neste grupo ou canal."],
      [/SESSION_(REVOKED|EXPIRED)|AUTH_KEY_(UNREGISTERED|INVALID|DUPLICATED)/, "A sessão do Telegram expirou ou foi encerrada. Reconecte em Fontes & Espelho."],
      [/FLOOD_WAIT|SLOWMODE_WAIT|PEER_FLOOD/, "O Telegram limitou os envios. A oferta continua na fila."],
      [/ENTITY_BOUNDS_INVALID|ENTITIES_TOO_LONG|MESSAGE_TOO_LONG/, "O Telegram recusou a formatação ou o tamanho da mensagem."],
    ];
    const detalhe = mensagem.startsWith("Telegram ocupado") ? mensagem
      : erros.find(([padrao]) => padrao.test(mensagem))?.[1]
        || `Não foi possível ${etapa} no Telegram${codigo ? ` (${codigo})` : ""}. A oferta continua na fila.`;
    return { ok: false, erro: detalhe };
  }
}

function textoTelegram(mensagem: Api.Message) {
  const links = (mensagem.entities || [])
    .filter((e): e is Api.MessageEntityTextUrl => e instanceof Api.MessageEntityTextUrl)
    .map((e) => e.url);
  return [mensagem.message, ...links].filter(Boolean).join("\n").trim();
}

async function capturar(grupo: string, mensagem: Api.Message, aoImportar?: () => void) {
  if (mensagem.out) return;
  const texto = textoTelegram(mensagem);
  if (!texto) return;
  const origem_label = `Telegram · ${grupo}`;
  const app = (process.env.APP_URL || `http://127.0.0.1:${process.env.PORT || 3000}`).replace(/\/+$/, "");
  async function enviar(rota: string, dados: object) {
    const res = await fetch(`${app}${rota}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", [CABECALHO_INTERNO]: segredoInterno() },
      body: JSON.stringify({ texto, origem_label, ...dados }),
      signal: AbortSignal.timeout(90_000),
    });
    if (res.status === 201 && rota === "/api/v1/ofertas") aoImportar?.();
    if (!res.ok && res.status !== 409) throw new Error(`Importação de ${rota.endsWith("/ofertas") ? "oferta" : "cupom"} retornou HTTP ${res.status}`);
  }
  if (extrairUrls(texto).length) {
    await enviar("/api/v1/ofertas", { disparar: false, criado_em: new Date(mensagem.date * 1000).toISOString() });
  }
  if (/cupom|c[oó]digo|desconto|\b[A-Z]{2,}\d+[A-Z0-9]*\b/i.test(texto)) {
    await enviar("/api/cupons/capturar", {});
  }
}

async function fecharMonitorTelegram() {
  const monitor = estado.pegaTelegramMonitor;
  delete estado.pegaTelegramMonitor;
  if (monitor) await monitor.client.destroy();
}

async function clienteDoMonitor(conta: Conta, aoImportar?: () => void) {
  const atual = estado.pegaTelegramMonitor;
  if (atual?.sessao === conta.session && atual.client.connected) return atual.client;
  await fecharMonitorTelegram();
  const client = new TelegramClient(new StringSession(conta.session), conta.apiId, conta.apiHash, {
    connectionRetries: 2, requestRetries: 3, floodSleepThreshold: 0, autoReconnect: true,
  });
  client.setLogLevel(LogLevel.NONE);
  const monitor = { sessao: conta.session, client };
  client.addEventHandler((evento) => {
    if (estado.pegaTelegramMonitor !== monitor) return;
    const id = evento.chatId?.toString();
    if (!id || !banco().prepare("SELECT 1 FROM telegram_espelho WHERE chat_id = ?").get(id)) return;
    if (estado.pegaTelegramColetando) {
      estado.pegaTelegramColetaPendente = true;
      return;
    }
    void coletarTelegram(aoImportar).catch(() => {});
  }, new NewMessage({ incoming: true }));
  try {
    await client.connect();
    estado.pegaTelegramMonitor = monitor;
    return client;
  } catch (erro) {
    await client.destroy();
    throw erro;
  }
}

export async function coletarTelegram(aoImportar?: () => void) {
  if (estado.pegaTelegramOcupado || estado.pegaTelegramColetando) return;
  const db = banco();
  const selecionados = db.prepare("SELECT * FROM telegram_espelho").all() as Array<{
    chat_id: string; nome: string; ultima_mensagem: number; desde_mensagem: number;
  }>;
  const conta = selecionados.length ? contaSalva() : undefined;
  if (!conta) {
    await fecharMonitorTelegram();
    return;
  }

  estado.pegaTelegramColetando = true;
  const falhas: string[] = [];
  try {
    const lotes = await exclusivo(async () => {
      const client = await clienteDoMonitor(conta, aoImportar);
      const cache = estado.pegaTelegramDialogos;
      let grupos = cache?.sessao === conta.session && cache.expira > Date.now() ? cache.grupos : undefined;
      if (!grupos) {
        const conversas = await dialogos(client, conta);
        salvarFontesTelegram(conta, mapearConversasTelegram(conversas, false));
        grupos = estado.pegaTelegramDialogos!.grupos;
      }
      const destinos = destinosTelegram();
      const lotes: Array<{ origem: typeof selecionados[number]; mensagens: Api.Message[] }> = [];
      for (const origem of selecionados) {
        try {
          const grupo = grupos.get(origem.chat_id);
          if (!grupo) throw new Error("Grupo indisponível");
          if (ehDestino(grupo, destinos)) continue;

          const desde = Math.max(origem.desde_mensagem, inicioEspelhamento());
          const mensagens: Api.Message[] = [];
          // Lê da mais recente para a mais antiga e envia ao parser em ordem de publicação.
          for await (const mensagem of client.iterMessages(grupo.inputEntity)) {
            if (mensagem.date < desde || mensagem.id <= origem.ultima_mensagem) break;
            mensagens.push(mensagem);
          }
          mensagens.reverse();
          if (mensagens.length) lotes.push({ origem, mensagens });
        } catch (erro) {
          falhas.push(`${origem.nome} (${erro instanceof Error && erro.message === "Grupo indisponível" ? erro.message : "Falha na leitura de mensagens"})`);
        }
      }
      return lotes;
    });

    const cursorAtual = db.prepare("SELECT ultima_mensagem, desde_mensagem FROM telegram_espelho WHERE chat_id = ?");
    const atualizar = db.prepare("UPDATE telegram_espelho SET ultima_mensagem = ? WHERE chat_id = ? AND ultima_mensagem = ? AND desde_mensagem = ?");
    for (const { origem, mensagens } of lotes) {
      let cursor = origem.ultima_mensagem;
      try {
        for (const mensagem of mensagens) {
          const atual = cursorAtual.get(origem.chat_id) as { ultima_mensagem: number; desde_mensagem: number } | undefined;
          if (contaSalva()?.session !== conta.session || atual?.ultima_mensagem !== cursor || atual.desde_mensagem !== origem.desde_mensagem) break;
          if (mensagem.date >= origem.desde_mensagem) await capturar(origem.nome, mensagem, aoImportar);
          atualizar.run(mensagem.id, origem.chat_id, cursor, origem.desde_mensagem);
          cursor = mensagem.id;
        }
      } catch (erro) {
        const mensagem = erro instanceof Error ? erro.message : "";
        const detalhe = /^Importação de (oferta|cupom) retornou HTTP \d{3}$/.test(mensagem)
          ? mensagem
          : mensagem === "fetch failed" ? "Falha de conexão com a API local" : "Falha ao processar a mensagem";
        falhas.push(`${origem.nome} (${detalhe})`);
      }
    }
    estado.pegaTelegramErro = falhas.length ? `Falha ao coletar: ${falhas.join(", ")}.` : "";
  } catch {
    estado.pegaTelegramErro = "Falha ao acessar o Telegram. Confira a sessão conectada.";
  } finally {
    estado.pegaTelegramColetando = false;
    if (estado.pegaTelegramColetaPendente) {
      delete estado.pegaTelegramColetaPendente;
      void coletarTelegram(aoImportar).catch(() => {});
    }
  }
}
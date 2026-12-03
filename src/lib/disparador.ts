import {
  getConfigOperacao,
  getDb,
  gerarId,
  type Conexao,
  type Marca,
  type Oferta,
} from "./db";
import { formatarMensagemOferta } from "./parser";
import { detectarLoja, linkComTagDoUsuario, linkDeLojaOficial, lerTagMercadoLivre } from "./afiliado";
import { gerarLinkCurtoMercadoLivre, linkCurtoMercadoLivreGerado } from "./mercado-livre";
import { credenciaisShopee } from "./shopee-api";
import { enviarOfertaTelegram, resolverFotoDaOferta } from "./telegram-espelho";
import { DESTINO_X, textoOfertaX } from "./x-texto";
import { ENVIO_X_INCERTO, publicarOfertaX, statusX } from "./x-publicacao";
import { cabecalhosWhatsapp } from "./segredo-interno";

export interface ResultadoDisparo {
  ok: boolean;
  status: "enviado" | "simulado" | "erro" | "bloqueado";
  detalhe: string;
  mensagem: string;
  enviosCriados: number;
}

/** So link oficial de loja vai pro grupo (nunca pagina de agregador ou site qualquer). */
export function linkDeAgregador(url: string | null | undefined): boolean {
  return !linkDeLojaOficial(url);
}

const MSG_SEM_SUA_TAG =
  "O link dessa oferta nao tem a SUA tag de afiliado (ou e um link curto gerado por outra pessoa). Ela foi bloqueada para nao postar sem a sua comissao. Confira suas tags em Afiliados.";

/** Motivo para bloquear o envio, ou null se o link e de loja oficial e tem a sua tag. */
export function motivoBloqueioLink(oferta: Oferta, marca: Marca | undefined): string | null {
  if (linkDeAgregador(oferta.url_afiliado)) return MSG_LINK_AGREGADOR;
  const comTag = linkComTagDoUsuario(oferta.url_afiliado, marca, {
    shopeeApiAtiva: Boolean(credenciaisShopee()),
    urlOriginal: oferta.url_original,
  });
  return comTag ? null : MSG_SEM_SUA_TAG;
}

async function encurtarOfertaMercadoLivre(oferta: Oferta, marca?: Marca) {
  if (detectarLoja(oferta.url_afiliado) !== "mercadolivre") return;
  const tag = lerTagMercadoLivre(marca?.mercadolivre_tag);
  if (!tag.word || linkCurtoMercadoLivreGerado(oferta.url_afiliado, tag.word)) return;
  const curto = await gerarLinkCurtoMercadoLivre(oferta.url_original || oferta.url_afiliado, tag.word)
    || await gerarLinkCurtoMercadoLivre(oferta.url_afiliado, tag.word);
  if (!curto) return;
  const troca = getDb().prepare("UPDATE ofertas SET url_afiliado = ? WHERE id = ? AND url_afiliado = ?")
    .run(curto, oferta.id, oferta.url_afiliado);
  if (troca.changes) oferta.url_afiliado = curto;
}

const MSG_LINK_AGREGADOR =
  "Essa oferta nao tem link oficial de loja (Amazon, Mercado Livre, Shopee ou AliExpress). Ela foi bloqueada para nao postar link sem a sua comissao.";

/** Texto padrao de quando o modo teste segura um envio. */
export const MSG_MODO_TESTE = "Modo teste ativo: nada foi enviado de verdade (registrado como simulado).";

/** Modo teste ligado? Todo envio pro WhatsApp tem que perguntar isso antes de sair. */
export function emModoTeste(): boolean {
  return getConfigOperacao().modo_teste;
}

/** Fuso das travas. O servidor (ex.: Docker) costuma rodar em UTC; o horario do painel e o do Brasil. */
const FUSO = process.env.PEGA_FUSO || "America/Sao_Paulo";

/** Hora, minuto e segundo de agora no fuso das travas. */
function relogioNoFuso(): { h: number; m: number; s: number } {
  try {
    const partes = new Intl.DateTimeFormat("en-GB", {
      timeZone: FUSO,
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    }).formatToParts(new Date());
    const v = (t: string) => Number(partes.find((p) => p.type === t)?.value) || 0;
    return { h: v("hour") % 24, m: v("minute"), s: v("second") };
  } catch {
    const d = new Date();
    return { h: d.getHours(), m: d.getMinutes(), s: d.getSeconds() };
  }
}

/** Meia-noite de hoje (no fuso das travas), em ISO, para contar os envios do dia. */
export function inicioDoDiaISO(): string {
  const { h, m, s } = relogioNoFuso();
  const agora = Date.now();
  const desde = ((h * 60 + m) * 60 + s) * 1000 + (agora % 1000);
  return new Date(agora - desde).toISOString();
}

function minutosDe(hhmm: string, padrao: number): number {
  const m = /^(\d{1,2}):(\d{2})$/.exec((hhmm || "").trim());
  if (!m) return padrao;
  return Math.min(23, Number(m[1])) * 60 + Math.min(59, Number(m[2]));
}

/** Dentro da janela de envio? Aceita janela que vira a meia-noite (ex.: 18:00–02:00). */
function dentroDaJanela(inicio: string, fim: string): boolean {
  const { h, m } = relogioNoFuso();
  const atual = h * 60 + m;
  const ini = minutosDe(inicio, 0);
  const fi = minutosDe(fim, 23 * 60 + 59);
  if (ini === fi) return true;
  return ini < fi ? atual >= ini && atual < fi : atual >= ini || atual < fi;
}

let enviosDeGrupoEmCurso = 0;

function contarEnviosHoje(): number {
  const row = getDb()
    .prepare("SELECT COUNT(*) as total FROM envios WHERE status IN ('enviado', 'simulado') AND criado_em >= ?")
    .get(inicioDoDiaISO()) as { total: number };
  return row.total;
}

/** Segundos que ainda faltam para respeitar o intervalo minimo entre envios (0 = pode enviar). */
export function segundosParaProximoEnvio(intervaloSeg: number, destino?: string): number {
  if (!(intervaloSeg > 0)) return 0;
  const filtro = destino === undefined ? [] : [destino];
  const row = getDb().prepare(
    `SELECT MAX(criado_em) as ultimo FROM envios WHERE status IN ('enviado', 'simulado')${filtro.length ? " AND destino = ?" : ""}`
  ).get(...filtro) as { ultimo: string | null };
  const ultimo = row?.ultimo ? Date.parse(row.ultimo) : 0;
  if (!ultimo) return 0;
  const falta = intervaloSeg * 1000 - (Date.now() - ultimo);
  return falta > 0 ? Math.ceil(falta / 1000) : 0;
}

async function enviarParaConexao(
  conexao: Conexao,
  mensagem: string,
  imagemUrl: string,
  foto?: Buffer
): Promise<{ ok: boolean; detalhe: string }> {
  try {
    if (conexao.tipo === "telegram") {
      if (!conexao.token || !conexao.destino) {
        return { ok: false, detalhe: "Token ou Chat ID do Telegram nao configurado." };
      }
      // Legenda de foto no Telegram vai ate 1024 caracteres: passou disso, manda so o texto.
      const comFoto = Boolean(imagemUrl) && mensagem.length <= 1024;
      const enviarTelegram = async (markdown: boolean) => {
        const endpoint = `https://api.telegram.org/bot${conexao.token}/${comFoto ? "sendPhoto" : "sendMessage"}`;
        const body: Record<string, unknown> = comFoto
          ? { chat_id: conexao.destino, photo: imagemUrl, caption: mensagem }
          : { chat_id: conexao.destino, text: mensagem, disable_web_page_preview: false };
        if (markdown) body.parse_mode = "Markdown";
        const res = await fetch(endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
        const data = (await res.json().catch(() => ({}))) as { ok?: boolean; description?: string };
        return { ok: Boolean(res.ok && data.ok), detalhe: data.description || `Telegram HTTP ${res.status}` };
      };
      let r = await enviarTelegram(true);
      // "_" do link (matt_word, aff_short_key) quebra o Markdown: manda de novo sem formatacao
      if (!r.ok && /parse entities/i.test(r.detalhe)) r = await enviarTelegram(false);
      return r.ok ? { ok: true, detalhe: "Enviado via Telegram Bot API." } : { ok: false, detalhe: r.detalhe };
    }

    if (conexao.tipo === "whatsapp_evolution") {
      if (!conexao.endpoint || !conexao.instancia || !conexao.token || !conexao.destino) {
        return { ok: false, detalhe: "Configure URL, instancia, apikey e grupo na Evolution API." };
      }
      const base = conexao.endpoint.replace(/\/+$/, "");
      const url = imagemUrl ? `${base}/message/sendMedia/${encodeURIComponent(conexao.instancia)}` : `${base}/message/sendText/${encodeURIComponent(conexao.instancia)}`;
      const res = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          apikey: conexao.token,
        },
        body: JSON.stringify(imagemUrl ? { number: conexao.destino, mediatype: "image", media: imagemUrl, caption: mensagem } : { number: conexao.destino, text: mensagem }),
      });
      if (!res.ok) {
        return { ok: false, detalhe: `Evolution API retornou HTTP ${res.status}.` };
      }
      return { ok: true, detalhe: "Enviado via Evolution API." };
    }

    if (conexao.tipo === "whatsapp_zapi") {
      if (!conexao.endpoint || !conexao.destino) {
        return { ok: false, detalhe: "Configure a URL da Z-API e o destino." };
      }
      const res = await fetch(conexao.endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(conexao.token ? { "Client-Token": conexao.token } : {}),
        },
        body: JSON.stringify({
          phone: conexao.destino,
          message: mensagem,
        }),
      });
      if (!res.ok) {
        return { ok: false, detalhe: `Z-API retornou HTTP ${res.status}.` };
      }
      return { ok: true, detalhe: "Enviado via Z-API." };
    }

    if (conexao.tipo === "whatsapp_baileys") {
      const base = (conexao.endpoint || process.env.WHATSAPP_URL || "http://127.0.0.1:4320").replace(/\/+$/, "");
      if (!conexao.destino) {
        return { ok: false, detalhe: "Informe o JID do grupo ou numero destino." };
      }
      const res = await fetch(`${base}/enviar`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...cabecalhosWhatsapp(conexao.token),
        },
        body: JSON.stringify({ destino: conexao.destino, texto: mensagem, ...(foto ? { imagem_base64: foto.toString("base64") } : {}) }),
      });
      if (!res.ok) {
        return { ok: false, detalhe: `Servico Baileys retornou HTTP ${res.status}.` };
      }
      return { ok: true, detalhe: "Enviado via WhatsApp QR (Baileys)." };
    }

    if (conexao.tipo === "webhook") {
      if (!conexao.endpoint) {
        return { ok: false, detalhe: "URL do webhook nao configurada." };
      }
      const res = await fetch(conexao.endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(conexao.token ? { Authorization: `Bearer ${conexao.token}` } : {}),
        },
        body: JSON.stringify({
          destino: conexao.destino,
          mensagem,
          imagem_url: imagemUrl,
        }),
      });
      if (!res.ok) {
        return { ok: false, detalhe: `Webhook retornou HTTP ${res.status}.` };
      }
      return { ok: true, detalhe: "Enviado via Webhook." };
    }

    return { ok: false, detalhe: "Tipo de conexao desconhecido." };
  } catch (err) {
    return {
      ok: false,
      detalhe: err instanceof Error ? err.message : "Falha na comunicacao externa.",
    };
  }
}

export async function dispararOferta(
  ofertaId: string,
  ignorarTravas = false
): Promise<ResultadoDisparo> {
  const db = getDb();
  const oferta = db
    .prepare("SELECT * FROM ofertas WHERE id = ?")
    .get(ofertaId) as Oferta | undefined;
  if (!oferta) {
    return {
      ok: false,
      status: "erro",
      detalhe: "Oferta nao encontrada.",
      mensagem: "",
      enviosCriados: 0,
    };
  }

  const marca = db
    .prepare("SELECT * FROM marcas WHERE id = ?")
    .get(oferta.marca_id) as Marca | undefined;
  if (!marca) {
    return {
      ok: false,
      status: "erro",
      detalhe: "Marca nao encontrada.",
      mensagem: "",
      enviosCriados: 0,
    };
  }

  const cfg = getConfigOperacao();
  await encurtarOfertaMercadoLivre(oferta, marca);
  const mensagem = formatarMensagemOferta(oferta, marca.template_mensagem);
  const bloqueioLink = motivoBloqueioLink(oferta, marca);
  if (bloqueioLink) {
    return { ok: false, status: "erro", detalhe: bloqueioLink, mensagem, enviosCriados: 0 };
  }

  // Travas de seguranca (anti-ban). Valem no modo teste tambem, senao a simulacao nao mostra o ritmo real.
  if (!ignorarTravas) {
    const bloqueio = checarTravas(oferta.id, mensagem);
    if (bloqueio) return bloqueio;
  }
  const conexoes = db
    .prepare("SELECT * FROM conexoes WHERE marca_id = ? AND ativa = 1")
    .all(marca.id) as unknown as Conexao[];

  if (!cfg.modo_teste && conexoes.length === 0) {
    return {
      ok: false,
      status: "erro",
      detalhe: "Nenhum destino: escolha os grupos do WhatsApp na Esteira ou cadastre uma conexao.",
      mensagem,
      enviosCriados: 0,
    };
  }

  if (cfg.modo_teste) {
    const destino = conexoes[0]?.destino || "simulacao-local";
    const canal = conexoes[0]?.tipo || "simulacao";
    const detalhe = cfg.modo_teste
      ? "Modo teste ativo — mensagem gerada e registrada sem disparar para grupos."
      : "Nenhuma conexao ativa vinculada a esta marca.";

    db.prepare(
      "INSERT INTO envios (id, oferta_id, conexao_id, canal, destino, status, detalhe, mensagem, criado_em) VALUES (?, ?, ?, ?, ?, 'simulado', ?, ?, ?)"
    ).run(
      gerarId("env"),
      oferta.id,
      conexoes[0]?.id || null,
      canal,
      destino,
      detalhe,
      mensagem,
      new Date().toISOString()
    );

    db.prepare("UPDATE ofertas SET status = 'enviada', enviada_em = ? WHERE id = ?").run(
      new Date().toISOString(),
      oferta.id
    );

    return {
      ok: true,
      status: "simulado",
      detalhe,
      mensagem,
      enviosCriados: 1,
    };
  }

  let sucessos = 0;
  let ultimoDetalhe = "";

  let fotoWhatsApp: Promise<Buffer | undefined> | undefined;
  for (const cnx of conexoes) {
    if (cnx.tipo === "whatsapp_baileys") fotoWhatsApp ??= resolverFotoDaOferta(oferta);
    const r = await enviarParaConexao(cnx, mensagem, oferta.imagem_url,
      cnx.tipo === "whatsapp_baileys" ? await fotoWhatsApp : undefined);
    db.prepare(
      "INSERT INTO envios (id, oferta_id, conexao_id, canal, destino, status, detalhe, mensagem, criado_em) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
    ).run(
      gerarId("env"),
      oferta.id,
      cnx.id,
      cnx.tipo,
      cnx.destino || cnx.nome,
      r.ok ? "enviado" : "erro",
      r.detalhe,
      mensagem,
      new Date().toISOString()
    );
    if (r.ok) sucessos++;
    ultimoDetalhe = r.detalhe;
  }

  if (sucessos > 0) {
    db.prepare("UPDATE ofertas SET status = 'enviada', enviada_em = ? WHERE id = ?").run(
      new Date().toISOString(),
      oferta.id
    );
  }

  return {
    ok: sucessos > 0,
    status: sucessos > 0 ? "enviado" : "erro",
    detalhe:
      sucessos > 0
        ? `Enviada para ${sucessos} de ${conexoes.length} conexao(oes).`
        : ultimoDetalhe || "Falha ao enviar para as conexoes.",
    mensagem,
    enviosCriados: conexoes.length,
  };
}

/** Trava anti-ban (limite diario + janela de horario + intervalo entre envios). Devolve o bloqueio ou null. */
export function checarTravas(ofertaId: string, mensagem: string, destino?: string): ResultadoDisparo | null {
  const db = getDb();
  const cfg = getConfigOperacao();
  const bloquear = (motivo: string, detalhe: string): ResultadoDisparo => {
    db.prepare(
      "INSERT INTO envios (id, oferta_id, conexao_id, canal, destino, status, detalhe, mensagem, criado_em) VALUES (?, ?, NULL, 'sistema', ?, 'bloqueado', ?, ?, ?)"
    ).run(gerarId("env"), ofertaId, destino || motivo, detalhe, mensagem, new Date().toISOString());
    return { ok: false, status: "bloqueado", detalhe, mensagem, enviosCriados: 1 };
  };
  if (contarEnviosHoje() + enviosDeGrupoEmCurso >= cfg.limite_diario) {
    return bloquear("limite", `Limite diario de ${cfg.limite_diario} envios atingido.`);
  }
  if (!dentroDaJanela(cfg.horario_inicio, cfg.horario_fim)) {
    return bloquear("horario", `Fora da janela de envio (${cfg.horario_inicio}–${cfg.horario_fim}).`);
  }
  const falta = segundosParaProximoEnvio(cfg.intervalo_segundos, destino);
  if (falta > 0) {
    // Nao grava no historico: o relogio tenta de novo sozinho e isso encheria o log.
    return {
      ok: false,
      status: "bloqueado",
      detalhe: `Intervalo de ${cfg.intervalo_segundos}s entre envios: faltam ${falta}s.`,
      mensagem,
      enviosCriados: 0,
    };
  }
  return null;
}

const WA_URL = (process.env.WHATSAPP_URL || "http://127.0.0.1:4320").replace(/\/+$/, "");
const enviosGrupoRecentes = new Map<string, number>();

export interface ResultadoDisparoGrupos {
  ok: boolean;
  status: "enviado" | "simulado" | "erro" | "bloqueado";
  detalhe: string;
  enviados: number;
  total: number;
  mensagem: string;
  imagem_url: string;
  resultados: { destino: string; ok: boolean; erro?: string; ignorado_duplicado?: boolean }[];
}

/** Posta a oferta direto nos grupos do WhatsApp (QR/Baileys). Usado pelo botao da Esteira e pelo Piloto. */
export async function dispararOfertaEmGrupos(
  ofertaId: string,
  destinosBrutos: string[],
  opcoes: { instancia?: string; mensagemCustom?: string; ignorarTravas?: boolean; tentativaManual?: boolean } = {}
): Promise<ResultadoDisparoGrupos | null> {
  const db = getDb();
  const oferta = db.prepare("SELECT * FROM ofertas WHERE id = ?").get(ofertaId) as Oferta | undefined;
  if (!oferta) return null;
  const marca = db.prepare("SELECT * FROM marcas WHERE id = ?").get(oferta.marca_id) as Marca | undefined;
  const templatePadrao =
    marca?.template_mensagem || "🔥 *{{titulo}}*\n\n💰 {{bloco_preco}}\n{{bloco_cupom}}\n\n🛒 {{link}}";
  const linkAnterior = oferta.url_afiliado;
  await encurtarOfertaMercadoLivre(oferta, marca);
  const custom = opcoes.mensagemCustom?.trim();
  const mensagem = (linkAnterior && linkAnterior !== oferta.url_afiliado
    ? custom?.replaceAll(linkAnterior, oferta.url_afiliado) : custom) || formatarMensagemOferta(oferta, templatePadrao);
  const destinos = Array.from(new Set(destinosBrutos.map((d) => d.trim()).filter(Boolean)));
  const base = {
    mensagem,
    imagem_url: oferta.imagem_url || "",
    total: destinos.length,
  };
  const bloqueioLink = motivoBloqueioLink(oferta, marca);
  if (bloqueioLink) {
    return { ...base, ok: false, status: "erro", detalhe: bloqueioLink, enviados: 0, resultados: [] };
  }

  const agora = Date.now();
  const resultados: ResultadoDisparoGrupos["resultados"] = [];
  let bloqueados = 0;
  const modoTeste = getConfigOperacao().modo_teste;
  let fotoLote: Promise<Buffer | undefined> | undefined;
  for (const destino of destinos) {
    const telegram = destino.startsWith("telegram:");
    const x = destino === DESTINO_X;
    let texto = mensagem;
    if (x) {
      const status = statusX();
      if (!status.conectado) {
        const erro = status.estado === "validando"
          ? "A sessão do X está sendo validada. Tente novamente em instantes."
          : status.estado === "reautenticacao_necessaria"
            ? "Publicações no X pausadas. Importe e valide uma sessão atualizada em Conexões."
            : status.estado === "falha_infraestrutura"
              ? "Publicações no X pausadas por uma falha do Chromium. Valide a conexão em Conexões."
              : "Conecte e valide uma sessão do X em Conexões antes de publicar.";
        resultados.push({ destino, ok: false, erro });
        continue;
      }
      try {
        texto = textoOfertaX(oferta, status.canal_url);
      } catch (erro) {
        resultados.push({ destino, ok: false, erro: erro instanceof Error ? erro.message : "Oferta inválida para o X." });
        continue;
      }
    }
    if (!opcoes.ignorarTravas) {
      const bloqueio = checarTravas(oferta.id, texto, destino);
      if (bloqueio) {
        resultados.push({ destino, ok: false, erro: bloqueio.detalhe });
        bloqueados++;
        continue;
      }
    }
    // Modo teste: registra como simulado e nao manda nada pro WhatsApp (vale pro clique manual tambem)
    if (modoTeste) {
      db.prepare(
        "INSERT INTO envios (id, oferta_id, conexao_id, canal, destino, status, detalhe, mensagem, criado_em) VALUES (?, ?, NULL, ?, ?, 'simulado', ?, ?, ?)"
      ).run(gerarId("env"), oferta.id, x ? "x" : telegram ? "telegram" : "whatsapp_baileys", destino, MSG_MODO_TESTE, texto, new Date().toISOString());
      resultados.push({ destino, ok: true });
      continue;
    }
    const chave = `${oferta.id}::${destino}`;
    if (agora - (enviosGrupoRecentes.get(chave) || 0) < 8000) {
      resultados.push({ destino, ok: true, ignorado_duplicado: true });
      continue;
    }
    enviosGrupoRecentes.set(chave, agora);
    enviosDeGrupoEmCurso++;
    try {
      if (x) {
        const ultimo = db.prepare("SELECT detalhe, status FROM envios WHERE oferta_id = ? AND destino = ? AND status <> 'simulado' ORDER BY (status = 'enviado') DESC, criado_em DESC LIMIT 1")
          .get(oferta.id, destino) as { detalhe: string; status: string } | undefined;
        if (ultimo?.status === "enviado" || (!opcoes.tentativaManual && ultimo?.detalhe === ENVIO_X_INCERTO)) {
          enviosGrupoRecentes.delete(chave);
          resultados.push({ destino, ok: false, erro: ultimo.status === "enviado" ? "Esta oferta já foi publicada no X." : ENVIO_X_INCERTO });
          continue;
        }
        const tentativa = gerarId("env");
        db.prepare(
          "INSERT INTO envios (id, oferta_id, conexao_id, canal, destino, status, detalhe, mensagem, criado_em) VALUES (?, ?, NULL, 'x', ?, 'erro', ?, ?, ?)"
        ).run(tentativa, oferta.id, destino, ENVIO_X_INCERTO, texto, new Date().toISOString());
        const envio = await publicarOfertaX(texto, await (fotoLote ??= resolverFotoDaOferta(oferta)));
        if (!envio.ok) enviosGrupoRecentes.delete(chave);
        resultados.push({ destino, ...envio });
        db.prepare("UPDATE envios SET status = ?, detalhe = ?, criado_em = ? WHERE id = ?")
          .run(envio.ok ? "enviado" : "erro", envio.ok ? "Publicado no X." : envio.erro, new Date().toISOString(), tentativa);
        continue;
      }
      if (telegram) {
        const envio = await enviarOfertaTelegram(destino, mensagem, oferta);
        if (!envio.ok) enviosGrupoRecentes.delete(chave);
        resultados.push({ destino, ...envio });
        db.prepare(
          "INSERT INTO envios (id, oferta_id, conexao_id, canal, destino, status, detalhe, mensagem, criado_em) VALUES (?, ?, NULL, 'telegram', ?, ?, ?, ?, ?)"
        ).run(gerarId("env"), oferta.id, destino, envio.ok ? "enviado" : "erro",
          envio.ok ? "Enviado pela conta conectada do Telegram." : envio.erro || "Falha no envio.", mensagem, new Date().toISOString());
        continue;
      }
      try {
        const foto = await (fotoLote ??= resolverFotoDaOferta(oferta));
        const res = await fetch(`${WA_URL}/enviar`, {
          method: "POST",
          headers: { "Content-Type": "application/json", ...cabecalhosWhatsapp() },
          body: JSON.stringify({
            destino,
            texto: mensagem,
            ...(opcoes.instancia ? { instancia: opcoes.instancia } : {}),
            ...(foto ? { imagem_base64: foto.toString("base64") } : {}),
          }),
        });
        const d = (await res.json().catch(() => ({}))) as { ok?: boolean; erro?: string };
        const ok = Boolean(res.ok && d.ok);
        resultados.push({ destino, ok, erro: d.erro });
        db.prepare(
          "INSERT INTO envios (id, oferta_id, conexao_id, canal, destino, status, detalhe, mensagem, criado_em) VALUES (?, ?, NULL, 'whatsapp_baileys', ?, ?, ?, ?, ?)"
        ).run(
          gerarId("env"),
          oferta.id,
          destino,
          ok ? "enviado" : "erro",
          ok ? "Enviado direto para grupo via WhatsApp QR." : d.erro || "Falha no envio.",
          mensagem,
          new Date().toISOString()
        );
      } catch (e) {
        enviosGrupoRecentes.delete(chave);
        resultados.push({
          destino,
          ok: false,
          erro: "WhatsApp nao respondeu. Ele esta conectado? (rode npm run tudo)",
        });
      }
    } finally {
      enviosDeGrupoEmCurso--;
    }
  }

  const enviados = resultados.filter((r) => r.ok && !r.ignorado_duplicado).length;
  if (enviados > 0) {
    db.prepare("UPDATE ofertas SET status = 'enviada', enviada_em = ? WHERE id = ?").run(
      new Date().toISOString(),
      oferta.id
    );
  }
  const primeiroErro = resultados.find((r) => !r.ok)?.erro;
  return {
    ...base,
    ok: resultados.some((r) => r.ok),
    status: enviados > 0 ? (modoTeste ? "simulado" : "enviado") : bloqueados ? "bloqueado" : "erro",
    detalhe:
      enviados > 0
        ? modoTeste
          ? `${MSG_MODO_TESTE} ${enviados} de ${destinos.length} grupo(s).`
          : `Enviada em ${enviados} de ${destinos.length} grupo(s).`
        : primeiroErro || "Nenhum novo envio foi registrado.",
    enviados,
    resultados,
  };
}

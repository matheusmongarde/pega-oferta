import {
  getConfigOperacao,
  getDb,
  gerarId,
  type Conexao,
  type Marca,
  type Oferta,
} from "./db";
import { formatarParaTelegram } from "./telegram-formatacao";
import { formatarMensagemOferta } from "./parser";
import { fotoParaAnexar, imagemParaPublicar } from "./foto-produto";
import { gerarLinkCurtoMercadoLivre, preferirLinkCurtoMercadoLivre } from "./mercado-livre";
import { metodoLinksMercadoLivre } from "./db-v4";
import { linkDoDestino } from "./rastreio";
import { EnderecoBloqueado, fetchConexao } from "./rede-segura";
import { converterLinkAfiliado, detectarLoja, ehPaginaDeProduto, lerTagMercadoLivre, linkComTagDoUsuario, linkDeLojaOficial } from "./afiliado";
import { credenciaisShopee } from "./shopee-api";
import { cabecalhosWhatsapp } from "./segredo-interno";
import { PREFIXO_BUFFER, publicarOfertaNoBuffer } from "./buffer";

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

const MSG_LINKBUILDER_PENDENTE =
  "O Linkbuilder do Mercado Livre não gerou o link curto. Confira o login e a etiqueta em Contas de Afiliado.";

function etiquetaLinkbuilder(oferta: Oferta, marca?: Marca): string {
  if (detectarLoja(oferta.url_afiliado) !== "mercadolivre" || !ehPaginaDeProduto(oferta.url_afiliado)) return "";
  const tag = lerTagMercadoLivre(marca?.mercadolivre_tag);
  const metodo = metodoLinksMercadoLivre();
  return metodo === "tags" || (!metodo && tag.completa) ? "" : tag.word;
}

function aplicarTagMercadoLivre(oferta: Oferta, marca?: Marca) {
  if (!marca || oferta.loja !== "mercadolivre" || !metodoLinksMercadoLivre()) return;
  const produto = [oferta.url_original, oferta.url_afiliado]
    .find((url) => detectarLoja(url) === "mercadolivre" && ehPaginaDeProduto(url));
  if (produto) oferta.url_afiliado = converterLinkAfiliado(produto, marca).urlAfiliado;
}

/** Motivo para bloquear o envio, ou null se o link e de loja oficial e tem a sua tag. */
export function motivoBloqueioLink(oferta: Oferta, marca: Marca | undefined): string | null {
  if (linkDeAgregador(oferta.url_afiliado)) return MSG_LINK_AGREGADOR;
  const comTag = linkComTagDoUsuario(oferta.url_afiliado, marca, {
    shopeeApiAtiva: Boolean(credenciaisShopee()),
    urlOriginal: oferta.url_original,
  });
  return comTag ? null : MSG_SEM_SUA_TAG;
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
export function dentroDaJanela(inicio: string, fim: string): boolean {
  const { h, m } = relogioNoFuso();
  const atual = h * 60 + m;
  const ini = minutosDe(inicio, 0);
  const fi = minutosDe(fim, 23 * 60 + 59);
  if (ini === fi) return true;
  return ini < fi ? atual >= ini && atual < fi : atual >= ini || atual < fi;
}

let enviosEmCurso = 0;

function contarEnviosHoje(): number {
  const row = getDb()
    .prepare("SELECT COUNT(*) as total FROM envios WHERE status IN ('enviado', 'simulado') AND criado_em >= ?")
    .get(inicioDoDiaISO()) as { total: number };
  return row.total;
}

/** Segundos que ainda faltam para respeitar o intervalo minimo entre envios (0 = pode enviar). */
export function segundosParaProximoEnvio(intervaloSeg: number, destino?: string): number {
  if (!(intervaloSeg > 0)) return 0;
  const row = getDb()
    .prepare(`SELECT MAX(criado_em) as ultimo FROM envios WHERE status IN ('enviado', 'simulado')${destino ? " AND destino = ?" : ""}`)
    .get(...(destino ? [destino] : [])) as { ultimo: string | null };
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
      const formato = formatarParaTelegram(mensagem);
      const comFoto = Boolean(foto || imagemUrl) && formato.texto.length <= 1024;
      const enviarTelegram = async () => {
        const endpoint = `https://api.telegram.org/bot${conexao.token}/${comFoto ? "sendPhoto" : "sendMessage"}`;
        const body: Record<string, unknown> = comFoto
          ? { chat_id: conexao.destino, photo: imagemUrl, caption: formato.html, parse_mode: "HTML" }
          : { chat_id: conexao.destino, text: formato.html, parse_mode: "HTML", disable_web_page_preview: false };
        const multipart = comFoto && foto ? new FormData() : undefined;
        if (multipart && foto) {
          multipart.set("chat_id", conexao.destino);
          multipart.set("caption", formato.html);
          multipart.set("photo", new Blob([new Uint8Array(foto)], { type: "image/jpeg" }), "oferta.jpg");
          multipart.set("parse_mode", "HTML");
        }
        const res = await fetch(endpoint, {
          method: "POST",
          ...(multipart ? { body: multipart } : {
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
          }),
        });
        const data = (await res.json().catch(() => ({}))) as { ok?: boolean; description?: string };
        return { ok: Boolean(res.ok && data.ok), detalhe: data.description || `Telegram HTTP ${res.status}` };
      };
      const r = await enviarTelegram();
      return r.ok ? { ok: true, detalhe: "Enviado via Telegram Bot API." } : { ok: false, detalhe: r.detalhe };
    }

    if (conexao.tipo === "whatsapp_evolution") {
      if (!conexao.endpoint || !conexao.instancia || !conexao.token || !conexao.destino) {
        return { ok: false, detalhe: "Configure URL, instancia, apikey e grupo na Evolution API." };
      }
      const base = conexao.endpoint.replace(/\/+$/, "");
      const url = imagemUrl ? `${base}/message/sendMedia/${encodeURIComponent(conexao.instancia)}` : `${base}/message/sendText/${encodeURIComponent(conexao.instancia)}`;
      const res = await fetchConexao(url, {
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
      const res = await fetchConexao(conexao.endpoint, {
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
        body: JSON.stringify({
          destino: conexao.destino,
          texto: mensagem,
          ...(foto ? { imagem_base64: foto.toString("base64") } : { imagem_url: imagemUrl }),
        }),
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
      const res = await fetchConexao(conexao.endpoint, {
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
      detalhe: err instanceof EnderecoBloqueado ? "Endereço local ou da rede interna bloqueado. Se a sua API roda na sua rede, coloque PEGA_PERMITIR_ENDPOINT_LOCAL=1 no .env e reinicie." : err instanceof Error ? err.message : "Falha na comunicacao externa.",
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

  aplicarTagMercadoLivre(oferta, marca);
  const cfg = getConfigOperacao();
  const mensagem = formatarMensagemOferta(oferta, marca.template_mensagem);
  const etiqueta = etiquetaLinkbuilder(oferta, marca);
  const bloqueioLink = etiqueta ? null : motivoBloqueioLink(oferta, marca);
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
  const enviosDaOferta = db.prepare(
    "SELECT 1 FROM envios WHERE oferta_id = ? AND conexao_id = ? AND status = ?"
  );

  if (!cfg.modo_teste && conexoes.length === 0) {
    return {
      ok: false,
      status: "erro",
      detalhe: "Nenhum destino: escolha os grupos do WhatsApp na Esteira ou cadastre uma conexao.",
      mensagem,
      enviosCriados: 0,
    };
  }

  const curto = etiqueta ? await gerarLinkCurtoMercadoLivre(oferta.url_afiliado, etiqueta).catch(() => undefined)
    : oferta.loja === "mercadolivre" ? await preferirLinkCurtoMercadoLivre(oferta.url_afiliado) : oferta.url_afiliado;
  if (!curto) return { ok: false, status: "erro", detalhe: MSG_LINKBUILDER_PENDENTE, mensagem, enviosCriados: 0 };
  const textoEnvio = curto === oferta.url_afiliado ? mensagem
    : formatarMensagemOferta({ ...oferta, url_afiliado: curto }, marca.template_mensagem);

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
      textoEnvio,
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
      mensagem: textoEnvio,
      enviosCriados: 1,
    };
  }

  let sucessos = 0;
  let ultimoDetalhe = "";

  const imagemEnvio = await imagemParaPublicar(oferta);
  const foto = conexoes.some((cnx) => cnx.tipo === "whatsapp_baileys"
    || (cnx.tipo === "telegram" && formatarParaTelegram(textoEnvio).texto.length <= 1024))
    ? await fotoParaAnexar(oferta, imagemEnvio) : undefined;

  for (const cnx of conexoes) {
    if (cnx.tipo === "telegram" && enviosDaOferta.get(oferta.id, cnx.id, "enviado")) continue;
    const r = await enviarParaConexao(cnx, textoEnvio, imagemEnvio, foto);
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
      textoEnvio,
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
    mensagem: textoEnvio,
    enviosCriados: conexoes.length,
  };
}

/** Trava anti-ban (limite diario + janela de horario + intervalo entre envios). Devolve o bloqueio ou null. */
export function checarTravas(ofertaId: string, mensagem: string, destino?: string | null): ResultadoDisparo | null {
  const db = getDb();
  const cfg = getConfigOperacao();
  const bloquear = (destino: string, detalhe: string): ResultadoDisparo => {
    db.prepare(
      "INSERT INTO envios (id, oferta_id, conexao_id, canal, destino, status, detalhe, mensagem, criado_em) VALUES (?, ?, NULL, 'sistema', ?, 'bloqueado', ?, ?, ?)"
    ).run(gerarId("env"), ofertaId, destino, detalhe, mensagem, new Date().toISOString());
    return { ok: false, status: "bloqueado", detalhe, mensagem, enviosCriados: 1 };
  };
  if (contarEnviosHoje() >= cfg.limite_diario) {
    return bloquear("limite", `Limite diario de ${cfg.limite_diario} envios atingido.`);
  }
  if (!dentroDaJanela(cfg.horario_inicio, cfg.horario_fim)) {
    return bloquear("horario", `Fora da janela de envio (${cfg.horario_inicio}–${cfg.horario_fim}).`);
  }
  const falta = destino === null ? 0 : segundosParaProximoEnvio(cfg.intervalo_segundos, destino);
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
  opcoes: { instancia?: string; mensagemCustom?: string; ignorarTravas?: boolean } = {}
): Promise<ResultadoDisparoGrupos | null> {
  const db = getDb();
  const oferta = db.prepare("SELECT * FROM ofertas WHERE id = ?").get(ofertaId) as Oferta | undefined;
  if (!oferta) return null;
  const marca = db.prepare("SELECT * FROM marcas WHERE id = ?").get(oferta.marca_id) as Marca | undefined;
  aplicarTagMercadoLivre(oferta, marca);
  const templatePadrao =
    marca?.template_mensagem || "🔥 *{{titulo}}*\n\n💰 {{bloco_preco}}\n{{bloco_cupom}}\n\n🛒 {{link}}";
  const mensagem = opcoes.mensagemCustom?.trim() || formatarMensagemOferta(oferta, templatePadrao);
  const destinos = Array.from(new Set(destinosBrutos.map((d) => d.trim()).filter(Boolean)));
  const base = {
    mensagem,
    imagem_url: oferta.imagem_url || "",
    total: destinos.length,
  };
  const etiqueta = etiquetaLinkbuilder(oferta, marca);
  const bloqueioLink = etiqueta ? null : motivoBloqueioLink(oferta, marca);
  if (bloqueioLink) {
    return { ...base, ok: false, status: "erro", detalhe: bloqueioLink, enviados: 0, resultados: [] };
  }

  if (!opcoes.ignorarTravas) {
    const bloqueio = checarTravas(oferta.id, mensagem, destinos.length === 1 ? destinos[0] : null);
    if (bloqueio) return { ...base, ok: false, status: "bloqueado", detalhe: bloqueio.detalhe, enviados: 0, resultados: [] };
  }

  const agora = Date.now();
  const resultados: ResultadoDisparoGrupos["resultados"] = [];
  // Com as travas ligadas, um disparo pra varios grupos nao passa do limite do dia.
  const vagas = opcoes.ignorarTravas
    ? destinos.length
    : Math.max(0, getConfigOperacao().limite_diario - contarEnviosHoje());
  let usados = 0;
  let imagemPublicacao: Promise<string> | undefined;
  let fotoWhatsapp: Promise<Buffer | undefined> | undefined;
  const modoTeste = getConfigOperacao().modo_teste;
  for (const destino of destinos) {
    if (usados >= vagas || (!opcoes.ignorarTravas && contarEnviosHoje() + enviosEmCurso >= getConfigOperacao().limite_diario)) {
      resultados.push({ destino, ok: false, erro: "Limite diario de envios atingido." });
      continue;
    }
    if (!opcoes.ignorarTravas) {
      const falta = segundosParaProximoEnvio(getConfigOperacao().intervalo_segundos, destino);
      if (falta > 0) {
        resultados.push({ destino, ok: false, erro: `Intervalo entre envios: tente esse grupo daqui a ${falta}s.` });
        continue;
      }
    }
    const viaBuffer = destino.startsWith(PREFIXO_BUFFER);
    const viaTelegram = destino.startsWith("telegram:");
    const conexaoTelegram = viaTelegram ? db.prepare(
      "SELECT * FROM conexoes WHERE id = ? AND tipo = 'telegram' AND ativa = 1 AND marca_id = ?"
    ).get(destino.slice("telegram:".length), oferta.marca_id) as Conexao | undefined : undefined;
    if (viaTelegram && !conexaoTelegram) {
      resultados.push({ destino, ok: false, erro: "Conexão Telegram indisponível para esta marca." });
      continue;
    }
    if (conexaoTelegram && db.prepare(
      "SELECT 1 FROM envios WHERE oferta_id = ? AND conexao_id = ? AND status = ?"
    ).get(oferta.id, conexaoTelegram.id, modoTeste ? "simulado" : "enviado")) {
      resultados.push({ destino, ok: true, ignorado_duplicado: true });
      continue;
    }
    enviosEmCurso++;
    try {
      // Rastreamento: o link sai com a identificacao deste destino (tag, etiqueta, sub-ID)
      const infoDestino = db.prepare("SELECT nome, instancia FROM grupos_auto WHERE jid = ?").get(destino) as { nome: string; instancia: string } | undefined;
      const urlCanal = await linkDoDestino(oferta, destino, infoDestino?.nome || "", viaTelegram ? "telegram" : viaBuffer ? infoDestino?.instancia || "" : "whatsapp", etiqueta);
      if (!urlCanal) {
        resultados.push({ destino, ok: false, erro: MSG_LINKBUILDER_PENDENTE });
        continue;
      }
      const ofertaCanal = urlCanal === oferta.url_afiliado ? oferta : { ...oferta, url_afiliado: urlCanal };
      const mensagemCanal =
        urlCanal === oferta.url_afiliado
          ? mensagem
          : opcoes.mensagemCustom?.trim()
            ? mensagem.split(oferta.url_afiliado).join(urlCanal)
            : formatarMensagemOferta(ofertaCanal, templatePadrao);
      // Modo teste: registra como simulado e nao manda nada (WhatsApp ou outras redes; vale pro clique manual tambem)
      if (modoTeste) {
        db.prepare(
          "INSERT INTO envios (id, oferta_id, conexao_id, canal, destino, status, detalhe, mensagem, criado_em) VALUES (?, ?, ?, ?, ?, 'simulado', ?, ?, ?)"
        ).run(gerarId("env"), oferta.id, conexaoTelegram?.id || null, viaTelegram ? "telegram" : viaBuffer ? "buffer" : "whatsapp_baileys", destino, MSG_MODO_TESTE, mensagemCanal, new Date().toISOString());
        usados++;
        resultados.push({ destino, ok: true });
        continue;
      }
      const chave = `${oferta.id}::${destino}`;
      if (agora - (enviosGrupoRecentes.get(chave) || 0) < 8000) {
        resultados.push({ destino, ok: true, ignorado_duplicado: true });
        continue;
      }
      enviosGrupoRecentes.set(chave, agora);
      imagemPublicacao ??= imagemParaPublicar(oferta);
      const imagemEnvio = await imagemPublicacao;
      if (conexaoTelegram) {
        const foto = formatarParaTelegram(mensagemCanal).texto.length <= 1024 ? await fotoParaAnexar(oferta, imagemEnvio) : undefined;
        const r = await enviarParaConexao(conexaoTelegram, mensagemCanal, imagemEnvio, foto);
        if (r.ok) usados++;
        else enviosGrupoRecentes.delete(chave);
        resultados.push({ destino, ok: r.ok, erro: r.ok ? undefined : r.detalhe });
        db.prepare(
          "INSERT INTO envios (id, oferta_id, conexao_id, canal, destino, status, detalhe, mensagem, criado_em) VALUES (?, ?, ?, 'telegram', ?, ?, ?, ?, ?)"
        ).run(gerarId("env"), oferta.id, conexaoTelegram.id, destino, r.ok ? "enviado" : "erro", r.detalhe, mensagemCanal, new Date().toISOString());
        continue;
      }
      // Outras redes (Buffer): a rede do canal fica salva no destino da esteira (campo instancia)
      if (viaBuffer) {
        const rede = (db.prepare("SELECT instancia FROM grupos_auto WHERE jid = ?").get(destino) as { instancia: string } | undefined)?.instancia || "";
        const r = await publicarOfertaNoBuffer(destino.slice(PREFIXO_BUFFER.length), rede, { ...ofertaCanal, imagem_url: imagemEnvio }, mensagemCanal);
        if (r.ok) usados++;
        else enviosGrupoRecentes.delete(chave);
        resultados.push({ destino, ok: r.ok, erro: r.ok ? undefined : r.detalhe });
        db.prepare(
          "INSERT INTO envios (id, oferta_id, conexao_id, canal, destino, status, detalhe, mensagem, criado_em) VALUES (?, ?, NULL, 'buffer', ?, ?, ?, ?, ?)"
        ).run(gerarId("env"), oferta.id, destino, r.ok ? "enviado" : "erro", r.detalhe, mensagemCanal, new Date().toISOString());
        continue;
      }
      try {
        fotoWhatsapp ??= fotoParaAnexar(oferta, imagemEnvio);
        const foto = await fotoWhatsapp;
        const res = await fetch(`${WA_URL}/enviar`, {
          method: "POST",
          // O servico espera ate 25s uma reconexao e 60s o envio: passou disso, algo travou
          signal: AbortSignal.timeout(100_000),
          headers: { "Content-Type": "application/json", ...cabecalhosWhatsapp() },
          body: JSON.stringify({
            destino,
            texto: mensagemCanal,
            ...(opcoes.instancia ? { instancia: opcoes.instancia } : {}),
            ...(foto ? { imagem_base64: foto.toString("base64") }
              : imagemEnvio ? { imagem_url: imagemEnvio } : {}),
          }),
        });
        const d = (await res.json().catch(() => ({}))) as { ok?: boolean; erro?: string };
        const ok = Boolean(res.ok && d.ok);
        if (ok) usados++;
        resultados.push({ destino, ok, erro: d.erro });
        db.prepare(
          "INSERT INTO envios (id, oferta_id, conexao_id, canal, destino, status, detalhe, mensagem, criado_em) VALUES (?, ?, NULL, 'whatsapp_baileys', ?, ?, ?, ?, ?)"
        ).run(
          gerarId("env"),
          oferta.id,
          destino,
          ok ? "enviado" : "erro",
          ok ? "Enviado direto para grupo via WhatsApp QR." : d.erro || "Falha no envio.",
          mensagemCanal,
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
      enviosEmCurso--;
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
    status: enviados > 0 ? (modoTeste ? "simulado" : "enviado") : "erro",
    detalhe:
      enviados > 0
        ? modoTeste
          ? `${MSG_MODO_TESTE} ${enviados} de ${destinos.length} grupo(s).`
          : `Enviada em ${enviados} de ${destinos.length} grupo(s).`
        : primeiroErro || "WhatsApp nao respondeu. Ele esta conectado?",
    enviados,
    resultados,
  };
}

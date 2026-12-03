"use client";

import { DESTINO_X } from "@/lib/x-texto";

import Link from "next/link";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ArrowLeft, Check, Plus, Search } from "lucide-react";
import { Gaveta } from "@/components/ui/gaveta";

// Central de grupos no jeito do WhatsApp: lista de grupos a esquerda, "conversa" do grupo a direita.
// A conversa mostra as ofertas como mensagens: as que ja foram e as proximas a sair.

export type ModoGrupo = "manual" | "auto";

export interface GrupoCadastrado {
  jid: string;
  nome: string;
  instancia: string;
  nichos: string[];
  modo: ModoGrupo;
  desconto_min: number;
  por_ciclo: number;
  intervalo_envio_min: number;
  lojas: string[];
  preco_min: number;
  preco_max: number;
  ativo: boolean;
  postadas_hoje: number;
  na_fila: number;
  descartadas: number;
}

export interface GrupoWhatsapp {
  jid: string;
  nome: string;
  participantes: number;
  souAdmin?: boolean;
  instancia?: string;
  instancia_nome?: string;
}

export interface NumeroWhatsapp {
  id: string;
  nome: string;
  numero: string | null;
}

function rotuloNumero(n?: NumeroWhatsapp | null) {
  if (!n) return "WhatsApp";
  return n.numero ? `${n.nome} (final ${n.numero.slice(-4)})` : n.nome;
}

interface ItemEsteira {
  oferta_id: string;
  motivo: string;
  atualizado_em: string;
  titulo: string;
  loja: string;
  preco: number;
  desconto_pct: number | null;
  imagem_url: string;
  url_afiliado: string;
  mensagem: string;
}

interface Esteira {
  fila: ItemEsteira[];
  enviadas: ItemEsteira[];
  descartadas: ItemEsteira[];
  total: { fila: number; enviadas: number; descartadas: number };
}

const LOJAS = [
  { id: "amazon", nome: "Amazon" },
  { id: "mercadolivre", nome: "Mercado Livre" },
  { id: "shopee", nome: "Shopee" },
  { id: "aliexpress", nome: "AliExpress" },
];

const CORES_AVATAR = ["#0F766E", "#B45309", "#7C3AED", "#BE123C", "#1D4ED8", "#15803D", "#A16207", "#334155"];

function corDoGrupo(nome: string) {
  let h = 0;
  for (const c of nome) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return CORES_AVATAR[h % CORES_AVATAR.length];
}

function iniciais(nome: string) {
  const p = nome.trim().split(/\s+/).filter(Boolean);
  return ((p[0]?.[0] || "G") + (p[1]?.[0] || "")).toUpperCase();
}

function horaCurta(iso: string) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const hoje = new Date();
  const mesmoDia = d.toDateString() === hoje.toDateString();
  return mesmoDia
    ? d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })
    : d.toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
}

function moeda(v: number) {
  return v > 0 ? v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" }) : "";
}

/** *negrito*, _italico_, ~riscado~ e links, como o WhatsApp mostra. */
function TextoWhatsapp({ texto }: { texto: string }) {
  const linhas = texto.split("\n");
  return (
    <>
      {linhas.map((linha, i) => (
        <Fragment key={i}>
          {linha.split(/(\*[^*\n]+\*|_[^_\n]+_|~[^~\n]+~|https?:\/\/\S+)/g).map((parte, j) => {
            if (/^\*[^*]+\*$/.test(parte)) return <strong key={j}>{parte.slice(1, -1)}</strong>;
            if (/^_[^_]+_$/.test(parte)) return <em key={j}>{parte.slice(1, -1)}</em>;
            if (/^~[^~]+~$/.test(parte)) return <s key={j}>{parte.slice(1, -1)}</s>;
            if (/^https?:\/\//.test(parte))
              return (
                <a key={j} href={parte} target="_blank" rel="noreferrer" className="break-all text-[var(--wa-link)] underline">
                  {parte}
                </a>
              );
            return <Fragment key={j}>{parte}</Fragment>;
          })}
          {i < linhas.length - 1 && <br />}
        </Fragment>
      ))}
    </>
  );
}

async function api(metodo: "POST" | "PATCH" | "DELETE", corpo?: Record<string, unknown>, query = "") {
  const res = await fetch(`/api/grupos${query}`, {
    method: metodo,
    headers: { "Content-Type": "application/json" },
    body: corpo ? JSON.stringify(corpo) : undefined,
  });
  return res.json().catch(() => ({}));
}

function Avatar({ nome, grande = false }: { nome: string; grande?: boolean }) {
  return (
    <span
      aria-hidden
      className={`grid shrink-0 place-items-center rounded-full font-bold text-white ${
        grande ? "h-11 w-11 text-base" : "h-12 w-12 text-base"
      }`}
      style={{ backgroundColor: corDoGrupo(nome) }}
    >
      {iniciais(nome)}
    </span>
  );
}

/** Interruptor grande e claro: Ligado / Desligado. */
function Interruptor({ ligado, aoTrocar, rotulo }: { ligado: boolean; aoTrocar: () => void; rotulo: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={ligado}
      aria-label={rotulo}
      onClick={aoTrocar}
      className="flex items-center gap-3 rounded-full py-1 pl-1 pr-3 text-sm font-bold"
    >
      <span
        className={`relative inline-block h-8 w-14 shrink-0 rounded-full transition-colors ${
          ligado ? "bg-[var(--wa-verde)]" : "bg-linha-forte"
        }`}
      >
        <span
          className={`absolute left-1 top-1 h-6 w-6 rounded-full bg-white shadow transition-transform ${
            ligado ? "translate-x-6" : "translate-x-0"
          }`}
        />
      </span>
      <span className={ligado ? "text-tinta" : "text-tinta-2"}>{ligado ? "Ligado" : "Desligado"}</span>
    </button>
  );
}

function resumoDoGrupo(g: GrupoCadastrado, nomeNicho: (id: string) => string) {
  const nicho = g.nichos.length ? g.nichos.map(nomeNicho).join(", ") : "Todos os tipos de oferta";
  const partes = [nicho];
  if (g.desconto_min > 0) partes.push(`a partir de ${g.desconto_min}% de desconto`);
  if (g.preco_min > 0 || g.preco_max > 0)
    partes.push(g.preco_max > 0 ? `de R$ ${g.preco_min || 0} a R$ ${g.preco_max}` : `a partir de R$ ${g.preco_min}`);
  partes.push(`${g.por_ciclo} a cada ${g.intervalo_envio_min} min`);
  return partes.join(" · ");
}

// =====================================================================

export function CentralGrupos(props: {
  grupos: GrupoCadastrado[];
  nichos: Array<{ id: string; nome: string }>;
  gruposWa: GrupoWhatsapp[];
  waConectado: boolean;
  telegramConectado: boolean;
  xConectado: boolean;
  instanciaPadrao: string;
  /** Numeros de WhatsApp conectados (1, 2, 3, 4...). */
  numeros?: NumeroWhatsapp[];
  modoTeste: boolean;
  aoMudar: () => Promise<void>;
  aoAvisar: (texto: string, tipo?: "ok" | "alerta") => void;
  aoVerTodas: () => void;
}) {
  const { grupos, nichos, gruposWa, waConectado, telegramConectado, xConectado, aoMudar, aoAvisar } = props;
  const [selecionado, setSelecionado] = useState<string | null>(null);
  const [abertoNoCelular, setAbertoNoCelular] = useState(false);
  const [adicionando, setAdicionando] = useState(false);
  const [destinosTelegram, setDestinosTelegram] = useState<GrupoWhatsapp[]>([]);
  const [carregandoTelegram, setCarregandoTelegram] = useState(false);
  const [erroTelegram, setErroTelegram] = useState("");
  const [salvandoGrupo, setSalvandoGrupo] = useState(false);

  async function carregarDestinosTelegram() {
    setCarregandoTelegram(true);
    setErroTelegram("");
    try {
      const res = await fetch("/api/telegram/espelho?destinos=1");
      const dados = await res.json() as { grupos?: Array<{ id: string; nome: string; participantes?: number; admin: boolean }>; erro?: string };
      if (!res.ok) throw new Error(dados.erro || "Não foi possível consultar o Telegram.");
      setDestinosTelegram((dados.grupos || []).map((g) => ({
        jid: `telegram:${g.id}`, nome: g.nome, participantes: g.participantes ?? 0, souAdmin: g.admin,
      })));
    } catch (erro) {
      setErroTelegram(erro instanceof Error ? erro.message : "Não foi possível consultar o Telegram.");
    } finally {
      setCarregandoTelegram(false);
    }
  }
  const [busca, setBusca] = useState("");

  const infoWa = useMemo(() => new Map(gruposWa.map((g) => [g.jid, g])), [gruposWa]);
  const numeros = props.numeros || [];
  const variosNumeros = numeros.length > 1;
  const numeroPorId = (id?: string) => numeros.find((n) => n.id === id) || null;
  const nomeDe = (g: GrupoCadastrado) => g.nome || infoWa.get(g.jid)?.nome || "Grupo";
  const nomeNicho = (id: string) => nichos.find((n) => n.id === id)?.nome || id;

  // Abre o primeiro grupo sozinho
  useEffect(() => {
    if (!selecionado && grupos.length) setSelecionado(grupos[0].jid);
    if (selecionado && !grupos.some((g) => g.jid === selecionado)) setSelecionado(grupos[0]?.jid || null);
  }, [grupos, selecionado]);

  const atual = grupos.find((g) => g.jid === selecionado) || null;
  const jaTem = new Set(grupos.map((g) => g.jid));
  const paraAdicionar = [
    ...gruposWa,
    ...(telegramConectado ? destinosTelegram : []),
    ...(xConectado ? [{ jid: DESTINO_X, nome: "Perfil do X", participantes: 0, souAdmin: false }] : []),
  ]
    .filter((g) => !jaTem.has(g.jid))
    .filter((g) => g.nome.toLowerCase().includes(busca.trim().toLowerCase()))
    // mesmo grupo em 2 numeros aparece 1 vez so
    .filter((g, i, todos) => todos.findIndex((x) => x.jid === g.jid) === i);

  async function adicionar(g: GrupoWhatsapp) {
    setSalvandoGrupo(true);
    setErroTelegram("");
    try {
      const r = await api("POST", { jid: g.jid, nome: g.nome, instancia: g.jid === DESTINO_X || g.jid.startsWith("telegram:") ? "" : g.instancia || props.instanciaPadrao });
      if (!r.ok) throw new Error(r.erro || "Não foi possível adicionar o grupo.");
      setAdicionando(false);
      setBusca("");
      await aoMudar();
      setSelecionado(g.jid);
      setAbertoNoCelular(true);
    } catch (erro) {
      const mensagem = erro instanceof Error ? erro.message : "Não foi possível adicionar o grupo.";
      if (g.jid === DESTINO_X || g.jid.startsWith("telegram:")) setErroTelegram(mensagem);
      else aoAvisar(mensagem, "alerta");
    } finally {
      setSalvandoGrupo(false);
    }
  }

  return (
    <div className="caixa grid h-[calc(100dvh-330px)] min-h-[520px] grid-cols-1 overflow-hidden md:grid-cols-[320px_minmax(0,1fr)]">
      {/* ---------- LISTA DE GRUPOS ---------- */}
      <aside
        className={`flex min-h-0 flex-col border-linha md:border-r ${abertoNoCelular ? "hidden md:flex" : "flex"}`}
      >
        <div className="flex items-center justify-between gap-2 border-b border-linha px-4 py-3">
          <h2 className="text-base font-bold text-tinta">Seus grupos</h2>
          {(waConectado || telegramConectado || xConectado) ? (
            <button
              type="button"
              onClick={() => { setAdicionando(true); if (telegramConectado) void carregarDestinosTelegram(); }}
              className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[var(--wa-verde)] px-3.5 text-sm font-bold text-[var(--wa-verde-texto)] hover:brightness-95"
            >
              <Plus className="h-4 w-4" />
              Adicionar
            </button>
          ) : null}
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto">
          {!waConectado && !telegramConectado && !xConectado && (
            <div className="m-4 rounded-[12px] border border-linha bg-fundo p-4">
              <p className="text-sm font-bold text-tinta">Conecte WhatsApp, Telegram ou X</p>
              <p className="mt-1 text-sm text-tinta-2">Depois disso seus grupos aparecem aqui.</p>
              <Link
                href="/conexoes"
                className="mt-3 inline-flex h-10 items-center rounded-full bg-[var(--wa-verde)] px-4 text-sm font-bold text-[var(--wa-verde-texto)]"
              >
                Conectar WhatsApp
              </Link>
              <Link href="/fontes" className="ml-3 text-sm font-semibold underline">Conectar Telegram</Link>
            </div>
          )}

          {(waConectado || telegramConectado || xConectado) && grupos.length === 0 && (
            <div className="m-4 rounded-[12px] border border-linha bg-fundo p-4">
              <p className="text-sm font-bold text-tinta">Nenhum grupo ainda</p>
              <p className="mt-1 text-sm text-tinta-2">
                Toque em <strong>Adicionar</strong> e escolha um grupo ou canal que vai receber as ofertas.
              </p>
            </div>
          )}

          <ul>
            {grupos.map((g) => {
              const ativo = g.jid === selecionado;
              const ligado = g.modo === "auto";
              return (
                <li key={g.jid}>
                  <button
                    type="button"
                    onClick={() => {
                      setSelecionado(g.jid);
                      setAbertoNoCelular(true);
                    }}
                    className={`flex w-full items-center gap-3 px-4 py-3 text-left transition ${
                      ativo ? "bg-[var(--wa-selecionado)]" : "hover:bg-[var(--wa-hover)]"
                    }`}
                  >
                    <Avatar nome={nomeDe(g)} />
                    <span className="min-w-0 flex-1 border-b border-linha pb-3">
                      <span className="flex items-baseline justify-between gap-2">
                        <span className="truncate text-[15px] font-semibold text-tinta">{nomeDe(g)}</span>
                        <span className="num shrink-0 text-xs text-tinta-3">{g.postadas_hoje} hoje</span>
                      </span>
                      <span className="mt-0.5 flex items-center justify-between gap-2">
                        <span className={`truncate text-sm ${ligado ? "text-[var(--wa-ok)]" : "text-tinta-3"}`}>
                          {ligado ? "Envio automático ligado" : "Envio automático desligado"}
                          {g.jid === DESTINO_X ? " · X" : g.jid.startsWith("telegram:") ? " · Telegram" : variosNumeros ? ` · ${numeroPorId(g.instancia)?.numero?.slice(-4) ? `final ${numeroPorId(g.instancia)!.numero!.slice(-4)}` : numeroPorId(g.instancia)?.nome || ""}` : ""}
                        </span>
                        {g.na_fila > 0 && (
                          <span
                            className="num grid h-6 min-w-6 shrink-0 place-items-center rounded-full bg-[var(--wa-verde)] px-1.5 text-xs font-bold text-[var(--wa-verde-texto)]"
                            title={`${g.na_fila} ofertas prontas para enviar`}
                          >
                            {g.na_fila}
                          </span>
                        )}
                      </span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>

        <button
          type="button"
          onClick={props.aoVerTodas}
          className="border-t border-linha px-4 py-3 text-left text-sm font-semibold text-tinta-2 hover:bg-fundo hover:text-tinta"
        >
          Ver todas as ofertas que chegaram
        </button>
      </aside>

      {/* ---------- CONVERSA DO GRUPO ---------- */}
      <section className={`min-h-0 flex-col ${abertoNoCelular ? "flex" : "hidden md:flex"}`}>
        {atual ? (
          <ConversaDoGrupo
            key={atual.jid}
            grupo={atual}
            nome={nomeDe(atual)}
            membros={infoWa.get(atual.jid)?.participantes}
            nichos={nichos}
            nomeNicho={nomeNicho}
            numero={numeroPorId(atual.instancia) || numeros[0] || null}
            numerosDoGrupo={numeros.filter((n) => gruposWa.some((w) => w.jid === atual.jid && w.instancia === n.id))}
            waConectado={waConectado}
            telegramConectado={telegramConectado}
            xConectado={xConectado}
            modoTeste={props.modoTeste}
            aoVoltar={() => setAbertoNoCelular(false)}
            aoMudar={aoMudar}
            aoAvisar={aoAvisar}
          />
        ) : (
          <div className="grid flex-1 place-items-center bg-fundo p-8 text-center">
            <div>
              <p className="text-lg font-bold text-tinta">Escolha um grupo</p>
              <p className="mt-1 text-sm text-tinta-2">As ofertas dele aparecem aqui, como mensagens.</p>
            </div>
          </div>
        )}
      </section>

      <Gaveta
        aberta={adicionando}
        onFechar={() => setAdicionando(false)}
        titulo="Adicionar grupo"
        subtitulo="Escolha um grupo do WhatsApp ou um grupo ou canal do Telegram, ou o perfil do X para publicar ofertas."
      >
        <div className="pb-4">
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-tinta-3" />
            <input
              value={busca}
              onChange={(e) => setBusca(e.target.value)}
              placeholder="Procurar grupo"
              className="campo !h-11 !pl-9 text-[15px]"
            />
          </div>
          {carregandoTelegram && <p className="mt-3 text-xs text-tinta-3" role="status">Carregando destinos do Telegram…</p>}
          {erroTelegram && (
            <div className="mt-3 text-sm text-fogo" role="status">
              {erroTelegram} <button type="button" className="underline" onClick={() => void carregarDestinosTelegram()}>Atualizar lista</button>
            </div>
          )}
          {telegramConectado && <p className="mt-3 text-xs text-tinta-3">O Telegram lista os grupos e canais onde sua conta pode publicar e que estão fora do espelhamento.</p>}
          <ul className="mt-2">
            {paraAdicionar.length === 0 ? (
              <li className="py-8 text-center text-sm text-tinta-3">
                {carregandoTelegram ? "" : busca ? "Nenhum grupo com esse nome." : "Nenhum destino disponível para adicionar."}
              </li>
            ) : (
              paraAdicionar.map((g) => (
                <li key={g.jid}>
                  <button
                    type="button"
                    disabled={salvandoGrupo}
                    onClick={() => void adicionar(g)}
                    className="flex w-full items-center gap-3 py-2.5 text-left hover:bg-fundo"
                  >
                    <Avatar nome={g.nome} />
                    <span className="min-w-0 flex-1 border-b border-linha pb-2.5">
                      <span className="block truncate text-[15px] font-semibold text-tinta">{g.nome}</span>
                      <span className="num text-sm text-tinta-3">
                        {g.jid === DESTINO_X ? "X" : g.jid.startsWith("telegram:") ? "Telegram" : "WhatsApp"}{g.participantes ? ` · ${g.participantes} membros` : ""}{g.souAdmin ? " · você é admin" : ""}
                        {g.jid !== DESTINO_X && !g.jid.startsWith("telegram:") && variosNumeros ? ` · no ${rotuloNumero(numeroPorId(g.instancia))}` : ""}
                      </span>
                    </span>
                  </button>
                </li>
              ))
            )}
          </ul>
        </div>
      </Gaveta>
    </div>
  );
}

// =====================================================================

function ConversaDoGrupo(props: {
  grupo: GrupoCadastrado;
  nome: string;
  membros?: number;
  nichos: Array<{ id: string; nome: string }>;
  nomeNicho: (id: string) => string;
  numero: NumeroWhatsapp | null;
  numerosDoGrupo: NumeroWhatsapp[];
  waConectado: boolean;
  telegramConectado: boolean;
  xConectado: boolean;
  modoTeste: boolean;
  aoVoltar: () => void;
  aoMudar: () => Promise<void>;
  aoAvisar: (texto: string, tipo?: "ok" | "alerta") => void;
}) {
  const { grupo: g, nome, aoMudar, aoAvisar } = props;
  const telegram = g.jid.startsWith("telegram:");
  const x = g.jid === DESTINO_X;
  const [esteira, setEsteira] = useState<Esteira | null>(null);
  const [marcadas, setMarcadas] = useState<string[]>([]);
  const [enviando, setEnviando] = useState(false);
  const [configurando, setConfigurando] = useState(false);
  const [vendoIgnoradas, setVendoIgnoradas] = useState(false);
  const fimRef = useRef<HTMLDivElement>(null);
  const primeiraCarga = useRef(true);

  const carregar = useCallback(async () => {
    const res = await fetch(`/api/grupos?esteira=${encodeURIComponent(g.jid)}`);
    if (res.ok) setEsteira((await res.json()) as Esteira);
  }, [g.jid]);

  useEffect(() => {
    carregar();
    const id = window.setInterval(() => carregar().catch(() => {}), 8_000);
    return () => window.clearInterval(id);
  }, [carregar]);

  // Como no WhatsApp: abre no fim da conversa
  useEffect(() => {
    if (esteira && primeiraCarga.current) {
      primeiraCarga.current = false;
      fimRef.current?.scrollIntoView({ block: "end" });
    }
  }, [esteira]);

  const enviadas = useMemo(() => [...(esteira?.enviadas || [])].reverse(), [esteira]);
  const proximas = esteira?.fila || [];

  async function trocarAutomatico() {
    const ligar = g.modo !== "auto";
    if (ligar && !(x ? props.xConectado : telegram ? props.telegramConectado : props.waConectado) && !props.modoTeste) {
      aoAvisar(x ? "Confirme a sessão do X em Conexões." : telegram ? "Conecte o Telegram em Fontes & Espelho." : "Conecte o WhatsApp no menu Conexões.", "alerta");
      return;
    }
    await api("PATCH", { jid: g.jid, modo: ligar ? "auto" : "manual" });
    aoAvisar(
      ligar
        ? `Envio automático ligado: ${g.por_ciclo} oferta(s) a cada ${g.intervalo_envio_min} min em ${nome}.`
        : `Envio automático desligado em ${nome}. Agora só sai o que você enviar.`
    );
    await aoMudar();
  }

  async function enviar(ids: string[]) {
    if (!ids.length) return;
    setEnviando(true);
    try {
      const r = (await api("POST", {
        acao: "enviar", jid: g.jid, ...(ids.length === 1 ? { oferta_id: ids[0] } : { ofertas: ids }),
      })) as { enviadas?: number; detalhe?: string };
      const total = r.enviadas || 0;
      if (total === ids.length) {
        aoAvisar(`${total === 1 ? "Oferta enviada" : `${total} ofertas enviadas`} para ${nome}.`);
      } else {
        aoAvisar(`${total ? `${total} de ${ids.length} ofertas enviadas. ` : ""}${r.detalhe || "Não deu para enviar."}`, "alerta");
      }
    } catch {
      aoAvisar("Não foi possível confirmar o lote. Confira a fila do destino.", "alerta");
    } finally {
      setEnviando(false);
      setMarcadas([]);
    }
    await Promise.all([carregar(), aoMudar()]);
    fimRef.current?.scrollIntoView({ block: "end", behavior: "smooth" });
  }

  async function pular(ids: string[]) {
    setEsteira((e) => (e ? { ...e, fila: e.fila.filter((i) => !ids.includes(i.oferta_id)) } : e));
    setMarcadas([]);
    for (const id of ids) await api("POST", { acao: "descartar", jid: g.jid, oferta_id: id });
    await Promise.all([carregar(), aoMudar()]);
  }

  async function devolver(id: string) {
    await api("POST", { acao: "voltar", jid: g.jid, oferta_id: id });
    await Promise.all([carregar(), aoMudar()]);
  }

  function marcar(id: string) {
    setMarcadas((m) => (m.includes(id) ? m.filter((x) => x !== id) : [...m, id]));
  }

  return (
    <>
      {/* Cabecalho, como o topo de uma conversa */}
      <header className="flex flex-wrap items-center gap-3 border-b border-linha bg-superficie px-3 py-2.5 sm:px-4">
        <button
          type="button"
          onClick={props.aoVoltar}
          aria-label="Voltar para a lista de grupos"
          className="grid h-10 w-10 place-items-center rounded-full text-tinta hover:bg-rebaixo md:hidden"
        >
          <ArrowLeft className="h-5 w-5" />
        </button>
        <Avatar nome={nome} grande />
        <div className="min-w-0 flex-1">
          <p className="truncate text-[15px] font-bold text-tinta">{nome}</p>
          <p className="line-clamp-2 text-sm text-tinta-2">{resumoDoGrupo(g, props.nomeNicho)}</p>
          <p className="truncate text-xs text-tinta-3">Envia pelo {x ? "X" : telegram ? "Telegram" : rotuloNumero(props.numero)}</p>
        </div>
        <div className="flex w-full items-center justify-between gap-2 sm:w-auto sm:justify-end">
          <div className="flex items-center gap-1">
            <span className="text-sm text-tinta-2">Envio automático</span>
            <Interruptor ligado={g.modo === "auto"} aoTrocar={trocarAutomatico} rotulo="Envio automático" />
          </div>
          <button
            type="button"
            onClick={() => setConfigurando(true)}
            className="h-10 rounded-full border border-linha-forte px-4 text-sm font-semibold text-tinta hover:bg-rebaixo"
          >
            Configurar
          </button>
        </div>
      </header>

      {/* A conversa */}
      <div className="rolagem-wa min-h-0 flex-1 overflow-y-auto bg-[var(--wa-fundo)] px-3 py-4 sm:px-6">
        {props.modoTeste && (
          <p className="mx-auto mb-3 w-fit rounded-[8px] bg-[var(--wa-aviso)] px-3 py-1.5 text-center text-xs font-semibold text-[var(--wa-aviso-texto)]">
            Modo simulação: nada é enviado de verdade
          </p>
        )}

        {esteira === null ? (
          <p className="py-10 text-center text-sm text-tinta-3">Carregando...</p>
        ) : (
          <>
            {esteira.total.enviadas > enviadas.length && (
              <p className="mx-auto mb-3 w-fit rounded-[8px] bg-[var(--wa-selo)] px-3 py-1 text-xs text-[var(--wa-selo-texto)]">
                Mostrando as últimas {enviadas.length} de {esteira.total.enviadas} enviadas
              </p>
            )}
            {enviadas.length === 0 && (
              <p className="mx-auto mb-4 w-fit max-w-sm rounded-[8px] bg-[var(--wa-selo)] px-3 py-2 text-center text-sm text-[var(--wa-selo-texto)]">
                Nada foi enviado para este grupo ainda. As ofertas enviadas aparecem aqui, igual no WhatsApp.
              </p>
            )}

            {/* Mensagens ja enviadas */}
            <div className="space-y-2">
              {enviadas.map((i) => (
                <div key={i.oferta_id} className="flex justify-end">
                  <div className="max-w-[min(420px,88%)] rounded-[10px] rounded-tr-none bg-[var(--wa-enviada)] p-1.5 text-[14.5px] leading-snug text-[var(--wa-enviada-texto)] shadow-sm">
                    {i.imagem_url && (
                      <img src={i.imagem_url} alt="" loading="lazy" className="mb-1.5 h-36 w-full rounded-[7px] bg-white object-contain" />
                    )}
                    <div className="whitespace-pre-wrap break-words px-1.5">
                      <TextoWhatsapp texto={i.mensagem || i.titulo} />
                    </div>
                    <p className="mt-0.5 flex items-center justify-end gap-1 px-1.5 text-[11px] text-[var(--wa-enviada-meta)]">
                      {horaCurta(i.atualizado_em)}
                      <Check className="h-3.5 w-3.5 text-[var(--wa-check)]" />
                    </p>
                  </div>
                </div>
              ))}
            </div>

            {/* Proximas a sair */}
            <div className="mt-6">
              <p className="mx-auto mb-3 w-fit rounded-[8px] bg-[var(--wa-selo)] px-3 py-1 text-xs font-bold uppercase tracking-wide text-[var(--wa-selo-texto)]">
                {proximas.length
                  ? `Próximas a sair (${esteira.total.fila})${g.modo === "auto" ? ` · ${g.por_ciclo} a cada ${g.intervalo_envio_min} min` : ""}`
                  : "Nenhuma oferta esperando agora"}
              </p>
              {proximas.length === 0 && (
                <p className="mx-auto w-fit max-w-sm text-center text-sm text-[var(--wa-selo-texto)]">
                  Quando chegar oferta que combina com este grupo, ela aparece aqui.
                </p>
              )}
              <div className="space-y-2">
                {proximas.map((i) => {
                  const marcada = marcadas.includes(i.oferta_id);
                  return (
                    <div key={i.oferta_id} className="flex items-start justify-end gap-2">
                      <button
                        type="button"
                        role="checkbox"
                        aria-checked={marcada}
                        aria-label={`Marcar ${i.titulo}`}
                        title={marcada ? "Desmarcar" : "Marcar para enviar junto"}
                        onClick={() => marcar(i.oferta_id)}
                        className={`mt-3 grid h-6 w-6 shrink-0 place-items-center rounded-full border-2 transition ${
                          marcada
                            ? "border-[var(--wa-verde)] bg-[var(--wa-verde)] text-[var(--wa-verde-texto)]"
                            : "border-[var(--wa-proxima-borda)] bg-[var(--wa-proxima)] hover:border-[var(--wa-verde)]"
                        }`}
                      >
                        {marcada && <Check className="h-3.5 w-3.5" strokeWidth={3} />}
                      </button>
                      <div
                        className={`max-w-[min(420px,85%)] rounded-[10px] border-2 border-dashed p-1.5 text-[14.5px] leading-snug text-[var(--wa-enviada-texto)] ${
                          marcada
                            ? "border-[var(--wa-verde)] bg-[var(--wa-proxima)]"
                            : "border-[var(--wa-proxima-borda)] bg-[var(--wa-proxima)]"
                        }`}
                      >
                        {i.imagem_url && (
                          <img src={i.imagem_url} alt="" loading="lazy" className="mb-1.5 h-36 w-full rounded-[7px] bg-white object-contain" />
                        )}
                        <div className="line-clamp-6 whitespace-pre-wrap break-words px-1.5">
                          <TextoWhatsapp texto={i.mensagem || i.titulo} />
                        </div>
                        <div className="mt-2 flex gap-2 px-1.5 pb-0.5">
                          <button
                            type="button"
                            disabled={enviando}
                            onClick={() => enviar([i.oferta_id])}
                            className="h-9 flex-1 rounded-full bg-[var(--wa-verde)] text-sm font-bold text-[var(--wa-verde-texto)] hover:brightness-95 disabled:opacity-50"
                          >
                            Enviar agora
                          </button>
                          <button
                            type="button"
                            disabled={enviando}
                            onClick={() => pular([i.oferta_id])}
                            className="h-9 rounded-full border border-[var(--wa-proxima-borda)] px-4 text-sm font-semibold text-[var(--wa-selo-texto)] hover:bg-black/5"
                          >
                            Não enviar
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
            <div ref={fimRef} />
          </>
        )}
      </div>

      {/* Rodape, como a barra de digitar do WhatsApp */}
      <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-linha bg-superficie px-3 py-2.5 sm:px-4">
        {marcadas.length > 0 ? (
          <>
            <span className="text-sm font-semibold text-tinta">
              {marcadas.length} marcada{marcadas.length > 1 ? "s" : ""}
            </span>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setMarcadas([])}
                className="h-10 rounded-full px-4 text-sm font-semibold text-tinta-2 hover:bg-rebaixo"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={enviando}
                onClick={() => pular(marcadas)}
                className="h-10 rounded-full border border-linha-forte px-4 text-sm font-semibold text-tinta hover:bg-rebaixo disabled:opacity-50"
              >
                Não enviar
              </button>
              <button
                type="button"
                disabled={enviando}
                onClick={() => enviar(marcadas)}
                className="h-10 rounded-full bg-[var(--wa-verde)] px-5 text-sm font-bold text-[var(--wa-verde-texto)] hover:brightness-95 disabled:opacity-50"
              >
                {enviando ? "Enviando..." : `Enviar ${marcadas.length}`}
              </button>
            </div>
          </>
        ) : (
          <>
            <button
              type="button"
              onClick={() => setVendoIgnoradas(true)}
              className="text-sm font-semibold text-tinta-2 hover:text-tinta"
            >
              Ofertas que não combinaram ({esteira?.total.descartadas ?? 0})
            </button>
            {proximas.length > 0 && (
              <button
                type="button"
                disabled={enviando}
                onClick={() => enviar(proximas.slice(0, g.por_ciclo).map((i) => i.oferta_id))}
                className="h-10 rounded-full bg-[var(--wa-verde)] px-5 text-sm font-bold text-[var(--wa-verde-texto)] hover:brightness-95 disabled:opacity-50"
              >
                {enviando ? "Enviando..." : g.por_ciclo === 1 ? "Enviar a próxima agora" : `Enviar as próximas ${g.por_ciclo} agora`}
              </button>
            )}
          </>
        )}
      </footer>

      <Configurar
        aberto={configurando}
        aoFechar={() => setConfigurando(false)}
        grupo={g}
        nome={nome}
        nichos={props.nichos}
        numerosDoGrupo={props.numerosDoGrupo}
        aoSalvar={async (campos) => {
          await api("PATCH", { jid: g.jid, ...campos });
          setConfigurando(false);
          aoAvisar(`Pronto, ${nome} configurado.`);
          await Promise.all([carregar(), aoMudar()]);
        }}
      />

      <Gaveta
        aberta={vendoIgnoradas}
        onFechar={() => setVendoIgnoradas(false)}
        titulo="Ofertas que não combinaram"
        subtitulo={`Não vão para ${nome}. Ao lado de cada uma está o motivo.`}
      >
        <ul className="pb-4">
          {(esteira?.descartadas || []).length === 0 ? (
            <li className="py-8 text-center text-sm text-tinta-3">Nenhuma por enquanto.</li>
          ) : (
            (esteira?.descartadas || []).map((i) => (
              <li key={i.oferta_id} className="flex gap-3 border-b border-linha py-3">
                {i.imagem_url ? (
                  <img src={i.imagem_url} alt="" loading="lazy" className="h-12 w-12 shrink-0 rounded-[8px] bg-white object-contain" />
                ) : (
                  <span className="h-12 w-12 shrink-0 rounded-[8px] bg-rebaixo" />
                )}
                <div className="min-w-0 flex-1">
                  <p className="line-clamp-2 text-sm font-medium text-tinta">{i.titulo}</p>
                  <p className="num text-xs text-tinta-3">
                    {moeda(i.preco)}
                    {i.desconto_pct ? ` · ${i.desconto_pct}% de desconto` : ""}
                  </p>
                  <p className="mt-1 text-sm text-tinta-2">{i.motivo || "Não combinou"}</p>
                </div>
                {i.motivo !== "Sem link oficial de loja" && (
                  <button
                    type="button"
                    onClick={() => devolver(i.oferta_id)}
                    className="h-9 shrink-0 self-center rounded-full border border-linha-forte px-3 text-sm font-semibold text-tinta hover:bg-rebaixo"
                  >
                    Enviar mesmo assim
                  </button>
                )}
              </li>
            ))
          )}
        </ul>
      </Gaveta>
    </>
  );
}

// =====================================================================

function Pergunta({ numero, titulo, ajuda, children }: { numero: number; titulo: string; ajuda?: string; children: ReactNode }) {
  return (
    <fieldset className="border-b border-linha pb-5">
      <legend className="flex items-center gap-2 text-base font-bold text-tinta">
        <span className="grid h-7 w-7 place-items-center rounded-full bg-tinta text-sm text-superficie">{numero}</span>
        {titulo}
      </legend>
      {ajuda && <p className="mt-1 text-sm text-tinta-2">{ajuda}</p>}
      <div className="mt-3">{children}</div>
    </fieldset>
  );
}

function Configurar(props: {
  aberto: boolean;
  aoFechar: () => void;
  grupo: GrupoCadastrado;
  nome: string;
  nichos: Array<{ id: string; nome: string }>;
  numerosDoGrupo: NumeroWhatsapp[];
  aoSalvar: (campos: Partial<GrupoCadastrado>) => Promise<void>;
}) {
  const { grupo, nichos } = props;
  const [f, setF] = useState(grupo);
  const [salvando, setSalvando] = useState(false);

  useEffect(() => {
    if (props.aberto) setF(grupo);
  }, [props.aberto, grupo]);

  const lojasMarcadas = f.lojas.length ? f.lojas : LOJAS.map((l) => l.id);
  const numero = (v: string) => (v === "" ? 0 : Math.max(0, Number(v) || 0));

  return (
    <Gaveta aberta={props.aberto} onFechar={props.aoFechar} titulo={`Configurar ${props.nome}`} subtitulo="Três perguntas. Depois é só salvar.">
      <form
        className="space-y-5 pb-6"
        onSubmit={async (e) => {
          e.preventDefault();
          setSalvando(true);
          await props.aoSalvar({
            nichos: f.nichos,
            desconto_min: f.desconto_min,
            preco_min: f.preco_min,
            preco_max: f.preco_max,
            lojas: f.lojas,
            por_ciclo: Math.max(1, f.por_ciclo),
            intervalo_envio_min: Math.max(1, f.intervalo_envio_min),
            instancia: f.instancia,
          });
          setSalvando(false);
        }}
      >
        <Pergunta numero={1} titulo="Que tipo de oferta vai para este grupo?" ajuda="Marque quantos quiser.">
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              aria-pressed={f.nichos.length === 0}
              onClick={() => setF({ ...f, nichos: [] })}
              className={`h-10 rounded-full border px-4 text-sm font-semibold transition ${
                f.nichos.length === 0 ? "border-tinta bg-tinta text-superficie" : "border-linha-forte text-tinta hover:bg-rebaixo"
              }`}
            >
              Todos os tipos
            </button>
            {nichos.map((n) => {
              const on = f.nichos.includes(n.id);
              return (
                <button
                  key={n.id}
                  type="button"
                  aria-pressed={on}
                  onClick={() =>
                    setF({ ...f, nichos: on ? f.nichos.filter((x) => x !== n.id) : [...f.nichos, n.id] })
                  }
                  className={`h-10 rounded-full border px-4 text-sm font-semibold transition ${
                    on ? "border-tinta bg-tinta text-superficie" : "border-linha-forte text-tinta hover:bg-rebaixo"
                  }`}
                >
                  {n.nome}
                </button>
              );
            })}
          </div>
        </Pergunta>

        <Pergunta numero={2} titulo="Quais ofertas podem ir?" ajuda="Deixe em branco o que não importa.">
          <div className="space-y-3 text-[15px] text-tinta">
            <label className="flex flex-wrap items-center gap-2">
              Só com desconto de pelo menos
              <input
                type="number"
                min={0}
                inputMode="numeric"
                value={f.desconto_min || ""}
                placeholder="0"
                onChange={(e) => setF({ ...f, desconto_min: numero(e.target.value) })}
                className="campo !h-11 !w-20 text-center text-[15px]"
              />
              %
            </label>
            <label className="flex flex-wrap items-center gap-2">
              Preço entre R$
              <input
                type="number"
                min={0}
                inputMode="decimal"
                value={f.preco_min || ""}
                placeholder="0"
                onChange={(e) => setF({ ...f, preco_min: numero(e.target.value) })}
                className="campo !h-11 !w-24 text-center text-[15px]"
              />
              e R$
              <input
                type="number"
                min={0}
                inputMode="decimal"
                value={f.preco_max || ""}
                placeholder="sem limite"
                onChange={(e) => setF({ ...f, preco_max: numero(e.target.value) })}
                className="campo !h-11 !w-28 text-center text-[15px]"
              />
            </label>
            <div>
              <p>Das lojas:</p>
              <div className="mt-2 grid grid-cols-2 gap-2">
                {LOJAS.map((l) => {
                  const on = lojasMarcadas.includes(l.id);
                  return (
                    <label
                      key={l.id}
                      className={`flex h-11 cursor-pointer items-center gap-2 rounded-[10px] border px-3 ${
                        on ? "border-tinta" : "border-linha-forte"
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={on}
                        onChange={() => {
                          const novas = on ? lojasMarcadas.filter((x) => x !== l.id) : [...lojasMarcadas, l.id];
                          if (novas.length === 0) return;
                          setF({ ...f, lojas: novas.length === LOJAS.length ? [] : novas });
                        }}
                        className="h-5 w-5 accent-[var(--wa-verde)]"
                      />
                      {l.nome}
                    </label>
                  );
                })}
              </div>
            </div>
          </div>
        </Pergunta>

        <Pergunta numero={3} titulo="Com que ritmo?" ajuda="Vale quando o envio automático está ligado.">
          <label className="flex flex-wrap items-center gap-2 text-[15px] text-tinta">
            Enviar
            <input
              type="number"
              min={1}
              inputMode="numeric"
              value={f.por_ciclo || ""}
              onChange={(e) => setF({ ...f, por_ciclo: numero(e.target.value) })}
              className="campo !h-11 !w-20 text-center text-[15px]"
            />
            oferta(s) a cada
            <input
              type="number"
              min={1}
              inputMode="numeric"
              value={f.intervalo_envio_min || ""}
              onChange={(e) => setF({ ...f, intervalo_envio_min: numero(e.target.value) })}
              className="campo !h-11 !w-20 text-center text-[15px]"
            />
            minuto(s)
          </label>
        </Pergunta>

        {props.numerosDoGrupo.length > 1 && (
          <Pergunta numero={4} titulo="Por qual WhatsApp enviar?" ajuda="Este grupo está em mais de um número seu.">
            <div className="space-y-2">
              {props.numerosDoGrupo.map((n) => (
                <label
                  key={n.id}
                  className={`flex h-12 cursor-pointer items-center gap-3 rounded-[10px] border px-3 text-[15px] ${
                    f.instancia === n.id ? "border-tinta" : "border-linha-forte"
                  }`}
                >
                  <input
                    type="radio"
                    name="numero"
                    checked={f.instancia === n.id}
                    onChange={() => setF({ ...f, instancia: n.id })}
                    className="h-5 w-5 accent-[var(--wa-verde)]"
                  />
                  {rotuloNumero(n)}
                </label>
              ))}
            </div>
          </Pergunta>
        )}

        <button
          type="submit"
          disabled={salvando}
          className="h-12 w-full rounded-full bg-[var(--wa-verde)] text-base font-bold text-[var(--wa-verde-texto)] hover:brightness-95 disabled:opacity-50"
        >
          {salvando ? "Salvando..." : "Salvar"}
        </button>
      </form>
    </Gaveta>
  );
}

// =====================================================================
// Versao que se carrega sozinha, para usar em qualquer pagina (ex.: Meus Grupos)

export function CrmGrupos() {
  const [grupos, setGrupos] = useState<GrupoCadastrado[]>([]);
  const [nichos, setNichos] = useState<Array<{ id: string; nome: string }>>([]);
  const [gruposWa, setGruposWa] = useState<GrupoWhatsapp[]>([]);
  const [waConectado, setWaConectado] = useState(false);
  const [telegramConectado, setTelegramConectado] = useState(false);
  const [xConectado, setXConectado] = useState(false);
  const [instancia, setInstancia] = useState("principal");
  const [numeros, setNumeros] = useState<NumeroWhatsapp[]>([]);
  const [modoTeste, setModoTeste] = useState(false);
  const [aviso, setAviso] = useState<{ texto: string; tipo: "ok" | "alerta" } | null>(null);

  const carregar = useCallback(async () => {
    const [rg, rw, rf, rt, rx] = await Promise.all([
      fetch("/api/grupos"),
      fetch("/api/whatsapp/baileys").catch(() => null),
      fetch("/api/fila").catch(() => null),
      fetch("/api/telegram/espelho").catch(() => null),
      fetch("/api/x").catch(() => null),
    ]);
    const g = (await rg.json()) as { grupos: GrupoCadastrado[]; nichos: Array<{ id: string; nome: string }> };
    setGrupos(g.grupos || []);
    setNichos(g.nichos || []);
    if (rw && rw.ok) {
      const w = (await rw.json()) as {
        estado?: string;
        instancias?: Array<{ id: string; nome: string; estado: string; numero: string | null }>;
        grupos?: GrupoWhatsapp[];
      };
      const conectadas = (w.instancias || []).filter((i) => i.estado === "conectado");
      setWaConectado(w.estado === "conectado" || conectadas.length > 0);
      if (conectadas[0]) setInstancia(conectadas[0].id);
      setNumeros(conectadas.map((i) => ({ id: i.id, nome: i.nome, numero: i.numero })));
      setGruposWa(w.grupos || []);
    }
    if (rx?.ok) setXConectado(Boolean((await rx.json()).conectado));
    if (rt?.ok) setTelegramConectado(Boolean((await rt.json()).conectado));
    if (rf && rf.ok) {
      const f = (await rf.json()) as { config?: { modo_teste?: boolean } };
      setModoTeste(Boolean(f.config?.modo_teste));
    }
  }, []);

  useEffect(() => {
    carregar();
    const id = window.setInterval(() => carregar().catch(() => {}), 15_000);
    return () => window.clearInterval(id);
  }, [carregar]);

  useEffect(() => {
    if (!aviso) return;
    const t = window.setTimeout(() => setAviso(null), 6000);
    return () => window.clearTimeout(t);
  }, [aviso]);

  return (
    <div className="space-y-3">
      {aviso && (
        <div
          role="status"
          className={`rounded-[12px] border px-4 py-3 text-sm font-medium ${
            aviso.tipo === "alerta" ? "border-fogo/30 bg-fogo-suave text-fogo" : "border-ok/30 bg-ok-suave text-ok"
          }`}
        >
          {aviso.texto}
        </div>
      )}
      <CentralGrupos
        grupos={grupos}
        nichos={nichos}
        gruposWa={gruposWa}
        waConectado={waConectado}
        telegramConectado={telegramConectado}
        xConectado={xConectado}
        instanciaPadrao={instancia}
        numeros={numeros}
        modoTeste={modoTeste}
        aoMudar={carregar}
        aoAvisar={(texto, tipo = "ok") => setAviso({ texto, tipo })}
        aoVerTodas={() => {
          window.location.href = "/fila";
        }}
      />
    </div>
  );
}

// =====================================================================
// "Como funciona" em passos curtos, no topo das telas

export function ComoFunciona({ passos, chave }: { passos: Array<{ titulo: string; texto: string }>; chave: string }) {
  const [aberto, setAberto] = useState(true);
  useEffect(() => {
    try {
      if (localStorage.getItem(`pega-oferta:entendi:${chave}`) === "1") setAberto(false);
    } catch {
      /* sem storage: mostra */
    }
  }, [chave]);
  function entendi() {
    setAberto(false);
    try {
      localStorage.setItem(`pega-oferta:entendi:${chave}`, "1");
    } catch {
      /* sem storage */
    }
  }
  if (!aberto) {
    return (
      <button type="button" onClick={() => setAberto(true)} className="text-sm font-semibold text-fogo hover:underline">
        Como funciona?
      </button>
    );
  }
  return (
    <div className="rounded-[14px] border border-linha bg-superficie p-4">
      <div className="mb-3 flex items-center justify-between gap-3">
        <p className="text-sm font-bold text-tinta">Como funciona</p>
        <button
          type="button"
          onClick={entendi}
          className="h-9 rounded-full border border-linha-forte px-4 text-sm font-semibold text-tinta hover:bg-rebaixo"
        >
          Entendi
        </button>
      </div>
      <ol className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {passos.map((p, i) => (
          <li key={p.titulo} className="flex gap-3">
            <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-tinta text-sm font-bold text-superficie">
              {i + 1}
            </span>
            <span>
              <span className="block text-sm font-bold text-tinta">{p.titulo}</span>
              <span className="mt-0.5 block text-[13px] leading-snug text-tinta-2">{p.texto}</span>
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}

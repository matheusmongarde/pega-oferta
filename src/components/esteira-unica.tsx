"use client";

import Link from "next/link";
import { useCallback, useEffect, useState, type ReactNode } from "react";

// A esteira inteira numa tela so: Chegaram -> Na fila -> Enviadas, e ao lado o que nao combinou.
// Mostra todos os grupos juntos ou um grupo so.

type Status = "fila" | "enviada" | "descartada";

interface Cartao {
  oferta_id: string;
  titulo: string;
  loja: string;
  preco: number;
  desconto_pct: number | null;
  cupom: string;
  imagem_url: string;
  url_afiliado: string;
  criado_em: string;
  jid: string;
  grupo: string;
  motivo: string;
  atualizado_em: string;
  destinos: Array<{ jid: string; grupo: string; status: Status }>;
}

interface Painel {
  chegaram: Cartao[];
  fila: Cartao[];
  enviadas: Cartao[];
  descartadas: Cartao[];
  total: { chegaram: number; fila: number; enviadas: number; descartadas: number };
}

const NOME_LOJA: Record<string, string> = {
  amazon: "Amazon",
  mercadolivre: "Mercado Livre",
  shopee: "Shopee",
  aliexpress: "AliExpress",
  outra: "Outro site",
};

const ROTULO_DESTINO: Record<Status, string> = {
  fila: "na fila",
  enviada: "enviada",
  descartada: "não combinou",
};

function moeda(v: number) {
  return v > 0 ? v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" }) : "";
}

function quando(iso: string) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toDateString() === new Date().toDateString()
    ? `hoje ${d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}`
    : d.toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
}

async function acao(corpo: Record<string, unknown>) {
  const res = await fetch("/api/grupos", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(corpo),
  });
  return res.json().catch(() => ({}));
}

type PropsEsteira = {
  grupos: Array<{ jid: string; nome: string; modo: string; por_ciclo: number; intervalo_envio_min: number }>;
  aoMudar: () => Promise<void>;
  aoAvisar: (texto: string, tipo?: "ok" | "alerta") => void;
};

type OrigemEsteira = "demais" | "espelho";

function ConfiguracaoEspelho({ aoAvisar }: Pick<PropsEsteira, "aoAvisar">) {
  const [intervalo, setIntervalo] = useState("");
  const [salvando, setSalvando] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/telegram/espelho?config", { signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) throw new Error();
        const dados = await res.json();
        setIntervalo(String(dados.intervalo));
      })
      .catch(() => {
        if (!controller.signal.aborted) aoAvisar("Não foi possível carregar o intervalo do Telegram.", "alerta");
      });
    return () => controller.abort();
  }, [aoAvisar]);

  async function salvar() {
    setSalvando(true);
    try {
      const res = await fetch("/api/telegram/espelho", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ acao: "config", intervalo: Number(intervalo) }),
      });
      const dados = await res.json();
      if (!res.ok) throw new Error(dados.erro);
      setIntervalo(String(dados.intervalo));
      aoAvisar("Intervalo do espelhamento salvo.");
    } catch (erro) {
      aoAvisar(erro instanceof Error && erro.message || "Não foi possível salvar o intervalo.", "alerta");
    } finally {
      setSalvando(false);
    }
  }

  return (
    <form className="space-y-3 rounded-xl border border-linha bg-superficie p-4"
      onSubmit={(evento) => { evento.preventDefault(); void salvar(); }}>
      <h2 className="text-sm font-semibold">Configurações do espelhamento</h2>
      <p className="text-sm text-tinta-2">
        A checagem de recuperação busca mensagens do Telegram que possam ter passado.
        Ofertas espelhadas têm prioridade no envio automático, respeitando as regras de cada destino.
      </p>
      <div className="flex flex-wrap items-end gap-3">
        <label className="grid gap-1 text-sm font-medium">
          Checagem do Telegram (segundos)
          <input type="number" min={5} max={60} step={1} required value={intervalo}
            onChange={(evento) => setIntervalo(evento.target.value)}
            className="h-10 w-24 rounded-lg border border-linha-forte bg-rebaixo px-3" />
        </label>
        <button type="submit" disabled={salvando || !intervalo}
          className="h-10 rounded-lg bg-acao px-4 text-sm font-semibold text-acao-texto disabled:opacity-50">
          {salvando ? "Salvando…" : "Salvar intervalo"}
        </button>
      </div>
    </form>
  );
}

export function EsteiraUnica(props: PropsEsteira) {
  const [origem, setOrigem] = useState<OrigemEsteira>("demais");
  return (
    <div className="space-y-4">
      <div role="group" aria-label="Origem das ofertas" className="flex flex-wrap gap-2 border-b border-linha">
        {([["demais", "Demais ofertas"], ["espelho", "Espelhamento"]] as const).map(([id, texto]) => (
          <button key={id} type="button" aria-pressed={origem === id} onClick={() => setOrigem(id)}
            className={"border-b-2 px-4 py-3 text-sm font-semibold " +
              (origem === id ? "border-fogo text-tinta" : "border-transparent text-tinta-2 hover:text-tinta")}>
            {texto}
          </button>
        ))}
      </div>
      {origem === "espelho" && <ConfiguracaoEspelho aoAvisar={props.aoAvisar} />}
      <QuadroEsteira key={origem} {...props} origem={origem} />
    </div>
  );
}

function QuadroEsteira({ grupos, aoMudar, aoAvisar, origem }: PropsEsteira & { origem: OrigemEsteira }) {
  const [filtro, setFiltro] = useState<string>("todos");
  const [painel, setPainel] = useState<Painel | null>(null);
  const [ocupado, setOcupado] = useState<string | null>(null);
  const variosGrupos = grupos.length > 1 && filtro === "todos";

  const carregar = useCallback(async () => {
    const q = filtro === "todos" ? "" : `&grupo=${encodeURIComponent(filtro)}`;
    const res = await fetch(`/api/grupos?painel=1&origem=${origem}${q}`);
    if (res.ok) setPainel((await res.json()) as Painel);
  }, [filtro, origem]);

  useEffect(() => {
    setPainel(null);
    carregar();
    const id = window.setInterval(() => carregar().catch(() => {}), 8_000);
    return () => window.clearInterval(id);
  }, [carregar]);

  async function enviar(c: Cartao) {
    setOcupado(`${c.jid}:${c.oferta_id}`);
    const r = (await acao({ acao: "enviar", jid: c.jid, oferta_id: c.oferta_id })) as { enviadas?: number; detalhe?: string };
    setOcupado(null);
    if (r.enviadas) aoAvisar(`Enviada para ${c.grupo}.`);
    else aoAvisar(r.detalhe || "Não deu para enviar agora.", "alerta");
    await Promise.all([carregar(), aoMudar()]);
  }

  async function mover(c: Cartao, para: "descartar" | "voltar") {
    setOcupado(`${c.jid}:${c.oferta_id}`);
    await acao({ acao: para, jid: c.jid, oferta_id: c.oferta_id });
    setOcupado(null);
    await Promise.all([carregar(), aoMudar()]);
  }

  const grupoFiltrado = grupos.find((g) => g.jid === filtro);
  const ritmo = grupoFiltrado
    ? grupoFiltrado.modo === "auto"
      ? `Saem sozinhas: ${grupoFiltrado.por_ciclo} a cada ${grupoFiltrado.intervalo_envio_min} min.`
      : "O envio automático deste grupo está desligado: você escolhe o que sai."
    : "Grupos com envio automático ligado mandam sozinhos, no ritmo de cada um.";

  const colunas: Array<{
    id: keyof Omit<Painel, "total">;
    numero: string;
    titulo: string;
    ajuda: string;
    cor: string;
    vazio: ReactNode;
  }> = [
    {
      id: "chegaram",
      numero: "1",
      titulo: "Chegaram",
      ajuda: "Ofertas que as suas fontes acharam. Embaixo de cada uma: para qual grupo ela foi.",
      cor: "var(--sec-ofertas-fg)",
      vazio: origem === "espelho" ? "Nenhuma oferta espelhada ainda." : "Nenhuma oferta ainda. Você também pode tocar em Buscar ofertas agora.",
    },
    {
      id: "fila",
      numero: "2",
      titulo: "Na fila",
      ajuda: ritmo,
      cor: "var(--sec-esteira-fg)",
      vazio: grupos.length ? "Nada esperando. Quando chegar oferta que combina com um grupo, ela aparece aqui." : (
        <>
          Conecte um grupo em <Link href="/cascata" className="font-semibold text-fogo hover:underline">Meus Grupos</Link> para as ofertas entrarem na fila.
        </>
      ),
    },
    {
      id: "enviadas",
      numero: "3",
      titulo: "Enviadas",
      ajuda: "O que já foi para os grupos, da mais nova para a mais antiga.",
      cor: "var(--sec-grupos-fg)",
      vazio: "Nada enviado ainda.",
    },
    {
      id: "descartadas",
      numero: "×",
      titulo: "Não combinaram",
      ajuda: "Não foram porque não batem com o que você configurou no grupo. O motivo está em cada uma.",
      cor: "var(--tinta-3)",
      vazio: "Nada por aqui.",
    },
  ];

  return (
    <div className="space-y-4">
      {/* Filtro: todos os grupos ou um so */}
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-semibold text-tinta-2">Mostrar:</span>
        {[{ jid: "todos", nome: "Todos os grupos" }, ...grupos].map((g) => {
          const ativo = filtro === g.jid;
          return (
            <button
              key={g.jid}
              type="button"
              aria-pressed={ativo}
              onClick={() => setFiltro(g.jid)}
              className={`h-10 rounded-full border px-4 text-sm font-semibold transition ${
                ativo ? "border-tinta bg-tinta text-superficie" : "border-linha-forte text-tinta hover:bg-rebaixo"
              }`}
            >
              {g.nome || "Grupo"}{g.jid.startsWith("telegram:") ? " · Telegram" : ""}
            </button>
          );
        })}
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
        {colunas.map((col) => {
          const itens = painel?.[col.id] || [];
          return (
            <section key={col.id} className="caixa relative flex min-h-[460px] flex-col overflow-hidden">
              {/* Cabecalho da etapa */}
              <header className="border-b border-linha px-4 py-3.5">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="flex items-center gap-2 text-[15px] font-extrabold text-tinta">
                    <span
                      className="grid h-6 w-6 place-items-center rounded-full text-xs font-bold text-superficie"
                      style={{ backgroundColor: col.cor }}
                    >
                      {col.numero}
                    </span>
                    {col.titulo}
                  </h2>
                  <span className="num text-xl font-extrabold text-tinta">{painel ? painel.total[col.id] : "–"}</span>
                </div>
                <p className="mt-1.5 text-[13px] leading-snug text-tinta-2">{col.ajuda}</p>
              </header>
              <div className="flex-1 space-y-2.5 overflow-y-auto p-3" style={{ maxHeight: 680 }}>
                {painel === null ? (
                  <p className="p-3 text-sm text-tinta-3">Carregando...</p>
                ) : itens.length === 0 ? (
                  <p className="rounded-[12px] bg-fundo p-4 text-center text-sm text-tinta-2">{col.vazio}</p>
                ) : (
                  itens.map((c) => {
                    const chave = `${c.jid}:${c.oferta_id}`;
                    return (
                      <article key={chave} className="rounded-[12px] border border-linha bg-superficie p-3">
                        <div className="flex gap-3">
                          {c.imagem_url ? (
                            <img
                              src={c.imagem_url}
                              alt=""
                              loading="lazy"
                              className="h-14 w-14 shrink-0 rounded-[9px] border border-linha bg-white object-contain"
                            />
                          ) : (
                            <span className="h-14 w-14 shrink-0 rounded-[9px] bg-rebaixo" />
                          )}
                          <div className="min-w-0 flex-1">
                            <a
                              href={c.url_afiliado}
                              target="_blank"
                              rel="noreferrer"
                              className="line-clamp-2 text-[13px] font-semibold leading-snug text-tinta hover:underline"
                            >
                              {c.titulo}
                            </a>
                            <p className="num mt-1 text-xs text-tinta-2">
                              <strong className="text-tinta">{moeda(c.preco)}</strong>
                              {c.desconto_pct ? <span className="text-ok"> · -{c.desconto_pct}%</span> : null}
                              {` · ${NOME_LOJA[c.loja] || c.loja}`}
                            </p>
                          </div>
                        </div>

                        {/* Rodape do cartao: o que aconteceu / o que fazer */}
                        {col.id === "chegaram" && (
                          <p className="mt-2 text-xs leading-relaxed text-tinta-2">
                            {grupos.length === 0
                              ? "Nenhum grupo conectado ainda."
                              : c.destinos.length === 0
                              ? "Separando..."
                              : c.destinos.map((d, i) => (
                                  <span key={d.jid}>
                                    {i > 0 ? " · " : ""}
                                    <span className="font-semibold text-tinta">{d.grupo}</span>{" "}
                                    <span
                                      className={
                                        d.status === "descartada" ? "text-tinta-3" : d.status === "enviada" ? "text-ok" : "text-fogo"
                                      }
                                    >
                                      {ROTULO_DESTINO[d.status]}
                                    </span>
                                  </span>
                                ))}
                          </p>
                        )}
                        {col.id === "fila" && (
                          <>
                            {variosGrupos && <p className="mt-2 text-xs text-tinta-2">Para <strong className="text-tinta">{c.grupo}</strong></p>}
                            <div className="mt-2.5 flex gap-2">
                              <button
                                type="button"
                                disabled={ocupado !== null}
                                onClick={() => enviar(c)}
                                className="h-9 flex-1 rounded-full bg-acao text-xs font-bold text-acao-texto hover:bg-acao-forte disabled:opacity-50"
                              >
                                {ocupado === chave ? "Enviando..." : "Enviar agora"}
                              </button>
                              <button
                                type="button"
                                disabled={ocupado !== null}
                                onClick={() => mover(c, "descartar")}
                                className="h-9 rounded-full border border-linha-forte px-3 text-xs font-semibold text-tinta-2 hover:text-tinta disabled:opacity-50"
                              >
                                Não enviar
                              </button>
                            </div>
                          </>
                        )}
                        {col.id === "enviadas" && (
                          <p className="mt-2 text-xs text-tinta-2">
                            {variosGrupos ? (
                              <>
                                <strong className="text-tinta">{c.grupo}</strong> ·{" "}
                              </>
                            ) : null}
                            {quando(c.atualizado_em)}
                          </p>
                        )}
                        {col.id === "descartadas" && (
                          <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                            <p className="text-xs text-tinta-2">
                              {variosGrupos ? (
                                <>
                                  <strong className="text-tinta">{c.grupo}</strong>:{" "}
                                </>
                              ) : null}
                              {c.motivo || "Não combinou"}
                            </p>
                            {c.motivo !== "Sem link oficial de loja" && (
                              <button
                                type="button"
                                disabled={ocupado !== null}
                                onClick={() => mover(c, "voltar")}
                                className="text-xs font-semibold text-fogo hover:underline disabled:opacity-50"
                              >
                                Mandar pra fila
                              </button>
                            )}
                          </div>
                        )}
                      </article>
                    );
                  })
                )}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}

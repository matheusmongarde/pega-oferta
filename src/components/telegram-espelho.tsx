"use client";

import { useCallback, useEffect, useState } from "react";

import { Search, SlidersHorizontal, Users } from "lucide-react";
import { Gaveta } from "@/components/ui/gaveta";

type Grupo = { id: string; nome: string; tipo?: string; participantes?: number; admin?: boolean };
type Estado = {
  conectado: boolean;
  selecionados: Grupo[];
  grupos?: Grupo[];
  lista_anterior?: boolean;
  precisa_senha?: boolean;
  codigo_no_app?: boolean;
  erro_coleta: string;
  erro?: string;
};

const botao = "rounded-lg border border-linha-forte px-3 py-2 text-xs font-semibold hover:bg-rebaixo disabled:opacity-50";

export function TelegramEspelho({ aoMudarTotal }: { aoMudarTotal: (total: number) => void }) {
  const [estado, setEstado] = useState<Estado>();
  const [grupos, setGrupos] = useState<Grupo[]>([]);
  const [etapa, setEtapa] = useState<"conta" | "codigo" | "senha">("conta");
  const [codigoNoApp, setCodigoNoApp] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState("");
  const [gaveta, setGaveta] = useState(false);
  const [listaAnterior, setListaAnterior] = useState(false);
  const [listaCarregada, setListaCarregada] = useState(false);
  const [busca, setBusca] = useState("");

  const consultar = useCallback(async () => {
    try {
      const res = await fetch("/api/telegram/espelho");
      if (!res.ok) throw new Error();
      setEstado(await res.json());
    } catch {
      setErro("Não foi possível consultar o espelho do Telegram.");
    }
  }, []);

  useEffect(() => {
    void consultar();
    const timer = setInterval(() => void consultar(), 30_000);
    return () => clearInterval(timer);
  }, [consultar]);

  const pedido = useCallback(async (dados?: Record<string, unknown>) => {
    setOcupado(true);
    setErro("");
    try {
      const res = await fetch(dados ? "/api/telegram/espelho" : "/api/telegram/espelho?grupos=1", dados ? {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(dados),
      } : undefined);
      const proximo = await res.json() as Estado;
      if (!res.ok) throw new Error(proximo.erro || "Falha ao acessar o Telegram.");
      setEstado(proximo);
      if (proximo.grupos) {
        setGrupos(proximo.grupos);
        setListaAnterior(Boolean(proximo.lista_anterior));
        setListaCarregada(true);
      }
      if (dados?.acao === "codigo") {
        setCodigoNoApp(Boolean(proximo.codigo_no_app));
        setEtapa("codigo");
      }
      if (dados?.acao === "confirmar") setEtapa(proximo.precisa_senha ? "senha" : "conta");
      if (dados?.acao === "desconectar") {
        setGrupos([]);
        setListaCarregada(false);
      }
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Falha ao acessar o Telegram.");
    } finally {
      setOcupado(false);
    }
  }, []);

  const conectado = estado?.conectado;
  const totalEspelhado = conectado ? estado.selecionados.length : 0;
  useEffect(() => {
    aoMudarTotal(totalEspelhado);
  }, [aoMudarTotal, totalEspelhado]);
  useEffect(() => {
    if (conectado) void pedido();
  }, [conectado, pedido]);

  const ids = new Set(estado?.selecionados.map((g) => g.id));
  const lista = Array.from(new Map([...(estado?.selecionados || []), ...grupos].map((g) => [g.id, g])).values());
  const filtrados = lista.filter((g) => g.nome.toLocaleLowerCase().includes(busca.trim().toLocaleLowerCase()));
  return (
    <section className="space-y-3 rounded-xl border border-linha bg-superficie p-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-ok-suave text-ok"><Users className="h-5 w-5" aria-hidden /></div>
        <div className="min-w-0 flex-1">
          <h2 className="font-display text-base font-extrabold text-tinta">Espelhamento de Grupos do Telegram</h2>
          <p className="text-xs text-tinta-3">{conectado ? `Conectado · ${ids.size} em monitoramento` : "Conecte sua conta para captar ofertas e cupons dos seus grupos e canais."}</p>
        </div>
        {conectado && (
          <>
            <button type="button" className="inline-flex items-center gap-2 rounded-[10px] bg-acao px-4 py-2.5 text-xs font-semibold text-acao-texto hover:bg-acao-forte"
              onClick={() => { setBusca(""); setGaveta(true); if (!ocupado && !listaCarregada) void pedido(); }}>
              <SlidersHorizontal className="h-4 w-4" aria-hidden />
              Selecionar grupos ({ids.size}{listaCarregada ? `/${lista.length}` : ""})
            </button>
            <button type="button" className={botao} disabled={ocupado} onClick={() => void pedido({ acao: "desconectar" })}>Desconectar</button>
          </>
        )}
      </div>
      {etapa === "codigo" && codigoNoApp && <p className="text-xs text-tinta-3">O código foi enviado pelo próprio app do Telegram.</p>}
      {(!gaveta || estado?.erro_coleta) && (erro || estado?.erro_coleta) && <p role="status" className="text-xs text-erro">{erro || estado?.erro_coleta}</p>}
      {conectado ? (
        <Gaveta aberta={gaveta} onFechar={() => setGaveta(false)} titulo="Selecionar grupos do Telegram"
          subtitulo="Escolha os grupos e canais de onde você quer captar ofertas e cupons.">
          <div className="space-y-3">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-tinta-3" aria-hidden />
              <input className="campo !pl-9 text-xs" placeholder="Buscar grupo ou canal" aria-label="Buscar grupo ou canal"
                value={busca} onChange={(e) => setBusca(e.target.value)} />
            </div>
            {erro && <p role="alert" className="text-xs text-erro">{erro}</p>}
            {ocupado && !listaCarregada && <p role="status" className="text-xs text-tinta-3">Carregando grupos e canais…</p>}
            {listaAnterior && !erro && <p role="status" className="text-xs text-tinta-3">Mostrando a última lista carregada. Atualize para confirmar alterações no Telegram.</p>}
            {(erro || listaAnterior) && <button type="button" className={botao} disabled={ocupado} onClick={() => void pedido()}>Atualizar lista</button>}
            {!ocupado && !erro && listaCarregada && !filtrados.length &&
              <p className="text-xs text-tinta-3">{busca.trim() ? "Nenhum resultado para a busca." : "Nenhum grupo ou canal disponível nessa conta."}</p>}
            <ul className="space-y-1.5 pb-4">
              {filtrados.map((g) => {
                const ativo = ids.has(g.id);
                return (
                  <li key={g.id} className={`flex items-center justify-between gap-2 rounded-[10px] border p-3 ${ativo ? "border-ok/40 bg-ok-suave/50" : "border-linha bg-fundo/50"}`}>
                    <div className="min-w-0">
                      <p className="truncate text-xs font-semibold text-tinta" title={g.nome}>{g.nome}</p>
                      <p className="text-[11px] text-tinta-3">{[g.tipo, g.participantes != null ? `${g.participantes} membros` : "", g.admin ? "Você é admin" : ""].filter(Boolean).join(" · ")}</p>
                    </div>
                    <button type="button" disabled={ocupado} aria-pressed={ativo}
                      onClick={() => void pedido({ acao: "selecionar", id: g.id, ativo: !ativo })}
                      className={`shrink-0 rounded-[8px] px-3 py-1.5 text-xs font-semibold disabled:opacity-50 ${ativo ? "bg-ok text-white" : "border border-linha-forte bg-superficie text-tinta hover:border-fogo hover:text-fogo"}`}>
                      {ativo ? "Espelhando ✓" : "Espelhar"}
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        </Gaveta>
      ) : estado && (
        <form key={etapa} className="flex flex-wrap items-end gap-2" onSubmit={(e) => {
          e.preventDefault();
          const dados = new FormData(e.currentTarget);
          if (etapa !== "conta") e.currentTarget.reset();
          void pedido({ ...Object.fromEntries(dados), acao: etapa === "conta" ? "codigo" : "confirmar" });
        }}>
          {etapa === "conta" ? (
            <>
              <label className="text-xs text-tinta-2">API ID<input name="apiId" inputMode="numeric" className="campo" required /></label>
              <label className="text-xs text-tinta-2">API Hash<input name="apiHash" type="password" autoComplete="off" className="campo" required /></label>
              <label className="text-xs text-tinta-2">Telefone<input name="telefone" type="tel" placeholder="+55…" className="campo" required /></label>
              <button className={botao} disabled={ocupado}>Enviar código</button>
              <a href="https://my.telegram.org/apps" target="_blank" rel="noreferrer" className="text-xs text-tinta-2 underline">Obter credenciais</a>
            </>
          ) : (
            <>
              {etapa === "codigo" ? (
                <label className="text-xs text-tinta-2">Código do Telegram<input name="codigo" autoComplete="one-time-code" inputMode="numeric" className="campo" required /></label>
              ) : (
                <label className="text-xs text-tinta-2">Senha em duas etapas<input name="senha" type="password" autoComplete="current-password" className="campo" required /></label>
              )}
              <button className={botao} disabled={ocupado}>Confirmar</button>
              <button type="button" className={botao} disabled={ocupado} onClick={() => setEtapa("conta")}>Solicitar outro código</button>
            </>
          )}
        </form>
      )}
    </section>
  );
}

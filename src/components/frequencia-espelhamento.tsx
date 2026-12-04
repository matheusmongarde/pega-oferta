"use client";

import { useEffect, useState, type FormEvent } from "react";

export function FrequenciaEspelhamento() {
  const [valor, setValor] = useState("");
  const [unidade, setUnidade] = useState("minutos");
  const [pronto, setPronto] = useState(false);
  const [salvando, setSalvando] = useState(false);
  const [mensagem, setMensagem] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    async function carregar() {
      const res = await fetch("/api/fontes/espelhamento", { signal: controller.signal });
      if (!res.ok) throw new Error();
      const { segundos } = await res.json() as { segundos: number };
      const emMinutos = segundos % 60 === 0;
      setUnidade(emMinutos ? "minutos" : "segundos");
      setValor(String(emMinutos ? segundos / 60 : segundos));
      setPronto(true);
    }
    carregar().catch(() => {
      if (!controller.signal.aborted) setMensagem("Não foi possível carregar o intervalo.");
    });
    return () => controller.abort();
  }, []);

  async function salvar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    setSalvando(true);
    setMensagem("");
    try {
      const res = await fetch("/api/fontes/espelhamento", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ segundos: Math.round(Number(valor) * (unidade === "minutos" ? 60 : 1)) }),
      });
      const dados = await res.json();
      setMensagem(res.ok ? "Intervalo salvo." : dados.erro ?? "Não foi possível salvar o intervalo.");
    } catch {
      setMensagem("Não foi possível salvar o intervalo.");
    } finally {
      setSalvando(false);
    }
  }

  function trocarUnidade(proxima: string) {
    setValor((atual) => {
      if (!atual) return atual;
      return String(proxima === "minutos" ? Number(atual) / 60 : Math.round(Number(atual) * 60));
    });
    setUnidade(proxima);
    setMensagem("");
  }

  const minutos = unidade === "minutos";
  return (
    <form className="caixa space-y-2 p-4" onSubmit={salvar}>
      <h3 className="text-sm font-semibold">Frequência de varredura</h3>
      <p className="text-xs text-tinta-2">Vale para os canais públicos ativos do Telegram. Escolha de 10 segundos a 240 minutos.</p>
      <fieldset disabled={!pronto || salvando} className="flex flex-wrap items-center gap-2">
        <label htmlFor="intervalo-espelho" className="text-xs text-tinta-2">Buscar a cada</label>
        <input id="intervalo-espelho" className="campo !w-28" type="number" required
          min={minutos ? 1 / 6 : 10} max={minutos ? 240 : 14400} step={minutos ? "any" : 1} value={valor}
          onChange={(e) => { setValor(e.target.value); setMensagem(""); }} />
        <select aria-label="Unidade do intervalo" className="campo !w-auto" value={unidade}
          onChange={(e) => trocarUnidade(e.target.value)}>
          <option value="segundos">Segundos</option>
          <option value="minutos">Minutos</option>
        </select>
        <button className="rounded-lg bg-acao px-3 py-2 text-xs font-semibold text-acao-texto" type="submit">
          {salvando ? "Salvando…" : "Salvar intervalo"}
        </button>
      </fieldset>
      {mensagem && <p role="status" className="text-xs text-tinta-2">{mensagem}</p>}
    </form>
  );
}

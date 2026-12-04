"use client";

import { useEffect, useState } from "react";

export function MercadoLivreLinkbuilder() {
  const [ocupado, setOcupado] = useState(false);
  const [mensagem, setMensagem] = useState("");

  const [situacao, setSituacao] = useState("");

  useEffect(() => {
    const controlador = new AbortController();
    async function atualizar() {
      try {
        const resposta = await fetch("/api/afiliados/mercadolivre", { signal: controlador.signal });
        if (!resposta.ok) return;
        const status = await resposta.json();
        setSituacao(status.estado === "verificacao" ? "O Mercado Livre pediu verificação. Abra o Linkbuilder e conclua a etapa no navegador."
          : status.estado === "pausado" ? `Consultas pausadas até ${new Date(status.ate).toLocaleTimeString("pt-BR")}.` : "");
      } catch {
        // A próxima consulta atualiza o estado.
      }
    }
    void atualizar();
    const timer = window.setInterval(atualizar, 15_000);
    return () => { controlador.abort(); window.clearInterval(timer); };
  }, []);

  async function abrir() {
    setOcupado(true);
    setMensagem("");
    try {
      const res = await fetch("/api/afiliados/mercadolivre", { method: "POST" });
      const data = await res.json();
      if (!res.ok) {
        setMensagem(data.erro);
      } else if (data.acesso === "ja_aberto") {
        setMensagem("A janela de login já está aberta. Termine o login e feche essa janela.");
      } else {
        setMensagem("Faça login na janela aberta. Quando o Gerador de Links carregar, feche a janela para o pega usar a sessão.");
      }
    } catch {
      setMensagem("Falha ao abrir o Linkbuilder.");
    } finally {
      setOcupado(false);
    }
  }

  return (
    <div className="mt-2 space-y-2">
      <p className="text-xs text-tinta-3">Faça login e salve a etiqueta exibida no Gerador de Links. A mesma configuração é usada no Espelhamento e no Modo Oficial.</p>
      <button type="button" disabled={ocupado} onClick={() => void abrir()}
        className="rounded-lg border border-linha-forte px-3 py-2 text-xs font-semibold hover:bg-rebaixo disabled:opacity-50">
        {ocupado ? "Abrindo Linkbuilder…" : "Entrar no Mercado Livre para gerar links curtos"}
      </button>
      {situacao && <p role="status" className="text-xs text-fogo">{situacao}</p>}
      {mensagem && <p role="status" className="text-xs text-tinta-2">{mensagem}</p>}
    </div>
  );
}

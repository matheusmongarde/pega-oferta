"use client";

import { useEffect, useState } from "react";

export function ConexaoX() {
  const [conectado, setConectado] = useState(false);
  const [canal, setCanal] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const [aviso, setAviso] = useState("");

  useEffect(() => {
    fetch("/api/x").then(async (r) => {
      if (!r.ok) throw new Error();
      const d = await r.json();
      setConectado(d.conectado);
      setCanal(d.canal_url || "");
    }).catch(() => setAviso("Não foi possível consultar a conexão do X."));
  }, []);

  async function executar(acao: string) {
    setOcupado(true);
    setAviso("");
    try {
      const r = await fetch("/api/x", { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ acao, canal_url: canal }) });
      const d = await r.json();
      if (!r.ok) throw new Error(d.erro);
      setConectado(d.conectado);
      setAviso(acao === "login" ? "Entre no X na janela aberta. Depois, feche a janela e clique em Confirmar sessão."
        : acao === "verificar" ? "Sessão confirmada. Adicione Perfil do X em Meus Grupos." : "Link do canal salvo.");
    } catch (e) {
      setAviso(e instanceof Error ? e.message : "Falha ao acessar o X.");
    } finally {
      setOcupado(false);
    }
  }

  return (
    <section className="caixa space-y-3 p-5">
      <h2 className="font-display text-base font-extrabold text-tinta">Publicar no X</h2>
      <p className="text-sm text-tinta-3">{conectado ? "Sessão confirmada" : "Aguardando confirmação da sessão"}</p>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn-secundario" disabled={ocupado} onClick={() => void executar("login")}>Entrar no X</button>
        <button type="button" className="btn-secundario" disabled={ocupado} onClick={() => void executar("verificar")}>Confirmar sessão</button>
      </div>
      <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); void executar("salvar"); }}>
        <label className="min-w-44 flex-1 text-sm text-tinta-2">
          Link do canal para incluir nas publicações (opcional)
          <input className="campo mt-1" type="url" value={canal} onChange={(e) => setCanal(e.target.value)} placeholder="https://t.me/seucanal" />
        </label>
        <button className="btn-secundario" disabled={ocupado}>Salvar link</button>
      </form>
      {aviso && <p role="status" className="text-sm text-tinta-2">{aviso}</p>}
    </section>
  );
}
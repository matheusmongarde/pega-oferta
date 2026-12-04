"use client";

import { useEffect, useState, type FormEvent } from "react";

type Estado = { conectado?: boolean; precisa_senha?: boolean; erro?: string };

export function TelegramPrevias() {
  const [estado, setEstado] = useState<Estado>();
  const [etapa, setEtapa] = useState<"conta" | "codigo" | "senha">("conta");
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState("");

  useEffect(() => {
    fetch("/api/telegram/previas")
      .then(async (res) => {
        if (!res.ok) throw new Error();
        setEstado(await res.json());
      })
      .catch(() => setErro("Não foi possível consultar a sessão de prévias."));
  }, []);

  async function pedir(acao: string, dados: Record<string, FormDataEntryValue> = {}) {
    setOcupado(true);
    setErro("");
    try {
      const res = await fetch("/api/telegram/previas", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ acao, ...dados }),
      });
      const proximo: Estado = await res.json();
      if (!res.ok) throw new Error(proximo.erro);
      setEstado(proximo);
      setEtapa(acao === "codigo" ? "codigo" : proximo.precisa_senha ? "senha" : "conta");
    } catch (falha) {
      setErro(falha instanceof Error && falha.message || "Não foi possível conectar ao Telegram.");
    } finally {
      setOcupado(false);
    }
  }

  function enviar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    void pedir(etapa === "conta" ? "codigo" : "confirmar", Object.fromEntries(new FormData(evento.currentTarget)));
  }

  return (
    <details className="space-y-3 rounded-xl border border-linha bg-superficie p-4">
      <summary className="cursor-pointer text-sm font-semibold">Recuperar fotos pelas prévias do Telegram</summary>
      <p className="text-xs text-tinta-2">
        Conecte uma conta para recuperar a foto de ofertas da Amazon e Shopee quando a página da loja falhar.
        O bot cadastrado em Conexões continua responsável pela publicação.
      </p>
      {erro && <p role="alert" className="text-sm text-fogo">{erro}</p>}
      {estado?.conectado ? (
        <button type="button" className="rounded-lg border border-linha px-3 py-2 text-sm"
          disabled={ocupado} onClick={() => void pedir("desconectar")}>Desconectar sessão de prévias</button>
      ) : (
        <form className="space-y-3" onSubmit={enviar} key={etapa}>
          {etapa === "conta" ? (
            <div className="grid gap-2 sm:grid-cols-3">
              <label className="text-xs">API ID<input name="apiId" inputMode="numeric" className="campo" required /></label>
              <label className="text-xs">API Hash<input name="apiHash" type="password" className="campo" required /></label>
              <label className="text-xs">Telefone<input name="telefone" type="tel" placeholder="+55…" className="campo" required /></label>
            </div>
          ) : etapa === "codigo" ? (
            <label className="block text-xs">Código do Telegram<input name="codigo" autoComplete="one-time-code" inputMode="numeric" className="campo" required /></label>
          ) : (
            <label className="block text-xs">Senha em duas etapas<input name="senha" type="password" autoComplete="current-password" className="campo" required /></label>
          )}
          <button type="submit" disabled={ocupado} className="rounded-lg bg-acao px-3 py-2 text-sm font-semibold text-acao-texto disabled:opacity-50">
            {ocupado ? "Aguarde…" : etapa === "conta" ? "Solicitar código" : "Confirmar"}
          </button>
          {etapa !== "conta" && <button type="button" disabled={ocupado} className="ml-2 px-3 py-2 text-sm"
            onClick={() => { setEtapa("conta"); setErro(""); }}>Recomeçar</button>}
        </form>
      )}
    </details>
  );
}

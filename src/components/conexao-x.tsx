"use client";

import { useCallback, useEffect, useRef, useState } from "react";

type EstadoX = "desconectado" | "validando" | "conectado" | "reautenticacao_necessaria" | "falha_infraestrutura";
type StatusX = {
  conectado: boolean;
  estado: EstadoX;
  validado_em: string | null;
  sessao_importada: boolean;
  modo_docker: boolean;
  canal_url: string;
};

const STATUS_INICIAL: StatusX = {
  conectado: false,
  estado: "desconectado",
  validado_em: null,
  sessao_importada: false,
  modo_docker: false,
  canal_url: "",
};

function textoEstado(status: StatusX): string {
  switch (status.estado) {
    case "conectado": return "Sessão conectada";
    case "validando": return "Validando sessão…";
    case "reautenticacao_necessaria": return "Sessão requer validação ou nova autenticação";
    case "falha_infraestrutura": return "Falha ao iniciar ou acessar o Chromium";
    default: return "Sessão desconectada";
  }
}

function classeEstado(status: StatusX): string {
  if (status.estado === "conectado") return "text-ok";
  if (status.estado === "validando") return "text-tinta-2";
  if (status.estado === "desconectado") return "text-tinta-3";
  return "text-erro";
}

export function ConexaoX() {
  const [status, setStatus] = useState<StatusX>(STATUS_INICIAL);
  const [canal, setCanal] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const [aviso, setAviso] = useState("");
  const arquivoRef = useRef<HTMLInputElement>(null);

  const carregar = useCallback(async () => {
    const resposta = await fetch("/api/x", { cache: "no-store" });
    const dados = await resposta.json() as Partial<StatusX> & { erro?: string };
    if (!resposta.ok) throw new Error(dados.erro || "Não foi possível consultar a conexão do X.");
    const atual = { ...STATUS_INICIAL, ...dados } as StatusX;
    setStatus(atual);
    setCanal(atual.canal_url || "");
  }, []);

  useEffect(() => {
    carregar().catch((erro: unknown) => setAviso(erro instanceof Error ? erro.message : "Não foi possível consultar a conexão do X."));
  }, [carregar]);

  async function executar(acao: string, arquivo?: File) {
    setOcupado(true);
    setAviso("");
    try {
      const resposta = arquivo
        ? await fetch("/api/x?acao=importar", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: arquivo,
          })
        : await fetch("/api/x", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ acao, canal_url: canal }),
          });
      const dados = await resposta.json() as Partial<StatusX> & { erro?: string; mensagem?: string };
      if (!resposta.ok) throw new Error(dados.erro || "Não foi possível concluir a operação do X.");
      setStatus({ ...STATUS_INICIAL, ...dados } as StatusX);
      if (typeof dados.canal_url === "string") setCanal(dados.canal_url);
      const mensagens: Record<string, string> = {
        login: "Entre na sua conta na janela local. Depois feche a janela e valide a sessão.",
        verificar: "Sessão do X validada.",
        validar: "Sessão do X validada.",
        desconectar: "Sessão e dados locais do X removidos.",
        salvar: "Link do canal salvo.",
      };
      setAviso(dados.mensagem || mensagens[acao] || "Operação concluída.");
    } catch (erro) {
      setAviso(erro instanceof Error ? erro.message : "Falha ao acessar o X.");
      await carregar().catch(() => undefined);
    } finally {
      setOcupado(false);
      if (arquivoRef.current) arquivoRef.current.value = "";
    }
  }

  function importarArquivo(arquivo: File | undefined) {
    if (!arquivo) return;
    if (arquivo.size > 1024 * 1024) {
      setAviso("O arquivo excede o limite de 1 MB.");
      if (arquivoRef.current) arquivoRef.current.value = "";
      return;
    }
    void executar("importar", arquivo);
  }

  const validadoEm = status.validado_em
    ? new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short" }).format(new Date(status.validado_em))
    : null;

  return (
    <section className="caixa space-y-4 p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-display text-base font-extrabold text-tinta">Publicar no X</h2>
          <p className={`mt-1 text-sm font-semibold ${classeEstado(status)}`} role="status" aria-live="polite">
            {textoEstado(status)}
          </p>
          {validadoEm && <p className="mt-1 text-xs text-tinta-3">Última validação: {validadoEm}</p>}
        </div>
        {status.modo_docker && <span className="rounded-full bg-rebaixo px-3 py-1 text-xs font-semibold text-tinta-2">Docker · headless</span>}
      </div>

      <div className="flex flex-wrap gap-2">
        <input
          ref={arquivoRef}
          className="sr-only"
          type="file"
          accept="application/json,.json"
          aria-label="Selecionar arquivo de sessão do X"
          onChange={(evento) => importarArquivo(evento.currentTarget.files?.[0])}
        />
        <button type="button" className="btn-secundario" disabled={ocupado} onClick={() => arquivoRef.current?.click()}>
          {ocupado ? "Aguarde…" : "Importar sessão"}
        </button>
        {!status.modo_docker && (
          <button type="button" className="btn-secundario" disabled={ocupado} onClick={() => void executar("login")}>
            Entrar neste computador
          </button>
        )}
        <button type="button" className="btn-secundario" disabled={ocupado} onClick={() => void executar("validar")}>
          Validar sessão
        </button>
        <button
          type="button"
          className="btn-secundario"
          disabled={ocupado || (status.estado === "desconectado" && !status.sessao_importada)}
          onClick={() => void executar("desconectar")}
        >
          Desconectar
        </button>
      </div>

      <p className="text-xs leading-relaxed text-tinta-3">
        {status.modo_docker
          ? "Gere o arquivo em um computador confiável com node scripts/export-x-session.mjs e importe aqui. O container valida a sessão sem abrir janela gráfica."
          : "Você pode entrar neste computador ou importar um arquivo Playwright criado com node scripts/export-x-session.mjs."}
        {" "}O arquivo contém credenciais equivalentes à senha: transfira-o somente por HTTPS e apague a cópia local após importar.
        {" "}Desconectar apaga a cópia deste aplicativo, mas não revoga a sessão no X.
      </p>

      <form className="flex flex-wrap items-end gap-2" onSubmit={(evento) => { evento.preventDefault(); void executar("salvar"); }}>
        <label className="min-w-44 flex-1 text-sm text-tinta-2">
          Link do canal para incluir nas publicações (opcional)
          <input className="campo mt-1" type="url" value={canal} onChange={(evento) => setCanal(evento.target.value)} placeholder="https://t.me/seucanal" />
        </label>
        <button className="btn-secundario" disabled={ocupado}>Salvar link</button>
      </form>
      {aviso && <p role="status" aria-live="polite" className="text-sm text-tinta-2">{aviso}</p>}
    </section>
  );
}

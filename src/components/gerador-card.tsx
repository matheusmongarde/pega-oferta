"use client";

import { useEffect, useState } from "react";
import { Download, Image as ImageIcon, LoaderCircle, RefreshCw, X } from "lucide-react";

interface OfertaCard {
  id: string;
  titulo: string;
  loja: string;
  preco: number;
  preco_antigo: number | null;
  desconto_pct: number | null;
  cupom: string;
  criativo?: { status: string; imagem_url: string; erro?: string };
}

export function GeradorCardModal({
  oferta,
  onClose,
}: {
  oferta: OfertaCard;
  onClose: () => void;
}) {
  const [status, setStatus] = useState(oferta.criativo?.status || "pendente");
  const [imagemUrl, setImagemUrl] = useState(oferta.criativo?.imagem_url || "");
  const [erro, setErro] = useState(oferta.criativo?.erro || "");
  const [enfileirando, setEnfileirando] = useState(false);

  useEffect(() => {
    let ativo = true;
    let timer: number | undefined;
    const consultar = async () => {
      try {
        const resposta = await fetch(`/api/ofertas/${oferta.id}`);
        if (!resposta.ok) return;
        const dados = (await resposta.json()) as { oferta?: OfertaCard };
        if (!ativo || !dados.oferta?.criativo) return;
        setStatus(dados.oferta.criativo.status);
        setImagemUrl(dados.oferta.criativo.imagem_url);
        setErro(dados.oferta.criativo.erro || "");
        if (["pendente", "gerando"].includes(dados.oferta.criativo.status)) {
          timer = window.setTimeout(consultar, 2000);
        }
      } catch {
        if (ativo) timer = window.setTimeout(consultar, 4000);
      }
    };
    if (["pendente", "gerando"].includes(status)) timer = window.setTimeout(consultar, 800);
    return () => {
      ativo = false;
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [oferta.id, status]);

  async function regerar() {
    setEnfileirando(true);
    setErro("");
    try {
      const resposta = await fetch(`/api/ofertas/${oferta.id}/criativo`, { method: "POST" });
      const dados = (await resposta.json()) as { erro?: string };
      if (!resposta.ok) throw new Error(dados.erro || "Não foi possível iniciar a geração.");
      setStatus("pendente");
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Não foi possível iniciar a geração.");
    } finally {
      setEnfileirando(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4" onClick={onClose}>
      <div
        className="caixa hachura grid w-full max-w-3xl grid-cols-1 gap-6 p-6 md:grid-cols-12"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex min-h-[280px] items-center justify-center md:col-span-6">
          {imagemUrl ? (
            <img src={imagemUrl} alt={`Story de ${oferta.titulo}`} className="max-h-[460px] w-auto rounded-[16px] border border-linha shadow-[var(--sombra-alta)]" />
          ) : (
            <div className="flex aspect-[9/16] max-h-[460px] w-full max-w-[260px] flex-col items-center justify-center gap-3 rounded-[16px] border border-linha bg-rebaixo p-6 text-center text-sm text-tinta-2">
              {status === "gerando" ? <LoaderCircle className="h-6 w-6 animate-spin" /> : <ImageIcon className="h-6 w-6" />}
              <span>{status === "gerando" ? "Gerando o card…" : status === "erro" ? "Não foi possível gerar o card." : "Card na fila de geração."}</span>
            </div>
          )}
        </div>

        <div className="flex flex-col justify-between md:col-span-6">
          <div>
            <div className="flex items-center justify-between">
              <p className="sobrelinha">CARD 9:16 · STORIES & STATUS</p>
              <button
                type="button"
                onClick={onClose}
                className="grid h-8 w-8 place-items-center rounded-lg border border-linha text-tinta-3 hover:text-tinta"
                aria-label="Fechar"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <h2 className="mt-2 font-display text-2xl font-bold text-tinta">
              {status === "pronto" ? "Seu criativo está pronto." : "O card é gerado automaticamente."}
            </h2>
            <p className="mt-1 text-sm text-tinta-2">
              O Pega Oferta gera e salva o PNG da oferta para você baixar ou usar pela API.
            </p>
            {erro && <p className="mt-4 rounded-lg bg-alerta-suave p-3 text-xs text-alerta">{erro}</p>}
          </div>

          <div className="mt-6 grid gap-2">
            {imagemUrl && (
              <a href={`${imagemUrl}&download=1`} className="inline-flex h-11 w-full items-center justify-center gap-2 rounded-[10px] bg-acao px-4 text-sm font-semibold text-acao-texto hover:bg-acao-forte">
                <Download className="h-4 w-4" />
                <span>Baixar PNG 9:16 (1080×1920)</span>
              </a>
            )}
            <button type="button" onClick={regerar} disabled={enfileirando || status === "gerando" || status === "pendente"} className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-[10px] border border-linha bg-superficie px-4 text-sm font-semibold text-tinta disabled:opacity-50">
              {enfileirando || status === "gerando" ? <LoaderCircle className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
              <span>{status === "pronto" ? "Gerar novamente" : "Tentar de novo"}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

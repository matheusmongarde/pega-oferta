"use client";

import { useEffect, useState } from "react";
import { PageHeader } from "@/components/ui/page-header";

type Formato = "quadrado" | "original";

export default function ImagensPage() {
  const [formato, setFormato] = useState<Formato>();
  const [salvando, setSalvando] = useState(false);
  const [aviso, setAviso] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/imagens", { signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) throw new Error();
        const dados = await res.json() as { formato: Formato };
        setFormato(dados.formato);
      })
      .catch(() => {
        if (!controller.signal.aborted) setAviso("Não foi possível carregar a configuração.");
      });
    return () => controller.abort();
  }, []);

  async function salvar() {
    if (!formato) return;
    setSalvando(true);
    setAviso("");
    try {
      const res = await fetch("/api/imagens", {
        method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ formato }),
      });
      if (!res.ok) throw new Error();
      setAviso("Formato salvo para os próximos envios.");
    } catch {
      setAviso("Não foi possível salvar o formato.");
    } finally {
      setSalvando(false);
    }
  }

  return (
    <div className="mx-auto max-w-[1120px] space-y-6 px-4 py-8">
      <PageHeader titulo="Imagens" subtitulo="Escolha o tamanho das fotos anexadas às suas ofertas." />
      <form className="caixa max-w-xl space-y-4 p-5"
        onSubmit={(evento) => { evento.preventDefault(); void salvar(); }}>
        <fieldset className="space-y-2" disabled={!formato || salvando}>
          <legend className="mb-2 text-sm font-semibold">Formato dos anexos</legend>
          {([
            ["quadrado", "Quadrado · 1080 × 1080", "A foto mantém a proporção e recebe fundo branco nas bordas que sobrarem."],
            ["original", "Dimensões originais", "O anexo mantém a largura e a altura da foto da loja."],
          ] as const).map(([id, titulo, descricao]) => (
            <label key={id} className="flex cursor-pointer items-start gap-3 rounded-lg border border-linha p-3">
              <input name="formato" type="radio" value={id} checked={formato === id}
                onChange={() => setFormato(id)} className="mt-1 accent-fogo" />
              <span>
                <span className="block text-sm font-semibold">{titulo}</span>
                <span className="block text-xs text-tinta-2">{descricao}</span>
              </span>
            </label>
          ))}
        </fieldset>
        <p className="text-xs text-tinta-2">Vale para anexos no Telegram, WhatsApp QR e publicações de feed pelo Buffer. Stories usam o tamanho do modelo de arte.</p>
        <button type="submit" disabled={!formato || salvando}
          className="rounded-lg bg-acao px-4 py-2 text-sm font-semibold text-acao-texto disabled:opacity-50">
          {salvando ? "Salvando…" : "Salvar formato"}
        </button>
        {aviso && <p role="status" className="text-sm text-tinta-2">{aviso}</p>}
      </form>
    </div>
  );
}

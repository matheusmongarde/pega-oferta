"use client";

import { MercadoLivreLinkbuilder } from "./mercado-livre-linkbuilder";

export type MetodoLinksML = "" | "linkbuilder" | "tags";

export function MetodoMercadoLivre({
  metodo, tag, alterarMetodo, alterarTag,
}: {
  metodo: MetodoLinksML;
  tag: string;
  alterarMetodo: (valor: MetodoLinksML) => void;
  alterarTag: (valor: string) => void;
}) {
  const [word, tool = ""] = tag.split(":");
  const selecionado = metodo || (tool ? "tags" : "linkbuilder");
  return (
    <fieldset className="space-y-2">
      <legend className="mb-1 text-xs font-semibold text-tinta-2">Mercado Livre Afiliados</legend>
      <label className="block text-xs text-tinta-2">
        Método de geração
        <select className="campo mt-1" value={metodo}
          onChange={(e) => alterarMetodo(e.target.value === "tags" ? "tags" : "linkbuilder")}>
          {!metodo && <option value="" hidden>{selecionado === "tags" ? "Atual: tags de afiliado" : "Atual: Linkbuilder"}</option>}
          <option value="linkbuilder">Link curto oficial (Linkbuilder)</option>
          <option value="tags">Link longo (matt_word e matt_tool)</option>
        </select>
      </label>
      {selecionado === "linkbuilder" ? (
        <>
          <MercadoLivreLinkbuilder />
          <label className="block text-xs text-tinta-2">
            Etiqueta do Gerador de Links
            <input className="campo mt-1 font-mono" value={word} onChange={(e) => {
              alterarMetodo("linkbuilder");
              alterarTag(e.target.value === word ? tag : e.target.value);
            }} />
          </label>
        </>
      ) : (
        <div className="grid gap-2 sm:grid-cols-2">
          <label className="block text-xs text-tinta-2">
            matt_word
            <input className="campo mt-1 font-mono" value={word} onChange={(e) => {
              alterarMetodo("tags");
              alterarTag(e.target.value + ":" + tool);
            }} />
          </label>
          <label className="block text-xs text-tinta-2">
            matt_tool
            <input className="campo mt-1 font-mono" value={tool} inputMode="numeric" onChange={(e) => {
              alterarMetodo("tags");
              alterarTag(word + ":" + e.target.value);
            }} />
          </label>
        </div>
      )}
    </fieldset>
  );
}

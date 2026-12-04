"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { Calendar, Inbox, Plug, Share2, Workflow } from "lucide-react";
import { PilulaTema } from "./tema";

/** Nome de cada tela, pelo caminho. O mais especifico ganha. */
const TELAS: Array<[string, string]> = [
  ["/", "Visão geral"],
  ["/fontes", "Fontes & Espelho"],
  ["/ofertas", "Ofertas"],
  ["/fila", "Esteira & Fila"],
  ["/fila/redes", "Regras das redes"],
  ["/cascata", "Meus Grupos"],
  ["/redes", "Outras Redes"],
  ["/rastreamento", "Rastreamento"],
  ["/cupons", "Radar de Cupons"],
  ["/crm", "Pedidos VIP"],
  ["/monitor", "Monitor de Preço"],
  ["/conexoes", "Conexões"],
  ["/marcas", "Contas de Afiliado"],
  ["/imagens", "Imagens"],
  ["/vitrine", "Vitrine Pública"],
  ["/pedagio", "Pedágio"],
  ["/conta", "Conta"],
];

function tituloDa(caminho: string) {
  return (
    TELAS.filter(([href]) => (href === "/" ? caminho === "/" : caminho === href || caminho.startsWith(`${href}/`))).sort(
      (a, b) => b[0].length - a[0].length
    )[0]?.[1] ?? ""
  );
}

/**
 * Topo do painel (o mesmo do Garimpo): nome da tela e a data a esquerda, a pilula de tema no
 * centro e atalhos redondos a direita.
 */
export function BarraTopo({ ofertasPendentes = 0 }: { ofertasPendentes?: number }) {
  const caminho = usePathname();
  // A data so no navegador: evita diferenca entre o fuso do servidor e o seu
  const [hoje, setHoje] = useState("");
  useEffect(() => {
    setHoje(
      new Date()
        .toLocaleDateString("pt-BR", { weekday: "short", day: "2-digit", month: "short" })
        .replace(/\./g, "")
        .replace(/^./, (c) => c.toUpperCase())
    );
  }, []);
  const redondo =
    "relative grid h-[38px] w-[38px] shrink-0 place-items-center rounded-full border border-linha bg-superficie text-tinta-2 transition-colors hover:bg-rebaixo hover:text-tinta";
  const ativo = (href: string) => (caminho === href || caminho.startsWith(`${href}/`) ? " text-tinta ring-1 ring-tinta/25" : "");
  return (
    <div className="mb-7 grid min-h-[44px] grid-cols-[minmax(0,1fr)_auto] items-center gap-3 sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]">
      <div className="flex min-w-0 items-center gap-3">
        <h1 className="font-display truncate text-[20px] font-extrabold leading-[1.15] tracking-[-0.035em] text-tinta sm:text-[24px] xl:text-[28px]">
          {tituloDa(caminho)}
        </h1>
        <span className="hidden h-[30px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-linha bg-superficie px-3 text-[12px] font-semibold tabular-nums text-tinta-2 xl:inline-flex">
          <Calendar className="h-3.5 w-3.5" />
          {hoje || " "}
        </span>
      </div>
      <PilulaTema className="hidden shrink-0 justify-self-center sm:inline-flex" />
      <nav aria-label="Atalhos" className="flex min-w-0 items-center justify-end gap-2">
        <Link
          href="/ofertas"
          className={redondo + ativo("/ofertas")}
          title="Ofertas para revisar"
          aria-label={`Ofertas${ofertasPendentes ? `, ${ofertasPendentes} para revisar` : ""}`}
        >
          <Inbox className="h-4 w-4" />
          {ofertasPendentes > 0 && (
            <span className="num absolute -right-1 -top-1 grid h-[18px] min-w-[18px] place-items-center rounded-full bg-fogo px-1 text-[10px] font-semibold text-white">
              {ofertasPendentes > 99 ? "99+" : ofertasPendentes}
            </span>
          )}
        </Link>
        <Link href="/fila" className={redondo + ativo("/fila")} title="Esteira & Fila" aria-label="Esteira e Fila">
          <Workflow className="h-4 w-4" />
        </Link>
        <Link href="/redes" className={`${redondo}${ativo("/redes")} max-md:hidden`} title="Outras Redes" aria-label="Outras Redes">
          <Share2 className="h-4 w-4" />
        </Link>
        <Link href="/conexoes" className={`${redondo}${ativo("/conexoes")} max-md:hidden`} title="Conexões" aria-label="Conexões">
          <Plug className="h-4 w-4" />
        </Link>
      </nav>
    </div>
  );
}

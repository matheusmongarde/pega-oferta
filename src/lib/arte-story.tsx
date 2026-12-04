/**
 * Arte de story (1080x1920) de uma oferta, com o modelo que cada um configura em Conexoes:
 * tema, cor, logo (e onde ele fica), @ do perfil e a chamada do rodape.
 * Usa o next/og (satori + resvg) que ja vem no Next e a IBM Plex Mono do projeto.
 */
import fs from "node:fs";
import path from "node:path";
import { ImageResponse } from "next/og";
import sharp from "sharp";
import { getDb, type Oferta } from "./db";
import { fetchSeguro } from "./rede-segura";

export type PosicaoLogo = "esquerda" | "centro" | "direita";
/** Cartao: foto num cartao branco. Vitrine: foto grande e faixa colorida com o preco. Etiqueta: preco numa etiqueta inclinada. */
export type LayoutArte = "cartao" | "vitrine" | "etiqueta";
export const LAYOUTS_ARTE: LayoutArte[] = ["cartao", "vitrine", "etiqueta"];

export interface ModeloArte {
  layout: LayoutArte;
  tema: "claro" | "escuro";
  /** Cor do preco e da etiqueta de desconto (#rrggbb). */
  cor: string;
  /** Logo em data URI (PNG, JPEG, WebP ou SVG). Vazio = sem logo. */
  logo: string;
  logo_posicao: PosicaoLogo;
  /** Altura do logo em pixels na arte de 1080x1920. */
  logo_altura: number;
  /** "@perfil" no topo, no lugar de "OFERTA". */
  arroba: string;
  chamada: string;
  subchamada: string;
}

export const MODELO_PADRAO: ModeloArte = {
  layout: "cartao",
  tema: "claro",
  cor: "#b45309",
  logo: "",
  logo_posicao: "centro",
  logo_altura: 110,
  arroba: "",
  chamada: "ENTRE NO NOSSO GRUPO",
  subchamada: "link na bio",
};

const CHAVE = "arte_story_modelo";
const LOGO_MAX_BYTES = 512 * 1024;
const RE_LOGO = /^data:image\/(png|jpeg|webp|svg\+xml);base64,[A-Za-z0-9+/=]+$/;

/** Confere e completa o modelo vindo da tela. Devolve o erro em vez de salvar algo quebrado. */
export function validarModelo(bruto: unknown): { modelo: ModeloArte } | { erro: string } {
  const b = (bruto && typeof bruto === "object" ? bruto : {}) as Partial<Record<keyof ModeloArte, unknown>>;
  const texto = (v: unknown, padrao: string, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : padrao);
  const cor = texto(b.cor, MODELO_PADRAO.cor, 7);
  if (!/^#[0-9a-f]{6}$/i.test(cor)) return { erro: "Cor inválida. Use o formato #rrggbb." };
  const logo = texto(b.logo, "", LOGO_MAX_BYTES * 2);
  if (logo && !RE_LOGO.test(logo)) return { erro: "Logo inválido. Envie PNG, JPG, WebP ou SVG." };
  if (logo && Buffer.byteLength(logo.split(",")[1] || "", "base64") > LOGO_MAX_BYTES) {
    return { erro: "Logo grande demais (máximo 512 KB)." };
  }
  const posicao = b.logo_posicao === "esquerda" || b.logo_posicao === "direita" ? b.logo_posicao : "centro";
  const altura = Math.round(Number(b.logo_altura));
  const arroba = texto(b.arroba, "", 31).replace(/^@*/, "");
  if (arroba && !/^[A-Za-z0-9._]{1,30}$/.test(arroba)) return { erro: "@ do perfil inválido." };
  return {
    modelo: {
      layout: LAYOUTS_ARTE.includes(b.layout as LayoutArte) ? (b.layout as LayoutArte) : "cartao",
      tema: b.tema === "escuro" ? "escuro" : "claro",
      cor: cor.toLowerCase(),
      logo,
      logo_posicao: posicao,
      logo_altura: Number.isFinite(altura) ? Math.min(200, Math.max(50, altura)) : MODELO_PADRAO.logo_altura,
      arroba: arroba ? `@${arroba}` : "",
      chamada: texto(b.chamada, MODELO_PADRAO.chamada, 28) || MODELO_PADRAO.chamada,
      subchamada: texto(b.subchamada, MODELO_PADRAO.subchamada, 40),
    },
  };
}

export function lerModeloArte(): ModeloArte {
  const row = getDb().prepare("SELECT valor FROM configuracoes WHERE chave = ?").get(CHAVE) as { valor: string } | undefined;
  if (!row) return { ...MODELO_PADRAO };
  try {
    const r = validarModelo(JSON.parse(row.valor));
    return "modelo" in r ? r.modelo : { ...MODELO_PADRAO };
  } catch {
    return { ...MODELO_PADRAO };
  }
}

export function salvarModeloArte(modelo: ModeloArte) {
  getDb()
    .prepare("INSERT INTO configuracoes (chave, valor) VALUES (?, ?) ON CONFLICT(chave) DO UPDATE SET valor = excluded.valor")
    .run(CHAVE, JSON.stringify(modelo));
}

const LOJAS: Record<string, string> = {
  amazon: "Amazon",
  mercadolivre: "Mercado Livre",
  shopee: "Shopee",
  aliexpress: "AliExpress",
  magalu: "Magalu",
};

let fontes: { r: Buffer; b: Buffer } | null = null;
function fontesPlex() {
  if (!fontes) {
    const pasta = path.join(process.cwd(), "node_modules/@fontsource/ibm-plex-mono/files");
    fontes = {
      r: fs.readFileSync(path.join(pasta, "ibm-plex-mono-latin-400-normal.woff")),
      b: fs.readFileSync(path.join(pasta, "ibm-plex-mono-latin-700-normal.woff")),
    };
  }
  return fontes;
}

/** Foto do produto como PNG em data URI (o satori nao le WebP/AVIF). Vazio se nao der para baixar. */
async function fotoDoProduto(url: string): Promise<string> {
  if (!/^https:\/\//i.test(url || "")) return "";
  try {
    const res = await fetchSeguro(url, { signal: AbortSignal.timeout(12_000), headers: { Accept: "image/*" } });
    if (!res.ok || !/^image\//i.test(res.headers.get("content-type") || "")) return "";
    const bytes = Buffer.from(await res.arrayBuffer());
    if (bytes.length > 15 * 1024 * 1024) return "";
    const png = await sharp(bytes, { limitInputPixels: 40_000_000 })
      .resize(1000, 1000, { fit: "inside", withoutEnlargement: true })
      .png()
      .toBuffer();
    return `data:image/png;base64,${png.toString("base64")}`;
  } catch {
    return "";
  }
}

function reais(v: number) {
  return new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(v).replace(/\u00a0/g, " ");
}

const cacheLogo = new Map<string, string>();

/**
 * Logo pronto para a arte. SVG vira PNG antes: o renderizador da arte nao tem fontes para texto
 * dentro do SVG (o texto sumia). Sai no dobro da altura usada, para ficar nitido.
 */
async function logoPronto(logo: string, altura: number): Promise<string> {
  if (!logo.startsWith("data:image/svg+xml")) return logo;
  const chave = `${altura}:${logo}`;
  const salvo = cacheLogo.get(chave);
  if (salvo) return salvo;
  try {
    const svg = Buffer.from(logo.slice(logo.indexOf(",") + 1), "base64");
    const png = await sharp(svg, { density: 300, limitInputPixels: 40_000_000 }).resize({ height: altura * 2 }).png().toBuffer();
    const pronto = `data:image/png;base64,${png.toString("base64")}`;
    if (cacheLogo.size > 20) cacheLogo.clear();
    cacheLogo.set(chave, pronto);
    return pronto;
  } catch {
    return "";
  }
}

type DadosArte = Pick<Oferta, "titulo" | "loja" | "preco" | "preco_antigo" | "desconto_pct" | "cupom" | "imagem_url">;

/** Gera a arte do story em JPEG, pronta para o Instagram. */
export async function gerarArteStory(oferta: DadosArte, modelo: ModeloArte = lerModeloArte(), fotoJpeg?: Buffer): Promise<Buffer> {
  const escuro = modelo.tema === "escuro";
  const cor = {
    fundo: escuro ? "#141210" : "#f7f5f0",
    texto: escuro ? "#f5f1ea" : "#181614",
    apagado: escuro ? "#a8a097" : "#57524b",
    chamadaFundo: escuro ? modelo.cor : "#1c1917",
    chamadaApagado: escuro ? "rgba(255,255,255,0.82)" : "#e7e2da",
  };
  const [foto, logo] = await Promise.all([
    fotoJpeg ? Promise.resolve(`data:image/jpeg;base64,${fotoJpeg.toString("base64")}`) : fotoDoProduto(oferta.imagem_url),
    modelo.logo ? logoPronto(modelo.logo, modelo.logo_altura) : Promise.resolve(""),
  ]);
  const loja = (LOJAS[oferta.loja] || oferta.loja || "").toUpperCase();
  const topo = [modelo.arroba || "OFERTA", loja].filter(Boolean).join(" · ");
  const antigo = oferta.preco_antigo && oferta.preco_antigo > oferta.preco ? oferta.preco_antigo : null;
  const alinhar = { esquerda: "flex-start", centro: "center", direita: "flex-end" }[modelo.logo_posicao];

  const cartao = (
    <div
      style={{
        width: 1080,
        height: 1920,
        display: "flex",
        flexDirection: "column",
        background: cor.fundo,
        color: cor.texto,
        fontFamily: "Plex",
        // O Instagram cobre ~250px no topo (barra e perfil) e embaixo (campo de mensagem)
        padding: "250px 72px 260px",
      }}
    >
      {logo ? (
        <div style={{ display: "flex", justifyContent: alinhar, height: modelo.logo_altura, marginBottom: 32, flexShrink: 0 }}>
          <img src={logo} style={{ height: modelo.logo_altura, maxWidth: 936, objectFit: "contain" }} alt="" />
        </div>
      ) : null}

      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexShrink: 0 }}>
        <div style={{ fontSize: 38, color: cor.apagado, letterSpacing: 2 }}>{topo}</div>
        {oferta.desconto_pct ? (
          <div style={{ fontSize: 52, fontWeight: 700, color: "#ffffff", background: modelo.cor, padding: "10px 28px", borderRadius: 16 }}>
            {`-${oferta.desconto_pct}%`}
          </div>
        ) : null}
      </div>

      <div
        style={{
          marginTop: 36,
          flexGrow: 1,
          flexShrink: 1,
          minHeight: 300,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: "#ffffff",
          borderRadius: 40,
          padding: 44,
        }}
      >
        {foto ? (
          <img src={foto} style={{ maxWidth: "100%", maxHeight: "100%", objectFit: "contain" }} alt="" />
        ) : (
          <div style={{ fontSize: 44, color: "#857e75" }}>{LOJAS[oferta.loja] || "Oferta"}</div>
        )}
      </div>

      <div
        style={{
          marginTop: 36,
          maxHeight: 173,
          flexShrink: 0,
          overflow: "hidden",
          fontSize: 46,
          fontWeight: 700,
          lineHeight: 1.25,
          display: "block",
          lineClamp: 3,
        }}
      >
        {oferta.titulo}
      </div>

      <div style={{ marginTop: 20, display: "flex", flexDirection: "column", flexShrink: 0 }}>
        {antigo ? <div style={{ fontSize: 44, color: cor.apagado, textDecoration: "line-through" }}>{`de ${reais(antigo)}`}</div> : null}
        <div style={{ fontSize: 128, fontWeight: 700, color: modelo.cor, lineHeight: 1.05, letterSpacing: -4 }}>{reais(oferta.preco)}</div>
        {oferta.cupom ? <div style={{ marginTop: 8, fontSize: 44 }}>{`cupom ${oferta.cupom}`}</div> : null}
      </div>

      <div
        style={{
          marginTop: 36,
          flexShrink: 0,
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          background: cor.chamadaFundo,
          color: "#ffffff",
          borderRadius: 32,
          padding: "36px 32px",
        }}
      >
        <div style={{ fontSize: 54, fontWeight: 700 }}>{modelo.chamada}</div>
        {modelo.subchamada ? <div style={{ marginTop: 10, fontSize: 40, color: cor.chamadaApagado }}>{modelo.subchamada}</div> : null}
      </div>
    </div>
  );


  const logoTopo = logo ? (
    <div style={{ display: "flex", justifyContent: alinhar, height: modelo.logo_altura, marginBottom: 28, flexShrink: 0 }}>
      <img src={logo} style={{ height: modelo.logo_altura, maxWidth: 936, objectFit: "contain" }} alt="" />
    </div>
  ) : null;
  const fotoOuLoja = foto ? (
    <img src={foto} style={{ maxWidth: "100%", maxHeight: "100%", objectFit: "contain" }} alt="" />
  ) : (
    <div style={{ fontSize: 44, color: "#857e75" }}>{LOJAS[oferta.loja] || "Oferta"}</div>
  );
  const tituloBloco = (tamanho: number, linhas: number, cor_: string) => (
    <div
      style={{
        maxHeight: Math.ceil(tamanho * 1.25 * linhas) + 2,
        flexShrink: 0,
        overflow: "hidden",
        fontSize: tamanho,
        fontWeight: 700,
        lineHeight: 1.25,
        color: cor_,
        display: "block",
        lineClamp: linhas,
      }}
    >
      {oferta.titulo}
    </div>
  );

  // VITRINE: foto grande no branco, faixa na cor do modelo com titulo, preco e a chamada
  const vitrine = (
    <div style={{ width: 1080, height: 1920, display: "flex", flexDirection: "column", background: "#ffffff", fontFamily: "Plex" }}>
      <div style={{ display: "flex", flexDirection: "column", flexGrow: 1, flexShrink: 1, padding: "250px 72px 40px", minHeight: 600 }}>
        {logoTopo}
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexShrink: 0, color: "#57524b" }}>
          <div style={{ fontSize: 36, letterSpacing: 2 }}>{topo}</div>
          {oferta.desconto_pct ? (
            <div style={{ fontSize: 50, fontWeight: 700, color: modelo.cor }}>{`-${oferta.desconto_pct}%`}</div>
          ) : null}
        </div>
        <div style={{ display: "flex", flexGrow: 1, alignItems: "center", justifyContent: "center", marginTop: 24, minHeight: 300 }}>{fotoOuLoja}</div>
      </div>
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          flexShrink: 0,
          background: escuro ? "#141210" : modelo.cor,
          color: "#ffffff",
          padding: "56px 72px 260px",
          borderTopLeftRadius: 56,
          borderTopRightRadius: 56,
        }}
      >
        {tituloBloco(44, 2, "rgba(255,255,255,0.92)")}
        {antigo ? (
          <div style={{ marginTop: 18, fontSize: 42, color: "rgba(255,255,255,0.7)", textDecoration: "line-through" }}>{`de ${reais(antigo)}`}</div>
        ) : null}
        <div style={{ fontSize: 136, fontWeight: 700, lineHeight: 1.05, letterSpacing: -4, color: escuro ? modelo.cor : "#ffffff" }}>
          {reais(oferta.preco)}
        </div>
        {oferta.cupom ? <div style={{ marginTop: 6, fontSize: 42 }}>{`cupom ${oferta.cupom}`}</div> : null}
        <div
          style={{
            marginTop: 40,
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            background: "#ffffff",
            color: escuro ? "#141210" : modelo.cor,
            borderRadius: 999,
            padding: "26px 32px",
          }}
        >
          <div style={{ fontSize: 50, fontWeight: 700 }}>{modelo.chamada}</div>
          {modelo.subchamada ? <div style={{ marginTop: 4, fontSize: 34, color: "#57524b" }}>{modelo.subchamada}</div> : null}
        </div>
      </div>
    </div>
  );

  // ETIQUETA: foto num circulo e o preco numa etiqueta de loja inclinada
  const etiqueta = (
    <div
      style={{
        width: 1080,
        height: 1920,
        display: "flex",
        flexDirection: "column",
        alignItems: "stretch",
        background: cor.fundo,
        color: cor.texto,
        fontFamily: "Plex",
        padding: "250px 72px 260px",
      }}
    >
      {logoTopo}
      <div style={{ display: "flex", justifyContent: "center", fontSize: 36, color: cor.apagado, letterSpacing: 2, flexShrink: 0 }}>{topo}</div>
      <div style={{ display: "flex", justifyContent: "center", marginTop: 36, flexShrink: 0 }}>
        <div
          style={{
            width: 640,
            height: 640,
            borderRadius: 320,
            background: "#ffffff",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: 90,
            border: `12px solid ${modelo.cor}`,
          }}
        >
          {fotoOuLoja}
        </div>
      </div>
      <div style={{ display: "flex", justifyContent: "center", marginTop: 44, textAlign: "center", flexShrink: 0 }}>
        {tituloBloco(42, 2, cor.texto)}
      </div>
      <div style={{ display: "flex", flexGrow: 1, alignItems: "center", justifyContent: "center", minHeight: 280 }}>
        <div
          style={{
            display: "flex",
            alignItems: "center",
            background: modelo.cor,
            color: "#ffffff",
            borderRadius: 28,
            padding: "28px 56px 28px 40px",
            transform: "rotate(-4deg)",
          }}
        >
          <div style={{ width: 40, height: 40, borderRadius: 20, background: cor.fundo, marginRight: 32 }} />
          <div style={{ display: "flex", flexDirection: "column" }}>
            {antigo || oferta.desconto_pct ? (
              <div style={{ fontSize: 38, color: "rgba(255,255,255,0.85)" }}>
                {[antigo ? `de ${reais(antigo)}` : "", oferta.desconto_pct ? `-${oferta.desconto_pct}%` : ""].filter(Boolean).join("  ·  ")}
              </div>
            ) : null}
            <div style={{ fontSize: 124, fontWeight: 700, lineHeight: 1.05, letterSpacing: -4 }}>{reais(oferta.preco)}</div>
            {oferta.cupom ? <div style={{ fontSize: 38 }}>{`cupom ${oferta.cupom}`}</div> : null}
          </div>
        </div>
      </div>
      <div style={{ display: "flex", flexDirection: "column", alignItems: "center", flexShrink: 0 }}>
        <div style={{ fontSize: 54, fontWeight: 700, borderBottom: `8px solid ${modelo.cor}`, paddingBottom: 8 }}>{modelo.chamada}</div>
        {modelo.subchamada ? <div style={{ marginTop: 14, fontSize: 38, color: cor.apagado }}>{modelo.subchamada}</div> : null}
      </div>
    </div>
  );

  const arte = modelo.layout === "vitrine" ? vitrine : modelo.layout === "etiqueta" ? etiqueta : cartao;
  const fundoJpeg = modelo.layout === "vitrine" ? "#ffffff" : cor.fundo;

  const { r, b } = fontesPlex();
  const png = Buffer.from(
    await new ImageResponse(arte, {
      width: 1080,
      height: 1920,
      fonts: [
        { name: "Plex", data: r, weight: 400 },
        { name: "Plex", data: b, weight: 700 },
      ],
    }).arrayBuffer()
  );
  // O Instagram so aceita JPEG
  return sharp(png).flatten({ background: fundoJpeg }).jpeg({ quality: 90, mozjpeg: true }).toBuffer();
}

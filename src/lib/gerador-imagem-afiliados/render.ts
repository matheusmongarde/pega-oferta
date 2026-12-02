import { chromium, type Browser } from "playwright";

export interface CamposCardOferta {
  linha_pequena: string;
  nome_produto: string;
  imagem_tamanho: number;
  imagem_horizontal: number;
  imagem_vertical: number;
  preco_antigo: string;
  preco_atual: string;
  desconto: string;
  parcelas: string;
  cupom: string;
  texto_botao: string;
  cor_tema: string;
}

export class CardRenderer {
  private browser: Browser | null = null;

  async init() {
    try {
      this.browser = await chromium.launch({ headless: true, args: ["--no-sandbox"] });
    } catch (error) {
      const detalhe = error instanceof Error ? error.message : "";
      if (/executable|browser.*install|playwright install/i.test(detalhe)) {
        throw new Error("Chromium do gerador não está instalado. Execute `npx playwright install chromium`.");
      }
      throw error;
    }
  }

  async render(fields: CamposCardOferta, productPng: Buffer, html: string): Promise<Buffer> {
    if (!this.browser) throw new Error("O renderer local ainda não foi inicializado.");
    const page = await this.browser.newPage({ viewport: { width: 540, height: 960 }, deviceScaleFactor: 2 });
    try {
      await page.setContent(html, { waitUntil: "domcontentloaded", timeout: 15_000 });
      await page.waitForFunction(() => {
        const view = window as Window & { upd?: unknown; rmbg?: unknown };
        return typeof view.upd === "function" && typeof view.rmbg === "function";
      });
      await page.evaluate(async ({ values, imageUrl }) => {
        const view = window as unknown as Window & { upd: () => void; fitTitle: () => void; rmbg: (url: string) => void };
        const el = (id: string) => document.getElementById(id) as HTMLInputElement | null;
        const mapping: Record<string, string> = {
          t1: values.linha_pequena,
          t2: values.nome_produto,
          old: values.preco_antigo,
          price: values.preco_atual,
          disc: values.desconto,
          inst: values.parcelas,
          cup: values.cupom,
          btn: values.texto_botao,
          color: values.cor_tema,
          sc: String(values.imagem_tamanho),
          px: String(values.imagem_horizontal),
          py: String(values.imagem_vertical),
        };
        for (const [id, value] of Object.entries(mapping)) {
          const input = el(id);
          if (input) input.value = value;
        }
        view.upd();
        const image = document.getElementById("o_img") as HTMLImageElement | null;
        if (!image) throw new Error("O template do gerador não encontrou o espaço da imagem.");
        const previousImage = image.src;
        view.rmbg(imageUrl);
        await new Promise<void>((resolve, reject) => {
          const startedAt = Date.now();
          const poll = window.setInterval(() => {
            if (image.src !== previousImage && image.complete && image.naturalWidth > 0) {
              window.clearInterval(poll);
              resolve();
            } else if (Date.now() - startedAt > 10_000) {
              window.clearInterval(poll);
              reject(new Error("Tempo esgotado ao preparar a imagem do produto."));
            }
          }, 50);
        });
        await document.fonts.ready;
        view.fitTitle();
        document.body.style.margin = "0";
        const app = document.querySelector<HTMLElement>(".app");
        const preview = document.querySelector<HTMLElement>(".prev");
        const box = document.getElementById("box");
        const card = document.getElementById("card");
        if (!app || !preview || !box || !card) throw new Error("O template do gerador está incompleto.");
        app.style.cssText = "display:block;width:540px;max-width:540px;margin:0;padding:0";
        preview.style.cssText = "width:540px;max-width:540px;margin:0";
        box.style.cssText = "width:540px;height:960px;overflow:visible;border-radius:0;box-shadow:none";
        card.style.transform = "none";
      }, { values: fields, imageUrl: `data:image/png;base64,${productPng.toString("base64")}` });

      return Buffer.from(await page.screenshot({
        type: "png",
        clip: { x: 0, y: 0, width: 540, height: 960 },
        scale: "device",
        animations: "disabled",
        timeout: 15_000,
      }));
    } finally {
      await page.close();
    }
  }

  async close() {
    await this.browser?.close();
    this.browser = null;
  }
}

import { erroTagMercadoLivre, lerTagMercadoLivre, normalizarTagMercadoLivre } from "@/lib/afiliado";
import { salvarMetodoLinksMercadoLivre } from "@/lib/db-v4";
import { NextResponse } from "next/server";
import { getDb, type Marca } from "@/lib/db";

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const db = getDb();
  const body = (await req.json()) as Partial<Marca> & { ml_metodo_links?: string };

  const atual = db.prepare("SELECT * FROM marcas WHERE id = ?").get(id) as Marca | undefined;
  if (!atual) {
    return NextResponse.json({ erro: "Marca nao encontrada." }, { status: 404 });
  }
  const erroMl = erroTagMercadoLivre(body.mercadolivre_tag);
  if (body.mercadolivre_tag !== undefined && erroMl) {
    return NextResponse.json({ erro: erroMl }, { status: 400 });
  }

  const metodo = body.ml_metodo_links;
  if (metodo !== undefined && metodo !== "" && metodo !== "tags" && metodo !== "linkbuilder") {
    return NextResponse.json({ erro: "Método do Mercado Livre inválido." }, { status: 400 });
  }
  if (metodo === "tags" && !lerTagMercadoLivre(body.mercadolivre_tag ?? atual.mercadolivre_tag).completa) {
    return NextResponse.json({ erro: "Informe matt_word e matt_tool para usar o link longo." }, { status: 400 });
  }

  db.exec("SAVEPOINT salvar_marca");
  try {
    db.prepare(`
      UPDATE marcas SET
        nome = ?,
        nichos = ?,
        palavras_bloqueadas = ?,
        preco_min = ?,
        preco_max = ?,
        amazon_tag = ?,
        shopee_id = ?,
        mercadolivre_tag = ?,
        aliexpress_id = ?,
        awin_id = ?,
        template_mensagem = ?
      WHERE id = ?
    `).run(
      body.nome ?? atual.nome,
      body.nichos ?? atual.nichos,
      body.palavras_bloqueadas ?? atual.palavras_bloqueadas,
      body.preco_min !== undefined ? Number(body.preco_min) : atual.preco_min,
      body.preco_max !== undefined ? Number(body.preco_max) : atual.preco_max,
      body.amazon_tag ?? atual.amazon_tag,
      body.shopee_id ?? atual.shopee_id,
      body.mercadolivre_tag !== undefined ? normalizarTagMercadoLivre(body.mercadolivre_tag) : atual.mercadolivre_tag,
      body.aliexpress_id ?? atual.aliexpress_id,
      body.awin_id ?? atual.awin_id,
      body.template_mensagem ?? atual.template_mensagem,
      id
    );

    if (metodo === "tags" || metodo === "linkbuilder") salvarMetodoLinksMercadoLivre(metodo);
  } catch (erro) {
    db.exec("ROLLBACK TO salvar_marca");
    throw erro;
  } finally {
    db.exec("RELEASE salvar_marca");
  }

  const marca = db.prepare("SELECT * FROM marcas WHERE id = ?").get(id);
  return NextResponse.json({ marca });
}
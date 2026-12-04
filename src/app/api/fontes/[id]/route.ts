import { NextResponse } from "next/server";
import { canalTelegramDaFonte } from "@/lib/telegram-publico";
import { getDb } from "@/lib/db";
import { getDbV4 } from "@/lib/db-v4";

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const db = getDb();
  const body = (await req.json()) as { ativa?: boolean; url?: string; nome?: string };

  if (typeof body.ativa === "boolean") {
    db.prepare("UPDATE fontes SET ativa = ? WHERE id = ?").run(body.ativa ? 1 : 0, id);
  }
  if (typeof body.url === "string") {
    db.prepare("UPDATE fontes SET url = ? WHERE id = ?").run(body.url.trim(), id);
  }
  if (typeof body.nome === "string") {
    db.prepare("UPDATE fontes SET nome = ? WHERE id = ?").run(body.nome.trim(), id);
  }

  const fonte = db.prepare("SELECT * FROM fontes WHERE id = ?").get(id);
  return NextResponse.json({ fonte });
}

export async function DELETE(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const db = getDbV4();
  const fonte = db.prepare("SELECT nome, url FROM fontes WHERE id = ?").get(id) as { nome: string; url: string } | undefined;
  db.exec("BEGIN");
  try {
    if (fonte && canalTelegramDaFonte(fonte.url)) {
      db.prepare(`UPDATE ofertas SET origem_label = ? WHERE fonte_id = ?
        AND COALESCE(origem_label, '') NOT LIKE 'Telegram · %'`).run(`Telegram · ${fonte.nome}`, id);
      if (db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'telegram_publico' AND type = 'table'").get()) {
        db.prepare("DELETE FROM telegram_publico WHERE fonte_id = ?").run(id);
      }
    }
    db.prepare("DELETE FROM fontes WHERE id = ?").run(id);
    db.exec("COMMIT");
  } catch (erro) {
    db.exec("ROLLBACK");
    throw erro;
  }
  return NextResponse.json({ ok: true });
}
import { NextResponse } from "next/server";
import { lerArquivoCriativo } from "@/lib/gerador-criativos";

export const dynamic = "force-dynamic";

export async function GET(req: Request, context: { params: Promise<{ id: string }> }) {
  const { id: nome } = await context.params;
  if (!nome.endsWith(".png")) return new NextResponse("Nao encontrado.", { status: 404 });
  const id = nome.slice(0, -4);
  if (!/^[a-zA-Z0-9_-]{1,100}$/.test(id)) return new NextResponse("Nao encontrado.", { status: 404 });
  const png = await lerArquivoCriativo(id);
  if (!png) return NextResponse.json({ erro: "O card ainda nao foi gerado." }, { status: 404 });
  const headers = new Headers({
    "Content-Type": "image/png",
    "Content-Length": String(png.length),
    "Cache-Control": "public, max-age=300",
    "X-Content-Type-Options": "nosniff",
    "Content-Disposition": new URL(req.url).searchParams.has("download")
      ? `attachment; filename="story-${id}.png"`
      : "inline",
  });
  return new NextResponse(new Uint8Array(png), { headers });
}

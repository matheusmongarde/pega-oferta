/**
 * Outras redes pela API oficial do Buffer (https://developers.buffer.com).
 * Instagram vira story com a arte do pega; X, Threads, Bluesky, Mastodon, Facebook e LinkedIn
 * viram post com texto, link e foto. Cada canal do Buffer e um destino da esteira: "buffer:<id>".
 */
import { fotoParaAnexar } from "./foto-produto";
import { getDb, type Oferta } from "./db";
import { gerarArteStory } from "./arte-story";
import { textoParaRede } from "./texto-redes";

const API = "https://api.buffer.com";
const UPLOADS = "https://uploads.buffer.com/uploads";
const CONTAS = "buffer_contas";
// Versao antiga guardava uma chave so; migra na primeira leitura
const CHAVE_ANTIGA = "buffer_chave";
const ORG_ANTIGA = "buffer_org";

export const PREFIXO_BUFFER = "buffer:";

/** Redes que o pega publica pelo Buffer. As outras (TikTok, YouTube, Pinterest...) pedem video ou outro formato. */
export const REDES_BUFFER: Record<string, string> = {
  instagram: "Instagram (story)",
  twitter: "X",
  threads: "Threads",
  bluesky: "Bluesky",
  mastodon: "Mastodon",
  facebook: "Facebook",
  linkedin: "LinkedIn",
};

/**
 * Uma conta do Buffer. Da para ligar varias: o plano gratis tem 3 canais por conta,
 * entao quem tem mais perfis junta contas gratis em vez de pagar o plano pago.
 */
export interface ContaBuffer {
  id: string;
  nome: string;
  chave: string;
  org: string;
  criado_em: string;
}

export interface CanalBuffer {
  id: string;
  nome: string;
  rede: string;
  tipo: string;
  avatar: string;
  conta_id: string;
  suportado: boolean;
  /** Instagram pessoal so aceita lembrete no celular: nao da para publicar sozinho. */
  so_lembrete: boolean;
  bloqueado: boolean;
}

function lerCfg(chave: string): string {
  const row = getDb().prepare("SELECT valor FROM configuracoes WHERE chave = ?").get(chave) as { valor: string } | undefined;
  return row?.valor || "";
}

function gravarCfg(chave: string, valor: string) {
  getDb()
    .prepare("INSERT INTO configuracoes (chave, valor) VALUES (?, ?) ON CONFLICT(chave) DO UPDATE SET valor = excluded.valor")
    .run(chave, valor);
}

export function contasBuffer(): ContaBuffer[] {
  const bruto = lerCfg(CONTAS);
  if (!bruto) {
    const chave = lerCfg(CHAVE_ANTIGA);
    const org = lerCfg(ORG_ANTIGA);
    if (!chave || !org) return [];
    const contas = [{ id: "conta_1", nome: "Conta 1", chave, org, criado_em: new Date().toISOString() }];
    gravarContas(contas);
    getDb().prepare("DELETE FROM configuracoes WHERE chave IN (?, ?)").run(CHAVE_ANTIGA, ORG_ANTIGA);
    return contas;
  }
  try {
    const lista = JSON.parse(bruto) as ContaBuffer[];
    return Array.isArray(lista) ? lista.filter((c) => c && c.id && c.chave && c.org) : [];
  } catch {
    return [];
  }
}

function gravarContas(contas: ContaBuffer[]) {
  gravarCfg(CONTAS, JSON.stringify(contas));
  cacheCanais = null;
}

export function bufferConfigurado(): boolean {
  return contasBuffer().length > 0;
}

/** Final da chave, para a tela mostrar qual esta salva sem expor a chave. */
export function mascararChave(chave: string): string {
  return chave ? `••••${chave.slice(-4)}` : "";
}

async function graphql<T>(chave: string, query: string, variables: Record<string, unknown> = {}): Promise<T> {
  if (!chave) throw new Error("Conecte uma conta do Buffer em Outras Redes.");
  const res = await fetch(API, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${chave}` },
    body: JSON.stringify({ query, variables }),
    signal: AbortSignal.timeout(20_000),
  });
  if (res.status === 401 || res.status === 403) throw new Error("O Buffer recusou a chave. Confira ou gere outra em Buffer → API.");
  if (res.status === 429) throw new Error("Limite de pedidos do Buffer atingido. Tente mais tarde.");
  const corpo = (await res.json().catch(() => null)) as { data?: T; errors?: Array<{ message?: string; extensions?: { code?: string } }> } | null;
  if (!res.ok || !corpo) throw new Error(`Buffer respondeu HTTP ${res.status}.`);
  if (corpo.errors?.length) {
    if (corpo.errors[0].extensions?.code === "UNAUTHENTICATED") {
      throw new Error("Chave expirada ou revogada. Gere outra em Buffer → API e troque aqui.");
    }
    throw new Error(corpo.errors[0].message || "Erro no Buffer.");
  }
  return corpo.data as T;
}

/** Confere a chave no Buffer e guarda a conta (ou troca a chave de uma conta que ja existe). */
export async function salvarContaBuffer(entrada: { id?: string; nome?: string; chave: string }): Promise<ContaBuffer> {
  const chave = entrada.chave.trim();
  if (!/^[A-Za-z0-9_-]{20,200}$/.test(chave)) throw new Error("Chave do Buffer inválida.");
  const d = await graphql<{ account: { organizations: Array<{ id: string }> } }>(chave, "query { account { organizations { id } } }");
  const org = d.account?.organizations?.[0]?.id;
  if (!org) throw new Error("Essa conta do Buffer não tem organização.");

  const contas = contasBuffer();
  const repetida = contas.find((c) => c.org === org && c.id !== entrada.id);
  if (repetida) throw new Error(`Essa chave é da mesma conta que "${repetida.nome}".`);
  const nome = (entrada.nome || "").trim().slice(0, 40);
  const existente = entrada.id ? contas.find((c) => c.id === entrada.id) : undefined;
  let conta: ContaBuffer;
  if (existente) {
    conta = { ...existente, chave, org, nome: nome || existente.nome };
    gravarContas(contas.map((c) => (c.id === conta.id ? conta : c)));
  } else {
    const n = contas.reduce((m, c) => Math.max(m, Number(c.id.replace(/\D/g, "")) || 0), 0) + 1;
    conta = { id: `conta_${n}`, nome: nome || `Conta ${n}`, chave, org, criado_em: new Date().toISOString() };
    gravarContas([...contas, conta]);
  }
  return conta;
}

export function renomearContaBuffer(id: string, nome: string) {
  const limpo = nome.trim().slice(0, 40);
  if (!limpo) throw new Error("Dê um nome para a conta.");
  gravarContas(contasBuffer().map((c) => (c.id === id ? { ...c, nome: limpo } : c)));
}

/** Tira a conta. Devolve os canais dela que conhecia, para a esteira tirar os destinos tambem. */
export function removerContaBuffer(id: string): string[] {
  const canais = (cacheCanais?.canais || []).filter((c) => c.conta_id === id).map((c) => c.id);
  gravarContas(contasBuffer().filter((c) => c.id !== id));
  return canais;
}

let cacheCanais: { em: number; canais: CanalBuffer[]; erros: Record<string, string> } | null = null;

type CanalApi = { id: string; name: string; service: string; type: string; avatar?: string; isLocked: boolean; isDisconnected: boolean };

/** Canais de todas as contas. Uma conta com problema nao derruba as outras: o erro vem em "erros". */
export async function listarCanaisBuffer(forcar = false): Promise<{ canais: CanalBuffer[]; erros: Record<string, string> }> {
  if (!forcar && cacheCanais && Date.now() - cacheCanais.em < 5 * 60_000) return cacheCanais;
  const contas = contasBuffer();
  const respostas = await Promise.all(
    contas.map(async (conta) => {
      try {
        const consulta = (campos: string) =>
          graphql<{ channels: CanalApi[] }>(
            conta.chave,
            `query($org: OrganizationId!) { channels(input: { organizationId: $org }) { ${campos} } }`,
            { org: conta.org }
          );
        const campos = "id name service type isLocked isDisconnected";
        // A foto do perfil e um extra: se o Buffer nao tiver o campo, lista sem ela
        const d = await consulta(`${campos} avatar`).catch((e: Error) => {
          if (/avatar/i.test(e.message)) return consulta(campos);
          throw e;
        });
        return { conta, canais: d.channels || [], erro: "" };
      } catch (e) {
        return { conta, canais: [] as CanalApi[], erro: e instanceof Error ? e.message : "Falha ao listar os canais." };
      }
    })
  );
  const vistos = new Set<string>();
  const canais: CanalBuffer[] = [];
  const erros: Record<string, string> = {};
  for (const r of respostas) {
    if (r.erro) erros[r.conta.id] = r.erro;
    for (const c of r.canais) {
      if (vistos.has(c.id)) continue;
      vistos.add(c.id);
      canais.push({
        id: c.id,
        nome: c.name,
        rede: c.service,
        tipo: c.type,
        avatar: /^https:\/\//.test(c.avatar || "") ? c.avatar || "" : "",
        conta_id: r.conta.id,
        suportado: c.service in REDES_BUFFER,
        so_lembrete: c.service === "instagram" && c.type === "profile",
        bloqueado: c.isLocked || c.isDisconnected,
      });
    }
  }
  cacheCanais = { em: Date.now(), canais, erros };
  return cacheCanais;
}

export async function canaisBuffer(forcar = false): Promise<CanalBuffer[]> {
  return (await listarCanaisBuffer(forcar)).canais;
}

/** Conta do Buffer dona do canal. Se o canal e novo, atualiza a lista uma vez antes de desistir. */
async function contaDoCanal(canalId: string): Promise<ContaBuffer> {
  let canal = (await canaisBuffer()).find((c) => c.id === canalId);
  if (!canal) canal = (await canaisBuffer(true)).find((c) => c.id === canalId);
  const conta = canal && contasBuffer().find((c) => c.id === canal.conta_id);
  if (!conta) throw new Error("Esse canal não está em nenhuma conta do Buffer conectada.");
  return conta;
}

export function nomeDestinoBuffer(c: Pick<CanalBuffer, "nome" | "rede">): string {
  return `${REDES_BUFFER[c.rede] || c.rede} · ${c.nome}`;
}

/** Sobe a arte para o Buffer (o upload nao conta no limite de pedidos) e devolve o id do arquivo. */
async function subirImagem(conta: ContaBuffer, jpeg: Buffer): Promise<string> {
  const b64 = (v: string) => Buffer.from(v).toString("base64");
  const res = await fetch(UPLOADS, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${conta.chave}`,
      "Tus-Resumable": "1.0.0",
      "Content-Type": "application/offset+octet-stream",
      "Upload-Length": String(jpeg.length),
      "Upload-Metadata": `filename ${b64("oferta.jpg")},organizationId ${b64(conta.org)}`,
    },
    body: new Uint8Array(jpeg),
    signal: AbortSignal.timeout(60_000),
  });
  const d = (await res.json().catch(() => ({}))) as { id?: string; status?: string; message?: string };
  if (res.status === 403) throw new Error("A chave do Buffer não tem permissão de enviar imagem (assets:write).");
  if (!res.ok || !d.id) throw new Error(d.message || `Upload no Buffer falhou (HTTP ${res.status}).`);
  return d.id;
}

type ResultadoPost = { createPost: { post?: { id: string; status: string }; message?: string } };
const CRIAR_POST = `mutation($input: CreatePostInput!) {
  createPost(input: $input) {
    ... on PostActionSuccess { post { id status } }
    ... on MutationError { message }
  }
}`;

/** Publica a oferta agora no canal do Buffer. A rede vem da esteira (salva quando o canal foi ligado). */
export async function publicarOfertaNoBuffer(
  canalId: string,
  rede: string,
  oferta: Oferta,
  mensagem: string
): Promise<{ ok: boolean; detalhe: string }> {
  try {
    if (!(rede in REDES_BUFFER)) return { ok: false, detalhe: `O pega ainda não publica em ${rede} pelo Buffer.` };
    const conta = await contaDoCanal(canalId);

    const input: Record<string, unknown> = { channelId: canalId, schedulingType: "automatic", mode: "shareNow" };
    if (rede === "instagram") {
      // Story: o texto nao aparece, vai so para o historico do Buffer
      const foto = await fotoParaAnexar(oferta, oferta.imagem_url, false);
      const arte = await gerarArteStory(oferta, undefined, foto);
      input.text = oferta.titulo.slice(0, 200);
      input.assets = [{ image: { id: await subirImagem(conta, arte) } }];
      input.metadata = { instagram: { type: "story", shouldShareToFeed: false } };
    } else {
      input.text = textoParaRede(rede, oferta, mensagem);
      const foto = await fotoParaAnexar(oferta, oferta.imagem_url);
      if (foto) {
        const id = await subirImagem(conta, foto).catch(() => undefined);
        if (id) input.assets = [{ image: { id } }];
      }
      if (!input.assets && /^https:\/\//i.test(oferta.imagem_url || "")) {
        input.assets = [{ image: { url: oferta.imagem_url } }];
      }
      if (rede === "facebook") input.metadata = { facebook: { type: "post" } };
    }

    const d = await graphql<ResultadoPost>(conta.chave, CRIAR_POST, { input });
    const post = d.createPost?.post;
    if (!post) return { ok: false, detalhe: d.createPost?.message || "O Buffer não aceitou o post." };
    if (post.status === "error") return { ok: false, detalhe: "O Buffer aceitou, mas a rede recusou o post." };
    return { ok: true, detalhe: `Publicado pelo Buffer (${REDES_BUFFER[rede]}).` };
  } catch (e) {
    return { ok: false, detalhe: e instanceof Error ? e.message : "Falha ao falar com o Buffer." };
  }
}

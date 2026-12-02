import { NextResponse } from "next/server";
import { autenticarApiV1 } from "@/lib/api-tokens";

export const dynamic = "force-dynamic";

const documentacao = {
  openapi: "3.1.0",
  info: {
    title: "Pega Oferta API",
    version: "1.0.0",
    description:
      "API para consultar e cadastrar ofertas. A listagem inclui os dados completos salvos no catalogo, inclusive imagem_url, criativo e nichos. Todas as rotas desta API exigem um token.",
  },
  servers: [{ url: "/", description: "Mesmo dominio da instalacao Pega Oferta" }],
  security: [{ bearerToken: [] }],
  paths: {
    "/api/v1/docs": {
      get: {
        summary: "Obter esta documentacao OpenAPI",
        description: "Retorna a especificacao OpenAPI dos endpoints de ofertas em JSON.",
        responses: {
          "200": { description: "Especificacao OpenAPI em JSON." },
          "401": { description: "Token ausente ou invalido." },
        },
      },
    },
    "/api/v1/ofertas": {
      get: {
        summary: "Listar e buscar ofertas",
        description:
          "Retorna ofertas completas ordenadas das mais recentes para as mais antigas. Os filtros podem ser combinados. q procura por titulo, ID, loja e nichos; id procura um ID exato. titulo, loja e nicho aceitam busca parcial. nicho procura nos IDs salvos na classificacao da oferta, por exemplo tech ou casa.",
        parameters: [
          { name: "q", in: "query", description: "Busca geral por titulo, ID, loja ou nicho.", schema: { type: "string" } },
          { name: "id", in: "query", description: "ID exato da oferta.", schema: { type: "string" } },
          { name: "titulo", in: "query", description: "Parte do titulo da oferta.", schema: { type: "string" } },
          { name: "loja", in: "query", description: "Parte do nome da loja, por exemplo amazon.", schema: { type: "string" } },
          { name: "nicho", in: "query", description: "ID ou parte de um nicho, por exemplo tech, casa ou beleza.", schema: { type: "string" } },
          { name: "status", in: "query", description: "Status exato da oferta.", schema: { type: "string", enum: ["nova", "aprovada", "enviada", "descartada"] } },
          { name: "pagina", in: "query", description: "Pagina, comeca em 1.", schema: { type: "integer", minimum: 1, default: 1 } },
          { name: "limite", in: "query", description: "Resultados por pagina; entre 1 e 100.", schema: { type: "integer", minimum: 1, maximum: 100, default: 50 } },
        ],
        responses: {
          "200": {
            description: "Lista de ofertas e dados da paginacao.",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    ofertas: { type: "array", items: { $ref: "#/components/schemas/Oferta" } },
                    paginacao: { $ref: "#/components/schemas/Paginacao" },
                  },
                  required: ["ofertas", "paginacao"],
                },
              },
            },
          },
          "400": { description: "Status, pagina ou limite invalido." },
          "401": { description: "Token ausente ou invalido." },
        },
      },
      post: {
        summary: "Cadastrar uma oferta",
        description: "Interpreta o texto enviado e grava a oferta no catalogo. Requer o campo texto.",
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: {
                type: "object",
                properties: {
                  texto: { type: "string", description: "Texto ou link de oferta para interpretar." },
                  marca_id: { type: "string" },
                  disparar: { type: "boolean", default: false },
                  origem_label: { type: "string" },
                  imagem_url: { type: "string", format: "uri", description: "URL da imagem do produto; substitui a imagem encontrada no texto." },
                  criado_em: { type: "string", format: "date-time" },
                },
                required: ["texto"],
              },
            },
          },
        },
        responses: {
          "201": {
            description: "Oferta cadastrada.",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: {
                    oferta: { $ref: "#/components/schemas/Oferta" },
                    disparo: { type: ["object", "null"], description: "Resultado do disparo quando disparar=true." },
                  },
                  required: ["oferta", "disparo"],
                },
              },
            },
          },
          "400": { description: "Texto obrigatorio." },
          "401": { description: "Token ausente ou invalido." },
          "404": { description: "Marca nao encontrada." },
          "409": { description: "Oferta duplicada." },
        },
      },
    },
    "/api/v1/ofertas/{id}": {
      get: {
        summary: "Consultar uma oferta pelo ID",
        description: "Retorna todos os campos da oferta, inclusive imagem_url, criativo e nichos.",
        parameters: [{ name: "id", in: "path", required: true, description: "ID exato da oferta.", schema: { type: "string" } }],
        responses: {
          "200": {
            description: "Oferta encontrada.",
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  properties: { oferta: { $ref: "#/components/schemas/Oferta" } },
                  required: ["oferta"],
                },
              },
            },
          },
          "401": { description: "Token ausente ou invalido." },
          "404": { description: "Oferta nao encontrada." },
        },
      },
    },
  },
  components: {
    securitySchemes: {
      bearerToken: { type: "http", scheme: "bearer", description: "Token criado em Conexoes → API do Sistema & Tokens." },
    },
    schemas: {
      Oferta: {
        type: "object",
        description: "Registro completo da oferta. imagem_url contem o endereco da foto do produto; criativo contem o estado e o PNG gerado; nichos e uma lista de IDs de classificacao.",
        properties: {
          id: { type: "string" }, marca_id: { type: "string" }, fonte_id: { type: ["string", "null"] },
          titulo: { type: "string" }, loja: { type: "string" }, preco: { type: "number" },
          preco_antigo: { type: ["number", "null"] }, desconto_pct: { type: ["integer", "null"] },
          cupom: { type: "string" }, url_original: { type: "string" }, url_afiliado: { type: "string" },
          imagem_url: { type: "string", description: "URL da imagem do produto; pode estar vazia se nenhuma imagem foi encontrada." },
          criativo: {
            type: "object",
            description: "Card PNG 9:16 gerado automaticamente. A imagem_url aponta para o PNG; status pode ser pendente, gerando, pronto ou erro.",
            properties: {
              status: { type: "string", enum: ["pendente", "gerando", "pronto", "erro"] },
              imagem_url: { type: "string", format: "uri", description: "URL direta do PNG salvo no Pega Oferta; vazia enquanto não estiver disponível." },
              atualizado_em: { type: "string", format: "date-time" },
              erro: { type: "string" },
            },
            required: ["status", "imagem_url", "atualizado_em", "erro"],
          },
          hash_dedup: { type: "string" }, status: { type: "string", enum: ["nova", "aprovada", "enviada", "descartada"] },
          cliques: { type: "integer" }, exemplo: { type: "integer" }, nichos: { type: "array", items: { type: "string" } },
          origem_label: { type: "string" }, texto_original: { type: "string" }, criado_em: { type: "string", format: "date-time" },
          enviada_em: { type: ["string", "null"], format: "date-time" },
        },
        required: ["id", "marca_id", "titulo", "loja", "preco", "imagem_url", "criativo", "status", "nichos", "criado_em"],
      },
      Paginacao: {
        type: "object",
        properties: {
          pagina: { type: "integer" }, limite: { type: "integer" }, total: { type: "integer" },
          total_paginas: { type: "integer" }, tem_anterior: { type: "boolean" }, tem_proxima: { type: "boolean" },
        },
        required: ["pagina", "limite", "total", "total_paginas", "tem_anterior", "tem_proxima"],
      },
    },
  },
} as const;

export async function GET(req: Request) {
  if (!autenticarApiV1(req).ok) {
    return NextResponse.json(
      { erro: "Token de API invalido ou ausente. Envie Authorization: Bearer po_live_..." },
      { status: 401 }
    );
  }

  return NextResponse.json(documentacao, {
    headers: { "Cache-Control": "private, no-store" },
  });
}

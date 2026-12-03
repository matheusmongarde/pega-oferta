import { coletarTelegram } from "./lib/telegram-espelho";
import { intervaloRecuperacaoTelegram } from "./lib/db-v4";
import { tickPilotoAutomatico } from "./lib/automacao";
import { getDbGrupos, rodadaDeEnvios } from "./lib/grupos";
import { religarLinksSemLoja } from "./lib/religar-links";
import { processarFilaDeCriativos } from "./lib/gerador-criativos";

// Prepara grupos/nichos e liga as fontes por nicho na primeira vez
try {
  getDbGrupos();
} catch {
  /* banco ainda nao pronto: tenta no proximo uso */
}

const g = globalThis as typeof globalThis & {
  __enviarOfertaEspelhada?: () => void;
  __telegramTimer?: ReturnType<typeof setInterval>;
  __pilotoTimer?: ReturnType<typeof setInterval>;
  __enviosTimer?: ReturnType<typeof setInterval>;
  __linksTimer?: ReturnType<typeof setInterval>;
  __criativosTimer?: ReturnType<typeof setInterval>;
};

// Busca de ofertas: no ritmo que a pessoa configurou
if (!g.__pilotoTimer) {
  g.__pilotoTimer = setInterval(() => {
    tickPilotoAutomatico().catch(() => {});
  }, 30_000);
}

let envioEmAndamento = false;
let novaOfertaNaFila = false;

async function tentarEnvios(importacao = false) {
  if (envioEmAndamento) {
    if (importacao) novaOfertaNaFila = true;
    return;
  }
  envioEmAndamento = true;
  try {
    do {
      novaOfertaNaFila = false;
      const resultado = await rodadaDeEnvios();
      if (resultado.postadas) console.log("[envios] " + resultado.notas.join(" | "));
    } while (novaOfertaNaFila);
  } finally {
    envioEmAndamento = false;
  }
}

g.__enviarOfertaEspelhada = () => void tentarEnvios(true).catch(() => {});

// Retenta envios que aguardam o ritmo do destino ou uma trava temporária.
if (!g.__enviosTimer) {
  g.__enviosTimer = setInterval(() => void tentarEnvios().catch(() => {}), 20_000);
}

// Ofertas que cairam por link (encurtador novo, vitrine do ML): tenta de novo e devolve pra esteira
if (!g.__linksTimer) {
  g.__linksTimer = setInterval(() => {
    religarLinksSemLoja().catch(() => {});
  }, 60_000);
}

// Gera e persiste os cards fora do fluxo de cadastro/coleta das ofertas.
if (!g.__criativosTimer) {
  setTimeout(() => processarFilaDeCriativos().catch(() => {}), 5_000);
  g.__criativosTimer = setInterval(() => {
    processarFilaDeCriativos().catch(() => {});
  }, 20_000);
}

if (!g.__telegramTimer) {
  let ultimaChecagem = 0;
  g.__telegramTimer = setInterval(() => {
    const agora = Date.now();
    if (agora - ultimaChecagem < intervaloRecuperacaoTelegram() * 1000) return;
    ultimaChecagem = agora;
    void coletarTelegram(g.__enviarOfertaEspelhada).catch(() => {});
  }, 1_000);
}

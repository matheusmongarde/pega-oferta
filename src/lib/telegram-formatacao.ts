function escaparHtml(texto: string) {
  return texto.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

const tags: Record<string, string> = { "*": "b", "~": "s", "_": "i", "`": "code" };

export function formatarParaTelegram(mensagem: string) {
  // URLs são copiadas inteiras para preservar underscores e parâmetros do link.
  const tokens = /https?:\/\/[^\s<>]+|(?<![\p{L}\p{N}])(?<marca>[*~_`])(?<valor>[^\r\n]+?)\k<marca>(?![\p{L}\p{N}])/gu;
  let html = "";
  let texto = "";
  let posicao = 0;
  for (const token of mensagem.matchAll(tokens)) {
    const antes = mensagem.slice(posicao, token.index);
    texto += antes;
    html += escaparHtml(antes);
    const { marca, valor } = token.groups || {};
    if (marca && valor && valor.trim() === valor) {
      const tag = tags[marca];
      texto += valor;
      html += `<${tag}>${escaparHtml(valor)}</${tag}>`;
    } else {
      texto += token[0];
      html += escaparHtml(token[0]);
    }
    posicao = token.index + token[0].length;
  }
  const restante = mensagem.slice(posicao);
  return { texto: texto + restante, html: html + escaparHtml(restante) };
}
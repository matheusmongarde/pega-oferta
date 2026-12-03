# Changelog do pega-oferta

## 1.2.3 — integrações locais

Registro das alterações portadas da pasta original `pega` para esta versão e dos ajustes feitos depois. Os fluxos de referência vieram do Offer-Flow. Use esta cópia do projeto junto com este changelog ao portar as integrações para uma versão nova.

### Espelhamento de grupos e canais do Telegram

- Adicionado login da conta do Telegram em **Fontes & Espelho** com API ID, API Hash, telefone, código de confirmação e senha de duas etapas quando exigida.
- Ajustado o reenvio da solicitação de código após a migração entre datacenters do Telegram. O painel passou a indicar erros de credenciais, telefone, código, senha e limite de tentativas.
- Corrigida a listagem de canais e supergrupos. A seleção usa uma gaveta lateral como a do WhatsApp, com busca, contador, botão **Espelhar** e dados de membros e administração quando disponíveis.
- Reutilizada a lista recente de grupos da mesma sessão para abrir a gaveta, selecionar fontes e confirmar destinos enquanto a coleta está ocupada. Se uma atualização falhar, a gaveta pode mostrar a última lista da sessão.
- Adicionada coleta em segundo plano a cada 20 segundos, com cursor persistente por fonte. A seleção ou reativação começa com mensagens publicadas no último minuto. As próximas rodadas mantêm a janela móvel de um minuto e importam só IDs novos, sem recuperar ofertas antigas após uma pausa. O fluxo reaproveita o parser, a conversão de afiliados, a deduplicação e a captura de cupons do pega. O painel identifica a origem como Telegram e preserva os links embutidos no texto.
- A coleta reutiliza a lista de conversas da mesma sessão por até cinco minutos e consulta o histórico atualizado dos grupos selecionados a cada rodada.
- Mensagens novas em fontes do Telegram acionam a coleta pela conexão de atualização, com verificação de recuperação a cada 20 segundos. A importação aciona a esteira e tenta publicar assim que o destino estiver liberado. Rodadas com fila vazia deixam o horário do último envio intacto.
- Separada a leitura de mensagens no Telegram do processamento de links e ofertas. A conexão fica disponível para outras ações enquanto o pega processa o lote já lido. O monitoramento informa falhas de leitura e de importação.
- Aplicada a proteção contra ciclos de espelhamento. Um grupo usado como destino fica indisponível como fonte, e uma fonte ativa fica indisponível como destino.

- O resumo do Modo Rataria soma os grupos do WhatsApp aos grupos e canais do Telegram e mostra o total por plataforma.

- A Esteira & Fila ganhou abas de Espelhamento e Demais ofertas. A checagem de recuperação do Telegram aceita de 5 a 60 segundos, com padrão de 20 segundos. Ofertas espelhadas têm prioridade na seleção automática de cada destino, com os filtros e as travas aplicados normalmente.

### Destinos Telegram na Esteira

- **Meus Grupos → Adicionar** passou a listar os grupos e canais onde a conta conectada pode publicar. Os destinos do Telegram aparecem ao lado dos destinos do WhatsApp na **Esteira & Fila**.
- Adicionado suporte a envio manual, envio automático por grupo, modo de simulação, filtros, travas de segurança e histórico de publicação. O identificador interno usa o prefixo `telegram:`.
- A publicação reaproveita o destino já resolvido pela sessão para reduzir falhas em novas consultas à lista completa. O painel distingue problemas de permissão, sessão, resolução do destino, envio da foto e publicação da mensagem.
- O modelo de mensagem usa entidades do Telegram para negrito, itálico, preço riscado e cupom em código. O texto formatado, o link de afiliado e a foto vão na mesma mensagem quando a legenda cabe no limite aceito pelo Telegram.

### Mercado Livre e Linkbuilder

- A configuração em **Contas de Afiliado → Mercado Livre** passou a usar **login + etiqueta** do Gerador de Links. A sessão salva e a etiqueta da marca são usadas tanto no **Espelhamento** quanto no **Modo Oficial**. Configurações antigas com `matt_word:matt_tool` continuam legíveis.
- O login manual abre o Chrome instalado com perfil dedicado. Após o usuário fechar a janela de login, o Playwright reutiliza esse perfil com o sandbox do Chromium ativado. O pega pausa a geração durante a autenticação e respeita as verificações solicitadas pelo Mercado Livre.
- O Linkbuilder aceita o endereço com ou sem `www`. O navegador reutiliza a mesma aba de trabalho para gerar o link e consultar a página do produto, com limpeza de abas vazias extras da automação.
- A conversão prioriza os links oficiais `meli.la` e `/sec/` retornados pelo Gerador de Links, com cache por etiqueta e produto. A validação de publicação só aceita links curtos associados à etiqueta configurada no pega.
- Ofertas antigas podem ter o link atualizado antes do envio. Se o Linkbuilder estiver indisponível, a URL longa com os dois parâmetros de afiliado pode servir quando há uma configuração antiga completa. Com apenas a etiqueta, a publicação continua protegida pela validação do link de afiliado.

### Fotos de ofertas

- O espelhamento usa a foto da página da loja. Quando a leitura dos metadados do Mercado Livre não traz a foto, o pega tenta obtê-la pela página do produto no navegador da sessão.
- Na Amazon, a leitura consulta a imagem principal mesmo além do trecho inicial do HTML. Se a imagem não puder ser lida ou baixada diretamente, o envio ao Telegram recupera a foto da prévia da página oficial do produto e a anexa em JPEG de 1080 × 1080 com a legenda.
- No envio ao Telegram, se a captura direta ou o download da imagem da Shopee falhar, o pega consulta a prévia do link curto oficial ou da página do produto. A foto recuperada vira um anexo JPEG de 1080 × 1080 com a legenda formatada e o link de afiliado.
- O fluxo de envio baixa os bytes da foto, valida o formato, normaliza a orientação e converte para JPEG. Isso permite anexar imagens WebP do Mercado Livre.
- O WhatsApp QR e o X usam a mesma recuperação de fotos da Amazon e da Shopee. Quando a imagem da loja não estiver disponível para download direto, a consulta da prévia requer uma sessão conectada do Telegram.
- Envios da mesma oferta reutilizam a foto normalizada em Telegram, WhatsApp QR e X. A recuperação aguarda a sessão ocupada por um período curto para reduzir envios só com a prévia.
- As fotos anexadas no Telegram, no WhatsApp QR e no X têm **1080 × 1080 px**. O produto mantém a proporção, com fundo branco e sem corte. Quando não há foto disponível, a oferta pode seguir com texto e link.

### Publicação no X

- Adicionada a seção **Conexões → Publicar no X** com login manual em perfil dedicado, confirmação da sessão pelo compositor e opção de incluir um link de canal nas publicações.
- Adicionado **Perfil do X** em **Meus Grupos → Adicionar**. O identificador interno é `x:perfil`. A publicação usa a mesma Esteira de ofertas, com filtros, envio manual, envio automático, travas, modo de simulação e histórico.
- O texto do X inclui título, preço atual e anterior quando aplicável, cupom, loja e link de afiliado. O título é encurtado para caber com os links e o cupom. A foto do produto é anexada quando disponível.
- O pega registra o sucesso quando o X confirma a criação da publicação. Se a resposta ficar incerta, a oferta permanece na fila e o automático evita repeti-la. Confira o perfil antes de reenviar manualmente.

### Reconexão do WhatsApp

- A conexão consulta a revisão atual do WhatsApp Web ao iniciar, reduzindo rejeições por versão desatualizada.

- O serviço limita o tempo de abertura da conexão, encerra uma tentativa travada e tenta novamente com espera crescente, preservando a sessão salva durante falhas temporárias.
- A fila informa quando o WhatsApp está reconectando. Desconexões definitivas ou outra conexão substituindo a sessão exigem intervenção pelo painel.
- Arquivo de referência para migração: `servicos/whatsapp/src/index.ts`.

### Intervalo e lotes por destino

- O cooldown da Esteira usa o histórico do destino escolhido. Um envio para Telegram, WhatsApp ou X não inicia o intervalo dos outros destinos.
- O botão de lote envia a seleção em uma chamada a `/api/grupos` com os IDs em `ofertas`. O servidor revalida cada item na fila, espera o intervalo entre mensagens do mesmo destino e evita dois lotes concorrentes para ele.
- O limite diário e a janela de envio continuam compartilhados. A checagem diária considera os disparos em andamento para reservar as vagas de envios simultâneos. Os filtros, a fila e o histórico de cada destino continuam determinando quais ofertas saem em cada canal.

## Roteiro para portar à próxima versão

1. Use esta versão 1.2.3 modificada como referência. Compare a versão nova com os arquivos abaixo e adapte as integrações aos pontos equivalentes, preservando as mudanças da versão nova.
2. Porte as dependências `telegram`, `playwright-core` e `sharp`, atualize o lockfile e confira os pacotes externos de servidor do Next.js. Verifique a instalação local do Chrome ou Edge no ambiente que executa o painel.
3. Revise as migrações SQLite e os acessos aos dados. O fluxo usa as tabelas `telegram_conta`, `telegram_espelho` e `mercado_livre_links`, os identificadores dos destinos em `grupos_auto` e as configurações do X. Preserve contas, cursores, marcas, destinos, filtros e histórico existentes quando migrar uma instalação.
4. Mantenha os perfis de navegador e o banco local como dados privados. A sessão do Mercado Livre fica em `dados/mercado-livre`, e a do X fica em `dados/x-profile`, ou nas pastas equivalentes sob `PEGA_DADOS_DIR`. Se iniciar com dados novos, refaça os logins pelo painel. Faça backup antes de migrar dados reais e mantenha credenciais e sessões fora do controle de versão.
5. Rode a checagem de tipos e o build. Teste o fluxo em simulação antes de ativar o automático. Confira a captura do Telegram, a entrada na fila, as travas, a formatação, a foto de um produto da Amazon e do Mercado Livre, o link curto oficial e o registro do envio no X. Teste publicações reais somente nos destinos escolhidos.

### Arquivos de referência

| Área | Arquivos e caminhos na 1.2.3 |
| --- | --- |
| Fontes do Telegram | `src/lib/telegram-espelho.ts`, `src/app/api/telegram/espelho/route.ts`, `src/components/telegram-espelho.tsx`, `src/app/(painel)/fontes/page.tsx`, `src/instrumentation-node.ts` |
| Destinos e Esteira | `src/lib/grupos.ts`, `src/lib/disparador.ts`, `src/app/api/grupos/route.ts`, `src/components/central-grupos.tsx`, `src/components/esteira-unica.tsx`, `src/app/(painel)/cascata/page.tsx`, `src/app/(painel)/fila/page.tsx` |
| Afiliados e Linkbuilder | `src/lib/afiliado.ts`, `src/lib/finalizar-link-afiliado.ts`, `src/lib/mercado-livre.ts`, `src/lib/navegador-local.ts`, `src/app/api/afiliados/mercadolivre/route.ts`, `src/components/mercado-livre-linkbuilder.tsx`, `src/app/(painel)/marcas/page.tsx` |
| Coleta e conversão compartilhadas | `src/lib/parser.ts`, `src/lib/coletor.ts`, `src/lib/automacao.ts`, `src/lib/religar-links.ts`, `src/lib/shopee-api.ts` |
| Fotos e formatação | `src/lib/scraper-og.ts`, `src/lib/foto-produto.ts`, `src/lib/telegram-formatacao.ts` |
| Publicação no X | `src/lib/x-publicacao.ts`, `src/lib/x-texto.ts`, `src/app/api/x/route.ts`, `src/components/conexao-x.tsx`, `src/app/(painel)/conexoes/page.tsx` |
| Dependências e execução | `package.json`, `package-lock.json`, `next.config.ts` |

### Contratos de integração

| Área | Comportamento a preservar ao portar |
| --- | --- |
| Telegram, sessão e listagem | A rota autenticada `/api/telegram/espelho` atende login, confirmação, seleção e desconexão. A listagem de fontes usa `?grupos=1` e a de destinos usa `?destinos=1`. O cache pertence à sessão atual. A autorização para publicar é conferida na seleção do destino e no envio. |
| Telegram, coleta | `coletarTelegram` lê novas mensagens por cursor de grupo. O cursor avança depois do processamento de cada mensagem. A coleta reaproveita `/api/v1/ofertas` e `/api/cupons/capturar`, autenticadas com o segredo interno. A captura importa a oferta para a fila com `disparar: false`. |
| Esteira e envio | `/api/grupos` e `dispararOfertaEmGrupos` encaminham destinos `telegram:<id>`, `x:perfil` e WhatsApp pelo canal correspondente. Preserve o modo manual ou automático, os filtros por grupo, o histórico, os limites e a simulação. A rodada automática verifica os grupos a cada 20 segundos e respeita o intervalo configurado para cada um. |
| Mercado Livre | Mantenha a conversão compartilhada em `finalizarLinkAfiliado` e a validação do link na publicação. O navegador usa a sessão dedicada do Linkbuilder. A geração consulta `/affiliate-program/api/v2/affiliates/createLink` com a etiqueta configurada e guarda apenas links curtos reconhecidos. A rotina de reprocessamento e o envio de ofertas antigas também passam pela conversão. |
| Fotos | O scraper consulta metadados da página do produto. Para Amazon, procure também a imagem principal fora do trecho inicial do HTML. Para Mercado Livre, reutilize a aba dedicada se a leitura direta falhar. O envio usa `foto-produto.ts` para buscar a URL pública e produzir JPEG quadrado de 1080 × 1080. No Telegram, anexe os bytes e a legenda com entidades na mesma chamada. |
| X | A rota autenticada `/api/x` oferece status, abertura do login, confirmação e configuração do link do canal. O destino usa o compositor do X, confirma a criação da publicação e registra no histórico se o resultado ficar incerto. Preserve o bloqueio de repetição automática nesses casos. |
| WhatsApp | O serviço Baileys consulta a revisão do WhatsApp Web com `fetchLatestWaWebVersion`. Se a conexão não responder, a tentativa é encerrada após 45 segundos. As novas tentativas usam espera a partir de 4 segundos, com teto de 60. A desconexão manual cancela os timers. |

### Dados locais a preservar

- **Banco SQLite.** Esta versão abre `dados/pega-oferta.db` a partir da pasta do painel. Faça a cópia com os serviços parados ou use o mecanismo de backup do SQLite. Uma cópia isolada do arquivo principal com o serviço rodando pode omitir alterações ainda registradas no WAL.
- **Telegram.** A tabela `telegram_conta` guarda a sessão e as credenciais. A tabela `telegram_espelho` guarda o ID das fontes, o cursor e o início da janela de coleta de cada uma. Preservar o cursor evita reiniciar a leitura dos grupos a partir de outro ponto.
- **Destinos, histórico e filtros.** Preserve `grupos_auto`, `grupo_esteira`, `ofertas`, `envios`, `marcas` e os ajustes de `configuracoes`. Mantenha os IDs dos destinos para que as ofertas do histórico continuem associadas ao canal correto.
- **Mercado Livre.** Preserve a etiqueta em `marcas.mercadolivre_tag` e os vínculos de `mercado_livre_links`. A validação usa esses vínculos para reconhecer os links curtos que o pega gerou. Mantenha o perfil do navegador, se possível no mesmo ambiente.
- **X.** Preserve `x_canal_url` e, junto com o perfil correspondente, `x_sessao_confirmada`. Se a sessão não for reconhecida no ambiente novo, abra o login e confirme de novo pelo painel.
- **WhatsApp.** Preserve `servicos/whatsapp/.sessao`, as pastas `.sessao-<id>`, `.instancias.json` e `.espelho.json` quando existirem. Mantenha o segredo interno e o ambiente de execução do serviço alinhados com os do painel.
- **Configuração do ambiente.** Confira `APP_URL`, as portas usadas pelo painel e pelo WhatsApp e os caminhos efetivos de `PEGA_DADOS_DIR`. Na 1.2.3, essa variável pode alterar o caminho do segredo interno e dos perfis de navegador. O banco principal segue o diretório de trabalho do painel.

### Checklist de aceite

- [ ] `npm run typecheck`, `npm run build` e `npm --prefix servicos/whatsapp run typecheck` passam na versão nova.
- [ ] A sessão salva do Telegram lista fontes e destinos. Um grupo escolhido como destino não pode ser usado como fonte simultaneamente.
- [ ] Uma mensagem nova da fonte chega à Esteira uma vez, com origem identificada, cupom e link convertido. O cursor é preservado após reiniciar.
- [ ] O modo de simulação registra o canal correto para Telegram, WhatsApp e X. As ofertas continuam sujeitas aos filtros e às travas de segurança.
- [ ] Inicie um lote de cinco ofertas em cada destino. Cada lote respeita o intervalo do seu próprio destino e pode avançar enquanto outro está em andamento. Confira os três históricos e o limite diário compartilhado.
- [ ] Um produto do Mercado Livre gera `meli.la` ou `/sec/` com a etiqueta salva. Verifique uma oferta de espelhamento e outra do Modo Oficial.
- [ ] As fotos de produtos da Amazon e do Mercado Livre são extraídas da página da loja. O Telegram recebe a foto quadrada anexada com a legenda formatada e o link preservado.
- [ ] Simule o envio de uma oferta da Shopee com link curto e de uma oferta da Amazon, ambas sem imagem salva. Confira o JPEG de 1080 × 1080 e a legenda na mesma chamada de envio.
- [ ] O compositor do X monta a oferta com título, preço, cupom e links. Uma tentativa sem confirmação fica registrada e não é repetida pelo automático.
- [ ] O WhatsApp volta a conectar com a sessão existente após reiniciar o serviço. Uma falha temporária deixa a oferta na fila e dispara uma nova tentativa de conexão.

### Retorno à versão anterior

Guarde a pasta da 1.2.3 modificada, o changelog e um backup dos dados antes de migrar. Se precisar voltar, pare a versão nova e abra a cópia anterior com os dados do backup correspondente. Use uma cópia do banco quando a versão nova tiver aplicado migrações de esquema.

### Pedido para a próxima versão

> Use o CHANGELOG.md e a pasta da minha versão 1.2.3 modificada como referência. Compare com a versão nova, porte as integrações de Telegram, Mercado Livre, fotos de ofertas e X e a reconexão do WhatsApp, preserve as novidades da base e valide a Esteira em modo de simulação antes de publicar.
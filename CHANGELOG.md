# Changelog de integrações locais

## Pasta pega_1.4.1

Portado a partir da instalação anterior modificada, com crédito a Vittor (Ofertaço).

- Mercado Livre usa login e etiqueta no Linkbuilder. A publicação busca primeiro o link curto oficial com rastreamento por destino. As tags completas antigas continuam válidas.
- Fotos vêm da página do produto. Mercado Livre pode usar a galeria. Amazon e Shopee podem usar a prévia do link oficial do produto pelo Telegram, com uma sessão de usuário opcional separada do bot. Imagens são reutilizadas e anexadas em JPEG. O tamanho segue a preferência descrita abaixo.
- Conexões do Telegram (Bot API) aparecem como destinos em Meus Grupos. O envio automático pode ser ligado por destino, com fila e histórico próprios. O Telegram usa HTML nas mensagens e legendas.
- A Esteira ganhou abas por origem e prioridade no automático. Os destinos do Buffer conservam suas regras e a nota dentro de cada origem.
- Lotes manuais revalidam os itens e usam o intervalo individual de cada destino. O limite diário e o horário continuam compartilhados.
- O espelhamento, a reconexão do WhatsApp e a publicação via Buffer usam os fluxos da instalação nova.
- Em Fontes & Espelho, a aba Canais espelhados lista canais públicos do Telegram e permite pausar, retomar e excluir. A exclusão mantém as ofertas coletadas e o histórico.
- O Mercado Livre voltou a priorizar a imagem oficial declarada na página e a usar o seletor específico da foto do produto como alternativa. A recuperação da foto ficou separada do enquadramento aplicado no envio.
- O cache local de fotos reaproveita a URL da loja e o JPEG por até 48 horas. A página de bio só reaproveita links curtos do Mercado Livre já gerados. O navegador dedicado espaça consultas, respeita Retry-After em 429 e informa pausas ou verificação em Contas de Afiliado.
### Recuperação da foto nas ofertas espelhadas

1. **Entrada.** A coleta de canais públicos em `src/lib/coletor.ts` lê a prévia pública do canal e passa o texto para `parsearTextoOferta(post.texto, marca, true)`. A API em `src/app/api/v1/ofertas/route.ts` usa o mesmo modo para origens com rótulo `Telegram · …` ou `WhatsApp · …` e descarta o campo `imagem_url` recebido nessas origens.
2. **Identificação do produto.** `src/lib/parser.ts` extrai e expande o link da mensagem, lê os metadados da página e converte o link para a marca. Preserve `url_original` com o destino expandido, `url_afiliado` para publicação e `imagem_url` para a foto encontrada. Guarde a URL do produto mesmo quando a publicação usar um link curto.
3. **Revalidação antes do envio.** `imagemParaPublicar`, em `src/lib/foto-produto.ts`, identifica a origem pelo rótulo, por `fonte.tipo === "espelho"` ou pela URL de canal público da fonte. Para ofertas espelhadas, a função procura uma página de produto válida em `url_original` e depois em `url_afiliado`. Uma foto antiga gravada em `imagem_url` pode ser substituída pela foto oficial. A atualização no banco compara o valor anterior para evitar sobrescrever uma edição concorrente.
4. **Pré-carregamento.** `recuperarFotosDaFila` roda a cada 30 segundos e examina até 100 ofertas recentes elegíveis, processando até 3 por rodada, com 5 minutos antes de repetir a tentativa da mesma oferta. Seleciona itens pendentes nas filas de destino, incluindo ofertas sem foto e entradas com rótulos de origem espelhada. O envio também pode recuperar a imagem quando a fila ainda não a preparou.

| Loja | Ordem de recuperação e dependências |
| --- | --- |
| Amazon | Procura a imagem principal `landingImage`. Prioriza `data-old-hires` e a maior resolução anunciada em `data-a-dynamic-image`. Também considera `src`, `hiRes`, `large`, JSON-LD do produto e metadados sociais. Se a foto direta faltar ou falhar no download, tenta a prévia da URL oficial do produto pelo Telegram. |
| Mercado Livre | Prioriza a imagem Open Graph da página do produto e usa JSON-LD como alternativa. Se necessário, reutiliza a sessão do Linkbuilder para abrir a página e ler a foto declarada ou o seletor específico da galeria. Se o CDN da primeira candidata falhar, a etapa de anexo tenta uma candidata diferente da página. O perfil dedicado e a pausa do Linkbuilder são compartilhados com a consulta da galeria. |
| Shopee | Usa a foto do JSON-LD do produto ou os metadados sociais da URL da loja. Em caso de falha, consulta a prévia oficial da página ou do link curto brasileiro da Shopee. |
| AliExpress e Magalu | Usam o extrator comum de JSON-LD do produto e metadados sociais. Magalu também é reconhecido pelos domínios e pelo caminho de produto `/p/...`. A alternativa de prévia por sessão Telegram é exclusiva de Amazon e Shopee. A elegibilidade para publicação segue as regras de loja e afiliado de cada destino. |

**Prévia de produto pelo Telegram.** Uma sessão opcional já salva consulta `GetWebPagePreview` para os links permitidos e baixa apenas a foto retornada pela prévia da loja. Esse caminho usa `src/lib/telegram-previas.ts`, a tabela `telegram_conta`, a API `/api/telegram/previas` e o componente `src/components/telegram-previas.tsx`. O painel de configuração foi removido de **Fontes & Espelho**. A recuperação ainda pode usar uma sessão já salva. A coleta pública do canal e o envio ao destino pela Bot API têm fluxos próprios.

**Anexo.** `baixarFotoProdutoJpeg` usa `fetchSeguro` e valida o tipo de imagem, os bytes e o tamanho. O limite de download é 15 MiB, o de processamento é 40 milhões de pixels e o JPEG final pode ter até 10 MiB. O Sharp corrige a orientação, aplica fundo branco onde houver transparência e produz JPEG. A etapa de tamanho então aplica a preferência do painel. Quando o anexo está indisponível, o fluxo de envio pode seguir com texto e link. No Telegram, a legenda do anexo precisa caber no limite de 1.024 caracteres aplicado pelo disparador.

**Cache.** A chave do produto remove fragmentos e parâmetros de rastreamento conhecidos. O cache em memória compartilha consultas e anexos, inclusive durante requisições simultâneas. Um retorno vazio fica em cache por 30 segundos e resultados encontrados ficam em memória por até 5 minutos. A tabela `cache_fotos_produto` preserva URLs e JPEGs elegíveis por 48 horas, com até 64 entradas de até 512 KiB cada. O JPEG quadrado é derivado do original em memória.

| Arquivos para conferir ao portar | Responsabilidade |
| --- | --- |
| `src/lib/coletor.ts`, `src/app/api/v1/ofertas/route.ts`, `src/lib/parser.ts`, `src/lib/telegram-publico.ts` | Captura, procedência da oferta e expansão do link. |
| `src/lib/scraper-og.ts`, `src/lib/mercado-livre.ts`, `src/lib/telegram-previas.ts`, `src/lib/rede-segura.ts` | Extração por loja, alternativas e validação das URLs. |
| `src/lib/foto-produto.ts`, `src/instrumentation-node.ts` | Seleção, processamento, cache e recuperação da fila. |
| `src/lib/disparador.ts`, `src/lib/telegram-formatacao.ts`, `src/lib/buffer.ts` | Foto anexada, legenda e comportamento de cada destino. |


### Tamanho das fotos de ofertas

- **Ajustes → Imagens** oferece os formatos **Quadrado (1080 × 1080)** e **Tamanho original**. O quadrado é o padrão de instalações sem preferência salva.
- O quadrado centraliza a foto sobre fundo branco e preserva a proporção do produto, sem cortes. O tamanho original mantém as dimensões do JPEG obtido a partir da imagem da loja.
- A configuração é aplicada aos anexos de Telegram e WhatsApp e ao feed via Buffer. O fluxo de Stories do Buffer continua usando sua composição própria.
- A foto de origem continua sendo recuperada pelo fluxo de imagens da loja. O JPEG original é reaproveitado do cache local e a versão quadrada é calculada a partir dele, sem baixar a foto de novo só por trocar de formato. Se o enquadramento falhar, o envio pode usar o JPEG original.

| Arquivo | Alteração |
| --- | --- |
| `src/app/(painel)/imagens/page.tsx` | Tela com seleção e salvamento do formato. |
| `src/app/api/imagens/route.ts` | Leitura e validação da preferência via GET e PATCH. |
| `src/lib/db-v4.ts` | Persiste a chave `formato_foto_oferta` em `configuracoes`. |
| `src/lib/foto-produto.ts` | Reutiliza o JPEG original e gera o quadrado no fluxo de anexos. |
| `src/lib/buffer.ts` | Aplica a preferência ao feed e conserva a composição de Stories. |
| `src/components/layout/sidebar.tsx` e `src/components/layout/barra-topo.tsx` | Adicionam o item Imagens e o título da tela. |

### Frequência independente para canais espelhados

- **Fontes & Espelho → Canais espelhados → Frequência de varredura** permite escolher segundos ou minutos, de **10 segundos a 240 minutos**. A regra é compartilhada pelos canais públicos ativos do Telegram.
- A preferência é persistida em segundos. Na primeira atualização do intervalo geral, o valor anterior é preservado para o espelhamento caso ele ainda não tenha seu próprio valor salvo. Até lá, a instalação usa o intervalo geral que já tinha configurado.
- O agendador confere o prazo uma vez por segundo e só consulta os canais quando o intervalo vence. A coleta automática continua condicionada ao Piloto Automático e à coleta RSS ativos. Uma varredura em andamento impede que outra rodada automática se sobreponha, e chamadas concorrentes para a mesma fonte compartilham a coleta em andamento.
- Canais pausados ficam fora da coleta automática. Quando entram ofertas novas, o sistema faz a triagem para as filas. Os intervalos e limites de publicação por destino continuam sendo aplicados pelo fluxo de envio.
- **Esteira & Fila → Travas de segurança** mantém o intervalo geral para sites e as outras fontes RSS. As ações manuais de busca continuam disponíveis.

| Arquivo | Alteração |
| --- | --- |
| `src/app/(painel)/fontes/page.tsx` e `src/components/frequencia-espelhamento.tsx` | Exibem o ajuste de frequência na aba de canais espelhados. |
| `src/app/api/fontes/espelhamento/route.ts` | Lê e grava o intervalo com validação de 10 a 14.400 segundos. |
| `src/lib/db-v4.ts` | Persiste a chave `espelho_intervalo_seg` e preserva a frequência anterior durante a transição. |
| `src/lib/automacao.ts` | Separa a varredura dos canais públicos do ciclo geral e faz a triagem de novas ofertas. |
| `src/instrumentation-node.ts` | Inicializa o agendador de espelhamento no servidor. |
| `src/lib/coletor.ts` | Compartilha a coleta de um mesmo canal quando há chamadas simultâneas. |
| `src/app/(painel)/fila/page.tsx` | Indica onde ajustar a frequência dos canais públicos do Telegram. |

### Validação

- `npm run typecheck` passou após cada alteração.
- Foram testados o JPEG quadrado de 1080 × 1080 em imagens horizontais e verticais, o fundo branco, o salvamento do formato e a rejeição de valores inválidos.
- Em um banco temporário, foram testados os limites de 10 e 14.400 segundos, o salvamento de intervalos intermediários e a independência entre os ajustes geral e de espelhamento.
- A coleta ao vivo e a publicação real das novas configurações ficaram fora desses testes.

### Referência para a próxima versão

Ao portar estas mudanças, leve as rotas, as telas e os componentes junto com a integração aos fluxos de anexo e agendamento. Preserve as chaves de configuração para manter as preferências já salvas. As tabelas acima registram os arquivos destas duas melhorias.

#### Ordem de integração e verificações

1. Compare a nova base com esta instalação e mantenha os fluxos nativos de espelhamento e Buffer. Porte as integrações nos pontos equivalentes. Use o changelog da versão anterior para entender a origem dos recursos e este documento para conferir o comportamento da 1.4.1.
2. Confira **links e sessão do Mercado Livre** em `src/lib/mercado-livre.ts`, `src/lib/afiliado.ts`, `src/components/mercado-livre-linkbuilder.tsx` e `src/lib/religar-links.ts`. Preserve a etiqueta, a validação de links curtos por produto e etiqueta, a compatibilidade com tags antigas e os estados de pausa. Valide a bio e o rastreamento com links já gerados antes de habilitar publicação automática.
3. Confira **fila e destinos** em `src/lib/grupos.ts`, `src/lib/disparador.ts`, `src/app/api/grupos/route.ts`, `src/components/esteira-unica.tsx` e `src/components/central-grupos.tsx`. Teste a prioridade do espelhamento, a independência dos intervalos de publicação e lotes manuais em dois destinos. Confira o horário e o limite diário compartilhados, a reconexão do WhatsApp e a associação dos destinos Telegram Bot API e Buffer.
4. Confira **fontes e relógios** com um canal ativo e outro pausado. Mude o intervalo geral, confira que o intervalo do Telegram continua salvo e teste o inverso. Valide a coleta manual, a exclusão de canal com preservação de histórico e a entrada das novas ofertas na fila. Faça um teste com uma coleta que dure mais do que o intervalo escolhido.
5. Confira **fotos** com ofertas novas das cinco lojas e um exemplo em que o canal de origem use uma imagem diferente do produto. Inclua uma oferta antiga com imagem incorreta, uma página do Mercado Livre com logo de vendedor e casos com e sem a sessão opcional de prévias. Abra o anexo final e compare com a página do produto. Teste foto vertical e horizontal, os dois tamanhos, foto indisponível e legenda longa. Valide Telegram, WhatsApp, feed via Buffer e a composição de Stories em destinos de teste.
6. Confira as dependências de servidor, especialmente `sharp`, `telegram` e `playwright-core`, e seu lockfile. Faça backup local do banco e dos perfis antes de atualizar. Em instalação limpa, refaça as conexões pelo painel. Mantenha sessões, tokens, tags pessoais, perfis e dados de produção fora do ZIP ou repositório compartilhado.
7. Rode a checagem de tipos e o build. Use simulação para revisar a fila e passe a envios reais apenas em destinos de teste escolhidos. Esta lista é um roteiro de migração e complementa a seção de validações já realizadas.

### Método de links do Mercado Livre

- A instalação e a edição em **Contas de Afiliado** usam o mesmo seletor. **Link curto oficial** usa login e etiqueta. **Link longo** usa os campos `matt_word` e `matt_tool`, com geração local do link.
- A preferência `ml_metodo_links` vale para a instalação e as tags continuam vinculadas à marca. Configurações antigas preservam o comportamento anterior até salvar uma escolha explícita. O envio reaplica a tag da marca quando consegue recuperar a página de produto de uma oferta já na fila.
- O modo de tags desativa a geração de links curtos no ponto comum do Linkbuilder. A consulta de imagem via sessão é um fluxo separado.
- Arquivos principais: `src/components/metodo-mercado-livre.tsx`, `src/app/instalar/[passo]/page.tsx`, `src/app/(painel)/marcas/page.tsx`, `src/app/api/marcas/route.ts`, `src/app/api/marcas/[id]/route.ts`, `src/lib/db-v4.ts`, `src/lib/disparador.ts` e `src/lib/mercado-livre.ts`.

### Chrome do Mercado Livre em segundo plano

- O navegador dedicado roda em modo headless na geração automática de links e na consulta da foto da página do produto. Reaproveita o perfil local do Mercado Livre.
- Ao identificar um CAPTCHA em um endereço do Mercado Livre, o pega encerra o contexto de trabalho e abre uma janela visível para verificação manual. A abertura automática ocorre uma vez até a próxima consulta bem-sucedida.
- Conclua a verificação e feche a janela para a automação voltar a usar o navegador em segundo plano. Quando o serviço pede verificação sem expor uma página de CAPTCHA identificável, use o botão do Linkbuilder em Contas de Afiliado. As pausas por HTTP 429 continuam valendo.
- Para portar, confira `src/lib/mercado-livre.ts` e `src/components/mercado-livre-linkbuilder.tsx`. A checagem de tipos passou. A abertura automática com um CAPTCHA real ainda precisa ser validada.

### Reversão do Chrome em segundo plano

- Após falhas na geração de links curtos observadas com a versão em segundo plano, os arquivos do navegador do Mercado Livre e do painel do Linkbuilder foram restaurados para a versão anterior ao ajuste. O Chrome volta a abrir visível, com o perfil dedicado.
- O seletor de método curto ou longo e as proteções de intervalo, cache e pausa por HTTP 429 foram preservados. A checagem de tipos passou. A geração autenticada ainda precisa ser confirmada no painel.

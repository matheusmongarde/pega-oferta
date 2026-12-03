# Sessão do X em Docker e Dokploy

O Pega Oferta pode publicar no X usando Chromium headless dentro do container. A autenticação é feita pelo titular da conta em um computador confiável; o painel nunca pede a senha do X.

## Exportar a sessão

No computador confiável, com o repositório instalado e as dependências do Node presentes, execute:

```bash
node scripts/export-x-session.mjs
```

O Chromium abre `x.com`. Entre na sua própria conta, conclua 2FA se solicitado e volte ao terminal. O script abre o compositor sem publicar, verifica que a sessão está autenticada e grava `pega-oferta-x-session.json` na pasta pessoal do usuário. Um caminho alternativo pode ser passado como argumento:

```bash
node scripts/export-x-session.mjs ./pega-oferta-x-session.json
```

O arquivo contém cookies de autenticação e equivale a uma senha. Não o envie por e-mail, mensageiro ou repositório. Importe-o somente no painel acessado por HTTPS e apague a cópia local após confirmar a conexão. No Windows, mantenha o arquivo em uma pasta privada do seu perfil de usuário.

## Importar e validar no painel

1. Acesse o Pega Oferta pelo domínio HTTPS do Dokploy e entre no painel.
2. Abra **Conexões → Publicar no X → Importar sessão** e selecione o arquivo exportado.
3. O servidor valida o formato Playwright, tamanho, validade, domínio e cookie de autenticação. Em seguida, abre `https://x.com/compose/post` no Chromium headless para confirmar a sessão sem publicar.
4. Use **Validar sessão** para repetir a verificação. O painel mostra o estado e a hora da última validação.

A importação aceita somente cookies e `localStorage` de `x.com` e `twitter.com`; o limite é 1 MB. Uma sessão recusada ou um arquivo inválido não substitui a sessão já salva. O endpoint exige autenticação do painel, origem correspondente e HTTPS em produção, e limita as operações por conta.

## Persistência e desconexão

No Docker, a sessão fica em `/app/dados/x-session/storage-state.json`, dentro do volume persistente `/app/dados`. O diretório usa permissão `0700` e o arquivo `0600`, sob o usuário não privilegiado do aplicativo. Mantenha esse volume nos redeploys e use backups criptografados com acesso restrito. O Dockerfile já usa a imagem Playwright da mesma versão do pacote da aplicação; não é necessário instalar Chrome no Ubuntu do host nem expor VNC ou CDP.

Em instalações locais, o fluxo de login com Chrome/Edge continua disponível. Um perfil local anterior em `dados/x-profile` ainda pode ser validado; no Docker, o Chromium do Playwright pode abrir esse perfil existente. A sessão importada fica isolada em seu próprio arquivo e contexto.

**Desconectar** fecha o contexto e apaga os dados locais da sessão importada e do perfil antigo. Isso não revoga a sessão no X; para revogá-la, use as configurações de segurança da própria conta. Se o X exigir autenticação novamente, exporte e importe uma nova sessão. Mudanças de IP ou dispositivo podem fazer o X recusar a transferência; não contorne CAPTCHA, desafios ou restrições da plataforma.

## Dokploy com configuração manual

Ao usar o Dockerfile do repositório, `PEGA_DOCKER=1` e `PEGA_DADOS_DIR=/app/dados` já são definidos. Se o Dokploy usar uma configuração de container própria, defina essas duas variáveis, associe HTTPS ao domínio e monte um volume persistente em `/app/dados`. Mantenha uma única réplica e não publique a porta de serviço do WhatsApp.

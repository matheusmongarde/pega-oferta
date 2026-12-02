FROM mcr.microsoft.com/playwright:v1.65.1-noble

ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PEGA_DOCKER=1 \
    PEGA_DADOS_DIR=/app/dados \
    APP_URL=http://127.0.0.1:3000 \
    WHATSAPP_URL=http://127.0.0.1:4320

WORKDIR /app

COPY package.json package-lock.json ./
COPY scripts/install-playwright.mjs ./scripts/install-playwright.mjs
RUN npm ci

COPY servicos/whatsapp/package.json servicos/whatsapp/package-lock.json ./servicos/whatsapp/
RUN npm ci --prefix servicos/whatsapp

COPY . .
RUN npm run build

# O processo começa como root apenas para preparar o volume e depois troca para este usuário.
RUN groupadd --system --gid 10001 pegaoferta \
    && useradd --system --uid 10001 --gid 10001 --create-home --home-dir /home/pegaoferta --shell /usr/sbin/nologin pegaoferta \
    && mkdir -p /app/dados /app/.next /home/pegaoferta \
    && chown -R 10001:10001 /app/dados /app/.next /home/pegaoferta

VOLUME ["/app/dados"]
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=10s --start-period=45s --retries=3 CMD ["node", "scripts/healthcheck.mjs"]

ENTRYPOINT ["node", "scripts/docker-entrypoint.mjs"]
CMD ["--producao"]

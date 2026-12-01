FROM mcr.microsoft.com/playwright:v1.65.1-noble AS base
WORKDIR /app

COPY package.json package-lock.json* ./
COPY scripts/install-playwright.mjs ./scripts/install-playwright.mjs
RUN npm ci

COPY . .
RUN npm run build

EXPOSE 3000
ENV NODE_ENV=production
# Chromium is included in the Playwright base image and used by the local offer-card renderer.
USER root
# Dentro do container escuta em todas as interfaces; o docker-compose publica so em 127.0.0.1.
CMD ["npx", "next", "start", "-H", "0.0.0.0"]

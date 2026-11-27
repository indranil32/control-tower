# ---- web build -------------------------------------------------------------
FROM node:22-slim AS web
WORKDIR /web
COPY web/package*.json ./
RUN npm ci --no-audit --no-fund || npm install --no-audit --no-fund
COPY web/ ./
RUN npm run build

# ---- api build -------------------------------------------------------------
FROM node:22-slim AS api
WORKDIR /srv
COPY package*.json tsconfig*.json ./
RUN npm ci --no-audit --no-fund
COPY src ./src
RUN npm run build && npm prune --omit=dev

# ---- runtime ---------------------------------------------------------------
FROM node:22-slim
WORKDIR /srv
ENV NODE_ENV=production
RUN apt-get update && apt-get upgrade -y && rm -rf /var/lib/apt/lists/*
COPY --from=api /srv/node_modules ./node_modules
COPY --from=api /srv/dist ./dist
COPY --from=web /web/dist ./web/dist
COPY db ./db
COPY package.json ./
RUN useradd --system --uid 10001 --home /srv tower && chown -R 10001 /srv
USER 10001
EXPOSE 8000
CMD ["node", "dist/main.js"]

# --- build ---------------------------------------------------------------
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY tsconfig.json ./
COPY src ./src
COPY scripts ./scripts
COPY test ./test
RUN npm run build

# --- runtime -------------------------------------------------------------
# No runtime npm dependencies: the service uses only Node built-ins.
FROM node:22-alpine
ENV NODE_ENV=production
WORKDIR /app
COPY package.json ./
COPY --from=build /app/dist ./dist

USER node
# 8090 = GT06 trackers (TCP), 8091 = command API for the Next.js backend (HTTP)
EXPOSE 8090 8091

# `node` as PID 1 receives SIGTERM directly, so graceful shutdown runs on
# `docker stop`. Config comes from the environment (docker run -e / --env-file).
CMD ["node", "dist/src/index.js"]

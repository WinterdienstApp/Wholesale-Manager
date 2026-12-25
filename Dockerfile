# Abbild des Wholesale Managers (Anwendung + Skripte für Migrationen und Einrichtung)
FROM node:22-bookworm-slim AS build
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1
COPY package.json ./
RUN npm install --no-audit --no-fund
COPY . .
RUN npm run build

FROM node:22-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 PORT=3000 HOSTNAME=0.0.0.0
COPY --from=build --chown=node:node /app /app
RUN mkdir -p /data/files /data/standruf && chown node:node /data/files /data/standruf
USER node
EXPOSE 3000
CMD ["node_modules/.bin/next", "start"]

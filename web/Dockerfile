# The public entry point: Caddy, with the map's built files in /srv. Its Caddyfile is
# mounted from proxy/ (docker-compose.yml, "proxy").

FROM node:24-alpine AS build
WORKDIR /web
COPY package.json package-lock.json ./
RUN npm ci --no-fund --no-audit
COPY . .
RUN npm run build

FROM caddy:2-alpine
COPY --from=build /web/dist /srv

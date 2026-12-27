# syntax=docker/dockerfile:1
#
# The DROMEX website. Build context is the "web" workspace root.
#
# "--target dashboard" is the finished website: plain files and nothing that
# runs. "--target front-door" is Caddy with those files in it, for the VPS
# (docs/web/docker-vps-strategy.md), and with the website for the daily work.
# That one is made from the source of the app, which is outside of "web", so it
# has to be there already: node app-site/build.mjs.
# Without a target it is the development preview for docker-compose.dev.yml.
FROM node:24.20.0-trixie-slim AS packages
WORKDIR /app

COPY package.json package-lock.json .npmrc ./
COPY apps/api/package.json ./apps/api/
COPY apps/web/package.json ./apps/web/

RUN npm ci --workspace apps/web

COPY tsconfig.base.json ./
COPY apps/web ./apps/web

FROM packages AS build
RUN npm run build --workspace apps/web

FROM scratch AS dashboard
COPY --from=build /app/apps/web/dist /

FROM caddy:2.11.9-alpine@sha256:003a97808e781aa9f7e75cc2f43d34d461099031faf5e20faefb9f61126836f0 AS front-door
COPY --from=build /app/apps/web/dist /srv
COPY app-site/built /srv-app
COPY vps/Caddyfile /etc/caddy/Caddyfile
# Docker lets every user open ports 80 and 443 inside a container, so Caddy
# needs no special right. The one on its file would only stop it from starting.
RUN setcap -r /usr/bin/caddy && mkdir -p /data /config && chown 10002:10002 /data /config
ENV XDG_DATA_HOME=/data XDG_CONFIG_HOME=/config
USER 10002:10002

FROM packages AS preview
ENV NODE_ENV=development

EXPOSE 5173

HEALTHCHECK --interval=10s --timeout=5s --start-period=20s --retries=10 \
  CMD node -e "fetch('http://127.0.0.1:5173/').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

# Binds 0.0.0.0 inside the container so Docker can reach it. The host
# publishing rule in docker-compose.dev.yml keeps it on 127.0.0.1 only.
CMD ["npm", "run", "dev", "--workspace", "apps/web", "--", "--host", "0.0.0.0", "--port", "5173"]

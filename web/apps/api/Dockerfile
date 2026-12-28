# syntax=docker/dockerfile:1
#
# The DROMEX server. Build context is the "web" workspace root.
# Runtime is pinned to the approved Node 24 LTS image (DEC-415).
#
# One image for three things: the running server, the set-up command
# (src/setup) and the records command (src/central). No secret goes in: the
# server reads them from files when it starts.

# The packages, exactly as in package-lock.json.
FROM node:24.24.0-trixie-slim AS packages
WORKDIR /app
COPY package.json package-lock.json .npmrc ./
COPY apps/api/package.json ./apps/api/
COPY apps/web/package.json ./apps/web/
# Without "omit=optional" the sign-in library brings the test and build tools
# along (vite, vitest, esbuild). With it, the machine code of argon2, which
# checks the passwords, would be missing. So that one is taken from the first.
RUN npm ci --omit=dev --workspace apps/api --no-audit --no-fund \
 && mv node_modules/@node-rs /tmp/node-rs \
 && npm ci --omit=dev --omit=optional --workspace apps/api --no-audit --no-fund \
 && mv /tmp/node-rs/argon2-linux-* node_modules/@node-rs/ \
 && mkdir -p apps/api/node_modules \
 && node -e "const a = require('@node-rs/argon2'); a.verify(a.hashSync('made-up'), 'made-up').then((same) => process.exit(same ? 0 : 1))"

FROM node:24.24.0-trixie-slim
ENV NODE_ENV=production
WORKDIR /app

# The same number for the user and the group as SERVER_GROUP in src/setup/secrets.ts:
# the server may read its own two secrets, and nothing on the computer has this number.
RUN groupadd --gid 10001 dromex && useradd --uid 10001 --gid 10001 --no-create-home --shell /usr/sbin/nologin dromex

# npm puts a package into the common folder or into the one of the server.
COPY --from=packages /app/node_modules ./node_modules
COPY --from=packages /app/apps/api/node_modules ./apps/api/node_modules
COPY package.json tsconfig.base.json ./
COPY apps/api/package.json ./apps/api/
COPY apps/api/migrations ./apps/api/migrations
COPY apps/api/src ./apps/api/src
# The app's rules are built from the phone app's source, which is not in here.
RUN test -f apps/api/src/central/app-rules.generated.mjs || { echo 'First run: npm run build:rules --workspace @dromex/api'; exit 1; }

USER 10001:10001

# Documents the container port only. Host publishing is restricted to the
# loopback address in docker-compose.dev.yml; production publishes nothing.
EXPOSE 3000

# node:24 strips TypeScript types natively, so no build step and no
# experimental flag is required. "slim" ships no curl or wget, so the
# check uses Node's built-in fetch rather than an added utility.
HEALTHCHECK --interval=10s --timeout=5s --start-period=15s --retries=5 \
  CMD node -e "fetch('http://127.0.0.1:3000/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "apps/api/src/server.ts"]

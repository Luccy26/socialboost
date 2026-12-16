# SocialBoost production image (Railway / Render / any Docker host).
# Railway reads railway.json (builder DOCKERFILE) and builds this file.
#
# Works with BOTH repository layouts:
#   1. Normal folders:  client/, server/, standalone/, drizzle/ in the repo.
#   2. Flat root files: every file uploaded individually to the repo root
#      (phone file pickers cannot select folders, so App.tsx, actions.ts,
#      server.ts, *.sql, ... all land flat in the root).
# In the flat case the build step below reconstructs client/, server/,
# standalone/ and drizzle/ from the root files before building. When a
# folder copy already exists it WINS and the flat root file is ignored:
# updates now arrive as a ZIP extracted into the folders by the GitHub
# workflow, while stale flat files from the first phone upload still sit
# in the repo root — letting those overwrite the folders would silently
# roll back every fix. Flat files only fill in what is missing.
#
# Build:  docker build -t socialboost .
# Run:    docker run -e PORT=3000 -e DATABASE_URL=<postgres-url> \
#           -e SESSION_SECRET=<random-32+-chars> socialboost

FROM oven/bun:1 AS build
WORKDIR /app

# Copy the whole build context; .dockerignore (when present) keeps local
# databases, node_modules and build output out. The reconstruction below
# does not depend on .dockerignore existing.
COPY . .

# Reconstruct the folder layout from flat root files (no-op when the
# folders already exist), then install and build.
# Notes on name collisions in the flat layout:
# - package.json at the root is the standalone manifest
#   (standalone/package.json); the repo-root Muse package.json is not part
#   of this deployment package.
# - tsconfig.json can only survive once when flat; it is copied to both
#   client/ and server/ (the production build does not typecheck, so
#   either copy is fine).
RUN set -eu; \
  mkdir -p client/src/assets server/src standalone drizzle/meta; \
  cp_flat() { \
    if [ -f "$1" ] && [ ! -f "$2" ]; then \
      cp "$1" "$2"; echo "flat layout: $1 -> $2"; \
    fi; \
  }; \
  cp_flat App.tsx client/src/App.tsx; \
  cp_flat api.ts client/src/api.ts; \
  cp_flat main.tsx client/src/main.tsx; \
  cp_flat theme.css client/src/theme.css; \
  cp_flat globals.d.ts client/src/globals.d.ts; \
  cp_flat qris-ultramanshop.png client/src/assets/qris-ultramanshop.png; \
  cp_flat qris.ts client/src/qris.ts; \
  cp_flat qrcode-generator.ts client/src/qrcode-generator.ts; \
  cp_flat index.html client/index.html; \
  cp_flat build.mjs client/build.mjs; \
  cp_flat actions.ts server/src/actions.ts; \
  cp_flat schema.ts server/src/schema.ts; \
  cp_flat server.ts standalone/server.ts; \
  cp_flat build.ts standalone/build.ts; \
  cp_flat client-shim.ts standalone/client-shim.ts; \
  cp_flat field-props.ts standalone/field-props.ts; \
  cp_flat fields-shim.ts standalone/fields-shim.ts; \
  cp_flat gen-fields.ts standalone/gen-fields.ts; \
  cp_flat schema-pg.ts standalone/schema-pg.ts; \
  cp_flat sdk-shim.ts standalone/sdk-shim.ts; \
  if [ -f package.json ] && [ ! -f standalone/package.json ] && grep -q socialboost-standalone package.json; then \
    cp package.json standalone/package.json; \
    echo "flat layout: package.json -> standalone/package.json"; \
  fi; \
  cp_flat tsconfig.json client/tsconfig.json; \
  cp_flat tsconfig.json server/tsconfig.json; \
  cp_flat _journal.json drizzle/meta/_journal.json; \
  for f in ./*.sql; do \
    [ -e "$f" ] || continue; \
    b=$(basename "$f"); \
    cp_flat "$b" "drizzle/$b"; \
  done; \
  if [ -f standalone/package.json ]; then \
    cp standalone/package.json package.json; \
  fi; \
  test -f client/src/App.tsx; \
  test -f client/index.html; \
  test -f server/src/actions.ts; \
  test -f server/src/schema.ts; \
  test -f standalone/build.ts; \
  test -f standalone/server.ts; \
  test -f package.json; \
  bun install; \
  bun standalone/build.ts; \
  test -f dist-standalone/client/index.html; \
  grep -q 'assets/[^"]*\.css' dist-standalone/client/index.html; \
  grep -q '\.max-w-7xl' dist-standalone/client/assets/*.css; \
  grep -q '\.mx-auto' dist-standalone/client/assets/*.css; \
  grep -q '\.grid' dist-standalone/client/assets/*.css; \
  echo "CSS layout terverifikasi di image:"; \
  ls -lh dist-standalone/client/assets/

FROM oven/bun:1 AS runtime
WORKDIR /app
ENV NODE_ENV=production
# The server bundle is self-contained (Bun.build inlines dependencies),
# so the runtime image needs no node_modules.
COPY --from=build /app/dist-standalone ./dist-standalone
USER bun
# Railway/Render inject PORT at runtime; the server reads it (default 3000).
EXPOSE 3000
CMD ["bun", "dist-standalone/server.js"]

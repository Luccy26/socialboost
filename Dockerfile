# SocialBoost production image — versi flat (untuk upload dari HP).
# File-file di GitHub saat ini rata di root (tanpa folder), karena file picker
# HP tidak bisa memilih folder. Dockerfile ini menyusun ulang folder yang
# dibutuhkan build (client/, server/, standalone/, drizzle/) di dalam image.
# Build:  docker build -t socialboost .
# Run:    docker run -e PORT=3000 -e DATABASE_URL=postgres://... \
#           -e SESSION_SECRET=... -p 3000:3000 socialboost

FROM oven/bun:1 AS build
WORKDIR /app

# package.json di root repo adalah manifest standalone (dari standalone/package.json).
COPY package.json ./package.json
RUN bun install

RUN mkdir -p client/src server/src standalone drizzle/meta

COPY tsconfig.base.json ./

# client/
COPY App.tsx client/src/App.tsx
COPY api.ts client/src/api.ts
COPY main.tsx client/src/main.tsx
COPY theme.css client/src/theme.css
COPY globals.d.ts client/src/globals.d.ts
COPY index.html client/index.html
COPY build.mjs client/build.mjs

# server/ (tsconfig.json di root repo adalah server/tsconfig.json)
COPY tsconfig.json server/tsconfig.json
COPY actions.ts server/src/actions.ts
COPY schema.ts server/src/schema.ts

# standalone/
COPY server.ts standalone/server.ts
COPY build.ts standalone/build.ts
COPY client-shim.ts standalone/client-shim.ts
COPY field-props.ts standalone/field-props.ts
COPY fields-shim.ts standalone/fields-shim.ts
COPY gen-fields.ts standalone/gen-fields.ts
COPY schema-pg.ts standalone/schema-pg.ts
COPY sdk-shim.ts standalone/sdk-shim.ts

# drizzle/ (tidak dipakai saat runtime, tapi disertakan agar repo lengkap)
COPY 0001_initial.sql drizzle/0001_initial.sql
COPY 0002_socialboost_tables.sql drizzle/0002_socialboost_tables.sql
COPY 0003_settings_user_status_withdraw_processing.sql drizzle/0003_settings_user_status_withdraw_processing.sql
COPY 0004_public_base_url_setting.sql drizzle/0004_public_base_url_setting.sql
COPY _journal.json drizzle/meta/_journal.json

RUN bun standalone/build.ts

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

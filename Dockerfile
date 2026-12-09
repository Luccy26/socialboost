# SocialBoost production image (Railway / Render / any Docker host).
# Railway reads railway.json (builder DOCKERFILE) and builds this file.
# Build:  docker build -t socialboost .
# Run:    docker run -e PORT=3000 -e DATABASE_URL=postgres://… \
#           -e SESSION_SECRET=… -p 3000:3000 socialboost

FROM oven/bun:1 AS build
WORKDIR /app

# Dependencies first (cached layer). standalone/package.json is the manifest
# for this build; the repo-root package.json points at a Muse-local SDK
# path that does not exist outside Muse, so it is not used here.
COPY standalone/package.json ./package.json
RUN bun install

COPY client ./client
COPY server ./server
COPY standalone ./standalone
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

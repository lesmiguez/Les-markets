# =============================================================================
# LES | Markets — production image
# =============================================================================
#
# Two runtimes, for one reason: the application builds with Bun and runs on
# Node.
#
#   Build   `tools/build.mjs` shells out to `bun build` as a bundler binary.
#           Bun is used for that and nothing else — there is no Bun code in the
#           project and no Bun API is called.
#
#   Run     `server/index.ts` is executed by Node directly. Node 22.18+ strips
#           TypeScript types at load time, which is why this repository has no
#           compile step, no `dist/server`, and no build tooling in production.
#
# So the build stage carries both and the runtime stage carries only Node. The
# final image has no Bun, no build tools, and no npm packages — this project has
# zero dependencies, which is why there is no `npm ci` anywhere below.
#
# What the runtime stage needs is less obvious than usual: because Node strips
# types at load time rather than ahead of it, the server runs *from source*. It
# imports `src/providers/**` directly, so the TypeScript source tree ships in
# the image alongside the built client. That is deliberate and it is why
# `.dockerignore` is careful about what it excludes.
# =============================================================================

# --- Build -------------------------------------------------------------------
FROM node:22-bookworm-slim AS build

# Bun's installer needs unzip and curl; neither survives into the final image.
RUN apt-get update \
 && apt-get install -y --no-install-recommends curl unzip ca-certificates \
 && rm -rf /var/lib/apt/lists/*

ENV BUN_INSTALL=/usr/local
RUN curl -fsSL https://bun.sh/install | bash

WORKDIR /app
COPY . .

# Build, then test what was built.
#
# The gate is deliberately here rather than only in a CI workflow: a platform
# that builds straight from a git push has no other place to refuse. A failed
# bundle or a failed test stops the image from existing, so it cannot deploy.
#
# In that order, because several tests read the build output — the guard that
# the published Artifact cannot ingest a positions export reads the artifact
# bundle, and testing before building would check yesterday's.
#
# Nothing here touches a package registry. This project has zero dependencies
# and the tests run on `node:test`, so the whole gate is offline and cannot
# fail because npm is having a bad morning. The typecheck needs TypeScript from
# npm and therefore runs in CI instead — see `.github/workflows/verify.yml`.
RUN node tools/build.mjs \
 && node tools/build-artifact.mjs \
 && node tools/test.mjs

# --- Runtime -----------------------------------------------------------------
FROM node:22-bookworm-slim AS runtime

ENV NODE_ENV=production
# Overridden by the platform. The default keeps `docker run -p 4317:4317` honest.
ENV PORT=4317

WORKDIR /app

# Only what the server actually reads at runtime.
COPY --from=build /app/package.json ./package.json
COPY --from=build /app/server ./server
COPY --from=build /app/src ./src
COPY --from=build /app/types ./types
COPY --from=build /app/dist ./dist

# Never run as root. The image writes nothing: the response cache is in memory,
# and every piece of personal data lives in the reader's browser.
USER node

EXPOSE 4317

# No shell form, so the process is PID 1 and receives SIGTERM directly — the
# server already closes the listener on that signal.
CMD ["node", "server/index.ts"]

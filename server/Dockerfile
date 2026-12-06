# PROJECT: E Marks the Spot
# FILE: server/Dockerfile
# STATUS: NEW FILE
#
# PURPOSE:
#   Packages the API server as a small container image that any container host can run (Render, Railway, Fly.io, a VPS with Docker...).
#
# DETAILED EXPLANATION:
#   Two stages. The BUILD stage installs every dependency and compiles TypeScript into dist/. The RUN stage starts clean, installs only the production dependencies, copies dist/ and
#   the db/ folder (the SQL migrations), and runs as the unprivileged "node" user. NO secrets are baked into the image: DATABASE_URL, JWT_ACCESS_SECRET, FIELD_ENCRYPTION_KEY and the
#   rest are given by the host as environment variables at run time (see docs/DEPLOYMENT.md).
#   Build from the server folder:   docker build -t emarksthespot-server .
#   Run locally:                    docker run --env-file .env -p 4000:4000 emarksthespot-server
#   Apply database migrations (one-off, with the same variables):   node dist/db/database.js migrate
#   The container needs package-lock.json (npm ci). The server listens on the PORT the host provides (or 4000).
#
# AI NOTE: Keep the .env file OUT of the image (see .dockerignore). The migrations folder must be copied because the migration runner reads it at run time.

FROM node:20-slim AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY tsconfig.json ./
COPY src ./src
RUN npm run build

FROM node:20-slim AS run
ENV NODE_ENV=production
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /app/dist ./dist
COPY db ./db
USER node
EXPOSE 4000
CMD ["node", "dist/server.js"]

# File: server/Dockerfile
# End of file
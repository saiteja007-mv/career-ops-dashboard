# Career Ops Dashboard — webapp container
# Builds the Express server that serves the dashboard at port 5050.
# The career-ops project root is bind-mounted at /career-ops via docker-compose
# so the server can read reports/, output/, data/ and write applications.md etc.

FROM node:20-alpine

# tini gives us proper signal handling so `docker stop` shuts the Node process
# down cleanly instead of waiting for the 10s SIGKILL grace period.
RUN apk add --no-cache tini

WORKDIR /app

# Install deps first so they cache between code-only changes.
# Use npm ci when the lockfile matches package.json; fall back to npm install
# if the lockfile is stale (we added js-yaml to package.json after this lock
# was written and don't want the image build to break on that).
COPY package.json package-lock.json* ./
RUN npm ci --omit=dev \
 || (echo "lockfile out of sync, falling back to npm install" \
     && rm -f package-lock.json \
     && npm install --omit=dev --no-audit --no-fund)

# Copy application code. node_modules and the Dockerfile are excluded via
# webapp/.dockerignore so we don't ship a stale local install or recurse.
COPY server.js ./
COPY public ./public

# Runtime defaults. docker-compose.yml overrides HOST=0.0.0.0 and points
# CAREER_OPS_PATH at the mounted project root.
ENV NODE_ENV=production \
    PORT=5050 \
    HOST=0.0.0.0 \
    CAREER_OPS_PATH=/career-ops

EXPOSE 5050

# Drop privileges. The node:20-alpine image ships a `node` user (uid 1000)
# for exactly this purpose.
RUN chown -R node:node /app
USER node

# tini as PID 1 → clean SIGTERM forwarding to node.
ENTRYPOINT ["/sbin/tini", "--"]
CMD ["node", "server.js"]

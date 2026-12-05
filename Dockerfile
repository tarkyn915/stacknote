# ---------- frontend build ----------
FROM node:24-alpine AS frontend
WORKDIR /app/frontend
COPY frontend/package*.json ./
RUN npm ci
COPY frontend/ ./
RUN npm run build

# ---------- backend build ----------
FROM node:24-alpine AS backend
WORKDIR /app/backend
COPY backend/package*.json ./
RUN apk add --no-cache python3 make g++
RUN npm ci
COPY backend/ ./
RUN npm run build

# ---------- production deps ----------
FROM node:24-alpine AS deps
WORKDIR /app/backend
COPY backend/package*.json ./
RUN apk add --no-cache python3 make g++
RUN npm ci --omit=dev

# ---------- runtime ----------
FROM node:24-alpine
ENV NODE_ENV=production PORT=3000 DB_PATH=/app/data/notes.db
WORKDIR /app
COPY --from=deps /app/backend/node_modules ./backend/node_modules
COPY --from=backend /app/backend/dist ./backend/dist
COPY --from=frontend /app/frontend/dist ./frontend/dist
RUN mkdir -p /app/data && chown -R node:node /app
USER node
VOLUME /app/data
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 CMD ["node", "-e", "fetch('http://127.0.0.1:3000/api/config').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
CMD ["node", "backend/dist/index.js"]

# Build stage (context: repo root)
FROM node:22-alpine AS builder
WORKDIR /app

COPY frontend/package.json frontend/package-lock.json* ./
RUN npm ci

COPY frontend/ ./
# Leave VITE_API_URL / VITE_WS_URL empty so the SPA uses same-origin NGINX routes (/api, /ws)
ENV VITE_API_URL=""
ENV VITE_WS_URL=""
RUN npm run build

# Production NGINX edge server
FROM nginx:1.27-alpine AS runner

RUN mkdir -p /var/cache/nginx/cricket && chown -R nginx:nginx /var/cache/nginx/cricket
COPY nginx/nginx.conf /etc/nginx/nginx.conf
COPY --from=builder /app/dist /usr/share/nginx/html

EXPOSE 80

HEALTHCHECK --interval=15s --timeout=3s --start-period=5s --retries=3 \
  CMD wget -qO- http://127.0.0.1/healthz || exit 1

CMD ["nginx", "-g", "daemon off;"]


FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
#fixed WebSocket/API
ARG VITE_WS_URL=""
ARG VITE_API_BASE=""
ENV VITE_WS_URL=${VITE_WS_URL} VITE_API_BASE=${VITE_API_BASE}
RUN npm run build

# ---- runtime
FROM nginxinc/nginx-unprivileged:1.27-alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 8080
HEALTHCHECK --interval=10s --timeout=3s --start-period=5s --retries=3 \
  CMD wget -q --spider http://127.0.0.1:8080/ || exit 1

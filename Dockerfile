FROM node:20-alpine

WORKDIR /app
COPY package.json server.mjs index.html styles.css manifest.webmanifest icon.svg sw.js app-icon.webp app-icon-192.png app-icon-512.png ./
COPY src ./src
COPY assets ./assets
COPY local-assets ./local-assets

# Mount actual music media/charts at runtime (master/*.json and music/{id}/ skeleton are included):
# docker run -p 8080:8080 -v /path/to/music:/app/local-assets/music:ro yumesute-local
ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=8080
ENV LOCAL_ASSETS_DIR=/app/local-assets

EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s CMD wget -qO- http://127.0.0.1:${PORT}/healthz || exit 1

CMD ["node", "server.mjs"]

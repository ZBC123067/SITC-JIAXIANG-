# SITC JIAXIANG · Production Backend Container (P10-R3.1)
# Runs Node 22 on Debian Slim with localized Tesseract OCR data & poppler-utils (pdftoppm) for scanned PDFs.
FROM node:22-slim

ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3000 \
    TESSDATA_DIR=/app/server/.cache/tessdata

# poppler-utils provides pdftoppm for Linux scanned-PDF rasterization -> local Tesseract WASM OCR
RUN apt-get update && apt-get install -y --no-install-recommends \
      ca-certificates \
      poppler-utils \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --omit=dev

COPY . .

# Pre-download localized eng + chi_sim tessdata during image build so runtime OCR needs zero CDN access
RUN mkdir -p /app/server/.cache/tessdata && node scripts/prefetch-tessdata.mjs

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "server/index.mjs"]

#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DATA_DIR="${NEXUS_OFFLINE_DATA_DIR:-$ROOT/.offline-data}"
FILE="$DATA_DIR/br-sul.pmtiles"
MANIFEST="$ROOT/public/catalog/manifest.json"

: "${R2_ENDPOINT:?Defina R2_ENDPOINT (endpoint S3 compatível)}"
: "${R2_BUCKET:?Defina R2_BUCKET}"
: "${R2_ACCESS_KEY_ID:?Defina R2_ACCESS_KEY_ID}"
: "${R2_SECRET_ACCESS_KEY:?Defina R2_SECRET_ACCESS_KEY}"
: "${NEXUS_CDN_BASE_URL:?Defina NEXUS_CDN_BASE_URL com HTTPS e sem barra final}"
export AWS_ACCESS_KEY_ID="$R2_ACCESS_KEY_ID"
export AWS_SECRET_ACCESS_KEY="$R2_SECRET_ACCESS_KEY"

if [[ ! -s "$FILE" ]]; then
  echo "Arquivo PMTiles não encontrado. Execute scripts/build-south-offline-map.sh primeiro." >&2
  exit 1
fi
if [[ "$NEXUS_CDN_BASE_URL" != https://* ]]; then
  echo "NEXUS_CDN_BASE_URL precisa usar HTTPS." >&2
  exit 1
fi

SIZE="$(wc -c < "$FILE" | tr -d ' ')"
SHA="$(sha256sum "$FILE" | awk '{print $1}')"
VERSION="$(date -u +%Y.%m.%d.%H%M)"
export SIZE SHA VERSION NEXUS_CDN_BASE_URL MANIFEST

aws s3 cp "$FILE" "s3://$R2_BUCKET/br-sul.pmtiles" \
  --endpoint-url "$R2_ENDPOINT" \
  --region auto \
  --content-type "application/vnd.pmtiles" \
  --cache-control "public,max-age=31536000,immutable"

node --input-type=module <<'NODE'
import fs from "node:fs";
const path = process.env.MANIFEST;
const manifest = JSON.parse(fs.readFileSync(path, "utf8"));
const pkg = manifest.packages.find((item) => item.id === "br-sul");
if (!pkg) throw new Error("Pacote br-sul não existe no catálogo.");
const sizeBytes = Number(process.env.SIZE);
const sha256 = process.env.SHA;
pkg.name = "Região Sul · mapa vetorial offline (PR, SC e RS)";
pkg.version = process.env.VERSION;
pkg.status = "available";
pkg.sizeBytes = sizeBytes;
pkg.sha256 = sha256;
pkg.files.mapTiles = {
  url: `${process.env.NEXUS_CDN_BASE_URL}/br-sul.pmtiles`,
  sizeBytes,
  sha256,
  format: "pmtiles"
};
pkg.changelog = "Mapa vetorial OSM PMTiles da Região Sul instalado no armazenamento local do aparelho. Visualização do mapa offline; roteamento offline não está incluído.";
manifest.catalogVersion = process.env.VERSION;
manifest.updatedAt = new Date().toISOString();
fs.writeFileSync(path, JSON.stringify(manifest, null, 2) + "\n");
NODE

aws s3 cp "$MANIFEST" "s3://$R2_BUCKET/manifest.json" \
  --endpoint-url "$R2_ENDPOINT" \
  --region auto \
  --content-type "application/json; charset=utf-8" \
  --cache-control "public,max-age=300"

echo "Pacote e catálogo publicados."
echo "Configure NEXUS_CATALOG_URL=${NEXUS_CDN_BASE_URL}/manifest.json no Railway."
echo "SHA-256: $SHA"
echo "Tamanho: $SIZE bytes"

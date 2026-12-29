#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DATA_DIR="${NEXUS_OFFLINE_DATA_DIR:-$ROOT/.offline-data}"
FILE="$DATA_DIR/br-sul.pmtiles"
SOURCE_MANIFEST="$ROOT/public/catalog/manifest.json"
MANIFEST="$DATA_DIR/manifest.json"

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
OBJECT="br-sul-${SHA:0:12}.pmtiles" # nome imutável: não quebra quem baixa a versão anterior
export SIZE SHA VERSION NEXUS_CDN_BASE_URL MANIFEST SOURCE_MANIFEST OBJECT

aws s3 cp "$FILE" "s3://$R2_BUCKET/$OBJECT" \
  --endpoint-url "$R2_ENDPOINT" \
  --region auto \
  --content-type "application/vnd.pmtiles" \
  --cache-control "public,max-age=31536000,immutable"

# Só marca como disponível depois de conferir o arquivo pela URL pública (Range, tamanho e assinatura).
PROBE="$(mktemp)"
HEADERS="$(mktemp)"
trap 'rm -f "$PROBE" "$HEADERS"' EXIT
curl -fsS -H "Range: bytes=0-6" -H "Origin: ${NEXUS_APP_ORIGIN:-https://nexus-gps-ai-production.up.railway.app}" \
  -D "$HEADERS" -o "$PROBE" "$NEXUS_CDN_BASE_URL/$OBJECT"
grep -qi "^content-range: bytes 0-6/$SIZE" "$HEADERS" || { echo "O CDN não atende Range ou o tamanho difere." >&2; exit 1; }
grep -qi "^access-control-allow-origin:" "$HEADERS" || { echo "O CDN não envia CORS para a origem do app." >&2; exit 1; }
[[ "$(cat "$PROBE")" == "PMTiles" ]] || { echo "A URL pública não devolve um PMTiles." >&2; exit 1; }

node --input-type=module <<'NODE'
import fs from "node:fs";
const path = process.env.MANIFEST;
const manifest = JSON.parse(fs.readFileSync(process.env.SOURCE_MANIFEST, "utf8"));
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
  url: `${process.env.NEXUS_CDN_BASE_URL}/${process.env.OBJECT}`,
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

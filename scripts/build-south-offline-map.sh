#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DATA_DIR="${NEXUS_OFFLINE_DATA_DIR:-$ROOT/.offline-data}"
OSM_URL="${NEXUS_OSM_EXTRACT_URL:-https://download.geofabrik.de/south-america/brazil/sul-latest.osm.pbf}"
OUTPUT="$DATA_DIR/br-sul.pmtiles"
mkdir -p "$DATA_DIR"

if ! command -v docker >/dev/null 2>&1; then
  echo "Docker é obrigatório para gerar o pacote PMTiles." >&2
  exit 1
fi

echo "Gerando mapa vetorial da Região Sul a partir do extrato OSM:"
echo "$OSM_URL"
echo "Atenção: o Planetiler precisa de memória e espaço em disco significativos."
docker run --rm \
  -e "JAVA_TOOL_OPTIONS=${PLANETILER_JAVA_TOOL_OPTIONS:--Xmx10g}" \
  -v "$DATA_DIR:/data" \
  ghcr.io/onthegomap/planetiler:latest \
  "--osm-url=$OSM_URL" \
  --osm-path=/data/sul.osm.pbf \
  --output=/data/br-sul.pmtiles \
  --force

if [[ ! -s "$OUTPUT" ]]; then
  echo "Planetiler não produziu o arquivo $OUTPUT." >&2
  exit 1
fi

printf 'Arquivo gerado: %s\n' "$OUTPUT"
printf 'Tamanho: %s bytes\n' "$(wc -c < "$OUTPUT" | tr -d ' ')"
printf 'SHA-256: %s\n' "$(sha256sum "$OUTPUT" | awk '{print $1}')"

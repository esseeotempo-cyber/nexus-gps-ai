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
echo "Heap de 1,3 GB com armazenamento em disco: ~8 min em 2 vCPUs e ~3 GB livres além das imagens Docker."
[[ -s "$DATA_DIR/sul.osm.pbf" ]] || curl -fL --retry 3 -o "$DATA_DIR/sul.osm.pbf" "$OSM_URL"
printf 'Extrato SHA-256: %s\n' "$(sha256sum "$DATA_DIR/sul.osm.pbf" | awk '{print $1}')"
docker run --rm \
  -e "JAVA_TOOL_OPTIONS=${PLANETILER_JAVA_TOOL_OPTIONS:--Xmx1300m}" \
  -v "$DATA_DIR:/data" \
  "${PLANETILER_IMAGE:-ghcr.io/onthegomap/planetiler@sha256:b372fa22c37edbe49b34ed7dd01f864ed7d384d9a77f1e2004a361ae81dd74d9}" \
  --osm-path=/data/sul.osm.pbf \
  --output=/data/br-sul.pmtiles \
  --download --download-dir=/data/sources --tmpdir=/data/tmp \
  --storage=mmap --nodemap-type=sparsearray \
  --force

if [[ ! -s "$OUTPUT" ]]; then
  echo "Planetiler não produziu o arquivo $OUTPUT." >&2
  exit 1
fi

printf 'Arquivo gerado: %s\n' "$OUTPUT"
printf 'Tamanho: %s bytes\n' "$(wc -c < "$OUTPUT" | tr -d ' ')"
printf 'SHA-256: %s\n' "$(sha256sum "$OUTPUT" | awk '{print $1}')"

import maplibregl from "maplibre-gl";
import { FileSource, PMTiles, Protocol } from "pmtiles";
import { listInstalled, mapFileName } from "@/lib/client/offlineStore";

export type LocalMap = {
  url: string;
  /** [oeste, sul, leste, norte] do cabeçalho do arquivo. */
  bounds: [number, number, number, number];
};

let protocol: Protocol | null = null;

/**
 * Registra no MapLibre o PMTiles instalado. O FileSource lê do OPFS apenas os
 * intervalos pedidos. Retorna null se não houver pacote íntegro.
 */
export async function loadLocalMap(): Promise<LocalMap | null> {
  if (typeof window === "undefined" || !navigator.storage?.getDirectory) return null;
  try {
    const records = (await listInstalled()).filter((r) => r.mapTilesSha256)
      .sort((a, b) => Number(b.id === "br-sul") - Number(a.id === "br-sul"));
    if (!records.length) return null;
    const root = await navigator.storage.getDirectory();
    for (const record of records) {
      try {
        const name = mapFileName(record.mapTilesSha256!);
        const file = await (await root.getFileHandle(name)).getFile();
        if (record.mapTilesSize && file.size !== record.mapTilesSize) continue;
        const archive = new PMTiles(new FileSource(file));
        const header = await archive.getHeader();
        if (!protocol) {
          protocol = new Protocol();
          maplibregl.addProtocol("pmtiles", protocol.tile);
        }
        protocol.add(archive);
        return { url: `pmtiles://${name}`, bounds: [header.minLon, header.minLat, header.maxLon, header.maxLat] };
      } catch {
        // Arquivo ausente ou corrompido: tenta o próximo pacote.
      }
    }
  } catch {
    // Armazenamento indisponível: segue com o mapa online.
  }
  return null;
}

/** O mapa local vale sem rede, e com rede quando o centro está dentro da área do pacote. */
export function chooseLocalMap(local: LocalMap | null, [lng, lat]: [number, number]): LocalMap | null {
  if (!local) return null;
  if (!navigator.onLine) return local;
  const [west, south, east, north] = local.bounds;
  return lng >= west && lng <= east && lat >= south && lat <= north ? local : null;
}

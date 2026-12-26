import maplibregl from "maplibre-gl";
import { FileSource, PMTiles, Protocol } from "pmtiles";

type OfflinePackageRecord = {
  id: string;
  version: string;
  mapTilesSha256?: string | null;
};

let protocol: Protocol | null = null;
const archiveKeys = new Set<string>();

function readSouthPackage(): Promise<OfflinePackageRecord | null> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("nexus-offline", 1);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains("packages")) {
        db.close();
        resolve(null);
        return;
      }
      const transaction = db.transaction("packages", "readonly");
      const get = transaction.objectStore("packages").get("br-sul");
      get.onsuccess = () => {
        db.close();
        resolve((get.result as OfflinePackageRecord | undefined) ?? null);
      };
      get.onerror = () => {
        db.close();
        reject(get.error);
      };
    };
  });
}

/**
 * Registers the locally stored South Region PMTiles archive with MapLibre.
 * OPFS keeps the archive inside the app's private origin storage; FileSource
 * reads only the byte ranges requested by MapLibre, avoiding loading the full
 * regional archive into memory.
 */
export async function loadInstalledSouthMapTiles(): Promise<string | null> {
  if (typeof window === "undefined" || !("storage" in navigator) || !navigator.storage.getDirectory) return null;

  try {
    const record = await readSouthPackage();
    if (!record?.mapTilesSha256) return null;

    const root = await navigator.storage.getDirectory();
    const filename = `nexus-${record.mapTilesSha256}.pmtiles`;
    const handle = await root.getFileHandle(filename);
    const file = await handle.getFile();
    if (!file.size) return null;

    if (!protocol) {
      protocol = new Protocol();
      maplibregl.addProtocol("pmtiles", protocol.tile);
    }

    if (!archiveKeys.has(filename)) {
      const archive = new PMTiles(new FileSource(file));
      const header = await archive.getHeader();
      if (header.maxZoom < header.minZoom || header.numAddressedTiles < 1) return null;
      protocol.add(archive);
      archiveKeys.add(filename);
    }

    return `pmtiles://${filename}`;
  } catch {
    // Missing package or unsupported OPFS should fall back to the online map.
    return null;
  }
}

/** Release do GitHub onde o workflow publica os PMTiles. */
export const RELEASE_BASE = "https://github.com/esseeotempo-cyber/nexus-gps-ai/releases/download/offline-south-current/";
export const RELEASE_ASSET = /^br-(pr|sc|rs|sul)\.pmtiles$/;

/**
 * Os assets de release do GitHub não enviam cabeçalhos CORS, então o navegador
 * não pode baixá-los direto: passam por /api/offline-maps, na mesma origem.
 */
export function downloadUrl(url: string) {
  const asset = url.startsWith(RELEASE_BASE) ? url.slice(RELEASE_BASE.length) : "";
  return RELEASE_ASSET.test(asset) ? `/api/offline-maps/${asset}` : url;
}

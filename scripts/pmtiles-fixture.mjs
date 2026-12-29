// PMTiles v3 mínimo e válido: um único tile MVT (água cobrindo tudo), repetido do zoom 0 ao 14.
import { PbfWriter } from "pbf";

function waterTile() {
  const zigzag = (n) => (n << 1) ^ (n >> 31);
  const geometry = [9, 0, 0, 26, zigzag(4096), 0, 0, zigzag(4096), zigzag(-4096), 0, 15];
  const pbf = new PbfWriter();
  pbf.writeMessage(3, (_, layer) => {
    layer.writeVarintField(15, 2);
    layer.writeStringField(1, "water");
    layer.writeMessage(2, (__, feature) => {
      feature.writeVarintField(3, 3);
      feature.writePackedVarint(4, geometry);
    }, null);
    layer.writeVarintField(5, 4096);
  }, null);
  return Buffer.from(pbf.finish());
}

function varint(value) {
  const bytes = [];
  for (; value >= 128; value = Math.floor(value / 128)) bytes.push((value % 128) + 128);
  bytes.push(value);
  return Buffer.from(bytes);
}

export function makePmtiles(bounds = [-57.65, -33.75, -48.02, -22.52]) {
  const tile = waterTile();
  const addressed = (4 ** 15 - 1) / 3;
  // Diretório: quantidade, id inicial, repetições, tamanho, deslocamento + 1.
  const directory = Buffer.concat([1, 0, addressed, tile.length, 1].map(varint));
  const metadata = Buffer.from(JSON.stringify({ vector_layers: [{ id: "water", fields: {} }] }));
  const header = Buffer.alloc(127);
  header.write("PMTiles");
  header[7] = 3;
  const metadataOffset = header.length + directory.length;
  const dataOffset = metadataOffset + metadata.length;
  [header.length, directory.length, metadataOffset, metadata.length, 0, 0, dataOffset, tile.length, addressed, 1, 1]
    .forEach((value, index) => header.writeBigUInt64LE(BigInt(value), 8 + index * 8));
  header.set([1, 1, 1, 1, 0, 14], 96);
  bounds.forEach((value, index) => header.writeInt32LE(Math.round(value * 1e7), 102 + index * 4));
  header[118] = 10;
  header.writeInt32LE(Math.round(-48.55 * 1e7), 119);
  header.writeInt32LE(Math.round(-27.6 * 1e7), 123);
  return Buffer.concat([header, directory, metadata, tile]);
}

import { z } from "zod";

const packageFileSchema = z.object({
  url: z.string().min(1).refine((value) => {
    if (value.startsWith("/catalog/") && !value.includes("..")) return true;
    try { return new URL(value).protocol === "https:"; } catch { return false; }
  }, "Pacotes precisam usar HTTPS ou um arquivo local de /catalog/."),
  sizeBytes: z.number().int().positive(),
  sha256: z.string().regex(/^[a-f\d]{64}$/i),
  format: z.string().min(1),
});

const offlinePackageSchema = z.object({
  id: z.string().regex(/^br-(pr|sc|rs|sul)$/),
  name: z.string().min(1),
  region: z.literal("Sul"),
  state: z.enum(["PR", "SC", "RS", "SUL"]),
  version: z.string().min(1),
  status: z.enum(["available", "unavailable"]),
  sizeBytes: z.number().int().positive().nullable(),
  sha256: z.string().regex(/^[a-f\d]{64}$/i).nullable(),
  bounds: z.tuple([z.number(), z.number(), z.number(), z.number()]),
  files: z.object({
    mapTiles: packageFileSchema.nullable(),
    searchIndex: packageFileSchema.nullable(),
    routingGraph: packageFileSchema.nullable(),
  }),
  changelog: z.string(),
}).superRefine((pkg, ctx) => {
  if (pkg.status === "available") {
    if (!pkg.sizeBytes || !pkg.sha256 || (!pkg.files.searchIndex && !pkg.files.mapTiles)) {
      ctx.addIssue({ code: "custom", message: "Pacote disponível precisa de tamanho, checksum e mapa vetorial ou índice de busca." });
    }
    if (pkg.files.mapTiles && pkg.files.mapTiles.format !== "pmtiles") {
      ctx.addIssue({ code: "custom", message: "O mapa vetorial precisa estar em PMTiles." });
    }
  }
});

export const catalogSchema = z.object({
  catalogVersion: z.string().min(1),
  // GitHub Actions publishes ISO timestamps with explicit offsets (+00:00).
  // Accept both Z and offset-aware ISO-8601 values from the catalog pipeline.
  updatedAt: z.iso.datetime({ offset: true }),
  region: z.literal("Sul"),
  attribution: z.string().min(1),
  packages: z.array(offlinePackageSchema).length(4),
});

export type OfflineCatalog = z.infer<typeof catalogSchema>;
export type OfflinePackage = OfflineCatalog["packages"][number];

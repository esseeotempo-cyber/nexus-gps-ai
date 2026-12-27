import { z } from "zod";

const packageFileSchema = z.object({
  url: z.string().min(1).refine((value) => {
    if (value.startsWith("/catalog/") && !value.includes("..")) return true;
    try { return new URL(value).protocol === "https:"; } catch { return false; }
  }, "Pacotes precisam usar HTTPS ou um arquivo local de /catalog/."),
  sizeBytes: z.number().int().positive(),
  sha256: z.string().regex(/^[a-f\\d]{64}$/i),
  format: z.string().min(1),
});

const offlinePackageSchema = z.object({
  id: z.string().regex(/^br-(pr|sc|rs|sul)$/),
  name: z.string().min(1),
  region: z.literal("Sul"),
  state: z.enum(["PR", "SC", "RS", "SUL"]),
  version: z.string().min(1),
  status: z.enum(["unavailable", "processing", "published", "available"]),
  sizeBytes: z.number().int().positive().nullable(),
  sha256: z.string().regex(/^[a-f\\d]{64}$/i).nullable(),
  bounds: z.tuple([z.number(), z.number(), z.number(), z.number()]),
  files: z.object({
    mapTiles: packageFileSchema.nullable(),
    searchIndex: packageFileSchema.nullable(),
    routingGraph: packageFileSchema.nullable(),
  }),
  changelog: z.string(),
}).superRefine((pkg, ctx) => {
  if (pkg.status === "available") {
    if (!pkg.sizeBytes || !pkg.sha256) {
      ctx.addIssue({ code: "custom", path: ["sizeBytes"], message: "Pacote disponível precisa de tamanho total e checksum SHA-256." });
    }
    if (!pkg.files.mapTiles) {
      ctx.addIssue({ code: "custom", path: ["files", "mapTiles"], message: "Pacote disponível precisa de PMTiles publicados e validados." });
    }
    if (!pkg.files.searchIndex) {
      ctx.addIssue({ code: "custom", path: ["files", "searchIndex"], message: "Pacote disponível precisa de índice de busca publicado e validado." });
    }
  }
  if (pkg.status !== "available" && pkg.status !== "published" && pkg.files.mapTiles && !pkg.files.searchIndex) {
    ctx.addIssue({ code: "custom", path: ["files", "searchIndex"], message: "Um pacote com mapa não pode ser publicado sem o índice de busca obrigatório." });
  }
});

export const catalogSchema = z.object({
  catalogVersion: z.string().min(1),
  updatedAt: z.iso.datetime(),
  region: z.literal("Sul"),
  attribution: z.string().min(1),
  packages: z.array(offlinePackageSchema).length(4),
});

export type OfflineCatalog = z.infer<typeof catalogSchema>;
export type OfflinePackage = OfflineCatalog["packages"][number];

import { z } from "zod";

const packageFileSchema = z.object({
  url: z.string().url().refine((value) => value.startsWith("https://"), "Pacotes precisam usar HTTPS."),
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
    if (!pkg.sizeBytes || !pkg.sha256 || Object.values(pkg.files).some((file) => !file)) {
      ctx.addIssue({ code: "custom", message: "Pacote disponível precisa de tamanho, checksum e os três arquivos." });
    }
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

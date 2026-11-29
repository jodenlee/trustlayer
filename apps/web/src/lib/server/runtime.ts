import "server-only";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { Pool } from "pg";
import { createPublicClient, http } from "viem";
import {
  validateManifest,
  verifyManifest,
  DEPLOYMENT_URL,
} from "../blockchain/deployment";
import { activeNetwork } from "../blockchain/network";
import { serverRpcUrl } from "./network";
import {
  PUBLIC_VERIFICATION_TTL_MS,
  memoizeVerification,
} from "./verification-cache";
import { postgresDatabase } from "./db";
import { authOrigin, databaseConfig } from "./config";
import { chainAuthority } from "./chain";
import { BackendService } from "./service";
import { createApi, platformClientIp } from "./api";
import { FileService } from "./file-service";
import { storageConfig, supabaseStorage } from "./storage";

let service: BackendService | undefined;
let files: FileService | undefined;
function backend() {
  if (!service) {
    const origin = authOrigin();
    const pool = new Pool(databaseConfig());
    pool.on("error", () =>
      console.error("TrustLayer idle database connection failed"),
    );
    const db = postgresDatabase(pool);
    const load = async () => {
      const manifest = validateManifest(
        JSON.parse(
          await readFile(
            path.join(process.cwd(), "public", DEPLOYMENT_URL),
            "utf8",
          ),
        ),
      );
      const client = createPublicClient({
        // Bounded so a slow provider cannot exhaust function duration limits.
        transport: http(serverRpcUrl(), {
          timeout: activeNetwork.kind === "local" ? 5000 : 10_000,
          retryCount: activeNetwork.kind === "local" ? 0 : 1,
        }),
      });
      await verifyManifest(client, manifest);
      return { manifest, client };
    };
    // Local chains are verified on every request (they can be reset);
    // public deployments reuse a successful verification briefly.
    const chain = chainAuthority(
      activeNetwork.kind === "local"
        ? load
        : memoizeVerification(load, PUBLIC_VERIFICATION_TTL_MS),
    );
    service = new BackendService(
      db,
      origin,
      chain,
      undefined,
      activeNetwork.chainId,
    );
  }
  return service;
}
export const handleApi = createApi({
  service: backend,
  origin: () => authOrigin(),
  secure: process.env.NODE_ENV === "production",
  configured: () => !!process.env.DATABASE_URL,
  // Only on Vercel are the client-IP headers platform-controlled.
  clientIp: process.env.VERCEL ? platformClientIp : undefined,
  files: () =>
    (files ??= new FileService(backend(), supabaseStorage(storageConfig()))),
});

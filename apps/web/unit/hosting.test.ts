import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { databaseConfig } from "../src/lib/server/config";
import { VERCEL_BODY_CAP, storageConfig } from "../src/lib/server/storage";
import nextConfig from "../next.config";
import { memoizeVerification } from "../src/lib/server/verification-cache";

const db =
  "postgresql://trustlayer_app.ref:secret@aws-0.pooler.supabase.com:6543/postgres";
const serviceRole = `x.${Buffer.from(JSON.stringify({ role: "service_role" })).toString("base64url")}.y`;
const storageEnv = {
  SUPABASE_URL: "https://project.supabase.co",
  SUPABASE_SERVICE_ROLE_KEY: serviceRole,
  SUPABASE_STORAGE_BUCKET: "trustlayer-private",
  UPLOAD_MAX_BYTES: String(10 * 1024 * 1024),
};

test("serverless database pools stay small and release idle connections", () => {
  const local = databaseConfig({ DATABASE_URL: db });
  assert.equal(local.max, 5);
  assert.equal(local.idleTimeoutMillis, 30_000);
  const vercel = databaseConfig({ DATABASE_URL: db, VERCEL: "1" });
  assert.equal(vercel.max, 3);
  assert.equal(vercel.idleTimeoutMillis, 10_000);
  assert.equal(
    databaseConfig({ DATABASE_URL: db, DATABASE_POOL_MAX: "2" }).max,
    2,
  );
  assert.throws(() =>
    databaseConfig({ DATABASE_URL: db, DATABASE_POOL_MAX: "0" }),
  );
  // TLS verification stays on for hosted databases; no file paths involved.
  assert.deepEqual(
    (vercel.ssl as { rejectUnauthorized: boolean }).rejectUnauthorized,
    true,
  );
});

test("uploads are capped below Vercel's 4.5 MB function body limit", () => {
  assert.equal(storageConfig(storageEnv).maxBytes, 10 * 1024 * 1024);
  assert.equal(
    storageConfig({ ...storageEnv, VERCEL: "1" }).maxBytes,
    VERCEL_BODY_CAP,
  );
  assert.ok(VERCEL_BODY_CAP < 4_500_000);
  // A smaller configured limit is kept.
  assert.equal(
    storageConfig({ ...storageEnv, VERCEL: "1", UPLOAD_MAX_BYTES: "1048576" })
      .maxBytes,
    1048576,
  );
});

test("production responses carry security headers and bundle the manifest", async () => {
  const headers = (await nextConfig.headers!())[0].headers;
  const byKey = new Map(headers.map((h) => [h.key, h.value]));
  assert.equal(byKey.get("X-Content-Type-Options"), "nosniff");
  assert.equal(byKey.get("X-Frame-Options"), "DENY");
  assert.match(byKey.get("Strict-Transport-Security") ?? "", /max-age=\d+/);
  assert.match(
    byKey.get("Content-Security-Policy") ?? "",
    /frame-ancestors 'none'.*object-src 'none'/,
  );
  assert.equal(nextConfig.poweredByHeader, false);
  assert.deepEqual(nextConfig.outputFileTracingIncludes?.["/api/**/*"], [
    "./public/deployments/*.json",
  ]);
  assert.equal(nextConfig.typescript?.tsconfigPath, "tsconfig.build.json");
});

// Run a copy of the sync script in a temporary tree so tests never depend on,
// or write next to, the repository's real manifests.
function syncTree(manifests: Record<string, unknown> = {}) {
  const root = mkdtempSync(join(tmpdir(), "tl-sync-"));
  mkdirSync(join(root, "apps/web/scripts"), { recursive: true });
  const dir = join(root, "packages/contracts/generated/deployments");
  mkdirSync(dir, { recursive: true });
  copyFileSync(
    fileURLToPath(new URL("../scripts/sync-deployment.mjs", import.meta.url)),
    join(root, "apps/web/scripts/sync-deployment.mjs"),
  );
  for (const [name, data] of Object.entries(manifests))
    writeFileSync(join(dir, name), JSON.stringify(data));
  return root;
}
const sync = (env: Record<string, string>, root = syncTree()) =>
  spawnSync(process.execPath, ["scripts/sync-deployment.mjs"], {
    cwd: join(root, "apps/web"),
    env: {
      PATH: process.env.PATH ?? "",
      ...env,
    } as unknown as NodeJS.ProcessEnv,
    encoding: "utf8",
  });
const sepolia = JSON.parse(
  readFileSync(
    fileURLToPath(
      new URL(
        "../../../packages/contracts/generated/deployments/11155111.json",
        import.meta.url,
      ),
    ),
    "utf8",
  ),
);

test("the committed Sepolia manifest is published unchanged for a Vercel build", () => {
  const root = syncTree({ "11155111.json": sepolia });
  const r = sync(
    { VERCEL: "1", NEXT_PUBLIC_TRUSTLAYER_CHAIN_ID: "11155111" },
    root,
  );
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /chain 11155111 \(trustlayer-sepolia-1\)/);
  assert.deepEqual(
    JSON.parse(
      readFileSync(
        join(root, "apps/web/public/deployments/11155111.json"),
        "utf8",
      ),
    ),
    sepolia,
  );
});

test("a tampered public manifest fails the build", () => {
  for (const tampered of [
    { ...sepolia, rpcUrl: "http://127.0.0.1:8545" },
    { ...sepolia, chainId: 31337 },
    { ...sepolia, ephemeral: true },
    { ...sepolia, deploymentBlock: undefined },
  ]) {
    const r = sync(
      { VERCEL: "1", NEXT_PUBLIC_TRUSTLAYER_CHAIN_ID: "11155111" },
      syncTree({ "11155111.json": tampered }),
    );
    assert.equal(r.status, 1);
    assert.match(r.stderr, /11155111\.json is invalid/);
  }
});

test("a public-network build fails without a verified manifest instead of shipping a placeholder", () => {
  const r = sync({ NEXT_PUBLIC_TRUSTLAYER_CHAIN_ID: "11155111" });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /11155111\.json is missing\./);
});

test("a Vercel build can never fall back to the local 31337 deployment", () => {
  const r = sync({ VERCEL: "1" });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /Vercel builds must target a public network/);
});

test("unsupported chains are rejected", () => {
  assert.equal(sync({ NEXT_PUBLIC_TRUSTLAYER_CHAIN_ID: "1" }).status, 1);
});

test("public deployment verification is reused briefly, failures are never cached", async () => {
  let t = 0;
  let calls = 0;
  let fail = true;
  const verify = memoizeVerification(
    async () => {
      calls++;
      if (fail) throw new Error("rpc down");
      return calls;
    },
    1000,
    () => t,
  );
  await assert.rejects(verify());
  await assert.rejects(verify()); // a failure is retried, not cached
  assert.equal(calls, 2);
  fail = false;
  const [a, b] = await Promise.all([verify(), verify()]); // concurrent requests share one load
  assert.equal(a, 3);
  assert.equal(b, 3);
  t = 999;
  assert.equal(await verify(), 3);
  t = 1000; // TTL expiry re-verifies
  assert.equal(await verify(), 4);
  assert.equal(calls, 4);
});

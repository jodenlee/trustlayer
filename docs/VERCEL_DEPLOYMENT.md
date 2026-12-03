# Vercel deployment (Sepolia)

This guide prepares the `trustlayer-sepolia` Vercel project. It covers:

- **Frontend and API:** `apps/web` on Vercel.
- **Contracts:** the Phase2D stack on Sepolia (chain 11155111).
- **Database:** Supabase PostgreSQL with the restricted `trustlayer_app` login.
- **Files:** private Supabase Storage.

Nothing in this stage deploys anything. Building the app never deploys contracts or sends transactions; the build only copies an existing, verified manifest.

> **Status (2026-11-30):** release-ready. The Sepolia contracts are deployed and verified, and the verified `11155111.json` manifest is ready to commit. For the release procedure, environment validation and acceptance test, see `docs/PRODUCTION_RELEASE.md`.

## 1. Project settings

| Setting                                              | Value                                                                        |
| ---------------------------------------------------- | ---------------------------------------------------------------------------- |
| Framework Preset                                     | Next.js                                                                      |
| Root Directory                                       | `apps/web`                                                                   |
| Include source files outside of the Root Directory   | **Enabled** (the Vercel default; required for `packages/contracts`)          |
| Install Command                                      | `npm ci --install-links` (set in `apps/web/vercel.json`)                     |
| Build Command                                        | `npm run build` (set in `apps/web/vercel.json`)                              |
| Output Directory                                     | default (`.next`), do not override                                           |
| Node.js Version                                      | **22.x** (Next 16 needs ≥ 20.9; 22 matches `@types/node ^22`)                |
| Production branch                                    | the branch that contains the committed `11155111.json` (see §5)              |

Notes:

- **Why `--install-links`.** `apps/web` depends on `@trustlayer/contracts` via `file:../../packages/contracts`. By default npm symlinks it. The bundler then resolves imports from the real path `packages/contracts`, where there is no `node_modules`, so a clean build fails with `Can't resolve 'viem'`. With `--install-links`, npm copies the package into `apps/web/node_modules`, where it resolves `apps/web`'s `viem`. The root Hardhat install is **not** needed on Vercel.
- **`npm run build`** runs `prebuild` → `contracts:sync` (manifest check and copy, §5) → `next build`.
- **Type checking.** `next build` type-checks only `src/` through `tsconfig.build.json`. The full `npm run typecheck` still checks scripts and tests, which need the root Hardhat install and artifacts and are not built on Vercel.
- **Files read from outside `apps/web`:**
  - `packages/contracts/src/{index,names,logs}.ts`
  - `packages/contracts/generated/abis/*.json` (committed)
  - `packages/contracts/generated/deployments/11155111.json`, which must be committed after the Sepolia export.
- **Shared code.** The shared RPC log paginator (`@trustlayer/contracts/logs`) resolves in this clean install. It was verified in the client bundles (§11).

## 2. Environment variables

Set these for the **Production** environment only (see §8 on previews). Mark secrets as **Sensitive**.

| Variable                         | Required | Exposure                         | Notes                                                                                                                                                                                                                                      |
| -------------------------------- | -------- | -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `NEXT_PUBLIC_TRUSTLAYER_CHAIN_ID` | yes      | **public** (inlined at build)    | `11155111`. Must also be available at build time; Vercel exposes env vars to builds by default.                                                                                                                                             |
| `NEXT_PUBLIC_TRUSTLAYER_RPC_URL` | yes      | **public** (shipped to browsers) | HTTPS, credential-free, or a provider key restricted to the site origin. Never a private key-bearing URL.                                                                                                                                   |
| `TRUSTLAYER_SERVER_RPC_URL`      | recommended | server secret                 | Provider URL used for server authorization reads; may contain a key. Falls back to the public RPC.                                                                                                                                         |
| `AUTH_ORIGIN`                    | yes      | server                           | Exact production origin, currently `https://trustlayer-escrow.vercel.app`. Runtime variable: a change takes effect only in a **new** production deployment (`docs/PRODUCTION_RELEASE.md` §8.1). No trailing slash, and it must be HTTPS. SIWE messages and `Origin` checks must match it exactly.                                                  |
| `DATABASE_URL`                   | yes      | server secret                    | Supabase **transaction pooler** (port **6543**) URI for the restricted `trustlayer_app` login: `postgresql://trustlayer_app.PROJECT_REF:PASSWORD@POOLER_HOST:6543/postgres`. Do **not** add `sslmode`/`ssl*` query parameters; the app rejects them and configures verified TLS itself. |
| `DATABASE_CA_CERT`               | optional | server secret                    | PEM text of the database CA (literal `\n` accepted). File paths are not supported. Without it, public CAs are used, still with `rejectUnauthorized: true`.                                                                                   |
| `DATABASE_POOL_MAX`              | optional | server                           | 1–20 connections per function instance. Default 3 on Vercel (5 locally).                                                                                                                                                                   |
| `SUPABASE_URL`                   | yes      | server                           | `https://PROJECT_REF.supabase.co`                                                                                                                                                                                                         |
| `SUPABASE_SERVICE_ROLE_KEY`      | yes      | server secret                    | Used only server-side for private Storage. Never prefix with `NEXT_PUBLIC_`.                                                                                                                                                               |
| `SUPABASE_STORAGE_BUCKET`        | yes      | server                           | The existing **private** bucket (e.g. `trustlayer-private`).                                                                                                                                                                              |
| `UPLOAD_MAX_BYTES`               | optional | server                           | On Vercel the effective limit is `min(value, 4 MiB)` (§6).                                                                                                                                                                                 |

Set automatically by the platform (do not add): `NODE_ENV=production` and `VERCEL=1`.

**Never configure on Vercel:**

- `DATABASE_MIGRATION_URL`: owner credentials, used only by `db:migrate` from a trusted workstation.
- `SEPOLIA_DEPLOYER_PRIVATE_KEY`, `SEPOLIA_RPC_URL` and `ETHERSCAN_API_KEY`: these live only in the local Hardhat keystore or `sepolia.env`, and only for deployment, verification and export.
- Local Anvil settings and accounts (`.local-chain/`, port 8545, dev mnemonics).
- `TRUSTLAYER_DISTRIBUTION_EXECUTE` and any other tooling flags.

The running app never signs transactions. It does not read any of these values, so none of them belongs in the hosted environment.

## 3. Secret handling

- Enter secrets in the Vercel dashboard (Project → Settings → Environment Variables) and mark them **Sensitive**. Never commit them, and never pass them on a CLI command line that is logged.
- Only variables prefixed `NEXT_PUBLIC_` reach the browser. A clean Sepolia build was scanned (§11): client bundles contained **no** service-role key, database URL, CA certificate, private key or Etherscan key.
- `.vercelignore` (repository root) keeps the following out of any `vercel` CLI upload:
  - every `.env`/`*.env` file (except `.env.example`), including `sepolia.env`
  - `.local-chain/` backups and `ignition/deployments/` journals
  - Hardhat `artifacts/` and `cache/`
  - local `31337` manifests, test reports and `node_modules`

  Git-based deployments only see committed files; `.env*`, `sepolia.env` and `.local-chain/` are gitignored.
- Rotate a secret by updating it in Vercel and **redeploying**. Running deployments keep the values they were built with.

## 4. Supabase configuration

1. **Database.** Use the restricted runtime login (`trustlayer_app`, granted `trustlayer_server`) that already passed `npm --prefix apps/web run db:runtime:check`. Do not change roles or records for hosting.
2. **Pooler.**
   - Use the **transaction pooler (6543)** for Vercel. The app is compatible with it: it keeps no session state and uses no named prepared statements, and each transaction runs on a single checked-out client that is always released.
   - Pools are per function instance: max 3, idle 10 s and connect timeout 5 s, so a burst of instances stays within pooler limits.
   - Migrations still use the owner **session** pooler (5432) from a workstation, never from Vercel.
3. **Migrations** must already be applied (`npm --prefix apps/web run db:migrate` locally with `DATABASE_MIGRATION_URL`). The hosted app never migrates.
4. **Storage.** Use the existing **private** bucket. Objects are served only through the authenticated API, and no public or signed URLs are issued. Set the bucket's file-size limit to at least the effective app limit (4 MiB).
5. **Scope.** Sepolia records are scoped by chain, escrow address and deployment anchor hash, so they never mix with local 31337 records in the same database.

## 5. Manifest synchronization

`contracts:sync` (`apps/web/scripts/sync-deployment.mjs`) runs before every build. For Sepolia, and for **every** build with `VERCEL` set, it is strict:

| Situation                                                   | Result                                                                                              |
| ----------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `NEXT_PUBLIC_TRUSTLAYER_CHAIN_ID` unset or `31337` on Vercel | **build fails**: "Vercel builds must target a public network"                                       |
| `11155111.json` missing                                     | **build fails**: "…11155111.json is missing. Deploy and export…"                                    |
| Invalid JSON, wrong chain, RPC URL present, ephemeral, local markers, missing `deploymentBlock`/anchor/addresses | **build fails** with the specific reason |
| Valid                                                       | copied to `public/deployments/11155111.json` and bundled into every API function                   |

The placeholder fallback exists only for local 31337 development. At runtime, the server and browser additionally verify the chain ID, the anchor block hash and every contract's runtime code before any read or write.

**Publishing the verified manifest (after an approved Sepolia deployment):**

```powershell
# From the repository root, after the deployment steps in docs/SEPOLIA_READINESS.md §6
npm.cmd run sepolia:export      # read-only; writes packages/contracts/generated/deployments/11155111.json
git diff --stat                 # only 11155111.json should be new; 31337.json must be unchanged
npm.cmd run compile; npm.cmd test   # sanity (sequential)
$env:NEXT_PUBLIC_TRUSTLAYER_CHAIN_ID='11155111'; $env:NEXT_PUBLIC_TRUSTLAYER_RPC_URL='https://…public…'
npm.cmd --prefix apps/web run build   # local Sepolia-configured build must pass
git add packages/contracts/generated/deployments/11155111.json
git commit -m "Publish verified Sepolia manifest"   # then push (with approval) to the production branch
```

Never edit `11155111.json` by hand and never copy `31337.json` to it. If the export is re-run against the same deployment, it keeps the original anchor block, so existing database records stay in scope.

## 6. Upload and response limits

- Vercel Functions accept at most **4.5 MB** request and response bodies. Uploads and downloads both pass through the authenticated API, which is what keeps files private and hashes their exact bytes. On Vercel the effective file limit is therefore capped at **4 MiB (4,194,304 bytes)** regardless of `UPLOAD_MAX_BYTES` (`VERCEL_BODY_CAP` in `src/lib/server/storage.ts`).
- The UI states the active limit ("Select a non-empty file of at most 4 MiB."). If the platform rejects a body with `413` before the app sees it, the user gets "The file is larger than the hosting upload limit. Choose a smaller file." instead of a generic error.
- Exact-byte SHA-256 hashing, authorization and private storage are unchanged. Larger files would need direct-to-storage signed uploads, which is deliberately **not** implemented: it would bypass the server-side hash and role checks.

## 7. Serverless behaviour

- **Runtime.** All 11 API routes declare `runtime = "nodejs"`; none use Edge.
- **Duration.** Requests are bounded by RPC timeouts (server: 10 s with 1 retry) and the database connect timeout (5 s). The Vercel default function duration is sufficient, so no `maxDuration` is set.
- **RPC load.**
  - Each API request needs fresh on-chain authorization reads: block, participants and jurors.
  - Previously every request also re-verified the whole deployment (chain ID, anchor block and 5 runtime codes ≈ 7 calls). On public networks a successful verification is now reused per function instance for 5 minutes (`src/lib/server/verification-cache.ts`). Failures are never cached, and local chains are still verified every time.
  - Activity history and event queries run in each visitor's **browser** through the bounded paginator, so they do not load the server.
- **Receipts.**
  - Sepolia waits for 2 confirmations (up to 5 minutes).
  - Temporary RPC failures while polling no longer abandon tracking. The browser resumes watching the **same hash** within the original deadline, up to 6 times (`src/lib/blockchain/receipt-wait.ts`). Nothing is ever resent.
  - Receipt timeouts and other errors still end as "unconfirmed — check before retrying".
  - After a page refresh, state is rebuilt from chain reads, and the node's pending-nonce check blocks a duplicate write while the earlier one is unmined.
- **Sessions** are stored in PostgreSQL (opaque IDs), and SIWE nonces are durable and single-use, so nothing depends on instance memory or local disk.
- **Filesystem.** The only file read at runtime is the bundled manifest. Nothing writes to local disk.
- **Cookies.** In production they are `__Host-` prefixed, `Secure`, `HttpOnly`, `SameSite=Strict` and `Path=/`.

## 8. Production security

- **Exact origin.**
  - SIWE verification and every write compare the request `Origin` with `AUTH_ORIGIN`.
  - **Preview deployments** have different URLs. Without production env vars, a preview build fails (no chain ID → "Vercel builds must target a public network").
  - If you ever give Preview its own variables, it can only sign in when `AUTH_ORIGIN` equals that preview's exact URL. Otherwise it fails closed and cannot authenticate against the production origin.
- **No owner credentials at runtime.** Only the restricted login is configured. The app has no migration path in production.
- **Headers** (from `next.config.ts`): `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, a restrictive `Permissions-Policy` and HSTS. The `X-Powered-By` header is removed.
- **Error handling.** API errors return stable codes and messages without stack traces or credentials. Runtime database diagnostics never echo connection strings.
- **Local-only tooling.**
  - The app ships no dev-only routes.
  - The only node-specific RPC method used is a read-only `txpool_content` probe, which degrades gracefully on public RPCs.
  - Anvil and Hardhat methods are used only by local CLI scripts, never by the app.

## 9. Build and deploy commands

Local checks before any deployment (sequential):

```powershell
npm.cmd run compile; npm.cmd test; npm.cmd run typecheck
npm.cmd --prefix apps/web run test:unit
npm.cmd --prefix apps/web run lint; npm.cmd --prefix apps/web run typecheck; npm.cmd --prefix apps/web run format:check
npm.cmd --prefix apps/web run build                       # local build (31337)
# Sepolia-configured build (requires the committed 11155111.json):
$env:NEXT_PUBLIC_TRUSTLAYER_CHAIN_ID='11155111'; $env:NEXT_PUBLIC_TRUSTLAYER_RPC_URL='https://…'; npm.cmd --prefix apps/web run build
```

Deploy (**only with explicit approval**): push the production branch for a Git deployment, or use `vercel deploy --prod` from the repository root after `vercel link`. The CLI honours `.vercelignore`.

## 10. Smoke tests (after the first production deploy)

1. `/` redirects to `/sign-in` and the response headers include HSTS and `X-Frame-Options: DENY`.
2. Connect MetaMask on Sepolia. The deployment check passes and the wrong-network prompt names Sepolia.
3. Sign in (SIWE). The `__Host-` cookie is `Secure` and `HttpOnly`. Sign out, then back in.
4. Profile edit round-trips through the database.
5. Create a small test project, preferably with funds distributed through `sepolia:distribute` (approved runs only). Metadata appears after 2 confirmations.
6. Upload a file under 4 MiB, then download it and compare its hash. A 5 MB file is refused with the size message.
7. A non-participant wallet gets `403` on that project's files.
8. Activity history loads without RPC errors.

## 11. Verification performed (2026-11-30)

- **Clean Vercel-style build.** A scratch copy containing only tracked and unignored files was used: no `sepolia.env`, no `.env.local`, and no root `node_modules`.
  - `npm ci --install-links` in `apps/web` exited 0.
  - The Sepolia build **without** a manifest exited 1 with the missing-manifest message.
  - The build with a structurally valid **test-only** manifest and `VERCEL=1` exited 0:
    - 11 of 11 API routes bundle `11155111.json`, and none bundle a 31337 manifest.
    - 0 client bundles contain server secrets.
    - The public RPC appears in the client bundle.
    - The shared paginator is present in the client bundles.
  - The test manifest existed only in the scratch copy.
- **Tracing.** Next's file tracing already includes the manifest without `outputFileTracingIncludes`. The explicit include is kept as a safeguard.
- **Upload simulation.** Using git's own ignore matcher with `.vercelignore` over every file on disk (excluding `node_modules`), 253 of 4,768 files would upload. No env files, keys, backups or journals would be included; the only `.env`-named files are the placeholder `.env.example` templates.

## 12. Rollback and redeploy

- **Rollback.** In Vercel → Deployments, use **Instant Rollback** or promote a previous production deployment. This involves no rebuild, and the database and contracts are unaffected.
- **Redeploy after env changes.** Use **Redeploy** on the latest production deployment. Environment values are fixed per deployment.
- **New Sepolia deployment.**
  - Never point an old app version at a new deployment. Commit the new manifest and redeploy.
  - Records from the previous deployment stay scoped to its anchor and are not migrated.
- **Database.** Hosting never runs migrations, so rolling back the app never changes the schema.

## 13. Limitations and blockers

**Remaining steps before the first production deploy** (see `docs/PRODUCTION_RELEASE.md`):

1. Commit the verified `11155111.json` and the release changes, then push and merge them into the production branch (with approval).
2. Enter the Production environment variables in Vercel. The current production origin is `https://trustlayer-escrow.vercel.app`. Verify the live deployment with `npm run sepolia:origin-check`.

**Known limitations:**

- **Rate limiting.** Application rate limits are durable and shared across instances: PostgreSQL `auth_rate_limits` covers global, per-wallet, per-challenge and, on Vercel, per-client-IP sign-in limits, plus per-wallet API, download and upload limits (`docs/PRODUCTION_RELEASE.md` §9). They are fixed-window and run inside the app, so Vercel Firewall rate-limit rules for `/api/auth/*` and `/api/files*` are still recommended against floods.
- **CSP.** Only a structural Content-Security-Policy is set (`frame-ancestors`, `base-uri`, `object-src`, `form-action`). A script/style policy needs testing with wallet connectors and is left for a separate change.
- The file size limit is 4 MiB on Vercel. There is no malware scanning and no end-to-end encryption (unchanged from Phase 4B).
- The per-instance verification cache means a public deployment problem can take up to 5 minutes to surface on a warm instance. Per-request participant reads remain live.
- Public RPCs do not expose other accounts' mempools, so stuck-nonce diagnosis is local-only. Sepolia relies on the pending-nonce check.
- The tracked file `packages/contracts/generated/deployments/31337(archived).json` is a historical local anchor. It is excluded from Vercel uploads only by the `31337*` pattern, and builds never read it.

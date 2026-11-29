# Sepolia deployment readiness

Preparation stage only. **Nothing was deployed, no transaction was sent to Sepolia, no test ETH was spent, and no hosted website was published.** Production Solidity, protocol economics, contract interfaces and generated ABIs are unchanged. The local Anvil workflow, its manifest (`31337.json`), backups and tests are preserved.

## 1. Architecture changes

TrustLayer now has an explicit network registry (`packages/contracts/src/names.ts`). Supported networks are **Hardhat Local 31337** (local, resettable, identity-marked) and **Sepolia 11155111** (public). A running app instance serves exactly **one** network, chosen at build time. Local development keeps working with no configuration.

| Layer                          | Local (31337)                                                       | Sepolia (11155111)                                                                                                                                                              |
| ------------------------------ | ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Manifest file                  | `generated/deployments/31337.json` (unchanged)                      | `generated/deployments/11155111.json` (separate; tooling refuses to write a public manifest over `31337.json`)                                                                  |
| Manifest identity              | random chain-identity anchor or Hardhat instance, loopback `rpcUrl` | **finalized** anchor block + exact runtime hashes + recorded `deploymentBlock`; **no RPC URL** (provider URLs embed keys) and no local markers. `parseDeployment` enforces this |
| Browser RPC                    | `http://127.0.0.1:8545`                                             | `NEXT_PUBLIC_TRUSTLAYER_RPC_URL`: HTTPS, credential-free (validated at build)                                                                                                   |
| Server RPC                     | loopback                                                            | `TRUSTLAYER_SERVER_RPC_URL` (may hold a provider key; server-only), falls back to the browser RPC                                                                               |
| Confirmations / receipt window | 1 / 60 s                                                            | 2 / 5 min, 4 s polling, retries                                                                                                                                                 |
| Event-history start            | binary search with `getCode` (needs historical state)               | `deploymentBlock` from the manifest (public non-archive RPCs cannot serve old state)                                                                                            |
| Event queries                  | same paginator, one request per page                                | adaptive `paginateLogs` (10-block providers supported), one multi-address query per chunk, retries/backoff, explicit errors                                                     |
| Stuck-transaction diagnosis    | `txpool_content` + nonce-gap watcher + `dev:drop-queued`            | not used (public mempools are not inspectable); writes are still refused while the wallet's pending nonce exceeds its latest nonce                                              |
| Export                         | `scripts/export-contracts.ts` (unchanged)                           | `scripts/export-public.ts`: read-only, refuses until the deployment is finalized, every read pinned to one block, logs bounded from `deploymentBlock`                           |
| SIWE / sessions                | chain 31337                                                         | chain 11155111. `BackendService` takes the served chain ID; sessions store and check it, so a session from one network is never valid on another                                |
| Explorer links                 | none                                                                | transaction details link to `sepolia.etherscan.io`                                                                                                                              |

Unchanged: `TrustEscrow`, `JurorRegistry`, `DisputeArbitration`, `ProtocolTreasury`, `MockUSD`, the Phase2D Ignition module, ABIs, fees and arbitration rules.

Frontend files touched for network-awareness:

- `lib/blockchain/network.ts` (new), `config.ts`, `deployment.ts`, `errors.ts`, `workflow-controller.ts`, `hooks/use-projects.ts`
- `components/` for labels and explorer links
- `scripts/sync-deployment.mjs` (publishes `<chainId>.json`)

Backend files touched: `lib/server/network.ts` (new), `runtime.ts`, `service.ts`, `validation.ts`.

## 2. Required environment variables

**Hardhat (deployment operator, never committed).** Store them in Hardhat's encrypted keystore. They are resolved only when `--network sepolia` is used.

```powershell
npx.cmd hardhat keystore set SEPOLIA_RPC_URL                # https://… provider URL (may contain your key)
npx.cmd hardhat keystore set SEPOLIA_DEPLOYER_PRIVATE_KEY   # dedicated deployer wallet only
npx.cmd hardhat keystore set ETHERSCAN_API_KEY              # for contract verification
```

(Environment variables with the same names also work for one-off sessions. Never put them in `.env` files inside the repository.)

**Hosted web app (Sepolia build), set in the host's secret manager:**

| Variable                                                                                   | Exposure         | Value                                                              |
| ------------------------------------------------------------------------------------------ | ---------------- | ------------------------------------------------------------------ |
| `NEXT_PUBLIC_TRUSTLAYER_CHAIN_ID`                                                          | public (bundled) | `11155111`                                                         |
| `NEXT_PUBLIC_TRUSTLAYER_RPC_URL`                                                           | public (bundled) | key-free HTTPS endpoint, or a key restricted to your site's origin |
| `TRUSTLAYER_SERVER_RPC_URL`                                                                | server-only      | private provider URL (optional)                                    |
| `AUTH_ORIGIN`                                                                              | server-only      | exact `https://your-host` (no path, no trailing slash)             |
| `DATABASE_URL`                                                                             | server-only      | **restricted runtime login** (not the owner)                       |
| `DATABASE_CA_CERT`                                                                         | server-only      | Supabase root CA                                                   |
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_STORAGE_BUCKET`, `UPLOAD_MAX_BYTES` | server-only      | as today                                                           |
| `NODE_ENV`                                                                                 | —                | `production` (enables `__Host-` Secure cookies)                    |

Do **not** put `DATABASE_MIGRATION_URL` in the hosted runtime environment. Local development needs none of the network variables. `npm run dev` refuses to start if `apps/web/.env.local` sets a non-local chain.

## 3. Sepolia RPC setup

Use two endpoints:

- **Server/deployer RPC:** a provider account (Alchemy/Infura/QuickNode or similar) with an API key, used by Hardhat (`SEPOLIA_RPC_URL`) and optionally the server (`TRUSTLAYER_SERVER_RPC_URL`).
- **Browser RPC:** a public key-free endpoint, or a second provider key locked to your site's origin. Read traffic from every visitor goes here.

Requirements for every TrustLayer RPC (browser, server, deployer):

- `eth_getLogs` **filtered by contract address**. Some public endpoints (e.g. publicnode) reject address-less queries; TrustLayer always filters.
- Any `eth_getLogs` block-range limit is fine. TrustLayer pages event queries through `paginateLogs` (`packages/contracts/src/logs.ts`):
  - it starts with 200-block chunks and shrinks when the provider rejects a range, using the provider's suggested range when given (Alchemy's free tier allows **10 blocks**)
  - it remembers the learned limit, so later queries never re-trigger rejections
  - it retries rate limits and transient failures with bounded exponential backoff (500 ms base, 8 s cap, 4 retries)
  - it de-duplicates by block hash and log index, returns logs in chain order, and stays sequential (paced at 120 ms on public networks) with a hard request budget
  - persistent failures become a clear error in the UI ("rate-limiting…", "could not be reached…"), never an empty history
- The `finalized` block tag (export anchor) and EIP-1559 fee estimation.

Cost of a 10-block limit: one 200-block activity page needs **20 requests** instead of 1. The deployment export needs about 4 × ⌈range ÷ 10⌉ requests, roughly 40–60 for a typical deployment plus finality window. Acceptable, but a provider without the 10-block cap (paid tier, or a key-free endpoint such as publicnode) is faster.

Check the hosted RPCs at any time (read-only, needs no keystore, prints hostnames only):

```powershell
$env:TRUSTLAYER_WEB_ENV_FILE = 'sepolia.env'
npm.cmd run sepolia:rpc-logs
```

For each RPC, the check retrieves a full 200-block window through pagination and reports the detected range limit and request budget. It also proves there are no gaps, duplicates or reordering at chunk boundaries: a 25-block window fetched in chunks must match the same window fetched one block at a time. `sepolia:preflight` runs the same check against the deployer RPC and, with `TRUSTLAYER_WEB_ENV_FILE`, the browser and server RPCs. Before deployment it queries a busy Sepolia contract (WETH) so boundaries see real events; afterwards, TrustLayer's own contracts.

Wallet transactions are sent by MetaMask through its own RPC, not through TrustLayer's.

## 4. Safe wallet setup

- Create a **dedicated deployer** account in MetaMask (or a hardware wallet), used only for this deployment. It becomes the MockUSD holder (all 1,000,000 mUSD), the treasury owner and the one-time configurator.
- Export its private key only into the Hardhat keystore (`keystore set`). Never into a file, chat or environment file in the repo.
- Use **separate** test wallets for client, freelancer and jurors. Jurors must be distinct from the parties (three eligible jurors are needed for a dispute), so plan at least five test wallets.
- MetaMask has Sepolia built in; the app asks users to switch if they are on another network. Sessions are bound to the chain.

## 5. Test ETH requirements

Measured by the preflight rehearsal (actual deployment of the unchanged Phase2D module in-process): **8,512,822 gas** for 5 contracts plus 4 configuration calls. At 2.2 gwei that is ≈ 0.019 ETH. Sepolia fees vary, so the preflight prices it with the live fee and requires **2×** that balance. Practical guidance:

- Deployer: **≥ 0.1 SepoliaETH**. This covers deployment, a possible retry/resume and the distribution transfers (~50k gas each).
- Each test wallet: **≥ 0.02 SepoliaETH** for approvals, funding, submissions, votes and claims.

Get SepoliaETH from a faucet (most require a mainnet balance or account login). Do not buy it.

## 6. Planned deployment commands (for review; not executed)

Run from the repository root in PowerShell, in order. Steps 1–3 and 6 send nothing.

```powershell
# 0. One-time: secrets into the encrypted keystore (see §2)
npx.cmd hardhat keystore set SEPOLIA_RPC_URL
npx.cmd hardhat keystore set SEPOLIA_DEPLOYER_PRIVATE_KEY
npx.cmd hardhat keystore set ETHERSCAN_API_KEY

# 1. Build and test locally (no network)
npm.cmd run compile
npm.cmd test

# 2. Rehearsal: same checks against an in-process chain 11155111
npm.cmd run sepolia:rehearse

# 3. Live preflight (read-only): chain, RPC, deployer balance/nonce, cost, artifacts, conflicts
$env:TRUSTLAYER_DEPLOYMENT_ID = 'trustlayer-sepolia-1'
$env:TRUSTLAYER_WEB_ENV_FILE = 'C:\secure\trustlayer-sepolia.env'   # hosted env file, checked by key only
npm.cmd run sepolia:rpc-logs            # hosted browser/server RPCs: paginated event history works
npm.cmd run sepolia:preflight           # must print READY (asks for the keystore password)

# 4. Deploy the unchanged Phase2D module (SENDS TRANSACTIONS — run only after approval)
npx.cmd hardhat ignition deploy ignition/modules/Phase2D.ts --network sepolia --deployment-id trustlayer-sepolia-1
#    If interrupted, re-run the same command: Ignition resumes from its journal and never redeploys completed steps.
#    Never use --reset on Sepolia.

# 5. Verify source on Etherscan (no state change)
npx.cmd hardhat ignition verify trustlayer-sepolia-1 --network sepolia

# 6. Wait ~15 minutes for finality, then export the manifest (read-only)
$env:TRUSTLAYER_VERIFY_FRESH = 'true'
npm.cmd run sepolia:export              # writes packages/contracts/generated/deployments/11155111.json
Remove-Item Env:TRUSTLAYER_VERIFY_FRESH

# 7. Distribute test mUSD (dry run first; see §8)
$env:TRUSTLAYER_DISTRIBUTION_FILE = 'C:\secure\recipients.json'
npm.cmd run sepolia:distribute          # dry run: prints the plan, sends nothing
$env:TRUSTLAYER_DISTRIBUTION_EXECUTE = 'true'; npm.cmd run sepolia:distribute; Remove-Item Env:TRUSTLAYER_DISTRIBUTION_EXECUTE

# 8. Build the Sepolia web app with the hosted environment (see §9), then smoke-test it
```

**Recovery on Sepolia:**

- A failed or interrupted deploy: re-run step 4 with the same ID. `npx.cmd hardhat ignition status trustlayer-sepolia-1 --network sepolia` shows progress.
- A transaction stuck pending: check it on sepolia.etherscan.io. Wallets may speed up or cancel with the same nonce. Never resend a confirmed action.
- `ignition track-tx` exists for the case Ignition itself asks for.

## 7. Contract verification procedure

`hardhat-verify` (bundled with the toolbox) verifies against Etherscan using `ETHERSCAN_API_KEY`. Two options:

- add `--verify` to step 4
- run step 5 after deployment, which retries safely and verifies all five contracts with their constructor arguments recorded by Ignition

Check that each address shows "Contract Source Code Verified" and that the compiler is 0.8.28 with optimizer 200 runs. The export (step 6) separately proves the deployed runtime bytecode equals the local compiled artifacts.

## 8. MockUSD distribution

`MockUSD` mints a fixed 1,000,000 mUSD to the deployer at construction and has **no mint function**. This is not changed and no faucet contract is added. Test wallets receive ordinary ERC-20 transfers from the deployer through `scripts/distribute-musd.ts`.

Recipients file (keep outside the repo), for example:

```json
[
  { "address": "0xClient…", "musd": "2000" },
  { "address": "0xFreelancer…", "musd": "100" },
  { "address": "0xJuror1…", "musd": "200" },
  { "address": "0xJuror2…", "musd": "200" },
  { "address": "0xJuror3…", "musd": "200" }
]
```

Guardrails (unit-tested):

- **Dry run by default.**
- **Top-up semantics:** a re-run never double-pays.
- Refuses duplicates, the holder itself and protocol contract addresses.
- At most 10,000 mUSD per recipient and 50 recipients per run.
- Refuses if the holder lacks the total, or has a pending transaction.
- Waits for 2 confirmations per transfer and verifies afterwards that every target is met and total supply is unchanged.
- Public networks only; local wallets keep using `npm run provision:wallets`.

## 9. Frontend network selection

Build-time configuration (`apps/web/.env.example` documents it):

- No variables → local chain 31337 (today's behaviour).
- `NEXT_PUBLIC_TRUSTLAYER_CHAIN_ID=11155111` plus `NEXT_PUBLIC_TRUSTLAYER_RPC_URL` → Sepolia build. The build fails fast if the RPC is not HTTPS or contains credentials.

What changes in a Sepolia build:

- `contracts:sync` publishes `public/deployments/11155111.json`, and the app loads that file. Since the Vercel hosting stage, a Sepolia (or any Vercel) build **fails** if `packages/contracts/generated/deployments/11155111.json` is missing or structurally invalid, instead of shipping a placeholder; see `docs/VERCEL_DEPLOYMENT.md`.
- The app refuses a manifest for any other chain.
- The wallet is asked to switch to Sepolia, with labels naming it.
- Transactions get explorer links.
- Gas errors point to a Sepolia faucet.

Verified: a production build with Sepolia settings compiles and serves `/sign-in`. Client bundles contain the public RPC and no server secrets.

## 10. Backend deployment isolation

PostgreSQL rows were already scoped per deployment (`deployments.chain_id + escrow_address + anchor_hash`). This stage adds:

- SIWE messages and sessions bound to the served chain: a local session is rejected by a Sepolia server and vice versa.
- Request scopes must name the served chain.

Every metadata or file request is still re-authorized against the active manifest and live chain participants. A request for another deployment's scope returns `409 deployment_changed`. Local and Sepolia deployments can therefore share one database without crossing over, but **a separate Supabase project for the public environment is recommended**.

The restricted runtime-role check (`db:runtime:check`) **passes** with the current local configuration (it previously failed). Re-run it against the hosted environment's own `DATABASE_URL`.

## 11. Known security limitations

- Contracts are **unaudited**. Sepolia is for testing only; nothing here is suitable for real funds.
- The deployer is the treasury owner and holds all mUSD. Protect that key and consider transferring treasury ownership to a multisig before any public use.
- Juror selection is deterministic rotation, not randomness. On a public chain participants can predict assignments; not Sybil-resistant.
- MockUSD is freely transferable test value. Anyone with mUSD can create projects; spam or griefing is possible.
- Browser RPC usage is public. Rate limits, CORS and origin restrictions are the provider's.
- API rate limiting is database-backed and shared across instances. It covers global, per-wallet, per-challenge and, on Vercel, per-client-IP sign-in limits, plus per-wallet API, download and upload budgets (see `docs/PRODUCTION_RELEASE.md` §9). Edge (Firewall) rate limiting, monitoring, alerting and backups for the hosted database and Storage are not yet in place.
- No malware scanning or end-to-end encryption of private files (unchanged).
- The UI's 2-confirmation rule is a UX threshold. Exports anchor at a finalized block, but individual app actions may in rare cases be reorganized after showing "confirmed".
- Actual MetaMask-on-Sepolia flows are not automated; manual testing is required after deployment.

## 12. Final deployment checklist

- [ ] Review this document and the diff; approve the deployment explicitly.
- [ ] Dedicated deployer wallet created; secrets in the Hardhat keystore only.
- [ ] Deployer funded (≥ 0.1 SepoliaETH); test wallets funded with SepoliaETH.
- [ ] `npm.cmd run compile`, `npm.cmd test`, `npm.cmd run sepolia:rehearse` pass.
- [ ] `npm.cmd run sepolia:preflight` prints **READY** with the hosted env file.
- [ ] Deploy (step 4), verify (step 5), wait for finality, export (step 6); `11155111.json` created, `31337.json` unchanged.
- [ ] Distribute test mUSD (dry run, then execute).
- [ ] Hosted env: chain 11155111, HTTPS `AUTH_ORIGIN`, restricted `DATABASE_URL`, server-only secrets, no `DATABASE_MIGRATION_URL`.
- [ ] Build the Sepolia web app; verify sign-in, project creation, funding, delivery, approval, a dispute with three jurors, finalization and reward claims manually with MetaMask.
- [ ] Separate approval before publishing the website.

## 13. Verification results

Executed 2026-11-29 on Windows (Node 25.6.1, Hardhat 3.22.0, Anvil 1.7.1, Chrome). No Sepolia RPC or key was configured or used. Every Sepolia-path check ran against the in-process `sepoliaRehearsal` chain (ID 11155111) or the public, key-free endpoint used only in a build (no transactions).

| Command / check                                                               | Result                                                                                                                                                                                                                                                                                                                                                          |
| ----------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm.cmd run compile`                                                         | exit 0 (no Solidity changes)                                                                                                                                                                                                                                                                                                                                    |
| `npm.cmd test`                                                                | **211 passing** (200 existing + 11 new in `test/SepoliaReadiness.ts`: rehearsal deployment, finalized-anchor public export, manifest rules, overwrite protection, MockUSD distribution, journal parsing, preflight rules)                                                                                                                                       |
| `npm.cmd run typecheck` (root)                                                | exit 0                                                                                                                                                                                                                                                                                                                                                          |
| `npm.cmd --prefix apps/web run test:unit`                                     | **266 passed**, 0 failed (9 new in `unit/network.test.ts`: network resolution, credential-free RPC, local build refusing a Sepolia manifest, SIWE/session chain binding, cross-chain message rejection, cross-deployment scope rejection)                                                                                                                       |
| App `lint`, `typecheck`, `format:check`, `build` (local)                      | all exit 0                                                                                                                                                                                                                                                                                                                                                      |
| Production build with `NEXT_PUBLIC_TRUSTLAYER_CHAIN_ID=11155111` + public RPC | exit 0; `/sign-in` served 200; client bundles contain the public RPC and **no** server secrets (service-role key, database URL, CA certificate); `public/deployments/11155111.json` is a setup placeholder; `31337.json` unchanged                                                                                                                              |
| Full browser suite (desktop/tablet/mobile)                                    | **369 passed (8.3 min)**. An earlier run on a heavily loaded machine (42.7 min) had 35 timeout failures that all passed when re-run. A second run had 2 failures from a racy selector in `wallet.spec.ts` (the signed-in address also appears as the fixture's treasury owner); it was scoped to the "Wallet and session" region and passed 15/15 when repeated |
| Four `verify-*-workflow.ts` EVM integrations                                  | escrow, arbitration, backend, files PASS                                                                                                                                                                                                                                                                                                                        |
| `npm.cmd run verify:nonce` (real disposable Anvil)                            | PASS                                                                                                                                                                                                                                                                                                                                                            |
| `npm.cmd run sepolia:rehearse` with the local env file                        | Rehearsal deployment 8,512,822 gas; chain/RPC/finality/fees/logs/deployer/artifacts/manifest isolation PASS; correctly **NOT READY** for the local env (chain ID unset, no browser RPC, HTTP origin)                                                                                                                                                            |
| `npm.cmd --prefix apps/web run db:runtime:check` (read-only)                  | **passed**: restricted runtime-role permissions are now in place                                                                                                                                                                                                                                                                                                |
| `npm.cmd run dev:status`                                                      | local chain stopped, latest backup at block 28; untouched                                                                                                                                                                                                                                                                                                       |
| `git diff --check`                                                            | clean                                                                                                                                                                                                                                                                                                                                                           |

**Blockers before an actual Sepolia deployment:**

1. Explicit approval.
2. A Sepolia RPC provider account and `SEPOLIA_RPC_URL` in the keystore.
3. A funded dedicated deployer key in the keystore.
4. `ETHERSCAN_API_KEY`.
5. A hosted environment file that passes `sepolia:preflight`: HTTPS `AUTH_ORIGIN`, a key-free browser RPC, chain ID 11155111, no owner URL.

### RPC compatibility fix (2026-11-29)

Root cause, confirmed with a read-only probe (hostnames only): the configured Alchemy endpoints reject `eth_getLogs` spans over 10 blocks (HTTP 400, `-32600`, "Under the Free tier plan… up to a 10 block range"). The old preflight check asked for `latest − 10 … latest`, which is 11 blocks inclusive. More importantly, the app's 200-block history pages and the export's deployment-range event reads would also have failed on that provider. The key-free browser endpoint (publicnode) instead rejects `eth_getLogs` without an address filter. TrustLayer always filters, and the check now does too.

| Check                                                              | Result                                                                                                                                                                                                                                                                                                       |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `npm.cmd run sepolia:rpc-logs` (live, read-only)                   | browser RPC (publicnode): 200-block window in 1 request, no limit detected, boundaries consistent. Server RPC (Alchemy free tier): **10-block limit learned automatically**, 200-block window in 21 requests (1 rejected + 20), boundaries consistent (chunked = single-block). Both returned identical logs |
| `npm.cmd test`                                                     | **231 passing** (19 new in `test/LogPagination.ts`; 1 new constrained-provider export test in `test/SepoliaReadiness.ts`)                                                                                                                                                                                    |
| `npm.cmd --prefix apps/web run test:unit`                          | **268 passed**, 0 failed (2 new in `unit/history.test.ts`; 2 existing history tests updated to the single multi-address query while asserting the same page bounds, contract coverage and density guard)                                                                                                     |
| Root and app typecheck, lint, format, build                        | all pass                                                                                                                                                                                                                                                                                                     |
| Browser suite                                                      | Targeted run of all affected specs (arbitration, escrow, files, confirmation): **162 passed**. Final full run: 364 passed, 5 failed — all desktop `arbitration.spec` waits for "Confirmed" (receipt path, unchanged), and `arbitration.spec` desktop ×3 then passed **72/72**                                |
| Four EVM integration workflows, `verify:nonce`, `sepolia:rehearse` | pass                                                                                                                                                                                                                                                                                                         |

Not run here: `npm.cmd run sepolia:preflight` against the real deployer RPC needs the interactive keystore password; run it yourself.

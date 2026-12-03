# TrustLayer Sepolia production release

This is the release handover for the first public TrustLayer deployment: the Next.js app on Vercel, backed by the verified Sepolia contracts, Supabase PostgreSQL and private Supabase Storage.

**Status (2026-11-30):** release-ready. Contracts are deployed and verified. The production build, environment and security checks pass. Nothing has been deployed to Vercel yet. **Testnet only:** MockUSD has no value.

## 1. Verified deployment

| Item              | Value                                          |
| ----------------- | ---------------------------------------------- |
| Network           | Ethereum Sepolia, chain ID `11155111`          |
| Deployment ID     | `trustlayer-sepolia-1`                         |
| Deployment block  | `12237943`                                     |
| Finalized anchor  | block `12237989`, hash `0x9ee6f21c23e68e53a3e11b1a18aa49898c0a56ae0363ba1185fcad783d918d2b` |
| Manifest          | `packages/contracts/generated/deployments/11155111.json` |

| Contract           | Address                                      |
| ------------------ | -------------------------------------------- |
| MockUSD (mUSD)     | `0xDC05e159060B8731c24c262c29187975A6b04257` |
| TrustEscrow        | `0xCB294CCC64c8ABBF1117F5A0db1f1E4A6bc53Ca3` |
| JurorRegistry      | `0x8eBE029f4e99F2250D76173AA4f53c1B6e5866b6` |
| DisputeArbitration | `0xA17577Ccf36C0510f38DB34e2eCD0aA8754dC240` |
| ProtocolTreasury   | `0x9dCa02aAbcF02241548297877302F855eF0B0B2f` |

Treasury owner and the one-time configurators: `0x534fc2479f4FE084FdF966e0981BDc905C24F4b6` (the deployer).

Source verification: Etherscan and Sourcify verified. Blockscout returned HTTP 429 (rate limited); this is non-blocking and can be retried later.

### Read-only verification

`npm run sepolia:verify` (`scripts/verify-public-deployment.ts`) re-checks the deployment against the live chain. It sends no transactions and needs no keystore. Latest result: **PASSED**.

- **Addresses:** all five manifest addresses equal the table above.
- **Manifest content:** chain `11155111`, non-ephemeral, and no RPC URL or local-chain markers. ABI hashes equal the generated ABIs.
- **Anchor:** the anchor block hash matches and the block is finalized.
- **Runtime code:** the bytecode hash of all five contracts equals the manifest, and the bytecode equals the compiled artifacts (immutables masked).
- **Wiring:** all 12 cross-contract references form the expected graph. The escrow uses ProtocolTreasury, and arbitration is configured.
- **Authorities:** the treasury owner and configurators equal the manifest authorities.
- **Economics:**
  - 1% service fee
  - 15 mUSD dispute fee (12 juror / 3 treasury) and 4 mUSD juror reward
  - 100 mUSD minimum stake and 3 jurors
  - 7-day acceptance, 48-hour grace and 72-hour review windows
  - 12-hour response and 24-hour voting periods
  - total supply 1,000,000 mUSD
- **Accounting at release:** escrow, registry, treasury and arbitration all hold 0 mUSD with 0 liabilities. No projects or disputes exist yet.
- **Test wallets:** all five hold their planned mUSD (2,000 / 100 / 200 / 200 / 200) and 0.05–0.155 SepoliaETH.

The public browser RPC is not an archive node. Contract code at the historical anchor was therefore not re-read; the app never needs archive state. The anchor block header was verified.

## 2. Production architecture

```
Browser (MetaMask) ──HTTPS──► Vercel: Next.js app (apps/web)
   │  public RPC (reads, receipts, event history)      │ Node.js API routes (11)
   ▼                                                    ├─► Supabase Postgres (transaction pooler :6543, trustlayer_app, TLS + CA)
Sepolia ◄──────────── server RPC (authorization reads) ─┤
   ▲                                                    └─► Supabase Storage (private bucket, service role, server-mediated)
   └── wallet-signed transactions (the server never signs)
```

- **Authority boundary:** the chain is the only financial authority. The database holds profiles, sessions, project text and file records only.
- **Authorization:** every private API call re-checks the deployment identity and the caller's live on-chain role (participant or assigned juror).
- **Sign-in:** SIWE with durable single-use nonces and opaque database sessions. Cookies are `__Host-` prefixed, `Secure`, `HttpOnly` and `SameSite=Strict`.

## 3. Final Vercel configuration

| Setting | Value |
| --- | --- |
| Project | `trustlayer-sepolia` |
| Framework preset | Next.js |
| Root Directory | `apps/web` |
| Include source files outside the Root Directory | Enabled |
| Install command | `npm ci --install-links` (from `apps/web/vercel.json`) |
| Build command | `npm run build` (from `apps/web/vercel.json`) |
| Output directory | default (`.next`) |
| Node.js version | 22.x (Project → Settings → Build and Deployment) |
| Production domain | `https://trustlayer-escrow.vercel.app` (the previous `https://trustlayer-sepolia.vercel.app` 301-redirects to it) |
| Production branch | `main`, or whichever branch you merge the release into |

Recommended, done manually in the Vercel dashboard:

- **Deployment Protection:** enable *Vercel Authentication* for **Preview** deployments. Previews fail closed anyway (§4), but this also hides them.
- **Firewall:** add rate-limit rules (see §9).

## 4. Environment variables (Production scope only)

Enter these in Project → Settings → Environment Variables, scoped to **Production** only, and mark the secrets **Sensitive**. Values come from the local hosted env file (`sepolia.env`). Paste them in the dashboard; never put them on a command line or in a commit.

| Variable | Kind | Validated value / rule |
| --- | --- | --- |
| `NEXT_PUBLIC_TRUSTLAYER_CHAIN_ID` | public | `11155111` |
| `NEXT_PUBLIC_TRUSTLAYER_RPC_URL` | public | HTTPS, credential-free (`ethereum-sepolia-rpc.publicnode.com`) |
| `TRUSTLAYER_SERVER_RPC_URL` | **secret** | HTTPS provider URL containing a key (Alchemy); server-only |
| `AUTH_ORIGIN` | server | exactly `https://trustlayer-escrow.vercel.app` |
| `DATABASE_URL` | **secret** | `trustlayer_app` login, Supabase transaction pooler port `6543`, no `ssl*` query parameters |
| `DATABASE_CA_CERT` | **secret** | Supabase CA as PEM text |
| `SUPABASE_URL` | server | project URL |
| `SUPABASE_SERVICE_ROLE_KEY` | **secret** | server-only |
| `SUPABASE_STORAGE_BUCKET` | server | the existing private bucket |
| `UPLOAD_MAX_BYTES` | server | optional; the effective limit on Vercel is 4 MiB |
| `DATABASE_POOL_MAX` | server | optional; default 3 |

**Do not add:**

- `NODE_ENV` (Vercel sets it; leave it out even though `sepolia.env` contains it)
- `VERCEL`
- `DATABASE_MIGRATION_URL`
- `SEPOLIA_RPC_URL`, `SEPOLIA_DEPLOYER_PRIVATE_KEY`, `ETHERSCAN_API_KEY`
- `TRUSTLAYER_DISTRIBUTION_EXECUTE`
- any Anvil or local values

Validation performed against the real hosted values (values were never printed):

- All rules in the table hold.
- `npm --prefix apps/web run db:runtime:check` against the hosted URL passed: `SELECT 1` succeeded and the restricted runtime-role permissions check passed.
- TLS uses `rejectUnauthorized: true` with the configured CA.
- The storage bucket exists and is **private**. Its 10 MiB size limit is at least the app limit, and it restricts uploads to 4 MIME types.
- None of the excluded deployment or migration secrets is present.
- Event-log pagination passes on both RPCs: the browser RPC is uncapped, and Alchemy's 10-block cap is handled.

**Preview deployments.** Preview builds get no variables, so they fail at the manifest check and never run. If you ever configure Preview variables, sign-in only works when `AUTH_ORIGIN` equals that exact preview URL; it cannot authenticate against production.

## 5. Git commit and deployment procedure

Run from the repository root in PowerShell, only when you approve.

```powershell
# 1. Final local checks (sequential)
npm.cmd run compile; npm.cmd test; npm.cmd run typecheck
npm.cmd --prefix apps/web run test:unit
npm.cmd --prefix apps/web run lint; npm.cmd --prefix apps/web run typecheck; npm.cmd --prefix apps/web run format:check
$env:TRUSTLAYER_WEB_ENV_FILE='sepolia.env'; npm.cmd run sepolia:verify

# 2. Stage exactly the release files (never sepolia.env, recipients.json, .env.local, .local-chain, ignition/deployments)
git add .gitignore .vercelignore package.json AGENTS.md README.md `
  docs/PRODUCTION_RELEASE.md docs/VERCEL_DEPLOYMENT.md docs/SEPOLIA_READINESS.md `
  scripts/verify-public-deployment.ts `
  packages/contracts/generated/deployments/11155111.json `
  apps/web/next.config.ts apps/web/src/lib/server/api.ts apps/web/src/lib/server/runtime.ts `
  apps/web/src/lib/server/service.ts apps/web/unit/backend.test.ts apps/web/unit/hosting.test.ts
git status --short          # confirm: nothing else staged, no env/secret files
git diff --cached --stat

# 3. Commit and push the feature branch
git commit -m "Publish verified Sepolia manifest; production rate limits and release docs"
git push origin arbitration-protocol

# 4. Merge into the production branch (opens a PR; merging triggers the Vercel production build)
gh pr create --base main --head arbitration-protocol --title "Sepolia production release" --body "See docs/PRODUCTION_RELEASE.md"
```

Then, in Vercel:

1. Import the GitHub repository as `trustlayer-sepolia` with the settings in §3.
2. Add the Production variables in §4.
3. Merge the PR, or deploy `main`.
4. Watch the build log for `Published the deployment manifest for chain 11155111 (trustlayer-sepolia-1)`.

**Without Git:** from the repository root, run `vercel link`, then `vercel deploy --prod`. The CLI honours `.vercelignore`; a simulated upload contained 255 files and no env files, keys, backups or journals.

**Keep a backup** of `ignition/deployments/trustlayer-sepolia-1/` and `sepolia.env` outside the repository. Both are deliberately unversioned. The Ignition journal is the only resumable record of the Sepolia deployment.

## 6. Production smoke test (about 15 minutes, no transactions)

1. Open `https://trustlayer-escrow.vercel.app`. You are redirected to `/sign-in`. The header shows "Sepolia testnet · MockUSD has no real value".
2. Check the response headers (DevTools → Network): HSTS, `X-Frame-Options: DENY`, a CSP with `frame-ancestors 'none'`, and no `X-Powered-By`.
3. `GET /api/auth/session` returns `{"configured":true,"session":null}`. If it returns 503, check `DATABASE_URL` and the CA.
4. Connect MetaMask on another network. The app asks you to switch to Sepolia and makes no reads until you do.
5. Sign in. Exactly one signature request appears. Afterwards the cookie is `__Host-tl_session`, `Secure`, `HttpOnly` and `SameSite=Strict`.
6. The dashboard loads balances (for example 2,000 mUSD for the client wallet). Transactions → History shows activity without RPC errors.
7. Edit and save the profile, reload, and confirm the change persisted. Sign out, then sign back in.
8. Visit the app from a different origin (for example a preview URL): API writes are rejected with `origin_rejected`.

## 7. Five-wallet acceptance test

**Wallet roles** (the five funded test wallets listed in your local `recipients.json`):

| Role | Wallet | Starting mUSD | Used for |
| --- | --- | --- | --- |
| A Client | first wallet | 2,000 | funds two projects (2 × 100) and pays one 15 mUSD dispute fee |
| B Freelancer | second wallet | 100 | delivers both projects |
| C, D, E Jurors | remaining three | 200 each | each stakes 100 |

Every wallet needs SepoliaETH for gas. The client has only 0.05 ETH, which is enough for about 10 transactions at normal Sepolia fees. Top it up from a faucet if gas spikes.

**Timeline.** The protocol's windows are real time on Sepolia and cannot be shortened:

- 12-hour response window after a dispute opens
- 24-hour voting window after that
- finalization only strictly after the voting deadline

Plan the test over **three days**: Day 1 for steps 1–6, Day 2 (≥ 12 h after opening) for step 7, and Day 3 (> 36 h after opening) for steps 8–9. Steps 10–11 can be done any time. Never attempt to manipulate block timestamps.

Record each transaction hash as you go; step 11 checks them on Etherscan. Each step lists the expected result.

### Day 1

1. **MetaMask connection and SIWE (all five wallets).** Import or select each wallet in MetaMask, connect it to the app, switch to Sepolia and sign in.
   - Each sign-in prompts exactly one signature, and no transaction.
   - The session is bound to that wallet: switching MetaMask accounts hides the previous session until you sign in again.
2. **Juror registration and staking (C, D, E).** Under Juror, *Register*, then *Approve* exactly 100 mUSD, then *Deposit stake* of 100 mUSD.
   - Expect three transactions per juror.
   - Each juror then shows as Eligible with 100 mUSD available stake.
   - Do this before step 5: opening a dispute requires three eligible jurors who are not participants.
3. **Client project creation and funding (A).** Create **Project P1** with freelancer = B and one milestone of 100 mUSD, with a short title and description.
   - *Create* is one transaction. The metadata syncs after 2 confirmations, and the project ID (zero-based) appears.
   - Then *Approve* exactly 100 mUSD, then *Fund*. The escrow balance goes up by 100 mUSD.
   - Repeat for **Project P2** (same freelancer, one 100 mUSD milestone).
4. **Freelancer acceptance and private deliverable upload (B).**
   - *Accept* P1 and P2; acceptance is allowed within 7 days of creation.
   - On P1's milestone, attach a deliverable file under 4 MiB and *Submit*. The submitted hash is the file's exact-byte SHA-256, and the file is associated with the submission receipt.
   - Submit a deliverable on P2 the same way.
5. **Milestone approval and payment settlement (A, P1).** Open the P1 deliverable and confirm it downloads and its integrity check passes, then *Approve*.
   - B receives 99 mUSD.
   - ProtocolTreasury `totalServiceFeesReceived` rises by 1 mUSD.
   - P1 shows Completed, and escrow liability falls by 100.
6. **Dispute opening (A, P2).** Within P2's 72-hour review window, *Approve* exactly 15 mUSD for arbitration, then *Open dispute* with a public evidence hash. Optionally attach supplementary evidence files before the response deadline.
   - A's balance falls by 15 mUSD.
   - The P2 milestone shows Frozen.
   - The case page shows dispute ID `0`, jurors C, D and E, and each juror's available stake falls to 0 (100 locked).
   - Note the response and voting deadlines shown on the case page.
7. **Dispute response (B, Day 1, before the response deadline).** Submit one response hash.
   - It is recorded once; a second response, or a response from A or C, is not offered or is rejected.

### Day 2: at least 12 hours after opening, before the voting deadline

8. **Three-juror voting (C, D, E).** Each juror casts one vote. For a decisive outcome, use two *Freelancer wins* and one *Split*.
   - Votes are public, and each juror can vote only once.
   - Voting before the response deadline is not offered.

### Day 3: after the voting deadline

9. **Dispute finalization (any wallet, for example C).** *Finalize*. With the votes above, the ruling is *Freelancer wins* (two-vote majority, no fallback):
   - B receives 99 mUSD and the treasury 1 mUSD service fee.
   - The treasury receives 3 mUSD from the dispute fee; 12 mUSD is reserved for jurors.
   - All three stakes unlock (available stake returns to 100).
   - The app shows the stored on-chain ruling; it never computes one.
10. **Juror reward claims (C, D, E).** Each juror *Claims* their 4 mUSD reward.
    - Each juror's balance rises by 4 mUSD; a second claim is not possible.
    - Arbitration `reservedJurorRewards` returns to 0.

### Any time after step 6

11. **Unauthorized private-file access rejection.**
    - Signed in as C (a juror who is not a participant in P1), request P1's deliverable through `/api/files/<id>?…` or by opening P1. The response is **403**.
    - Signed out, the same request returns **401**.
    - As C, P2's case evidence *is* readable, because C is an assigned juror.
    - The object URL never appears in any response.
12. **Etherscan transaction verification.** For each recorded hash, open `https://sepolia.etherscan.io/tx/<hash>`:
    - status Success
    - `to` is the expected contract
    - decoded method name
    - token transfers matching the amounts above
    - for example, `openDispute` shows a 15 mUSD transfer A → DisputeArbitration
    - the finalization transaction shows 99 mUSD to B and 1 mUSD + 3 mUSD to ProtocolTreasury

    Confirm the contract pages show verified source.

**Expected final balances (mUSD):**

| Wallet | Start | Change | Final |
| --- | --- | --- | --- |
| A | 2,000 | −200 funded, −15 dispute fee | 1,785 |
| B | 100 | +99 (P1), +99 (P2) | 298 |
| C, D, E | 200 each | −100 stake, +4 reward | 104 each, with 100 still staked |

Treasury `availableRevenue` ends at 1 + 1 + 3 = 5 mUSD. Re-run `npm run sepolia:verify` afterwards: all accounting checks must still pass.

## 8. Troubleshooting

| Symptom | Likely cause and fix |
| --- | --- |
| Build fails with "Vercel builds must target a public network" | `NEXT_PUBLIC_TRUSTLAYER_CHAIN_ID` is not set for this environment. Set it to `11155111` for Production. |
| Build fails with "11155111.json is missing or invalid" | The manifest was not committed or was edited. Restore the committed file; never hand-edit it. |
| Build fails with `Can't resolve 'viem'` | The install command is not `npm ci --install-links`, or the Root Directory is wrong. |
| `/api/*` returns 503 `backend_unavailable` | Database or RPC unreachable. Check `DATABASE_URL` (port 6543, no `sslmode`), `DATABASE_CA_CERT`, `TRUSTLAYER_SERVER_RPC_URL`, and the Supabase and Alchemy status pages. |
| Sign-in says "Request origin is not allowed." | The **running** deployment's `AUTH_ORIGIN` does not exactly equal the browser origin. Run `npm run sepolia:origin-check` (§8.1). Vercel's function logs show `TrustLayer request origin rejected` with the received and expected origins. |
| 409 `deployment_changed` | The browser is loading an old build or manifest. Hard refresh. |
| "Deployment validation failed" in the browser | The browser RPC returned a different chain or block. Check `NEXT_PUBLIC_TRUSTLAYER_RPC_URL` and MetaMask's network. |
| 429 "this network" / "this wallet" | App rate limit (§9). Wait 5 minutes. |
| Upload 413 or "hosting upload limit" | The file is over 4 MiB. Use a smaller file. |
| Transaction shows "unconfirmed" | Confirmation could not be established. Check the hash on Etherscan before retrying; never resend blindly. A second write is blocked while one is pending. |
| Activity history error (not empty) | The RPC is rate-limiting. Retry; this is never reported as "no history". |

### 8.1 Changing the production domain

`AUTH_ORIGIN` is a server **runtime** variable. Vercel snapshots environment variables into each deployment when it is created, so editing a variable changes nothing until a **new** production deployment is serving the domain. SIWE messages are bound to the origin's host, so a sign-in message issued under the old domain can never be used on the new one.

1. Vercel → Settings → Domains: add the new domain, then set the old one to redirect (301) to it.
2. Vercel → Settings → Environment Variables:
   - Edit the **Production** `AUTH_ORIGIN` to the exact new origin (`https://…`, no trailing slash, no path, no wildcard).
   - Check that there is exactly one `AUTH_ORIGIN` entry that includes Production, and no team-level shared variable that also sets it.
3. Create a **new** production deployment, with *Use existing Build Cache* unchecked, and make sure it is the one assigned to the domain. For example, Deployments → latest Production → ⋯ → Redeploy (target Production), or push a commit to the production branch. Promoting or instantly rolling back to an *older* deployment restores that deployment's old `AUTH_ORIGIN`.
4. Update `AUTH_ORIGIN` in the local hosted env file (`sepolia.env`) and verify read-only:

   ```powershell
   $env:TRUSTLAYER_WEB_ENV_FILE='sepolia.env'
   npm.cmd run sepolia:origin-check -- --previous https://old-domain.example
   ```

   This expects three results: the new origin is accepted (it stops at 401 "unauthenticated"), an unrelated origin and the previous origin are rejected (403), and the old domain redirects. It sends no cookies, signatures or transactions and writes nothing.
5. Sign in with MetaMask. The signature request must name the new domain. Existing sessions on the old domain end; users sign in again.

**Rollback.**

- In Vercel → Deployments, use *Instant Rollback* or promote the previous deployment. This involves no rebuild.
- Contracts and database are unaffected; the app never migrates the schema.
- After changing variables, use *Redeploy*.
- To withdraw the app entirely, pause the project or remove its domain.
- There is no contract-side kill switch: funds in escrow remain governed only by the contract rules.

## 9. Security and abuse protection

All limits below are enforced in PostgreSQL (`trustlayer.auth_rate_limits`, hashed bucket keys, fixed 5-minute windows), so they are shared across all serverless instances.

**Sign-in:**

| Limit | Per 5 min |
| --- | --- |
| Nonce requests, global | 400 |
| Nonces issued, global | 300 |
| Nonces per wallet | 10 |
| Verify requests, global | 800 |
| Verifications, global | 600 |
| Verifications per challenge | 10 |
| Per client IP (nonce and verify separately) | **30**, checked *before* the global budgets so one source cannot exhaust sign-in for everyone |

The per-IP limit applies only on Vercel. The IP comes from the platform-overwritten `x-real-ip` / `x-vercel-forwarded-for` headers, never from a client-controlled `X-Forwarded-For`. IPv6 clients are grouped by `/64`.

**Authenticated API:** **600** calls per wallet, and **120** file downloads or integrity checks per wallet. These bound the database and RPC work any one wallet can cause.

**Uploads:** 40 per wallet; 20 files per wallet per milestone; 4 MiB each; exact SHA-256 hashing. Uploads never overwrite existing objects.

**RPC:**

- Server verification of the deployment is cached for 5 minutes per instance; per-request role reads stay live.
- Server RPC calls time out after 10 s with 1 retry.
- Browser event history is paginated, rate-limited and bounded.

**Manual Vercel Firewall configuration (recommended).** These rules stop floods before they reach a function or the database.

- **Rate limit** `/api/auth/*`: for example 60 requests per minute per IP, action Deny or Challenge.
- **Rate limit** `/api/files*`: for example 120 requests per minute per IP.
- Keep **Attack Challenge Mode** available for incidents.

Plan availability of rate-limit rules varies; the app-level limits above apply regardless.

**Operational maintenance (owner, outside Vercel).** Rate-limit rows accumulate. Periodically, as the database owner, run the cleanup in `docs/PHASE4A.md`:

```sql
DELETE FROM trustlayer.auth_rate_limits WHERE window_start < now() - interval '1 day';
```

Do this from the Supabase SQL editor or a scheduled `pg_cron` job. The app's restricted role is not given delete rights for this.

**Review summary:**

- **Session cookie:** `__Host-` prefixed, `Secure`, `HttpOnly`, `SameSite=Strict`, `Path=/`. Opaque tokens are stored only as hashes. Sessions are bound to chain 11155111.
- **Cross-origin:** no CORS. Writes require an exact `Origin` equal to `AUTH_ORIGIN`, and `Sec-Fetch-Site: cross-site` is rejected. `SameSite=Strict` keeps cookies off cross-site GETs.
- **Cross-deployment authorization:** every request scope (chain, escrow address, anchor hash) must match the verified active deployment, or it gets 409. Records are scoped to the anchor.
- **Private files:**
  - Access requires a live on-chain role: participants, or assigned jurors for case evidence.
  - Object paths are random UUIDs, the bucket is private, and bytes are served only through the API with `Content-Security-Policy: default-src 'none'; sandbox` and download disposition.
- **Headers:** HSTS, `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy`, `Permissions-Policy`, a structural CSP (`frame-ancestors 'none'; base-uri 'self'; object-src 'none'; form-action 'self'`), and no `X-Powered-By`.
- **Errors:** stable codes and safe messages. Database and RPC failures return a generic 503 without connection strings, SQL or stack traces.
- **Testnet warnings:** the shell and sign-in screens name "Sepolia testnet" and state "MockUSD has no real value".
- **Secrets:**
  - No secret values appear in client bundles: 7 configured values were scanned with 0 hits.
  - No secret values exist anywhere in the working tree or the git history: 14 values were scanned with 0 hits.
  - Only `.env.example` templates are tracked.

## 10. Known limitations

- **No script-level CSP.** Wallet connectors need a tested nonce-based policy.
- **Fixed-window limits.** A client can burst at a window boundary. Global sign-in budgets can still be exhausted by a distributed attacker; the Firewall rules are the defence.
- **Files:**
  - limited to 4 MiB on Vercel
  - no malware scanning
  - no end-to-end encryption
  - a deliverable is readable by both participants and, in a dispute, by the three assigned jurors
- **Rate-limit table grows** until the owner cleanup runs.
- **Stuck-transaction diagnosis is local-only.** On Sepolia the app relies on the pending-nonce check and Etherscan.
- **The browser RPC is shared and public.** Heavy use can be rate-limited by the provider. History then shows an error, never false emptiness.
- **Delayed failure detection.** The 5-minute verification cache means a deployment problem can take up to 5 minutes to show on a warm instance. Sepolia contracts are immutable, so this only matters for RPC misconfiguration.
- **No security audit.** The contracts and API have not been independently audited. Use this deployment for testing only, with test tokens.

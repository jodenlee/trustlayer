/**
 * Read-only Sepolia deployment readiness check. Sends no transactions.
 *   npx.cmd hardhat run scripts/sepolia-preflight.ts --network sepolia
 * Optional environment:
 *   TRUSTLAYER_DEPLOYMENT_ID   planned Ignition deployment ID (default trustlayer-sepolia-1)
 *   TRUSTLAYER_WEB_ENV_FILE    hosted web env file to check by key (values never printed)
 * `--network sepoliaRehearsal` runs the same checks against an in-process
 * simulation with Sepolia's chain ID (no network access).
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { parseEnv } from "node:util";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { network } from "hardhat";
import { createPublicClient, formatEther, http, keccak256, toHex } from "viem";
import phase2D from "../ignition/modules/Phase2D.js";
import {
  CONTRACT_NAMES,
  SEPOLIA_CHAIN_ID,
  abis,
  assertDeploymentOnChain,
  parseDeployment,
  parseLocalDeployment,
} from "../packages/contracts/src/index.js";
import { abiHash, readCompiledContracts } from "./lib/artifacts.js";
import {
  checkDeployerFunds,
  checkWebEnv,
  summarize,
  type Finding,
} from "./lib/preflight.js";
import {
  SEPOLIA_SAMPLE_ADDRESSES,
  checkLogPagination,
  type LogClient,
} from "./lib/log-check.js";

const root = fileURLToPath(new URL("../", import.meta.url));
const findings: Finding[] = [];
const add = (level: Finding["level"], area: string, message: string) =>
  findings.push({ level, area, message });
const deploymentId =
  process.env.TRUSTLAYER_DEPLOYMENT_ID ?? "trustlayer-sepolia-1";
const connection = await network.create();
if (!["sepolia", "sepoliaRehearsal"].includes(connection.networkName))
  throw new Error(
    "Run with --network sepolia (or sepoliaRehearsal for a dry rehearsal).",
  );
const rehearsal = connection.networkName === "sepoliaRehearsal";
const client = await connection.viem.getPublicClient();

// 1. Chain and RPC
const chainId = await client.getChainId();
add(
  chainId === SEPOLIA_CHAIN_ID ? "PASS" : "FAIL",
  "Chain ID",
  `RPC reports ${chainId}${chainId === SEPOLIA_CHAIN_ID ? " (Sepolia)" : "; expected 11155111"}.`,
);
const started = Date.now();
const latest = await client.getBlock({ blockTag: "latest" });
const latency = Date.now() - started;
add(
  latency < 3000 ? "PASS" : "WARN",
  "RPC connectivity",
  `Latest block ${latest.number} in ${latency} ms.`,
);
const finalized = await client
  .getBlock({ blockTag: "finalized" })
  .catch(() => undefined);
add(
  finalized ? "PASS" : "FAIL",
  "Finalized block tag",
  finalized
    ? `Finalized block ${finalized.number} (${latest.number! - finalized.number!} behind head); exports anchor here.`
    : "Unsupported; the export needs it.",
);
const fees = await client.estimateFeesPerGas().catch(() => undefined);
add(
  fees ? "PASS" : "FAIL",
  "Fee estimation (EIP-1559)",
  fees
    ? `maxFeePerGas ${fees.maxFeePerGas} wei.`
    : "eth_feeHistory/maxPriorityFee unavailable.",
);
// Event history must be retrievable through pagination (providers cap
// eth_getLogs spans; e.g. Alchemy's free tier allows 10 blocks).
const existingSepolia = resolve(
  root,
  "packages/contracts/generated/deployments/11155111.json",
);
let exportSpan: bigint | undefined;
let logAddresses = SEPOLIA_SAMPLE_ADDRESSES;
if (existsSync(existingSepolia)) {
  try {
    const m = parseDeployment(
      JSON.parse(readFileSync(existingSepolia, "utf8")),
    );
    if (m.deploymentBlock !== undefined)
      exportSpan =
        BigInt(m.verifiedBlock.number) - BigInt(m.deploymentBlock) + 1n;
    logAddresses = Object.values(m.contracts).map((c) => c.address);
  } catch {
    /* reported by the manifest check below */
  }
}
findings.push(
  ...(await checkLogPagination(
    client as unknown as LogClient,
    "deployer RPC",
    latest.number!,
    exportSpan,
    {},
    logAddresses,
  )),
);
const txpool = await client.request({ method: "txpool_content" } as never).then(
  () => true,
  () => false,
);
add(
  "INFO",
  "Mempool inspection",
  txpool
    ? "txpool_content is available (not required)."
    : "txpool_content unavailable (expected on public RPCs); the app falls back to pending/latest nonce comparison.",
);

// 2. Deployer
const [wallet] = await connection.viem.getWalletClients();
const deployer = wallet.account.address;
const balance = await client.getBalance({ address: deployer });
const [nonceLatest, noncePending] = await Promise.all([
  client.getTransactionCount({ address: deployer, blockTag: "latest" }),
  client.getTransactionCount({ address: deployer, blockTag: "pending" }),
]);
add(
  noncePending === nonceLatest ? "PASS" : "FAIL",
  "Deployer pending transactions",
  noncePending === nonceLatest
    ? `None (nonce ${nonceLatest}).`
    : `${noncePending - nonceLatest} pending; wait before deploying.`,
);
add(
  nonceLatest === 0 ? "INFO" : "WARN",
  "Deployer history",
  nonceLatest === 0
    ? "Fresh account (recommended: a dedicated deployer)."
    : `Account has sent ${nonceLatest} transaction(s); prefer a dedicated deployer wallet.`,
);

// 3. Cost estimate from an in-process rehearsal deployment of the unchanged module
const sim = await network.create("sepoliaRehearsal");
await sim.ignition.deploy(phase2D);
const simClient = await sim.viem.getPublicClient();
let gasUsed = 0n;
for (let n = 1n; n <= (await simClient.getBlockNumber()); n++)
  for (const hash of (await simClient.getBlock({ blockNumber: n }))
    .transactions)
    gasUsed += (await simClient.getTransactionReceipt({ hash })).gasUsed;
await sim.close();
const cost = gasUsed * (fees?.maxFeePerGas ?? 0n);
add(
  "INFO",
  "Deployment gas (rehearsed)",
  `${gasUsed} gas for the Phase2D module (5 contracts + 4 configuration calls) ≈ ${formatEther(cost)} ETH at current max fee.`,
);
findings.push(checkDeployerFunds(balance, cost));

// 4. Contract prerequisites
const compiled = await readCompiledContracts(root);
for (const name of CONTRACT_NAMES) {
  const generated = keccak256(toHex(JSON.stringify(abis[name])));
  if (abiHash(compiled[name].abi) !== generated)
    add(
      "FAIL",
      `ABI ${name}`,
      "Compiled artifact differs from generated ABI; recompile and re-export ABIs.",
    );
  const size = (compiled[name].deployedBytecode.length - 2) / 2;
  if (size > 24_576)
    add("FAIL", `Code size ${name}`, `${size} bytes exceeds EIP-170.`);
}
add(
  "PASS",
  "Compiled contracts",
  "Artifacts match generated ABIs; all within the EIP-170 size limit.",
);

// 5. Existing deployments and manifest conflicts
const sepoliaManifest = resolve(
  root,
  "packages/contracts/generated/deployments/11155111.json",
);
if (existsSync(sepoliaManifest)) {
  try {
    const existing = parseDeployment(
      JSON.parse(readFileSync(sepoliaManifest, "utf8")),
    );
    await assertDeploymentOnChain(client, existing);
    add(
      "WARN",
      "Existing Sepolia deployment",
      `${existing.deploymentId} is already deployed and verified. Do not redeploy; distribute and build instead.`,
    );
  } catch (error) {
    add(
      "FAIL",
      "Existing Sepolia manifest",
      `Present but not valid on this chain: ${error instanceof Error ? error.message : error}. Archive it explicitly.`,
    );
  }
} else
  add(
    "PASS",
    "Existing Sepolia manifest",
    "None; 11155111.json will be created by the export.",
  );
const journal = resolve(
  root,
  "ignition/deployments",
  deploymentId,
  "journal.jsonl",
);
if (existsSync(journal)) {
  const init = readFileSync(journal, "utf8")
    .split(/\r?\n/)
    .find((l) => l.includes('"DEPLOYMENT_INITIALIZE"'));
  const journalChain = init
    ? (JSON.parse(init) as { chainId?: number }).chainId
    : undefined;
  add(
    journalChain === SEPOLIA_CHAIN_ID ? "WARN" : "FAIL",
    "Ignition deployment ID",
    journalChain === SEPOLIA_CHAIN_ID
      ? `${deploymentId} exists for Sepolia: Ignition will resume it, not redeploy.`
      : `${deploymentId} already exists for chain ${journalChain}; choose a new ID.`,
  );
} else add("PASS", "Ignition deployment ID", `${deploymentId} is unused.`);
const localPath = resolve(
  root,
  "packages/contracts/generated/deployments/31337.json",
);
if (existsSync(localPath)) {
  const raw = readFileSync(localPath, "utf8");
  const local = parseLocalDeployment(JSON.parse(raw));
  add(
    local.deploymentId === deploymentId ? "FAIL" : "PASS",
    "Local manifest isolation",
    local.deploymentId === deploymentId
      ? "The Sepolia deployment ID equals the local one; choose another."
      : `Local 31337 export (${local.deploymentId}, sha256 ${createHash("sha256").update(raw).digest("hex").slice(0, 12)}…) is a separate file and is never written by Sepolia tooling.`,
  );
}

// 6. Hosted web/backend configuration (by key only)
const envFile = process.env.TRUSTLAYER_WEB_ENV_FILE;
if (envFile && existsSync(envFile)) {
  const env = parseEnv(readFileSync(envFile, "utf8")) as Record<
    string,
    string | undefined
  >;
  findings.push(...checkWebEnv(env));
  // The browser and server RPCs serve the app's activity history and
  // authorization reads; prove pagination works on each (hostname only).
  for (const [label, url] of [
    ["browser RPC", env.NEXT_PUBLIC_TRUSTLAYER_RPC_URL],
    ["server RPC", env.TRUSTLAYER_SERVER_RPC_URL],
  ] as const) {
    if (!url || !/^https:\/\//.test(url)) continue;
    const rpc = createPublicClient({
      transport: http(url, { retryCount: 0, timeout: 15_000 }),
    });
    try {
      if ((await rpc.getChainId()) !== SEPOLIA_CHAIN_ID) {
        add(
          "FAIL",
          label,
          `${new URL(url).hostname} is not a Sepolia endpoint.`,
        );
        continue;
      }
      const head = await rpc.getBlockNumber({ cacheTime: 0 });
      findings.push(
        ...(await checkLogPagination(
          rpc as unknown as LogClient,
          `${label} (${new URL(url).hostname})`,
          head,
          exportSpan,
          { minIntervalMs: 120 },
          logAddresses,
        )),
      );
    } catch {
      add("FAIL", label, `${new URL(url).hostname} could not be reached.`);
    }
  }
  if (env.DATABASE_URL) {
    try {
      execFileSync(
        process.execPath,
        [
          `--env-file=${resolve(envFile)}`,
          "--import",
          "tsx",
          "scripts/db-runtime-check.ts",
        ],
        { cwd: resolve(root, "apps/web"), stdio: "pipe", timeout: 60_000 },
      );
      add(
        "PASS",
        "Restricted database runtime role",
        "db:runtime:check passed (read-only).",
      );
    } catch {
      add(
        "FAIL",
        "Restricted database runtime role",
        "db:runtime:check failed: the hosted runtime login is not restricted yet (docs/PHASE5.md §9).",
      );
    }
  }
} else
  add(
    "WARN",
    "Hosted web environment",
    "Not checked: set TRUSTLAYER_WEB_ENV_FILE to the hosted build's env file.",
  );

// 7. Transaction recovery on a public network
add(
  "INFO",
  "Transaction recovery",
  "Sepolia: 2 confirmations, 5-minute receipt window, hashes kept for rechecking, explorer links; no nonce-gap queue diagnosis (public mempools are not inspectable). Writes are refused while the wallet has a pending transaction.",
);

const width = Math.max(...findings.map((f) => f.area.length));
console.log(
  `TrustLayer Sepolia preflight${rehearsal ? " (REHEARSAL: simulated chain, nothing real checked)" : ""} — read-only, no transactions sent`,
);
console.log(`Deployer ${deployer}, balance ${formatEther(balance)} ETH\n`);
for (const f of findings)
  console.log(`  ${f.level.padEnd(4)}  ${f.area.padEnd(width)}  ${f.message}`);
const summary = summarize(findings);
console.log(
  `\n${summary.ready ? "READY" : "NOT READY"}: ${summary.failed} failing, ${summary.warned} warning(s).`,
);
if (!summary.ready) process.exitCode = 1;

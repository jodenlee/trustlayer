/**
 * Read-only verification of the committed public-network manifest against the
 * live chain. Sends no transactions and needs no keystore or private key.
 *   $env:TRUSTLAYER_WEB_ENV_FILE = 'sepolia.env'
 *   $env:TRUSTLAYER_RECIPIENTS_FILE = 'recipients.json'   # optional
 *   npm.cmd run sepolia:verify
 * Uses the hosted BROWSER RPC (credential-free) and prints hostnames only.
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseEnv } from "node:util";
import {
  createPublicClient,
  formatUnits,
  getAddress,
  http,
  keccak256,
  type Address,
} from "viem";
import {
  CONTRACT_NAMES,
  SEPOLIA_CHAIN_ID,
  abis,
  parseDeployment,
} from "../packages/contracts/src/index.js";
import { assertRuntimeMatches, readCompiledContracts } from "./lib/artifacts.js";

const root = resolve(import.meta.dirname, "..");
const file = process.env.TRUSTLAYER_WEB_ENV_FILE;
if (!file || !existsSync(file))
  throw new Error("Set TRUSTLAYER_WEB_ENV_FILE to the hosted env file.");
const env = parseEnv(readFileSync(file, "utf8")) as Record<string, string | undefined>;
const rpc = env.NEXT_PUBLIC_TRUSTLAYER_RPC_URL;
if (!rpc) throw new Error("NEXT_PUBLIC_TRUSTLAYER_RPC_URL is not set.");
const rpcUrl = new URL(rpc);
if (rpcUrl.protocol !== "https:" || rpcUrl.username || rpcUrl.password)
  throw new Error("The browser RPC must be HTTPS without credentials.");

const manifestPath = resolve(root, "packages/contracts/generated/deployments/11155111.json");
const manifest = parseDeployment(JSON.parse(readFileSync(manifestPath, "utf8")));
const results: string[] = [];
const ok = (message: string) => results.push(`PASS ${message}`);

const client = createPublicClient({ transport: http(rpc, { timeout: 20_000, retryCount: 2 }) });
const read = <T>(name: (typeof CONTRACT_NAMES)[number], functionName: string, args: unknown[] = [], blockNumber?: bigint) =>
  client.readContract({
    address: manifest.contracts[name].address,
    abi: abis[name],
    functionName,
    args,
    ...(blockNumber !== undefined ? { blockNumber } : {}),
  } as never) as Promise<T>;

console.log(`Verifying ${manifest.deploymentId} via ${rpcUrl.hostname} (read-only)`);

// 1. Expected addresses (from the deployment report) and manifest shape.
const expected: Record<string, Address> = {
  MockUSD: "0xDC05e159060B8731c24c262c29187975A6b04257",
  JurorRegistry: "0x8eBE029f4e99F2250D76173AA4f53c1B6e5866b6",
  ProtocolTreasury: "0x9dCa02aAbcF02241548297877302F855eF0B0B2f",
  TrustEscrow: "0xCB294CCC64c8ABBF1117F5A0db1f1E4A6bc53Ca3",
  DisputeArbitration: "0xA17577Ccf36C0510f38DB34e2eCD0aA8754dC240",
};
for (const name of CONTRACT_NAMES)
  assert.equal(getAddress(manifest.contracts[name].address), getAddress(expected[name]), `${name} address`);
ok("all five manifest addresses match the deployment report");
assert.equal(manifest.chainId, SEPOLIA_CHAIN_ID);
assert.equal(manifest.ephemeral, false);
const raw = JSON.parse(readFileSync(manifestPath, "utf8")) as Record<string, unknown>;
for (const key of ["rpcUrl", "chainIdentity", "hardhatInstanceId"]) assert.equal(raw[key], undefined, `manifest must not contain ${key}`);
ok("manifest: chain 11155111, non-ephemeral, no RPC URL or local markers, ABI hashes match generated ABIs");

// 2. Chain and finalized anchor.
assert.equal(await client.getChainId(), SEPOLIA_CHAIN_ID);
const anchorNumber = BigInt(manifest.verifiedBlock.number);
const anchor = await client.getBlock({ blockNumber: anchorNumber });
assert.equal(anchor.hash, manifest.verifiedBlock.hash, "anchor block hash");
const finalized = await client.getBlock({ blockTag: "finalized" });
assert.ok(finalized.number !== null && finalized.number >= anchorNumber, "anchor must be finalized");
const deploymentBlock = BigInt(manifest.deploymentBlock ?? "-1");
assert.ok(deploymentBlock >= 0n && deploymentBlock <= anchorNumber, "deploymentBlock precedes anchor");
ok(`chain ID 11155111; anchor #${anchorNumber} hash matches and is finalized (finalized head #${finalized.number}); deployment block #${deploymentBlock}`);

// 3. Runtime code: manifest hash, and match with the compiled artifacts.
// Code AT the anchor needs archive state, which pruned public RPCs (and the
// app) do not use; the app verifies current code + the anchor block header.
const compiled = await readCompiledContracts(root);
let archive = true;
for (const name of CONTRACT_NAMES) {
  const address = manifest.contracts[name].address;
  const latest = await client.getCode({ address });
  assert.ok(latest && latest !== "0x", `${name} has code`);
  assert.equal(keccak256(latest), manifest.contracts[name].runtimeCodeHash, `${name} runtime hash now`);
  assertRuntimeMatches(latest, compiled[name]);
  if (archive)
    try {
      const atAnchor = await client.getCode({ address, blockNumber: anchorNumber });
      assert.equal(keccak256(atAnchor ?? "0x"), manifest.contracts[name].runtimeCodeHash, `${name} runtime hash at anchor`);
    } catch (error) {
      if (!/historical state|missing trie node|pruned|archive/i.test(String((error as Error).message))) throw error;
      archive = false;
    }
}
ok(`runtime bytecode hashes match the manifest and the compiled artifacts (immutables masked)${archive ? "; also at the anchor block" : ""}`);
if (!archive) results.push(`INFO ${rpcUrl.hostname} is not an archive node; anchor-time code was not re-read (the app does not need archive state)`);

// 4. Relationships, one-time configuration and authorities (current state).
const A = Object.fromEntries(CONTRACT_NAMES.map((n) => [n, getAddress(manifest.contracts[n].address)])) as Record<(typeof CONTRACT_NAMES)[number], Address>;
const refs: [string, Promise<Address>, Address][] = [
  ["escrow.paymentToken", read("TrustEscrow", "paymentToken"), A.MockUSD],
  ["registry.stakingToken", read("JurorRegistry", "stakingToken"), A.MockUSD],
  ["arbitration.paymentToken", read("DisputeArbitration", "paymentToken"), A.MockUSD],
  ["treasury.paymentToken", read("ProtocolTreasury", "paymentToken"), A.MockUSD],
  ["escrow.treasury", read("TrustEscrow", "treasury"), A.ProtocolTreasury],
  ["arbitration.protocolTreasury", read("DisputeArbitration", "protocolTreasury"), A.ProtocolTreasury],
  ["treasury.escrow", read("ProtocolTreasury", "escrow"), A.TrustEscrow],
  ["treasury.arbitration", read("ProtocolTreasury", "arbitration"), A.DisputeArbitration],
  ["arbitration.escrow", read("DisputeArbitration", "escrow"), A.TrustEscrow],
  ["arbitration.registry", read("DisputeArbitration", "registry"), A.JurorRegistry],
  ["escrow.arbitrationContract", read("TrustEscrow", "arbitrationContract"), A.DisputeArbitration],
  ["registry.arbitrationContract", read("JurorRegistry", "arbitrationContract"), A.DisputeArbitration],
];
for (const [label, value, want] of refs) assert.equal(getAddress(await value), want, label);
assert.equal(await read<boolean>("TrustEscrow", "usesProtocolTreasury"), true);
assert.equal(await read<boolean>("DisputeArbitration", "isConfigured"), true);
ok("12 contract references form the expected graph; escrow uses ProtocolTreasury; arbitration configured");

const owner = getAddress(await read<Address>("ProtocolTreasury", "owner"));
assert.equal(owner, getAddress(manifest.authorities.treasuryOwner), "treasury owner");
const configurators = await Promise.all([
  read<Address>("TrustEscrow", "arbitrationConfigurator"),
  read<Address>("JurorRegistry", "arbitrationConfigurator"),
  read<Address>("DisputeArbitration", "treasuryConfigurator"),
]);
assert.deepEqual(configurators.map((a) => getAddress(a)), [
  getAddress(manifest.authorities.escrowConfigurator),
  getAddress(manifest.authorities.registryConfigurator),
  getAddress(manifest.authorities.treasuryConfigurator),
]);
ok(`treasury owner and configurators match the manifest authorities (${owner})`);

// 5. Protocol economics (constants).
const u = 10n ** 6n;
const constants: [string, Promise<unknown>, unknown][] = [
  ["mUSD decimals", read("MockUSD", "decimals"), 6],
  ["mUSD symbol", read("MockUSD", "symbol"), "mUSD"],
  ["mUSD total supply", read("MockUSD", "totalSupply"), 1_000_000n * u],
  ["service fee bps", read("TrustEscrow", "SERVICE_FEE_BPS"), 100],
  ["acceptance window", read("TrustEscrow", "ACCEPTANCE_WINDOW"), 7n * 86400n],
  ["delivery grace", read("TrustEscrow", "DELIVERY_GRACE"), 48n * 3600n],
  ["review window", read("TrustEscrow", "REVIEW_WINDOW"), 72n * 3600n],
  ["min stake", read("JurorRegistry", "MIN_STAKE"), 100n * u],
  ["stake per dispute", read("JurorRegistry", "STAKE_PER_DISPUTE"), 100n * u],
  ["jurors per dispute", read("JurorRegistry", "JURORS_PER_DISPUTE"), 3n],
  ["dispute fee", read("DisputeArbitration", "DISPUTE_FEE"), 15n * u],
  ["juror fee portion", read("DisputeArbitration", "JUROR_FEE_PORTION"), 12n * u],
  ["protocol fee portion", read("DisputeArbitration", "PROTOCOL_FEE_PORTION"), 3n * u],
  ["juror reward", read("DisputeArbitration", "JUROR_REWARD"), 4n * u],
  ["response window", read("DisputeArbitration", "RESPONSE_WINDOW"), 12n * 3600n],
  ["voting window", read("DisputeArbitration", "VOTING_WINDOW"), 24n * 3600n],
  ["treasury dispute fee", read("ProtocolTreasury", "DISPUTE_PROTOCOL_FEE"), 3n * u],
];
for (const [label, value, want] of constants) assert.equal(await value, want, label);
ok("protocol economics: 1% service fee, 15 mUSD dispute fee (12 juror / 3 treasury), 4 mUSD juror reward, 100 mUSD stake, 3 jurors, 7d/48h/72h escrow windows, 12h response / 24h voting");

// 6. Separate fund accounting (read-only snapshot).
const bal = (who: Address) => read<bigint>("MockUSD", "balanceOf", [who]);
const fmt = (v: bigint) => `${formatUnits(v, 6)} mUSD`;
const [escrowBal, liability, registryBal, staked, locked, treasuryBal, revenue, arbBal, held, reserved, projects, disputes] = await Promise.all([
  bal(A.TrustEscrow), read<bigint>("TrustEscrow", "totalEscrowLiability"),
  bal(A.JurorRegistry), read<bigint>("JurorRegistry", "totalStaked"), read<bigint>("JurorRegistry", "totalLockedStake"),
  bal(A.ProtocolTreasury), read<bigint>("ProtocolTreasury", "availableRevenue"),
  bal(A.DisputeArbitration), read<bigint>("DisputeArbitration", "totalDisputeFeesHeld"), read<bigint>("DisputeArbitration", "reservedJurorRewards"),
  read<bigint>("TrustEscrow", "nextProjectId"), read<bigint>("DisputeArbitration", "nextDisputeId"),
]);
assert.ok(escrowBal >= liability, "escrow balance covers liability");
assert.ok(registryBal >= staked, "registry balance covers stakes");
assert.ok(treasuryBal >= revenue, "treasury balance covers available revenue");
assert.ok(arbBal >= held, "arbitration balance covers held dispute fees");
ok(`accounting: escrow ${fmt(escrowBal)} ≥ liability ${fmt(liability)}; registry ${fmt(registryBal)} ≥ staked ${fmt(staked)} (locked ${fmt(locked)}); treasury ${fmt(treasuryBal)} ≥ revenue ${fmt(revenue)}; arbitration ${fmt(arbBal)} ≥ held ${fmt(held)} (reserved rewards ${fmt(reserved)}); projects ${projects}, disputes ${disputes}`);

// 7. Distributed balances (optional recipients file: public addresses only).
const recipientsFile = process.env.TRUSTLAYER_RECIPIENTS_FILE;
if (recipientsFile && existsSync(recipientsFile)) {
  const recipients = JSON.parse(readFileSync(recipientsFile, "utf8")) as { address: string; musd: string }[];
  for (const r of recipients) {
    const address = getAddress(r.address);
    const [musd, eth] = await Promise.all([bal(address), client.getBalance({ address })]);
    const meets = musd >= BigInt(r.musd) * u;
    results.push(`${meets ? "PASS" : "WARN"} ${address}: ${fmt(musd)} (planned ${r.musd} mUSD), ${formatUnits(eth, 18)} SepoliaETH`);
  }
}
const holder = await bal(owner);
results.push(`INFO treasury owner/deployer holds ${fmt(holder)}`);

console.log(results.join("\n"));
console.log("\nSepolia deployment verification PASSED (read-only; no transactions).");

/**
 * Distribute existing fixed-supply MockUSD from the deployer to test wallets
 * on a public network. Dry run by default; nothing is sent unless
 * TRUSTLAYER_DISTRIBUTION_EXECUTE=true.
 *   $env:TRUSTLAYER_DISTRIBUTION_FILE = 'C:\path\recipients.json'   # [{"address":"0x…","musd":"500"}]
 *   npx.cmd hardhat run scripts/distribute-musd.ts --network sepolia
 * No mint, balance manipulation or private keys in files: the configured
 * deployer account (Hardhat keystore) signs ordinary ERC-20 transfers.
 */
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { network } from "hardhat";
import { formatUnits } from "viem";
import {
  MockUSDAbi,
  assertDeploymentOnChain,
  deploymentFileName,
  isSupportedChainId,
  networkFor,
  parseDeployment,
} from "../packages/contracts/src/index.js";
import { parseDistribution, planDistribution } from "./lib/distribution.js";

const root = fileURLToPath(new URL("../", import.meta.url));
const file = process.env.TRUSTLAYER_DISTRIBUTION_FILE;
if (!file)
  throw new Error(
    "Set TRUSTLAYER_DISTRIBUTION_FILE to a JSON array of {address, musd}.",
  );
const execute = process.env.TRUSTLAYER_DISTRIBUTION_EXECUTE === "true";
const connection = await network.create();
if (!["sepolia", "sepoliaRehearsal"].includes(connection.networkName))
  throw new Error(
    "Public-network distribution only. For the local chain use npm run provision:wallets.",
  );
const client = await connection.viem.getPublicClient();
const chainId = await client.getChainId();
if (!isSupportedChainId(chainId) || networkFor(chainId).kind !== "public")
  throw new Error(`Chain ${chainId} is not a public TrustLayer network.`);
const manifestPath =
  process.env.TRUSTLAYER_MANIFEST_PATH ??
  `${root}packages/contracts/generated/deployments/${deploymentFileName(chainId)}`;
const manifest = parseDeployment(
  JSON.parse(await readFile(manifestPath, "utf8")),
);
if (manifest.chainId !== chainId)
  throw new Error("Manifest chain differs from the connected network.");
await assertDeploymentOnChain(client, manifest);
const [wallet] = await connection.viem.getWalletClients();
const holder = wallet.account.address;
const token = {
  address: manifest.contracts.MockUSD.address,
  abi: MockUSDAbi,
} as const;
const recipients = parseDistribution(JSON.parse(await readFile(file, "utf8")));
const balances = new Map<string, bigint>();
for (const r of recipients)
  balances.set(
    r.address.toLowerCase(),
    await client.readContract({
      ...token,
      functionName: "balanceOf",
      args: [r.address],
    }),
  );
const holderBalance = await client.readContract({
  ...token,
  functionName: "balanceOf",
  args: [holder],
});
const supply = await client.readContract({
  ...token,
  functionName: "totalSupply",
});
const plan = planDistribution({
  recipients,
  balances,
  holder,
  holderBalance,
  protectedAddresses: Object.values(manifest.contracts).map((c) => c.address),
});
console.log(
  `Holder ${holder}: ${formatUnits(holderBalance, 6)} mUSD. Plan: ${plan.transfers.length} transfer(s), ${formatUnits(plan.total, 6)} mUSD.`,
);
for (const t of plan.transfers)
  console.log(
    `  ${t.to}: ${formatUnits(t.current, 6)} -> ${formatUnits(t.target, 6)} (+${formatUnits(t.amount, 6)})`,
  );
if (!execute) {
  console.log(
    "Dry run only. Nothing was sent. Re-run with TRUSTLAYER_DISTRIBUTION_EXECUTE=true to transfer.",
  );
} else {
  const pending = await client.getTransactionCount({
    address: holder,
    blockTag: "pending",
  });
  const latest = await client.getTransactionCount({
    address: holder,
    blockTag: "latest",
  });
  if (pending !== latest)
    throw new Error(
      "The holder has pending transactions; wait for them before distributing.",
    );
  const confirmations = networkFor(chainId).confirmations;
  for (const t of plan.transfers) {
    const hash = await wallet.writeContract({
      ...token,
      functionName: "transfer",
      args: [t.to, t.amount],
    });
    console.log(
      `  sent ${hash} (${t.to}); waiting for ${confirmations} confirmation(s)…`,
    );
    const receipt = await client.waitForTransactionReceipt({
      hash,
      confirmations,
      timeout: networkFor(chainId).receiptTimeoutMs,
    });
    if (receipt.status !== "success")
      throw new Error(
        `Transfer ${hash} reverted; stopped. Re-run to resume (top-ups are idempotent).`,
      );
  }
  for (const r of recipients) {
    const balance = await client.readContract({
      ...token,
      functionName: "balanceOf",
      args: [r.address],
    });
    if (balance < r.target)
      throw new Error(`${r.address} is below its target after distribution.`);
  }
  if (
    (await client.readContract({ ...token, functionName: "totalSupply" })) !==
    supply
  )
    throw new Error("Total supply changed unexpectedly.");
  console.log("Distribution complete; total supply unchanged.");
}

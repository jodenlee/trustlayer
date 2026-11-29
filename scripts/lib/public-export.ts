import { readFile } from "node:fs/promises";
import { basename, resolve } from "node:path";
import type { HardhatViemHelpers } from "@nomicfoundation/hardhat-viem/types";
import {
  LOCAL_CHAIN_ID,
  deploymentFileName,
  isSupportedChainId,
  networkFor,
  type SupportedChainId,
} from "../../packages/contracts/src/index.js";
import type { CompiledContracts } from "./artifacts.js";
import type { PaginateOptions } from "../../packages/contracts/src/logs.js";
import {
  deploymentPath,
  readIgnitionAddresses,
  verifyDeployment,
  type ProtocolAddresses,
} from "./deployment.js";

/** First and last block of the confirmed Ignition transactions for a deployment. */
export function journalBlockRange(journal: string) {
  const blocks: bigint[] = [];
  for (const line of journal.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const entry = JSON.parse(line) as {
      type?: string;
      receipt?: { blockNumber?: number | string; status?: string };
    };
    if (
      entry.type !== "TRANSACTION_CONFIRM" ||
      entry.receipt?.blockNumber === undefined
    )
      continue;
    if (
      entry.receipt.status !== undefined &&
      entry.receipt.status !== "SUCCESS" &&
      entry.receipt.status !== "success"
    )
      throw new Error(
        "The Ignition journal contains a failed transaction; resolve the deployment before exporting.",
      );
    blocks.push(BigInt(entry.receipt.blockNumber));
  }
  if (!blocks.length)
    throw new Error(
      "No confirmed deployment transactions in the Ignition journal.",
    );
  return {
    first: blocks.reduce((a, b) => (a < b ? a : b)),
    last: blocks.reduce((a, b) => (a > b ? a : b)),
  };
}
export async function readIgnitionDeployment(
  root: string,
  deploymentId: string,
) {
  const addressesFile = deploymentPath(root, deploymentId);
  const addresses = readIgnitionAddresses(
    JSON.parse(await readFile(addressesFile, "utf8")),
  );
  const range = journalBlockRange(
    await readFile(resolve(addressesFile, "..", "journal.jsonl"), "utf8"),
  );
  return { addresses, range };
}
/** Default output for a public chain; never the local 31337 export. */
export function publicExportPath(
  root: string,
  chainId: SupportedChainId,
  override?: string,
) {
  const path = override
    ? resolve(override)
    : resolve(
        root,
        "packages",
        "contracts",
        "generated",
        "deployments",
        deploymentFileName(chainId),
      );
  if (basename(path) === deploymentFileName(LOCAL_CHAIN_ID))
    throw new Error(
      "Refusing to write a public-network manifest over the local 31337 export.",
    );
  return path;
}
/**
 * Verify a public-network deployment at a finalized block and build its
 * manifest. Refuses until every deployment transaction is finalized, so the
 * anchor can never be reorganized away. Sends no transactions.
 */
export async function verifyPublicDeployment(
  viem: HardhatViemHelpers,
  addresses: ProtocolAddresses,
  compiled: CompiledContracts,
  options: {
    deploymentId: string;
    firstBlock: bigint;
    lastBlock: bigint;
    fresh: boolean;
    logOptions?: PaginateOptions;
  },
) {
  const client = await viem.getPublicClient();
  const chainId = await client.getChainId();
  if (!isSupportedChainId(chainId) || networkFor(chainId).kind !== "public")
    throw new Error(`Chain ${chainId} is not a supported public network.`);
  const finalized = await client.getBlock({ blockTag: "finalized" });
  if (finalized.number === null || finalized.number < options.lastBlock)
    throw new Error(
      `The deployment (last block ${options.lastBlock}) is not finalized yet (finalized ${finalized.number}). Wait about 15 minutes and export again.`,
    );
  return verifyDeployment(viem, addresses, compiled, {
    deploymentId: options.deploymentId,
    ephemeral: false,
    fresh: options.fresh,
    snapshotBlock: finalized.number,
    deploymentBlock: options.firstBlock,
    logOptions: options.logOptions,
  });
}

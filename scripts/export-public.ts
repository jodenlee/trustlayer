/**
 * Export a verified public-network (Sepolia) deployment manifest.
 *   $env:TRUSTLAYER_DEPLOYMENT_ID = 'trustlayer-sepolia-1'
 *   npx.cmd hardhat run scripts/export-public.ts --network sepolia
 * Read-only: sends no transactions. Writes packages/contracts/generated/
 * deployments/11155111.json exclusively (never the local 31337 export), or
 * verifies that an existing export matches the same contracts.
 */
import { fileURLToPath } from "node:url";
import { network } from "hardhat";
import { exportAbis, readCompiledContracts } from "./lib/artifacts.js";
import { writeDeploymentExport } from "./lib/manifest-output.js";
import {
  publicExportPath,
  readIgnitionDeployment,
  verifyPublicDeployment,
} from "./lib/public-export.js";
import { isSupportedChainId } from "../packages/contracts/src/index.js";

const root = fileURLToPath(new URL("../", import.meta.url));
const deploymentId = process.env.TRUSTLAYER_DEPLOYMENT_ID;
if (!deploymentId)
  throw new Error(
    "Set TRUSTLAYER_DEPLOYMENT_ID to the Ignition deployment ID used for the public deployment.",
  );
const connection = await network.create();
if (!["sepolia", "sepoliaRehearsal"].includes(connection.networkName))
  throw new Error("Run with --network sepolia (public export only).");
const client = await connection.viem.getPublicClient();
const chainId = await client.getChainId();
if (!isSupportedChainId(chainId))
  throw new Error(`Unsupported chain ${chainId}`);
const { addresses, range } = await readIgnitionDeployment(root, deploymentId);
const manifest = await verifyPublicDeployment(
  connection.viem,
  addresses,
  await readCompiledContracts(root),
  {
    deploymentId,
    firstBlock: range.first,
    lastBlock: range.last,
    fresh: process.env.TRUSTLAYER_VERIFY_FRESH === "true",
  },
);
await exportAbis(root);
const output = publicExportPath(
  root,
  chainId,
  process.env.TRUSTLAYER_EXPORT_PATH,
);
const saved = await writeDeploymentExport(output, manifest, client);
console.log(
  `Verified ${deploymentId} on chain ${chainId} at finalized block ${saved.verifiedBlock.number} (deployment block ${saved.deploymentBlock}); manifest at ${output}. No transactions were sent.`,
);

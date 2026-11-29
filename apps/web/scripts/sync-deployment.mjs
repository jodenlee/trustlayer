import { mkdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

// Publish the existing public export for the configured network, never keys,
// ABIs or a guessed deployment. Each chain has its own file, so a Sepolia
// build never touches the local 31337 export (and vice versa). Missing or
// invalid exports must not prevent the UI from rendering setup guidance.
const chainId = process.env.NEXT_PUBLIC_TRUSTLAYER_CHAIN_ID || "31337";
if (!["31337", "11155111"].includes(chainId))
  throw new Error(`Unsupported NEXT_PUBLIC_TRUSTLAYER_CHAIN_ID ${chainId}`);
const source = new URL(
  `../../../packages/contracts/generated/deployments/${chainId}.json`,
  import.meta.url,
);
const target = new URL(
  `../public/deployments/${chainId}.json`,
  import.meta.url,
);
let data;
try {
  data = JSON.parse(await readFile(source, "utf8"));
  if (data.chainId !== Number(chainId))
    throw new Error("Manifest chain does not match its file name");
} catch {
  data = {
    setupRequired: `Deployment export for chain ${chainId} is missing or unreadable. Export a verified Phase2D deployment for this network.`,
  };
}
await mkdir(fileURLToPath(new URL(".", target)), { recursive: true });
await writeFile(target, `${JSON.stringify(data, null, 2)}\n`);
console.log(
  `Prepared public deployment metadata for chain ${chainId} from packages/contracts (validation occurs before reads).`,
);

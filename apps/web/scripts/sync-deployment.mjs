import { mkdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

// Publish the existing public export for the configured network, never keys,
// ABIs or a guessed deployment. Each chain has its own file, so a Sepolia
// build never touches the local 31337 export (and vice versa).
//
// Local (31337): a missing/invalid export only yields a "setup required"
// placeholder so the UI can show guidance. Public networks and every Vercel
// build are strict: the build FAILS rather than deploying an app that would
// run against a placeholder or the local deployment. Full cryptographic
// validation (ABI hashes, runtime code, anchor block) still happens at runtime.
const chainId = process.env.NEXT_PUBLIC_TRUSTLAYER_CHAIN_ID || "31337";
const PUBLIC = { 11155111: "Sepolia" };
if (!["31337", ...Object.keys(PUBLIC)].includes(chainId))
  fail(`Unsupported NEXT_PUBLIC_TRUSTLAYER_CHAIN_ID ${chainId}.`);
const isPublic = chainId in PUBLIC;
if (process.env.VERCEL && !isPublic)
  fail(
    "Vercel builds must target a public network. Set NEXT_PUBLIC_TRUSTLAYER_CHAIN_ID=11155111 (and NEXT_PUBLIC_TRUSTLAYER_RPC_URL) for this environment.",
  );
const source = new URL(
  `../../../packages/contracts/generated/deployments/${chainId}.json`,
  import.meta.url,
);
const target = new URL(
  `../public/deployments/${chainId}.json`,
  import.meta.url,
);

function fail(message) {
  console.error(`\nDeployment manifest check failed: ${message}\n`);
  process.exit(1);
}
const hash = (v) => typeof v === "string" && /^0x[0-9a-fA-F]{64}$/.test(v);
const address = (v) => typeof v === "string" && /^0x[0-9a-fA-F]{40}$/.test(v);
/** Structural checks; the app re-validates everything against the chain. */
function problems(data) {
  const out = [];
  if (data?.schemaVersion !== 1 || data?.module !== "TrustLayerPhase2D")
    out.push("not a TrustLayer Phase2D manifest");
  if (data?.chainId !== Number(chainId))
    out.push(`chainId ${data?.chainId} does not match ${chainId}`);
  if (isPublic) {
    if (data?.rpcUrl !== undefined)
      out.push("public manifests must not contain an RPC URL");
    if (data?.ephemeral !== false)
      out.push("ephemeral manifests cannot be published");
    if (
      data?.chainIdentity !== undefined ||
      data?.hardhatInstanceId !== undefined
    )
      out.push("contains local-chain markers");
    if (typeof data?.deploymentBlock !== "string")
      out.push("missing deploymentBlock");
  }
  if (!hash(data?.verifiedBlock?.hash))
    out.push("missing verified anchor block");
  const names = [
    "MockUSD",
    "TrustEscrow",
    "JurorRegistry",
    "DisputeArbitration",
    "ProtocolTreasury",
  ];
  for (const name of names)
    if (!address(data?.contracts?.[name]?.address))
      out.push(`missing ${name} address`);
  return out;
}

let data;
let text;
try {
  // Tolerate a UTF-8 byte-order mark added by some Windows editors.
  text = (await readFile(source, "utf8")).replace(/^\uFEFF/, "");
} catch {
  if (isPublic)
    fail(
      `packages/contracts/generated/deployments/${chainId}.json is missing. Deploy and export the ${PUBLIC[chainId]} contracts (docs/SEPOLIA_READINESS.md), commit the verified manifest, then build again.`,
    );
}
if (text !== undefined)
  try {
    data = JSON.parse(text);
  } catch {
    if (isPublic) fail(`${chainId}.json is not valid JSON.`);
  }
const found = data ? problems(data) : ["missing"];
if (found.length) {
  if (isPublic) fail(`${chainId}.json is invalid: ${found.join("; ")}.`);
  data = {
    setupRequired: `Deployment export for chain ${chainId} is missing or unreadable. Export a verified Phase2D deployment for this network.`,
  };
}
await mkdir(fileURLToPath(new URL(".", target)), { recursive: true });
await writeFile(target, `${JSON.stringify(data, null, 2)}\n`);
console.log(
  data.setupRequired
    ? `No valid deployment export for chain ${chainId}; published a setup placeholder (local development only).`
    : `Published the deployment manifest for chain ${chainId} (${data.deploymentId}); full validation occurs before reads.`,
);

import { getAddress, keccak256, toHex, zeroAddress, type Address, type Hex, type PublicClient } from "viem";
import { MockUSDAbi, TrustEscrowAbi, JurorRegistryAbi, DisputeArbitrationAbi, ProtocolTreasuryAbi } from "../generated/abis.js";
import { CONTRACT_NAMES, LOCAL_CHAIN_ID, TOKEN_DECIMALS, isSupportedChainId, networkFor, type ContractName, type SupportedChainId } from "./names.js";

export * from "./names.js";
export { MockUSDAbi, TrustEscrowAbi, JurorRegistryAbi, DisputeArbitrationAbi, ProtocolTreasuryAbi };
export const abis = { MockUSD: MockUSDAbi, TrustEscrow: TrustEscrowAbi, JurorRegistry: JurorRegistryAbi, DisputeArbitration: DisputeArbitrationAbi, ProtocolTreasury: ProtocolTreasuryAbi } as const;

export interface TrustLayerDeployment {
  schemaVersion: 1;
  module: "TrustLayerPhase2D";
  chainId: SupportedChainId;
  deploymentId: string;
  /** Local networks only: the uncredentialed loopback RPC. Public manifests never store an RPC URL (provider URLs embed keys). */
  rpcUrl?: string;
  ephemeral: boolean;
  verifiedAt: string;
  /** Anchor block. Public networks: a finalized block at or after the last deployment transaction. */
  verifiedBlock: { number: string; hash: Hex };
  /** Public networks: block of the first deployment transaction, the lower bound for log queries. */
  deploymentBlock?: string;
  /** Managed chains use a random on-chain anchor; legacy Hardhat bindings expire on restart. Local only. */
  chainIdentity?: { number: string; hash: Hex };
  hardhatInstanceId?: Hex;
  token: { symbol: "mUSD"; decimals: typeof TOKEN_DECIMALS };
  contracts: Record<ContractName, { address: Address; abiHash: Hex; runtimeCodeHash: Hex }>;
  authorities: { treasuryOwner: Address; escrowConfigurator: Address; registryConfigurator: Address; treasuryConfigurator: Address };
}
/** Historical name kept for existing call sites; any supported network's manifest. */
export type LocalDeployment = TrustLayerDeployment;

function record(value: unknown): asserts value is Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) throw new Error("Expected a deployment object");
}
function hash(value: unknown): asserts value is Hex {
  if (typeof value !== "string" || !/^0x[\da-f]{64}$/i.test(value)) throw new Error("Invalid deployment hash");
}
function address(value: unknown): Address {
  if (typeof value !== "string") throw new Error("Invalid deployment address");
  const parsed = getAddress(value);
  if (parsed === zeroAddress) throw new Error("Zero deployment address");
  return parsed;
}

export function assertLocalRpcUrl(value: string): string {
  const url = new URL(value);
  if (url.protocol !== "http:" || !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname) ||
      url.username || url.password || url.search || url.hash || url.pathname !== "/") throw new Error("Only an uncredentialed loopback HTTP RPC is supported");
  return url.toString();
}

/// Parse an untrusted manifest for any supported network. Chain IDs alone do not identify a resettable local chain.
export function parseDeployment(value: unknown): TrustLayerDeployment {
  record(value);
  if (value.schemaVersion !== 1 || value.module !== "TrustLayerPhase2D" || !isSupportedChainId(value.chainId)) throw new Error("Unsupported deployment schema, module or chain");
  const network = networkFor(value.chainId);
  if (typeof value.deploymentId !== "string" || !/^[a-z][a-z\d_-]*$/i.test(value.deploymentId)) throw new Error("Invalid deployment ID");
  if (network.kind === "local") {
    if (typeof value.rpcUrl !== "string") throw new Error("Missing deployment RPC");
    assertLocalRpcUrl(value.rpcUrl);
    if (value.deploymentBlock !== undefined) throw new Error("Local manifests do not record a deployment block");
  } else {
    // Provider URLs commonly embed API keys: never persist one in a manifest.
    if (value.rpcUrl !== undefined) throw new Error("Public-network manifests must not contain an RPC URL");
    if (value.chainIdentity !== undefined || value.hardhatInstanceId !== undefined) throw new Error("Public-network manifests cannot carry local chain markers");
    if (value.ephemeral !== false) throw new Error("Public-network manifests cannot be ephemeral");
    if (typeof value.deploymentBlock !== "string" || !/^\d+$/.test(value.deploymentBlock)) throw new Error("Public-network manifests require the deployment block");
  }
  if (typeof value.ephemeral !== "boolean" || typeof value.verifiedAt !== "string" || !Number.isFinite(Date.parse(value.verifiedAt))) throw new Error("Invalid deployment provenance");
  record(value.verifiedBlock);
  if (typeof value.verifiedBlock.number !== "string" || !/^\d+$/.test(value.verifiedBlock.number)) throw new Error("Invalid verification block");
  hash(value.verifiedBlock.hash);
  if (typeof value.deploymentBlock === "string" && BigInt(value.deploymentBlock) > BigInt(value.verifiedBlock.number)) throw new Error("Deployment block is after the verification anchor");
  if (value.chainIdentity !== undefined) {
    record(value.chainIdentity);
    if (typeof value.chainIdentity.number !== "string" || !/^\d+$/.test(value.chainIdentity.number)) throw new Error("Invalid chain identity block");
    hash(value.chainIdentity.hash);
  }
  if (value.hardhatInstanceId !== undefined) hash(value.hardhatInstanceId);
  record(value.token);
  if (value.token.symbol !== "mUSD" || value.token.decimals !== TOKEN_DECIMALS) throw new Error("Unsupported payment token metadata");
  record(value.contracts);
  const unique = new Set<Address>();
  for (const name of CONTRACT_NAMES) {
    const entry = value.contracts[name];
    record(entry);
    const parsed = address(entry.address);
    if (unique.has(parsed)) throw new Error("Duplicate deployment address");
    unique.add(parsed);
    hash(entry.abiHash);
    hash(entry.runtimeCodeHash);
    if (entry.abiHash !== keccak256(toHex(JSON.stringify(abis[name])))) throw new Error(`ABI mismatch: ${name}; regenerate exports`);
  }
  record(value.authorities);
  for (const key of ["treasuryOwner", "escrowConfigurator", "registryConfigurator", "treasuryConfigurator"]) address(value.authorities[key]);
  return value as unknown as TrustLayerDeployment;
}
/// Local-chain (31337) manifests only; used by local node tooling.
export function parseLocalDeployment(value: unknown): TrustLayerDeployment {
  record(value);
  if (value.chainId !== LOCAL_CHAIN_ID) throw new Error("Unsupported deployment schema, module or chain");
  return parseDeployment(value);
}

/// Typed Viem/Wagmi contract configurations; caller must supply the wallet's current chain ID.
export function getContracts(deployment: TrustLayerDeployment, connectedChainId: number) {
  const manifest = parseDeployment(deployment);
  if (connectedChainId !== manifest.chainId) throw new Error("Wallet chain does not match deployment");
  return {
    MockUSD: { address: manifest.contracts.MockUSD.address, abi: MockUSDAbi },
    TrustEscrow: { address: manifest.contracts.TrustEscrow.address, abi: TrustEscrowAbi },
    JurorRegistry: { address: manifest.contracts.JurorRegistry.address, abi: JurorRegistryAbi },
    DisputeArbitration: { address: manifest.contracts.DisputeArbitration.address, abi: DisputeArbitrationAbi },
    ProtocolTreasury: { address: manifest.contracts.ProtocolTreasury.address, abi: ProtocolTreasuryAbi },
  } as const;
}

/// Reject stale/reset chains and changed runtime code before enabling a future wallet workflow.
export async function assertDeploymentOnChain(client: Pick<PublicClient, "getChainId" | "getBlock" | "getCode"> & Partial<Pick<PublicClient, "request">>, deployment: TrustLayerDeployment) {
  const manifest = parseDeployment(deployment);
  if (await client.getChainId() !== manifest.chainId) throw new Error("RPC chain does not match deployment");
  if (manifest.chainIdentity && (await client.getBlock({ blockNumber: BigInt(manifest.chainIdentity.number) })).hash !== manifest.chainIdentity.hash) throw new Error("Chain identity anchor changed; restore the correct local backup. Historical metadata must not be rebound.");
  if (manifest.hardhatInstanceId) {
    if (!client.request) throw new Error("Cannot verify Hardhat chain instance identity");
    const metadata = await client.request({method: "hardhat_metadata"} as never) as {instanceId?: Hex};
    if (metadata.instanceId !== manifest.hardhatInstanceId) throw new Error("Hardhat instance changed; this is a fresh chain. Restore a supported backup or explicitly initialize a new deployment.");
  }
  const block = await client.getBlock({ blockNumber: BigInt(manifest.verifiedBlock.number) });
  if (block.hash !== manifest.verifiedBlock.hash) throw new Error(networkFor(manifest.chainId).kind === "local" ? "Verification block changed; re-export this local deployment" : "Verification anchor block hash does not match this network; check the RPC and manifest");
  for (const name of CONTRACT_NAMES) {
    const code = await client.getCode({ address: manifest.contracts[name].address });
    if (!code || code === "0x" || keccak256(code) !== manifest.contracts[name].runtimeCodeHash) throw new Error(`Deployed code changed or missing: ${name}`);
  }
}

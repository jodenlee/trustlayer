export const CONTRACT_NAMES = ["MockUSD", "TrustEscrow", "JurorRegistry", "DisputeArbitration", "ProtocolTreasury"] as const;
export type ContractName = (typeof CONTRACT_NAMES)[number];
export const LOCAL_CHAIN_ID = 31337 as const;
export const SEPOLIA_CHAIN_ID = 11155111 as const;
export const SUPPORTED_CHAIN_IDS = [LOCAL_CHAIN_ID, SEPOLIA_CHAIN_ID] as const;
export type SupportedChainId = (typeof SUPPORTED_CHAIN_IDS)[number];
export const TOKEN_DECIMALS = 6 as const;

/**
 * Networks TrustLayer can be configured for. A running app instance serves
 * exactly one of them. "local" networks are resettable developer chains bound
 * by an on-chain identity marker; "public" networks are long-lived and are
 * identified by chain ID, a finalized anchor block and exact runtime code.
 */
export interface NetworkInfo {
  chainId: SupportedChainId;
  key: "local" | "sepolia";
  name: string;
  kind: "local" | "public";
  nativeSymbol: string;
  /** Default browser/server RPC. Public networks have none: it must be configured. */
  defaultRpcUrl?: string;
  explorerUrl?: string;
  /** Confirmations awaited before a write counts as confirmed in the UI. */
  confirmations: number;
  /** How long the UI waits for a receipt before reporting "confirmation unknown". */
  receiptTimeoutMs: number;
}
export const NETWORKS: Record<SupportedChainId, NetworkInfo> = {
  [LOCAL_CHAIN_ID]: {
    chainId: LOCAL_CHAIN_ID,
    key: "local",
    name: "Hardhat Local",
    kind: "local",
    nativeSymbol: "ETH",
    defaultRpcUrl: "http://127.0.0.1:8545",
    confirmations: 1,
    receiptTimeoutMs: 60_000,
  },
  [SEPOLIA_CHAIN_ID]: {
    chainId: SEPOLIA_CHAIN_ID,
    key: "sepolia",
    name: "Sepolia",
    kind: "public",
    nativeSymbol: "SepoliaETH",
    explorerUrl: "https://sepolia.etherscan.io",
    confirmations: 2,
    receiptTimeoutMs: 5 * 60_000,
  },
};
export function isSupportedChainId(value: unknown): value is SupportedChainId {
  return SUPPORTED_CHAIN_IDS.includes(value as SupportedChainId);
}
export function networkFor(chainId: number): NetworkInfo {
  if (!isSupportedChainId(chainId)) throw new Error(`Unsupported TrustLayer chain ${chainId}`);
  return NETWORKS[chainId];
}
/** Generated manifest file name; one per chain so networks never overwrite each other. */
export const deploymentFileName = (chainId: SupportedChainId) => `${chainId}.json`;

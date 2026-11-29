import {
  LOCAL_CHAIN_ID,
  deploymentFileName,
  isSupportedChainId,
  networkFor,
  type NetworkInfo,
} from "@trustlayer/contracts/metadata";

/**
 * The single network this app instance serves. Configured at build time with
 * public values only:
 *   NEXT_PUBLIC_TRUSTLAYER_CHAIN_ID  31337 (default) or 11155111 (Sepolia)
 *   NEXT_PUBLIC_TRUSTLAYER_RPC_URL   browser RPC; public networks require one
 * The browser RPC is visible to every visitor: never put a secret in it. The
 * server may use a separate private RPC (TRUSTLAYER_SERVER_RPC_URL).
 */
export function resolveNetwork(env: {
  chainId?: string;
  rpcUrl?: string;
}): NetworkInfo & { rpcUrl: string } {
  const chainId = Number(env.chainId || LOCAL_CHAIN_ID);
  if (!isSupportedChainId(chainId))
    throw new Error(
      `NEXT_PUBLIC_TRUSTLAYER_CHAIN_ID ${env.chainId} is not a supported TrustLayer network.`,
    );
  const network = networkFor(chainId);
  const rpcUrl = env.rpcUrl || network.defaultRpcUrl;
  if (!rpcUrl)
    throw new Error(
      `${network.name} requires NEXT_PUBLIC_TRUSTLAYER_RPC_URL (a public, key-free or origin-restricted RPC).`,
    );
  assertBrowserRpc(rpcUrl, network);
  return { ...network, rpcUrl };
}
/** Browser RPCs must be credential-free; local networks must stay on loopback. */
export function assertBrowserRpc(value: string, network: NetworkInfo) {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("The browser RPC URL is invalid.");
  }
  if (url.username || url.password)
    throw new Error("The browser RPC URL must not contain credentials.");
  if (network.kind === "local") {
    if (
      url.protocol !== "http:" ||
      !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) ||
      url.port !== "8545"
    )
      throw new Error("The local network RPC must be loopback port 8545.");
  } else if (url.protocol !== "https:")
    throw new Error(`${network.name} requires an HTTPS RPC URL.`);
}
export const activeNetwork = resolveNetwork({
  chainId: process.env.NEXT_PUBLIC_TRUSTLAYER_CHAIN_ID,
  rpcUrl: process.env.NEXT_PUBLIC_TRUSTLAYER_RPC_URL,
});
export const ACTIVE_RPC_URL = activeNetwork.rpcUrl;
export const DEPLOYMENT_URL = `/deployments/${deploymentFileName(activeNetwork.chainId)}`;
export const isLocalNetwork = activeNetwork.kind === "local";
export const networkLabel = `${activeNetwork.name} (${activeNetwork.chainId})`;
export function explorerTxUrl(hash: string) {
  return activeNetwork.explorerUrl
    ? `${activeNetwork.explorerUrl}/tx/${hash}`
    : undefined;
}

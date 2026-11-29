import { activeNetwork, isLocalNetwork, networkLabel } from "./network";
export type IntegrationErrorKind =
  | "rejected"
  | "network"
  | "disconnected"
  | "deployment"
  | "rpc"
  | "reverted"
  | "nonce"
  | "unknown";
export class IntegrationError extends Error {
  constructor(
    public readonly kind: IntegrationErrorKind,
    message: string,
  ) {
    super(message);
    this.name = "IntegrationError";
  }
}
export function describeError(error: unknown): {
  kind: IntegrationErrorKind;
  message: string;
} {
  if (error instanceof IntegrationError)
    return { kind: error.kind, message: error.message };
  const visited = new Set<unknown>();
  let current = error;
  while (current && typeof current === "object" && !visited.has(current)) {
    visited.add(current);
    const item = current as {
      code?: number;
      name?: string;
      cause?: unknown;
      message?: string;
    };
    if (
      /NonceTooLow|NonceTooHigh/.test(item.name ?? "") ||
      /nonce (?:too low|too high|has already been used)|replacement transaction underpriced/i.test(
        item.message ?? "",
      )
    )
      return {
        kind: "rpc",
        message: isLocalNetwork
          ? "Wallet nonce does not match the local chain. Check pending receipts and deployment identity. After a confirmed fresh-chain reset, clear MetaMask activity/nonce data for Hardhat Local only; do not resend an uncertain transaction. See docs/PHASE5.md."
          : `Wallet nonce does not match ${networkLabel}. A previous transaction may still be pending; check it in your wallet and the block explorer before retrying. Do not resend an uncertain transaction.`,
      };
    if (item.name?.includes("InsufficientFunds"))
      return {
        kind: "rpc",
        message: isLocalNetwork
          ? "Insufficient local ETH for gas. Provision local development ETH outside this app, then retry."
          : `Insufficient ${activeNetwork.nativeSymbol} for gas. Get test ETH from a Sepolia faucet, then retry.`,
      };
    if (item.code === 4001 || item.name === "UserRejectedRequestError")
      return {
        kind: "rejected",
        message: "Request rejected in your wallet. Nothing was confirmed.",
      };
    if (item.name?.includes("Reverted"))
      return {
        kind: "reverted",
        message:
          "The transaction reverted. No successful execution was confirmed.",
      };
    if (item.name?.includes("ChainMismatch") || item.code === 4902)
      return {
        kind: "network",
        message: `Switch your wallet to ${networkLabel}.`,
      };
    if (item.code === 4900 || item.code === 4901)
      return {
        kind: "disconnected",
        message: "The wallet provider disconnected. Reconnect and try again.",
      };
    current = item.cause;
  }
  return {
    kind: "rpc",
    message: isLocalNetwork
      ? "The local RPC or wallet request failed. Check the node at http://127.0.0.1:8545 and retry."
      : `The ${activeNetwork.name} RPC or wallet request failed. Check your connection and retry.`,
  };
}
export function shortenAddress(address: string): string {
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

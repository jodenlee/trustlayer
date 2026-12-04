"use client";
import {
  AlertTriangle,
  CheckCircle2,
  Laptop,
  Unplug,
  Wallet,
} from "lucide-react";
import { activeNetwork, isLocalNetwork } from "@/lib/blockchain/network";
import { localChain } from "@/lib/blockchain/config";
import { shortenAddress } from "@/lib/blockchain/errors";
import { EthereumLogo } from "./ethereum-logo";
import { walletNetwork } from "./wallet";

/**
 * One understated network identity used everywhere a network is shown:
 * an icon plus the name, no pill. The served network shows the Ethereum mark
 * (public networks) or a local-machine icon (development); anything else is a
 * warning with the wallet's actual network so the switch action makes sense.
 * Presentation only: detection is the wallet's reported chain ID.
 */
export function NetworkIdentity({
  chainId,
  connected = true,
  long = false,
  className = "",
}: {
  chainId?: number;
  connected?: boolean;
  /** Full names ("Hardhat Local") where there is room; short otherwise. */
  long?: boolean;
  className?: string;
}) {
  if (!connected)
    return (
      <span className={`net-id net-id--off ${className}`}>
        <Unplug size={13} aria-hidden="true" />
        Not connected
      </span>
    );
  if (chainId !== localChain.id)
    return (
      <span
        className={`net-id net-id--warn ${className}`}
        title={`Wrong network: ${walletNetwork(chainId)}`}
      >
        <AlertTriangle size={13} aria-hidden="true" />
        {walletNetwork(chainId)}
      </span>
    );
  return (
    <span
      className={`net-id ${className}`}
      title={`${activeNetwork.name} (${activeNetwork.chainId})${isLocalNetwork ? " · development network" : " · test network"}`}
    >
      {isLocalNetwork ? (
        <Laptop size={13} aria-hidden="true" />
      ) : (
        <span className="net-id-eth">
          <EthereumLogo size={13} />
        </span>
      )}
      {isLocalNetwork && !long ? "Local" : activeNetwork.name}
    </span>
  );
}

/**
 * The wallet connected on the sign-in page. "Connected" refers to the wallet
 * connection only; signing in (SIWE) is the separate next step.
 */
export function WalletIdentity({
  address,
  chainId,
}: {
  address: string;
  chainId?: number;
}) {
  const onNetwork = chainId === localChain.id;
  return (
    <div className="wallet-id" role="group" aria-label="Connected wallet">
      <span className="wallet-id-icon" aria-hidden="true">
        <Wallet size={16} />
      </span>
      <span className="wallet-id-text">
        <span className="wallet-id-address">{shortenAddress(address)}</span>
        <span className="wallet-id-meta">
          <NetworkIdentity chainId={chainId} long />
        </span>
      </span>
      {onNetwork && (
        <span className="wallet-id-state">
          <CheckCircle2 size={14} aria-hidden="true" />
          Connected
        </span>
      )}
    </div>
  );
}

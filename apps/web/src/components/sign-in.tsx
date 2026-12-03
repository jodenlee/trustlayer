"use client";
import {
  activeNetwork,
  isLocalNetwork,
  networkLabel,
} from "@/lib/blockchain/network";
import { useEffect, type ReactNode } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useConnect, useConnection } from "wagmi";
import { BrandMark } from "./brand";
import { useBackendAuth } from "./auth-provider";
import {
  SwitchNetworkButton,
  useInjectedConnectors,
  useWalletDisconnect,
  walletNetwork,
} from "./wallet";
import { Button, LoadingRow, Notice } from "./ui";
import { localChain } from "@/lib/blockchain/config";
import { describeError, shortenAddress } from "@/lib/blockchain/errors";
import { safeDestination } from "@/lib/auth-routing";

/** Which single step the sign-in panel currently shows. */
type Stage =
  | "signed-in"
  | "checking"
  | "no-wallet"
  | "connect"
  | "network"
  | "unconfigured"
  | "sign";

function StepLabel({ step, children }: { step: 1 | 2; children: ReactNode }) {
  return (
    <p className="si-step">
      <span>Step {step} of 2</span>
      <span aria-hidden="true"> · </span>
      <span className="sr-only">: </span>
      {children}
    </p>
  );
}

/**
 * Wallet-based entry. Connection and SIWE sign-in are separate, explicit user
 * actions; nothing is signed automatically on page load. A matching valid
 * server session is restored without a new signature. Only the current step
 * is shown.
 */
export function SignIn() {
  const auth = useBackendAuth();
  const connection = useConnection();
  const connect = useConnect();
  const { available, recheck } = useInjectedConnectors();
  const disconnect = useWalletDisconnect();
  const router = useRouter();
  const search = useSearchParams();
  const params = {
    next: safeDestination(search.get("next")),
    ended: search.get("ended") === "1",
  };
  const restoring =
    connection.status === "connecting" || connection.status === "reconnecting";
  const connected = connection.isConnected && !!connection.address;
  const onNetwork = connected && connection.chainId === localChain.id;
  const signedIn = !!auth.session && !auth.checking;
  useEffect(() => {
    if (signedIn) router.replace(params.next);
  }, [signedIn, params.next, router]);

  const stage: Stage = signedIn
    ? "signed-in"
    : auth.checking || restoring || available === null
      ? "checking"
      : !connected && !available.length
        ? "no-wallet"
        : !connected
          ? "connect"
          : !onNetwork
            ? "network"
            : !auth.configured
              ? "unconfigured"
              : "sign";

  const account = connected ? (
    <p className="si-account">
      <span className="si-account-dot" aria-hidden="true" />
      {shortenAddress(connection.address!)} ·{" "}
      {walletNetwork(connection.chainId)}
    </p>
  ) : null;

  let action: ReactNode;
  switch (stage) {
    case "signed-in":
      action = <LoadingRow label="Signed in. Opening TrustLayer…" />;
      break;
    case "checking":
      action = <LoadingRow label="Checking for an existing session…" />;
      break;
    case "no-wallet":
      action = (
        <Notice tone="warning" title="No browser wallet found">
          <p>
            Install MetaMask (metamask.io) or another EVM browser wallet, then
            check again. TrustLayer never asks for a private key or recovery
            phrase.
          </p>
          <div className="mt-2">
            <Button variant="secondary" onClick={recheck}>
              Check again
            </Button>
          </div>
        </Notice>
      );
      break;
    case "connect":
      action = (
        <>
          <StepLabel step={1}>Connect your wallet</StepLabel>
          <div className="si-buttons">
            {available!.map((connector) => (
              <Button
                key={connector.uid}
                className="btn-block si-primary"
                disabled={connect.isPending}
                onClick={() => connect.mutate({ connector })}
              >
                {connect.isPending
                  ? "Check your wallet…"
                  : available!.length > 1
                    ? `Connect ${connector.name}`
                    : "Connect wallet"}
              </Button>
            ))}
          </div>
          <p className="si-hint">
            Connecting shares your address only. No transaction is sent.
          </p>
        </>
      );
      break;
    case "network":
      action = (
        <>
          <StepLabel step={1}>Switch network</StepLabel>
          {account}
          <Notice tone="warning" title="Switch network">
            <p>
              Your wallet is on {walletNetwork(connection.chainId)}. TrustLayer
              runs on {networkLabel}.
            </p>
          </Notice>
          <div className="si-buttons">
            <SwitchNetworkButton block />
          </div>
        </>
      );
      break;
    case "unconfigured":
      action = (
        <>
          {account}
          <Notice
            tone="danger"
            title="Sign-in is unavailable"
            role="alert"
            label="Backend setup"
          >
            <p>
              The server’s database is not configured, so sessions cannot be
              created. See “Getting started” in the README.
            </p>
          </Notice>
        </>
      );
      break;
    case "sign":
      action = (
        <>
          <StepLabel step={2}>Verify it’s you</StepLabel>
          {account}
          <div className="si-buttons">
            <Button
              className="btn-block si-primary"
              disabled={auth.busy}
              onClick={() => void auth.signIn()}
            >
              {auth.busy ? "Confirm in your wallet…" : "Sign in with Ethereum"}
            </Button>
          </div>
          <p className="si-hint">
            You’ll sign a one-time message proving you own this address. It’s
            free and sends no transaction.
          </p>
          <Button
            variant="ghost"
            size="sm"
            className="si-switch"
            disabled={auth.busy || disconnect.pending}
            onClick={() => void disconnect.run().catch(() => undefined)}
          >
            Use a different wallet
          </Button>
        </>
      );
      break;
  }

  const walletError = connect.error ?? disconnect.error;
  const network = isLocalNetwork
    ? "Local development network"
    : `${activeNetwork.name} test network`;
  return (
    <div className="si">
      <div className="si-brand">
        <span className="si-mark">
          <BrandMark size={240} />
        </span>
        <p className="si-wordmark">TrustLayer</p>
      </div>
      <main id="main" className="si-main">
        <div className="si-panel">
          <h1 className="si-headline">Work with confidence.</h1>
          <p className="si-tagline">Secure escrow. Fair settlement.</p>
          <h2 className="si-title">Sign in to TrustLayer</h2>
          {params.ended && !signedIn && (
            <Notice tone="info" className="si-ended">
              <p>
                Your session ended or your wallet changed. Sign in again to
                continue.
              </p>
            </Notice>
          )}
          <div key={stage} className="si-stage" data-stage={stage}>
            {action}
          </div>
          {auth.error && !signedIn && (
            <p
              role="alert"
              aria-label="Backend authentication error"
              className="form-error si-error"
            >
              {auth.error}
            </p>
          )}
          {walletError && (
            <p
              role="alert"
              aria-label="Wallet request error"
              className="form-error si-error"
            >
              {describeError(walletError).message}
            </p>
          )}
          <footer className="si-foot">
            <p className="si-network">{network} · MockUSD has no real value</p>
            <details className="si-about">
              <summary>About &amp; security</summary>
              <div className="si-about-body">
                <p>
                  Milestone escrow, private deliverables and independent juror
                  review — enforced by smart contracts. Three staked jurors vote
                  on disputes; without a majority, funds split 50/50.
                </p>
                <ul>
                  <li>
                    The smart contracts have not been independently audited.
                  </li>
                  <li>MockUSD is a test token with no monetary value.</li>
                  <li>
                    TrustLayer never asks for your private key or recovery
                    phrase.
                  </li>
                </ul>
              </div>
            </details>
          </footer>
        </div>
      </main>
    </div>
  );
}

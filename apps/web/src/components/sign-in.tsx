"use client";
import {
  activeNetwork,
  isLocalNetwork,
  networkLabel,
} from "@/lib/blockchain/network";
import { useEffect, useState, type ReactNode } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useConnect, useConnection } from "wagmi";
import { ExternalLink, RotateCcw, X } from "lucide-react";
import { BrandMark } from "./brand";
import { MetaMaskLogo } from "./metamask-logo";
import { EthereumLogo } from "./ethereum-logo";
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
import { REPOSITORY_URL } from "@/lib/links";

const METAMASK_DOWNLOAD = "https://metamask.io/download/";

/** Which single step the sign-in panel currently shows. */
type Stage =
  | "signed-in"
  | "checking"
  | "no-wallet"
  | "connect"
  | "network"
  | "unconfigured"
  | "sign";

/**
 * Decorative layered pattern echoing the TrustLayer mark. Purely visual:
 * aria-hidden, never receives pointer events, static with reduced motion,
 * hidden on small screens.
 */
function BrandPattern() {
  return (
    <div className="si-art" aria-hidden="true">
      <div className="si-art-layer si-art-fine" />
      <div className="si-art-layer si-art-broad" />
    </div>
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
  const { available, metaMask, recheck } = useInjectedConnectors();
  const disconnect = useWalletDisconnect();
  const [endedDismissed, setEndedDismissed] = useState(false);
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
  const installLink = (
    <a
      className="text-link"
      href={METAMASK_DOWNLOAD}
      target="_blank"
      rel="noopener noreferrer"
    >
      Install MetaMask
      <ExternalLink size={13} aria-hidden="true" />
    </a>
  );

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
        <Notice tone="warning" title="MetaMask not found">
          <p>
            Install the MetaMask extension, or open TrustLayer in the MetaMask
            mobile app’s browser, then check again. TrustLayer never asks for a
            private key or recovery phrase.
          </p>
          <div className="button-row mt-2">
            {installLink}
            <Button variant="secondary" size="sm" onClick={recheck}>
              Check again
            </Button>
          </div>
        </Notice>
      );
      break;
    case "connect":
      action = metaMask ? (
        <div className="si-buttons">
          <Button
            className="btn-block si-primary"
            disabled={connect.isPending}
            onClick={() => connect.mutate({ connector: metaMask })}
          >
            <span className="si-btn-icon">
              <MetaMaskLogo size={22} />
            </span>
            {connect.isPending ? "Check MetaMask…" : "Connect with MetaMask"}
          </Button>
        </div>
      ) : (
        // MetaMask is the supported wallet; another EVM browser wallet that
        // exposes a provider still works through the same injected connector.
        <>
          <Notice tone="info" title="MetaMask not detected">
            <p>
              TrustLayer is built for MetaMask. You can install it, or continue
              with the browser wallet that is available.
            </p>
            <div className="mt-2">{installLink}</div>
          </Notice>
          <div className="si-buttons">
            <Button
              className="btn-block si-primary"
              disabled={connect.isPending}
              onClick={() => connect.mutate({ connector: available![0] })}
            >
              {connect.isPending
                ? "Check your wallet…"
                : "Connect browser wallet"}
            </Button>
          </div>
        </>
      );
      break;
    case "network":
      action = (
        <>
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
          {account}
          <div className="si-buttons">
            <Button
              className="btn-block si-primary"
              disabled={auth.busy}
              onClick={() => void auth.signIn()}
            >
              <span className="si-btn-icon">
                <EthereumLogo size={20} />
              </span>
              {auth.busy ? "Confirm in your wallet…" : "Sign in with Ethereum"}
            </Button>
          </div>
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
    ? "a local development network"
    : `the ${activeNetwork.name} test network`;
  return (
    <div className="si">
      <BrandPattern />
      <main id="main" className="si-main">
        <div className="si-panel">
          <header className="si-head">
            <h1 className="si-brandline">
              <span className="si-logo">
                <BrandMark size={30} />
              </span>
              TrustLayer
            </h1>
            <p className="si-tagline">Secure escrow. Fair settlement.</p>
          </header>
          <h2 className="si-title">Sign in</h2>
          {params.ended && !signedIn && !endedDismissed && (
            // Informational only: the app records that a session ended, not
            // why. Dismissing hides this note and nothing else.
            <div className="si-session" role="status">
              <RotateCcw size={16} aria-hidden="true" />
              <div className="si-session-text">
                <p className="si-session-title">Sign-in required</p>
                <p>Sign in again to continue.</p>
              </div>
              <button
                type="button"
                className="si-session-close"
                aria-label="Dismiss notice"
                onClick={() => setEndedDismissed(true)}
              >
                <X size={14} aria-hidden="true" />
              </button>
            </div>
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
                    TrustLayer runs on {network}. MockUSD is a test token with
                    no monetary value.
                  </li>
                  <li>
                    Connecting shares your wallet address only; no transaction
                    is sent.
                  </li>
                  <li>
                    Signing in asks you to sign a one-time message proving you
                    own the address. It’s free and sends no transaction.
                  </li>
                  <li>
                    The smart contracts have not been independently audited.
                  </li>
                  <li>
                    TrustLayer never asks for your private key or recovery
                    phrase.
                  </li>
                </ul>
              </div>
            </details>
            <a
              className="si-foot-link"
              href={REPOSITORY_URL}
              target="_blank"
              rel="noopener noreferrer"
            >
              GitHub
              <ExternalLink size={12} aria-hidden="true" />
            </a>
          </footer>
        </div>
      </main>
    </div>
  );
}

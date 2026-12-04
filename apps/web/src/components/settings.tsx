"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ChevronRight,
  ExternalLink,
  History,
  LogOut,
  Scale,
  ShieldCheck,
  Wallet,
} from "lucide-react";
import { useConnection } from "wagmi";
import { activeNetwork, isLocalNetwork } from "@/lib/blockchain/network";
import { shortenAddress } from "@/lib/blockchain/errors";
import { REPOSITORY_URL } from "@/lib/links";
import { ProtocolDetails, WalletSummary } from "./live-wallet";
import {
  Button,
  Card,
  CardBody,
  CardHeading,
  Disclosure,
  PageHeading,
} from "./ui";
import { useUi } from "./providers";
import { BackendProfileCard } from "./backend-auth";
import { useBackendAuth } from "./auth-provider";
import { NetworkPill, initials, useProfile } from "./shell";

/** Profile hub: account, shortcuts, settings, about/security and sign-out. */
export function Settings() {
  const { precise, setPrecise, toast, openWallet } = useUi();
  const { address } = useConnection();
  const auth = useBackendAuth();
  const router = useRouter();
  const profile = useProfile();
  const name = profile.data?.profile.display_name?.trim();
  return (
    <>
      <PageHeading title="Profile" />
      <div className="profile-hero">
        <span className="avatar avatar-lg" aria-hidden="true">
          {initials(name, address)}
        </span>
        <div className="min-w-0">
          <p className="profile-name">
            {name || (address ? shortenAddress(address) : "Wallet")}
          </p>
          <p className="small text-muted mono break-all">{address}</p>
          <NetworkPill />
        </div>
      </div>
      <nav className="link-list" aria-label="Account shortcuts">
        <Link href="/juror">
          <Scale size={18} aria-hidden="true" />
          Jury workspace
          <ChevronRight size={16} aria-hidden="true" />
        </Link>
        <Link href="/transactions">
          <History size={18} aria-hidden="true" />
          Transactions
          <ChevronRight size={16} aria-hidden="true" />
        </Link>
        <button type="button" onClick={openWallet}>
          <Wallet size={18} aria-hidden="true" />
          Wallet
          <ChevronRight size={16} aria-hidden="true" />
        </button>
      </nav>
      <div className="grid-main mt-6">
        <div className="stack">
          <BackendProfileCard />
          <Card label="Preferences">
            <CardHeading title="Preferences" />
            <CardBody>
              <label
                className="flex items-center justify-between gap-4"
                htmlFor="precision"
              >
                <span>
                  <span className="block font-medium">
                    Full token precision
                  </span>
                  <span className="small text-muted">
                    Show all six mUSD decimals.
                  </span>
                </span>
                <input
                  id="precision"
                  className="toggle"
                  type="checkbox"
                  checked={precise}
                  onChange={(e) => {
                    setPrecise(e.target.checked);
                    toast("Token display preference updated.");
                  }}
                />
              </label>
            </CardBody>
          </Card>
          <Card label="About and security">
            <CardHeading
              title="About & security"
              description={
                <span className="inline-flex items-center gap-1">
                  <ShieldCheck size={14} aria-hidden="true" />
                  {isLocalNetwork
                    ? "Local development network"
                    : `${activeNetwork.name} test network`}{" "}
                  · MockUSD has no real value
                </span>
              }
            />
            <CardBody className="stack-sm">
              <p className="small text-muted">
                Funds are held by the escrow smart contracts, not by TrustLayer.
                Every payment needs your wallet’s confirmation, and private
                files are shared only with the people involved. The contracts
                have not been independently audited.
              </p>
              <Disclosure plain summary="How your data is handled">
                <ul className="bullet-list small text-muted">
                  <li>Sign-in uses a wallet signature, never a transaction.</li>
                  <li>
                    Files and written submissions stay private; only their
                    fingerprints are recorded on-chain.
                  </li>
                  <li>
                    Approvals are for exact amounts and can be changed or
                    revoked at any time.
                  </li>
                </ul>
              </Disclosure>
              <a
                className="text-link small w-fit"
                href={REPOSITORY_URL}
                target="_blank"
                rel="noopener noreferrer"
              >
                Source code on GitHub
                <ExternalLink size={13} aria-hidden="true" />
              </a>
            </CardBody>
          </Card>
        </div>
        <div className="stack">
          <WalletSummary />
          <ProtocolDetails />
          <Button
            variant="danger-outline"
            className="btn-block"
            disabled={auth.busy}
            onClick={async () => {
              await auth.logout();
              router.replace("/sign-in");
            }}
          >
            <LogOut size={16} aria-hidden="true" />
            Sign out
          </Button>
        </div>
      </div>
    </>
  );
}

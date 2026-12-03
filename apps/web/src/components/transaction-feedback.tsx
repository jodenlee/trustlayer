"use client";
import { Check, ExternalLink, Wallet, XCircle } from "lucide-react";
import type { ReactNode } from "react";
import type { TransactionLifecycle } from "@/lib/blockchain/transactions";
import { activeNetwork, explorerTxUrl } from "@/lib/blockchain/network";
import { Button, Disclosure, Hash, Spinner } from "./ui";
import { Money } from "./money";

const titles: Record<string, string> = {
  validating: "Checking wallet and network…",
  "awaiting-signature": "Confirm in your wallet",
  confirming: "Waiting for confirmation…",
  submitted: "Submitted",
  confirmed: "Confirmed",
  reverted: "Transaction failed",
  failed: "Not completed",
  unconfirmed: "Confirmation unknown",
  rejected: "Declined in wallet",
  cancelled: "Cancelled by a replacement",
  replaced: "Replaced by another transaction",
};
export const IN_FLIGHT = [
  "validating",
  "awaiting-signature",
  "submitted",
  "confirming",
];
export const FAILED = [
  "reverted",
  "failed",
  "unconfirmed",
  "rejected",
  "cancelled",
  "replaced",
];

/** The real on-chain reference: short hash, explorer link, full hash on demand. */
function Reference({ hash }: { hash: string }) {
  const url = explorerTxUrl(hash as `0x${string}`);
  return (
    <Disclosure plain summary="Transaction details">
      <div className="stack-xs small">
        <Hash value={hash} full />
        {url && (
          <a
            className="text-link"
            href={url}
            target="_blank"
            rel="noreferrer noopener"
          >
            View on block explorer <ExternalLink size={12} aria-hidden="true" />
          </a>
        )}
      </div>
    </Disclosure>
  );
}

/**
 * Live state of one transaction, driven only by real wallet and receipt
 * events. No invented percentages or estimates: progress that can't be known
 * is shown as an indeterminate bar.
 */
export function TransactionFeedback({
  state,
}: {
  state: TransactionLifecycle;
}) {
  if (state.phase === "idle") return null;
  const waitingForWallet = state.phase === "awaiting-signature";
  const onChain = state.phase === "submitted" || state.phase === "confirming";
  const pending = state.phase === "validating" || waitingForWallet || onChain;
  const tone =
    state.phase === "confirmed"
      ? "success"
      : FAILED.includes(state.phase)
        ? "failed"
        : "";
  const needed = activeNetwork.confirmations;
  return (
    <div role="status" aria-live="polite" className={`tx-feedback ${tone}`}>
      <div className="tx-feedback-head">
        {waitingForWallet ? (
          <span className="wallet-pulse" aria-hidden="true">
            <Wallet size={16} />
          </span>
        ) : pending ? (
          <Spinner />
        ) : tone === "success" ? (
          <Check size={16} aria-hidden="true" />
        ) : tone === "failed" ? (
          <XCircle size={16} aria-hidden="true" />
        ) : null}
        <span>
          {state.phase === "unconfirmed" && state.errorKind === "nonce"
            ? "Stuck: wallet nonce is ahead of the chain"
            : (titles[state.phase] ?? state.phase)}
        </span>
      </div>
      {waitingForWallet && (
        <p className="text-muted">
          Approve the request in your wallet. Nothing is sent until you do.
        </p>
      )}
      {onChain && (
        <p className="text-muted">
          Submitted · waiting for {needed}{" "}
          {needed === 1 ? "confirmation" : "confirmations"}. Don’t submit it
          again.
        </p>
      )}
      {pending && <div className="progress-indeterminate" aria-hidden="true" />}
      {state.message && <p className="text-muted">{state.message}</p>}
      {state.refreshWarning && (
        <p className="text-muted">{state.refreshWarning}</p>
      )}
      {state.hash && <Reference hash={state.hash} />}
    </div>
  );
}

/** Final success state: what happened, the reference, and a way back. */
export function TransactionSuccess({
  title,
  summary,
  amount,
  hash,
  warning,
  returnLabel = "Done",
  onReturn,
}: {
  title: string;
  summary?: ReactNode;
  amount?: bigint;
  hash?: string;
  warning?: ReactNode;
  returnLabel?: string;
  onReturn: () => void;
}) {
  return (
    <div
      className="tx-success"
      data-testid="tx-success"
      role="status"
      aria-live="polite"
    >
      <span className="success-mark" aria-hidden="true">
        <svg viewBox="0 0 52 52">
          <circle cx="26" cy="26" r="24" />
          <path d="M15 27l7 7 15-16" />
        </svg>
      </span>
      <h3 className="tx-success-title">{title}</h3>
      {summary && <p className="text-muted">{summary}</p>}
      {amount !== undefined && amount > 0n && (
        <p className="tx-success-amount">
          <Money amount={amount} />
        </p>
      )}
      {warning && (
        <p role="alert" className="form-error text-left">
          {warning}
        </p>
      )}
      {hash && <Reference hash={hash} />}
      <Button className="btn-block" onClick={onReturn} autoFocus>
        {returnLabel}
      </Button>
    </div>
  );
}

/** Action-specific success titles; falls back to "<action> confirmed". */
export function successTitle(action: string) {
  const known: [RegExp, string][] = [
    [/^Register as juror$/, "You’re registered"],
    [/^Approve stake allowance$/, "Allowance approved"],
    [/^Reset allowance to 0$/, "Allowance reset"],
    [/^Revoke allowance$/, "Allowance revoked"],
    [/^Deposit stake$/, "Stake deposited"],
    [/^Withdraw unlocked stake$/, "Stake withdrawn"],
    [/dispute fee$/, "Dispute fee approved"],
    [/^Open dispute$/, "Dispute opened"],
    [/^Record response/, "Response recorded"],
    [/^Vote:/, "Vote submitted"],
    [/^Finalize/, "Dispute finalized"],
    [/^Claim/, "Reward claimed"],
    [/^1\. Approve mUSD$|^Approve mUSD for escrow$/, "Spending approved"],
    [/Fund escrow$/, "Escrow funded"],
    [/^Accept project$/, "Project accepted"],
    [/^Submit milestone$/, "Milestone submitted"],
    [/^Approve & pay milestone$/, "Payment successful"],
    [/^Release/, "Payment released"],
  ];
  return (
    known.find(([pattern]) => pattern.test(action))?.[1] ??
    `${action} confirmed`
  );
}

/** Return destination label for the current page. */
export function returnLabelFor(pathname: string) {
  if (pathname.startsWith("/juror")) return "Back to Jury";
  if (pathname.startsWith("/disputes/")) return "Back to dispute";
  if (pathname.startsWith("/projects/")) return "Back to project";
  return "Done";
}

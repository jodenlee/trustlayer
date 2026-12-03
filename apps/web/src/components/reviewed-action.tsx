"use client";
import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import type { Hash } from "viem";
import { useVerifiedDeployment } from "@/lib/blockchain/hooks/use-protocol";
import {
  useProtocolTransaction,
  type ProtocolWriteContext,
} from "@/lib/blockchain/hooks/use-protocol-transaction";
import { deploymentScope, type AttemptDetails } from "@/lib/blockchain/session";
import { describeError } from "@/lib/blockchain/errors";
import type { ReceiptSummary } from "@/lib/blockchain/transactions";
import { Button, Disclosure, Notice } from "./ui";
import { Dialog } from "./dialog";
import { usePathname } from "next/navigation";
import {
  FAILED,
  TransactionFeedback,
  TransactionSuccess,
  returnLabelFor,
  successTitle,
} from "./transaction-feedback";
import { useUi } from "./providers";
import { useBackendAuth } from "./auth-provider";

type Submission = (context: ProtocolWriteContext) => Promise<Hash>;
/** Snapshot the reviewed action, actor and deployment. Keep feedback visible until explicit dismissal. */
interface ActionProps {
  title: string;
  children: ReactNode;
  disabled?: boolean;
  submit: Submission;
  details?: Omit<AttemptDetails, "kind" | "expectedScope">;
  onConfirmed?: (
    receipt: ReceiptSummary,
    context: ProtocolWriteContext,
  ) => Promise<void>;
  closeAfterConfirmed?: boolean;
}
const ReviewContext = createContext<{
  busy: boolean;
  open: (action: ActionProps) => void;
} | null>(null);
export function ReviewedActionProvider({ children }: { children: ReactNode }) {
  const deployment = useVerifiedDeployment();
  const tx = useProtocolTransaction();
  const { toast } = useUi();
  // A review belongs to the signed-in wallet; hide it once that session ends
  // (sign-out, expiry, account switch) unless a request is already in flight.
  const auth = useBackendAuth();
  const [review, setReview] = useState<{
    actor: string;
    scope: string;
    submit: Submission;
    title: string;
    details: ActionProps["details"];
    content: ReactNode;
    confirmed?: ActionProps["onConfirmed"];
    closeAfterConfirmed?: boolean;
  }>();
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);
  // Off-chain follow-up (file association, navigation) after confirmation.
  const [syncing, setSyncing] = useState(false);
  const [syncWarning, setSyncWarning] = useState("");
  const pathname = usePathname();
  // A verified successful receipt is final for this request: say so at once,
  // while dependent reads refresh in the background (the next action stays
  // blocked until they finish, via tx.isBusy()).
  const confirmedNow = done || tx.state.phase === "confirmed";
  const flight = useRef(false);
  const feedback = useRef<HTMLDivElement>(null);
  const same =
    !!review &&
    deployment.ready &&
    review.actor === deployment.address?.toLowerCase() &&
    review.scope === deploymentScope(deployment.data!.manifest);
  useEffect(() => {
    if (review && (tx.state.phase !== "idle" || error))
      feedback.current?.scrollIntoView({ block: "nearest" });
  }, [review, tx.state.phase, error]);
  async function confirm() {
    if (flight.current || tx.isBusy() || confirmedNow) return;
    if (!same || !review) {
      setError(
        "The wallet or deployment changed. Close this dialog and review again.",
      );
      return;
    }
    flight.current = true;
    setError("");
    try {
      let originalContext: ProtocolWriteContext | undefined;
      const receipt = await tx.execute(
        async (context) => {
          originalContext = context;
          return review.submit(context);
        },
        { ...review.details, kind: review.title, expectedScope: review.scope },
      );
      if (receipt) {
        setDone(true);
        toast(`${review.title} confirmed.`);
        if (review.confirmed && originalContext) {
          // Never resend on-chain to repair off-chain follow-up: report it.
          setSyncing(true);
          try {
            await review.confirmed(receipt, originalContext);
            if (review.closeAfterConfirmed !== false) setReview(undefined);
          } catch (e) {
            setSyncWarning(
              `Confirmed on-chain, but finishing up failed: ${e instanceof Error ? e.message : "unknown error"}. Don’t repeat the transaction.`,
            );
          } finally {
            setSyncing(false);
          }
        }
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : describeError(e).message);
    } finally {
      flight.current = false;
    }
  }
  // Actions with off-chain follow-up succeed only once it has finished.
  const successNow = review?.confirmed ? done && !syncing : confirmedNow;
  const stage: "review" | "pending" | "failed" =
    tx.isBusy() || syncing
      ? "pending"
      : FAILED.includes(tx.state.phase) || (error && tx.state.phase !== "idle")
        ? "failed"
        : "review";
  // Retrying is only safe when nothing reached the network.
  const canRetry = stage === "failed" && !tx.state.hash;
  return (
    <ReviewContext.Provider
      value={{
        busy: tx.isBusy(),
        open: (action) => {
          if (tx.isBusy()) return;
          tx.reset();
          setDone(false);
          setError("");
          setSyncWarning("");
          if (deployment.ready)
            setReview({
              actor: deployment.address!.toLowerCase(),
              scope: deploymentScope(deployment.data!.manifest),
              title: action.title,
              submit: action.submit,
              details: action.details,
              content: action.children,
              confirmed: action.onConfirmed,
              closeAfterConfirmed: action.closeAfterConfirmed,
            });
        },
      }}
    >
      {children}
      <Dialog
        open={
          !!review &&
          (review.actor === auth.session?.address.toLowerCase() || tx.isBusy())
        }
        title={review?.title ?? "Review transaction"}
        onClose={() => setReview(undefined)}
      >
        {successNow ? (
          <TransactionSuccess
            title={successTitle(review?.title ?? "")}
            amount={review?.details?.amount}
            hash={tx.state.hash}
            warning={syncWarning || undefined}
            returnLabel={returnLabelFor(pathname)}
            onReturn={() => setReview(undefined)}
          />
        ) : (
          <div className="stack">
            {stage === "review" && (
              <div className="review-body">{review?.content}</div>
            )}
            <div ref={feedback} className="stack-sm">
              <TransactionFeedback state={tx.state} />
              {syncing && (
                <p role="status" className="small text-muted">
                  Confirmed on-chain · finishing up…
                </p>
              )}
              {error && (
                <p role="alert" className="form-error">
                  {error}
                </p>
              )}
            </div>
            {!same && stage === "review" && (
              <Notice tone="warning">
                <p>
                  The wallet or network changed. Review again once verified.
                </p>
              </Notice>
            )}
            {stage === "review" && (
              <Disclosure plain summary="Acting wallet">
                <span className="mono break-all">{review?.actor}</span>
              </Disclosure>
            )}
            {stage === "review" ? (
              <div className="dialog-actions">
                <Button variant="ghost" onClick={() => setReview(undefined)}>
                  Cancel
                </Button>
                <Button
                  disabled={!same || tx.isBusy()}
                  onClick={() => void confirm()}
                >
                  Confirm in wallet
                </Button>
              </div>
            ) : stage === "pending" ? (
              <Button className="btn-block" disabled>
                Request pending…
              </Button>
            ) : (
              <div className="dialog-actions">
                <Button variant="ghost" onClick={() => setReview(undefined)}>
                  Close
                </Button>
                {canRetry && (
                  <Button
                    onClick={() => {
                      tx.reset();
                      setError("");
                    }}
                  >
                    Try again
                  </Button>
                )}
              </div>
            )}
          </div>
        )}
      </Dialog>
    </ReviewContext.Provider>
  );
}
export function ReviewedAction(
  props: ActionProps & { variant?: "primary" | "secondary" },
) {
  const context = useContext(ReviewContext);
  const deployment = useVerifiedDeployment();
  if (!context) throw new Error("ReviewedActionProvider required");
  return (
    <Button
      variant={props.variant}
      disabled={props.disabled || !deployment.ready || context.busy}
      onClick={() => context.open(props)}
    >
      {props.title}
    </Button>
  );
}

"use client";
import { Check, X } from "lucide-react";
import type { LocalDeployment } from "@trustlayer/contracts";
import type { Address } from "viem";
import { parseMUSD } from "@/lib/format";
import { executeJurorAction } from "@/lib/blockchain/arbitration-actions";
import {
  allowanceStep,
  amountInput,
  depositCheck,
  invalidAllowance,
  parseAllowanceInput,
} from "@/lib/blockchain/allowance";
import {
  Button,
  Card,
  CardBody,
  CardHeading,
  Field,
  Input,
  KeyValue,
} from "./ui";
import { Money } from "./money";
import { ReviewedAction } from "./reviewed-action";
import { useWorkflowInput } from "./workflow-provider";

/** On-chain juror reads (wallet balance and registry allowance included). */
export interface StakeView {
  balance: bigint;
  allowance: bigint;
  minimum: bigint;
  info: { availableStake: bigint; depositedStake: bigint };
}

/**
 * Juror stake funding in two clearly separate steps: (1) an exact,
 * replaceable token allowance for the juror registry, which moves nothing,
 * and (2) depositing stake, which moves mUSD and is limited by both the wallet
 * balance and the approved allowance. Every figure is the fresh on-chain read.
 */
export function StakePanel({
  view,
  busy,
  manifest,
  address,
}: {
  view: StakeView;
  busy: boolean;
  manifest: LocalDeployment | undefined;
  address: Address | undefined;
}) {
  const [allowanceText, setAllowanceText] = useWorkflowInput(
    manifest,
    address,
    "stake-allowance",
    // Start from the actual on-chain allowance so an existing approval shows
    // as already set (not as a pending change).
    view.allowance > 0n ? amountInput(view.allowance) : "100",
  );
  const [depositText, setDepositText] = useWorkflowInput(
    manifest,
    address,
    "stake-deposit",
    "100",
  );
  const target = parseAllowanceInput(allowanceText);
  const targetError = invalidAllowance(target);
  const step =
    target === null || targetError
      ? undefined
      : allowanceStep(view.allowance, target);
  const amount = parseMUSD(depositText);
  const check = depositCheck(amount, view.balance, view.allowance);
  const remaining =
    amount !== null && check.allowanceOk ? view.allowance - amount : undefined;
  return (
    <Card label="Add stake" className="jw-stake">
      <CardHeading
        title="Add stake"
        description="Two separate steps: approve an allowance, then deposit."
      />
      <CardBody className="jw-steps">
        <section className="jw-step" aria-label="Stake allowance">
          <h3 className="jw-step-title">
            <span className="jw-step-num" aria-hidden="true">
              1
            </span>
            Stake allowance
          </h3>
          <p className="small text-muted">
            Lets the jury contract take up to this amount when you deposit.
            Nothing moves yet. A new amount replaces the current one.
          </p>
          <KeyValue
            items={[
              {
                label: "Wallet balance",
                value: <Money amount={view.balance} />,
                testId: "stake-balance",
              },
              {
                label: "Approved for staking",
                value: <Money amount={view.allowance} />,
                testId: "stake-allowance",
              },
            ]}
          />
          <Field
            id="stake-allowance"
            label="New allowance total (mUSD)"
            hint="An exact amount, up to six decimal places. Enter 0 to revoke."
          >
            <Input
              id="stake-allowance"
              inputMode="decimal"
              value={allowanceText}
              onChange={(e) => setAllowanceText(e.target.value)}
            />
          </Field>
          {targetError ? (
            <p role="alert" className="form-error">
              {targetError}
            </p>
          ) : (
            target !== null &&
            target > view.balance && (
              <p className="small text-muted">
                This is more than your wallet balance. You can only deposit what
                you hold.
              </p>
            )
          )}
          {step?.kind === "reset" && (
            <p className="small text-muted" data-testid="allowance-reset-note">
              To change an existing allowance safely, it’s set to 0 first. Once
              that’s confirmed, approve the new amount of{" "}
              <Money amount={step.target} />.
            </p>
          )}
          <div className="button-row">
            {step?.kind === "reset" ? (
              <ReviewedAction
                title="Reset allowance to 0"
                disabled={busy}
                details={{ amount: 0n }}
                submit={(context) =>
                  executeJurorAction(context, "setStakeAllowance", 0n)
                }
              >
                <p>
                  Step 1 of 2: set your stake allowance from{" "}
                  <Money amount={view.allowance} /> to 0. Nothing is withdrawn
                  and your deposited stake is unaffected. After it’s confirmed,
                  approve the new amount separately.
                </p>
              </ReviewedAction>
            ) : step?.kind === "revoke" ? null : (
              <ReviewedAction
                title="Approve stake allowance"
                disabled={busy || step?.kind !== "approve"}
                details={{ amount: target ?? undefined }}
                submit={(context) =>
                  executeJurorAction(context, "setStakeAllowance", target!)
                }
              >
                <p>
                  Allow the juror registry to take up to exactly{" "}
                  <Money amount={target ?? 0n} /> from your wallet when you
                  deposit. This doesn’t move any mUSD.
                </p>
              </ReviewedAction>
            )}
            {view.allowance > 0n && step?.kind !== "reset" && (
              <ReviewedAction
                variant={step?.kind === "revoke" ? "primary" : "secondary"}
                title="Revoke allowance"
                disabled={busy}
                details={{ amount: 0n }}
                submit={(context) =>
                  executeJurorAction(context, "setStakeAllowance", 0n)
                }
              >
                <p>
                  Set your stake allowance from{" "}
                  <Money amount={view.allowance} /> to 0. Nothing is withdrawn
                  and your deposited stake is unaffected.
                </p>
              </ReviewedAction>
            )}
          </div>
          {step?.kind === "unchanged" && view.allowance > 0n && (
            <p
              className="small text-muted"
              style={{ display: "flex", gap: 6, alignItems: "baseline" }}
            >
              <Check
                size={12}
                aria-hidden="true"
                style={{ flex: "none", alignSelf: "center" }}
              />
              This allowance is already approved. Enter a different total to
              change it.
            </p>
          )}
        </section>
        <section className="jw-step" aria-label="Deposit stake">
          <h3 className="jw-step-title">
            <span className="jw-step-num" aria-hidden="true">
              2
            </span>
            Deposit stake
          </h3>
          <p className="small text-muted">
            You need <Money amount={view.minimum} /> available to be assigned
            cases.
          </p>
          <KeyValue
            items={[
              {
                label: "You can deposit now",
                value: <Money amount={check.max} />,
                testId: "stake-max",
              },
            ]}
          />
          <Field
            id="stake-deposit"
            label="Deposit amount (mUSD)"
            hint="Up to the lower of your wallet balance and approved allowance."
          >
            <div className="input-action">
              <Input
                id="stake-deposit"
                inputMode="decimal"
                value={depositText}
                onChange={(e) => setDepositText(e.target.value)}
              />
              <Button
                variant="secondary"
                size="sm"
                disabled={check.max === 0n}
                onClick={() => setDepositText(amountInput(check.max))}
              >
                Max
              </Button>
            </div>
          </Field>
          <ul className="requirements" aria-label="Deposit requirements">
            <li className={check.balanceOk ? "met" : "unmet"}>
              {check.balanceOk ? (
                <Check size={13} aria-hidden="true" />
              ) : (
                <X size={13} aria-hidden="true" />
              )}
              Wallet balance {check.balanceOk ? "covers" : "doesn’t cover"} this
              amount
            </li>
            <li className={check.allowanceOk ? "met" : "unmet"}>
              {check.allowanceOk ? (
                <Check size={13} aria-hidden="true" />
              ) : (
                <X size={13} aria-hidden="true" />
              )}
              Approved allowance{" "}
              {check.allowanceOk ? "covers" : "doesn’t cover"} this amount
            </li>
          </ul>
          {check.reason ? (
            <p className="small text-muted" data-testid="deposit-blocked">
              {check.reason}
            </p>
          ) : (
            remaining !== undefined && (
              <p className="small text-muted">
                Allowance left after this deposit: <Money amount={remaining} />
              </p>
            )
          )}
          <div className="button-row">
            <ReviewedAction
              title="Deposit stake"
              disabled={busy || !!check.reason}
              details={{ amount: amount ?? undefined }}
              submit={(context) =>
                executeJurorAction(context, "deposit", amount!)
              }
              // Keep the dialog open on "Confirmed", like every other action.
              closeAfterConfirmed={false}
              onConfirmed={async () => {
                // A deposit consumes allowance; keep the allowance field in
                // step with what remains so no reset step appears spuriously.
                if (remaining !== undefined)
                  setAllowanceText(amountInput(remaining));
              }}
            >
              <p>
                Move <Money amount={amount ?? 0n} /> from your wallet into juror
                stake.{" "}
                {remaining !== undefined && (
                  <>
                    <Money amount={remaining} /> of your allowance stays
                    approved.
                  </>
                )}
              </p>
            </ReviewedAction>
          </div>
        </section>
      </CardBody>
    </Card>
  );
}

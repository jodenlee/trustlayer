"use client";
import { ArrowRight, Gift, RefreshCw, Vote } from "lucide-react";
import {
  useJuror,
  useWalletCases,
} from "@/lib/blockchain/hooks/use-arbitration";
import { caseActions, caseRole } from "@/lib/blockchain/arbitration";
import { disputeLabel } from "@/lib/display-ids";
import { parseMUSD, timeUntil } from "@/lib/format";
import { executeJurorAction } from "@/lib/blockchain/arbitration-actions";
import { describeError } from "@/lib/blockchain/errors";
import {
  Button,
  ButtonLink,
  Disclosure,
  Card,
  CardBody,
  CardHeading,
  EmptyState,
  Field,
  Input,
  LoadingRow,
  PageHeading,
  StatusBadge,
} from "./ui";
import { Money } from "./money";
import { ReviewedAction } from "./reviewed-action";
import { ChainDisputes } from "./chain-disputes";
import { StakePanel } from "./stake-panel";
import { useWorkflowInput } from "./workflow-provider";

/**
 * Juror responsibilities derived from the same bounded case pages the
 * assignments list below reads (one shared query, no extra chain reads).
 * Counts cover the loaded pages only.
 */
function useJurorDuties() {
  const data = useWalletCases();
  const account = data.deployment.address;
  const ready =
    !!account && data.deployment.readable && data.isSuccess && !data.isError;
  const mine = ready
    ? data.cases.filter((c) => caseRole(c.dispute, account) === "Juror")
    : [];
  const actions = mine.map((c) => ({
    c,
    a: caseActions(c.dispute, account!, data.now, c.vote, c.claimable),
  }));
  const votes = actions
    .filter((x) => x.a.vote)
    .map((x) => x.c)
    .sort((x, y) =>
      x.dispute.votingDeadline < y.dispute.votingDeadline
        ? -1
        : x.dispute.votingDeadline > y.dispute.votingDeadline
          ? 1
          : 0,
    );
  const claims = actions.filter((x) => x.a.claim).map((x) => x.c);
  const claimTotal = claims.reduce((sum, c) => sum + c.claimable, 0n);
  return {
    ready,
    partial: !!data.hasNextPage,
    now: data.now,
    votes,
    claims,
    claimTotal,
  };
}

export function ChainJuror() {
  const read = useJuror();
  const duties = useJurorDuties();
  const [withdraw, setWithdraw] = useWorkflowInput(
    read.deployment.data?.manifest,
    read.deployment.address,
    "stake-withdrawal",
  );
  const withdrawal = parseMUSD(withdraw);
  const view = read.view;
  const refresh = (
    <Button
      variant="ghost"
      size="sm"
      disabled={read.isFetching}
      onClick={() => void read.refetch()}
    >
      <RefreshCw size={13} aria-hidden="true" />
      Refresh juror balances
    </Button>
  );
  const shortfall =
    view && view.minimum > view.info.availableStake
      ? view.minimum - view.info.availableStake
      : 0n;
  // Progress toward the minimum, as a clamped whole percentage (not an amount).
  const progress =
    view && view.minimum > 0n
      ? view.info.availableStake >= view.minimum
        ? 100
        : Number((view.info.availableStake * 100n) / view.minimum)
      : 0;
  const nextVote = duties.votes[0];
  const firstClaim = duties.claims[0];
  return (
    <div className="jw-page">
      <PageHeading
        title="Jury"
        description="Judge disputes, vote on time and earn 4 mUSD per case."
      />
      <div className="stack">
        {!view ? (
          <Card>
            {read.deployment.ready && !read.error ? (
              <LoadingRow label="Loading juror stake…" />
            ) : (
              <EmptyState
                title={
                  !read.deployment.ready
                    ? "Waiting for the local network"
                    : "Couldn’t load your juror account"
                }
                description={
                  read.error
                    ? describeError(read.error).message
                    : "Your stake loads once your wallet and the contracts are verified."
                }
                action={
                  <Button
                    variant="secondary"
                    onClick={() => void read.refetch()}
                  >
                    Retry juror reads
                  </Button>
                }
              />
            )}
          </Card>
        ) : (
          <>
            {/* Registration (a one-time on-chain step) is separate from
                eligibility (enough available stake). Unregistered wallets see
                how to join first. */}
            {!view.info.registered && (
              <section
                className="next-step jw-register"
                aria-label="Become a juror"
              >
                <h2>Become a juror</h2>
                <p>
                  Registration is free (gas only) and moves no tokens. To
                  receive cases, keep at least <Money amount={view.minimum} />{" "}
                  of stake available; each case locks that amount until it’s
                  finalized.
                </p>
                <div className="button-row">
                  <ReviewedAction
                    title="Register as juror"
                    disabled={read.isFetching}
                    submit={(context) =>
                      executeJurorAction(context, "register")
                    }
                  >
                    <p>
                      Register this wallet once. This transfers no mUSD. You
                      become eligible after depositing at least 100 mUSD of
                      stake.
                    </p>
                  </ReviewedAction>
                </div>
              </section>
            )}
            <section className="jw-hero panel" aria-label="Juror status">
              <div className="jw-hero-top">
                <div className="jw-hero-status">
                  <StatusBadge
                    status={view.eligible ? "Eligible" : "Not eligible"}
                  />
                  <h2 className="jw-hero-title">
                    {view.eligible
                      ? "You can be assigned new cases"
                      : !view.info.registered
                        ? "Your juror stake"
                        : "More available stake needed"}
                  </h2>
                  <p className="jw-hero-sub">
                    {view.eligible ? (
                      <>
                        Each new case locks <Money amount={view.minimum} /> of
                        your available stake until it’s finalized.
                      </>
                    ) : !view.info.registered ? (
                      <>Stake can be deposited after registering.</>
                    ) : shortfall > 0n ? (
                      <>
                        Requires <Money amount={view.minimum} /> available. Add{" "}
                        <Money amount={shortfall} /> more to receive new cases.
                      </>
                    ) : (
                      <>
                        Requires <Money amount={view.minimum} /> of available
                        stake.
                      </>
                    )}
                  </p>
                </div>
                {refresh}
              </div>
              {!view.eligible && view.info.registered && (
                <div
                  className="jw-meter"
                  role="meter"
                  aria-label="Available stake toward the minimum"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={progress}
                >
                  <span style={{ width: `${progress}%` }} />
                </div>
              )}
              {/* Registered but not eligible: the stake action comes first. */}
              {!view.eligible && view.info.registered && (
                <div className="button-row">
                  <ButtonLink href="#manage-stake" size="sm">
                    Add stake
                    <ArrowRight size={14} aria-hidden="true" />
                  </ButtonLink>
                </div>
              )}
              <dl className="jw-figures" aria-label="Juror stake">
                <div className="jw-figure-main">
                  <dt>Available</dt>
                  <dd data-testid="juror-available">
                    <Money amount={view.info.availableStake} />
                  </dd>
                </div>
                <div>
                  <dt>Locked in cases</dt>
                  <dd data-testid="juror-locked">
                    <Money amount={view.info.lockedStake} />
                  </dd>
                </div>
                <div>
                  <dt>Deposited stake</dt>
                  <dd data-testid="juror-deposited">
                    <Money amount={view.info.depositedStake} />
                  </dd>
                </div>
              </dl>
            </section>

            {view.info.registered && (
              <section className="jw-duties" aria-label="Your responsibilities">
                <dl className="jw-duty-grid">
                  <div>
                    <dt>Active cases</dt>
                    <dd>{view.info.activeAssignments.toString()}</dd>
                    <dd className="jw-duty-hint">
                      Stake stays locked until finalized
                    </dd>
                  </div>
                  <div className={duties.votes.length ? "jw-duty-hot" : ""}>
                    <dt>Votes needed</dt>
                    <dd>{duties.ready ? duties.votes.length : "–"}</dd>
                    <dd className="jw-duty-hint">
                      {nextVote
                        ? `Next closes: ${timeUntil(nextVote.dispute.votingDeadline, duties.now)}`
                        : duties.ready
                          ? "Nothing waiting on you"
                          : "Checking your cases…"}
                    </dd>
                  </div>
                  <div className={duties.claims.length ? "jw-duty-hot" : ""}>
                    <dt>Rewards ready</dt>
                    <dd>{duties.ready ? duties.claims.length : "–"}</dd>
                    <dd className="jw-duty-hint">
                      {duties.claims.length ? (
                        <Money amount={duties.claimTotal} />
                      ) : duties.ready ? (
                        "4 mUSD per finalized case"
                      ) : (
                        "Checking your cases…"
                      )}
                    </dd>
                  </div>
                </dl>
                {(nextVote || firstClaim) && (
                  <ul className="jw-todo" aria-label="Needs your attention">
                    {nextVote && (
                      <li>
                        <span className="jw-todo-icon" aria-hidden="true">
                          <Vote size={16} />
                        </span>
                        <span className="jw-todo-text">
                          <strong>Your vote is needed</strong>
                          <span>
                            {disputeLabel(nextVote.id)} · voting{" "}
                            {timeUntil(
                              nextVote.dispute.votingDeadline,
                              duties.now,
                            )}
                          </span>
                        </span>
                        <ButtonLink size="sm" href={`/disputes/${nextVote.id}`}>
                          Vote now
                          <ArrowRight size={14} aria-hidden="true" />
                        </ButtonLink>
                      </li>
                    )}
                    {firstClaim && (
                      <li>
                        <span className="jw-todo-icon" aria-hidden="true">
                          <Gift size={16} />
                        </span>
                        <span className="jw-todo-text">
                          <strong>Reward ready</strong>
                          <span>
                            {disputeLabel(firstClaim.id)} ·{" "}
                            <Money amount={firstClaim.claimable} />
                          </span>
                        </span>
                        <ButtonLink
                          variant="secondary"
                          size="sm"
                          href={`/disputes/${firstClaim.id}`}
                        >
                          Claim reward
                          <ArrowRight size={14} aria-hidden="true" />
                        </ButtonLink>
                      </li>
                    )}
                  </ul>
                )}
                {duties.partial && (
                  <p className="small text-muted">
                    Votes and rewards count the cases loaded below.
                  </p>
                )}
              </section>
            )}
          </>
        )}

        <ChainDisputes jurorOnly />

        {view && view.info.registered && (
          <section
            className="jw-manage"
            aria-label="Manage stake"
            id="manage-stake"
          >
            <div className="jw-manage-head">
              <h2>Manage stake</h2>
              <p>
                Add stake to stay eligible, or withdraw what isn’t locked in
                cases.
              </p>
            </div>
            <StakePanel
              view={view}
              busy={read.isFetching}
              manifest={read.deployment.data?.manifest}
              address={read.deployment.address}
            />
            <Card label="Withdraw stake" className="jw-withdraw">
              <CardHeading
                title="Withdraw stake"
                description={
                  <>
                    Available now <Money amount={view.info.availableStake} />
                  </>
                }
              />
              <CardBody className="stack-sm">
                <div className="jw-withdraw-row">
                  <Field
                    id="stake-withdrawal"
                    label="Withdraw amount (mUSD)"
                    hint="Stake locked in open cases can’t be withdrawn until those cases are finalized."
                  >
                    <Input
                      id="stake-withdrawal"
                      inputMode="decimal"
                      value={withdraw}
                      onChange={(e) => setWithdraw(e.target.value)}
                    />
                  </Field>
                  <div className="button-row jw-withdraw-action">
                    <ReviewedAction
                      variant="secondary"
                      title="Withdraw unlocked stake"
                      disabled={
                        read.isFetching ||
                        withdrawal === null ||
                        withdrawal > view.info.availableStake
                      }
                      details={{ amount: withdrawal ?? undefined }}
                      submit={(context) =>
                        executeJurorAction(context, "withdraw", withdrawal!)
                      }
                    >
                      <p>
                        Withdraw <Money amount={withdrawal ?? 0n} /> to your
                        wallet. If less than 100 mUSD remains available, you
                        won’t receive new assignments. Locked stake isn’t
                        affected.
                      </p>
                    </ReviewedAction>
                  </div>
                </div>
                {withdrawal !== null &&
                  withdrawal > view.info.availableStake && (
                    <p role="alert" className="form-error">
                      Withdrawal exceeds unlocked stake.
                    </p>
                  )}
              </CardBody>
            </Card>
          </section>
        )}

        {view && (
          <Disclosure plain summary="How jury selection works">
            <p className="small text-muted">
              Jurors are chosen by rotation, not at random. There are no
              penalties for how you vote; every assigned juror can claim 4 mUSD
              once the case is finalized.
            </p>
          </Disclosure>
        )}
      </div>
    </div>
  );
}

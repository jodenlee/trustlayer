"use client";
import { useQueryClient } from "@tanstack/react-query";
import { SubmissionComposer } from "./submission-composer";
import { disputeLabel, projectLabel } from "@/lib/display-ids";
import Link from "next/link";
import { useState } from "react";
import { ArrowLeft, Check, CheckCircle2, RefreshCw } from "lucide-react";
import { useCaseDetail } from "@/lib/blockchain/hooks/use-arbitration";
import {
  caseActions,
  caseRole,
  caseStage,
  settlementAllocation,
  VOTES,
} from "@/lib/blockchain/arbitration";
import { executeCaseAction } from "@/lib/blockchain/arbitration-actions";
import {
  chainDate,
  MILESTONE_STATES,
  validEvidenceHash,
} from "@/lib/blockchain/projects";
import { timeUntil } from "@/lib/format";
import {
  Button,
  Card,
  CardBody,
  CardHeading,
  Disclosure,
  EmptyState,
  Hash,
  KeyValue,
  Notice,
  PageHeading,
  StatusBadge,
} from "./ui";
import { ReviewedAction } from "./reviewed-action";
import { Money } from "./money";
import { ChainHistory } from "./chain-history";
import { useWorkflowInput } from "./workflow-provider";
import { PrivateFiles, fileAssociationUrl } from "./private-files";
import { backendRequest } from "@/lib/auth-client";
import type { FileRecord } from "@/lib/files";
import { deploymentScope } from "@/lib/blockchain/session";
import { useUi } from "./providers";

const ZERO = /^0x0{64}$/i;
const voteEffect = [
  "",
  "The milestone amount goes to the freelancer, minus the 1% service fee.",
  "The full milestone amount is refunded to the client.",
  "Half goes to the freelancer (minus the service fee) and half to the client.",
];
const voteHint = [
  "",
  "Milestone to the freelancer, minus the 1% fee",
  "Full milestone refunded to the client",
  "Half each; the fee applies to the freelancer half",
];
export function ChainDisputeDetail({ id }: { id: bigint }) {
  const read = useCaseDetail(id);
  const [attachment, setAttachment] = useState<{
    file: FileRecord;
    scope: string;
  }>();
  const { toast } = useUi();
  const queries = useQueryClient();
  const [response, setResponse] = useWorkflowInput(
    read.deployment.data?.manifest,
    read.deployment.address,
    `response:${id}`,
  );
  const view = read.view;
  if (!view)
    return (
      <>
        <Link className="back-button" href="/disputes">
          <ArrowLeft size={16} aria-hidden="true" />
          Back to disputes
        </Link>
        <PageHeading title={disputeLabel(id)} />
        <Card>
          <EmptyState
            title={
              !read.deployment.ready
                ? "Waiting for the local network"
                : read.error
                  ? "Dispute unavailable"
                  : "Loading dispute…"
            }
            description={
              read.error instanceof Error
                ? read.error.message
                : "The case loads once your wallet and the contracts are verified."
            }
            action={
              <Button variant="secondary" onClick={() => void read.refetch()}>
                Retry dispute reads
              </Button>
            }
          />
        </Card>
      </>
    );
  const d = view.dispute;
  const account = read.deployment.address!;
  const role = caseRole(d, account);
  const stage = caseStage(d, view.now);
  const allowed = caseActions(d, account, view.now, view.vote, view.claimable);
  const allocation = settlementAllocation(
    d.milestoneAmount,
    d.freelancerBps,
    view.feeBps,
  );
  const votesCast = view.ballots.filter((ballot) => ballot !== 0).length;
  const details = {
    disputeId: id,
    projectId: d.projectId,
    milestoneIndex: Number(d.milestoneIndex),
  };
  const manifest = read.deployment.data!.manifest;
  const canSeeFiles = ["Client", "Freelancer", "Juror"].includes(role);
  const evidenceOpen =
    role !== "Juror" && d.status === 1 && view.now < d.responseDeadline;
  // One chronological list of everything submitted in the case.
  const caseFiles = canSeeFiles ? (
    <PrivateFiles
      key={`${deploymentScope(manifest)}:${account}:${id}`}
      manifest={manifest}
      projectId={d.projectId}
      index={Number(d.milestoneIndex)}
      disputeId={id}
      category="evidence"
      canUpload={false}
      committed={{
        opening: d.evidenceHash,
        response: ZERO.test(d.responseHash) ? undefined : d.responseHash,
      }}
    />
  ) : null;

  const stageCopy = {
    "Response window": {
      title: "Waiting for a response",
      text: `The other party can respond until ${chainDate(d.responseDeadline)} (${timeUntil(d.responseDeadline, view.now)}). Juror voting starts after that.`,
    },
    "Voting open": {
      title: "Jurors are voting",
      text: `Voting closes ${chainDate(d.votingDeadline)} (${timeUntil(d.votingDeadline, view.now)}). Two matching votes decide the outcome; without a majority, funds split 50/50.`,
    },
    "Ready to finalize": {
      title: "Voting has closed",
      text: "Anyone can now finalize the case. The contract computes the outcome and settles the milestone exactly once.",
    },
    Finalized: {
      title: d.fallbackApplied ? "50/50 fallback" : VOTES[d.ruling],
      text: `Finalized ${chainDate(d.finalizedAt)}. The outcome was computed by the contract from the jurors’ votes.`,
    },
  }[stage];

  // Arbitration stages, derived only from the stored deadlines, the latest
  // chain time and the stored status. A deadline passing never settles the
  // case: finalization is its own permissionless transaction.
  const stageState = (index: number): "done" | "current" | "upcoming" => {
    const current =
      d.status === 2
        ? 5
        : stage === "Response window"
          ? 1
          : stage === "Voting open"
            ? 2
            : 3;
    return index < current
      ? "done"
      : index === current
        ? "current"
        : "upcoming";
  };
  const stages = [
    {
      title: "Dispute opened",
      when: chainDate(d.openedAt),
      note: "Milestone funds frozen",
    },
    {
      title: "Response period",
      when: `Until ${chainDate(d.responseDeadline)}`,
      note:
        stage === "Response window"
          ? timeUntil(d.responseDeadline, view.now)
          : ZERO.test(d.responseHash)
            ? "No response recorded"
            : "Response recorded",
    },
    {
      title: "Voting period",
      when: `Until ${chainDate(d.votingDeadline)}`,
      note:
        stage === "Voting open"
          ? timeUntil(d.votingDeadline, view.now)
          : stage === "Response window"
            ? "Opens at the response deadline"
            : `${votesCast} of ${d.jurors.length} votes recorded`,
    },
    {
      title: "Ready for finalization",
      when: `After ${chainDate(d.votingDeadline)}`,
      note:
        d.status === 2
          ? "Finalize transaction confirmed"
          : "Anyone can submit the finalize transaction",
    },
    {
      title: "Finalized",
      when: d.status === 2 ? chainDate(d.finalizedAt) : "Not finalized yet",
      note: d.status === 2 ? "Milestone settled once" : "Settles the milestone",
    },
  ];
  const hasAction =
    allowed.respond || allowed.vote || allowed.finalize || allowed.claim;

  return (
    <>
      <Link className="back-button" href="/disputes">
        <ArrowLeft size={16} aria-hidden="true" />
        Back to disputes
      </Link>
      <header className="panel dp-overview">
        <div className="dp-overview-top">
          <span className="dp-overview-role">
            {role === "Viewer" ? "Viewing only" : role}
          </span>
          <StatusBadge status={stage} />
        </div>
        <div className="dp-overview-body">
          <div className="dp-overview-main">
            <h1>{disputeLabel(id)}</h1>
            <p className="dp-overview-sub">
              Milestone {Number(d.milestoneIndex) + 1} of{" "}
              <Link className="text-link" href={`/projects/${d.projectId}`}>
                {projectLabel(d.projectId)}
              </Link>
            </p>
          </div>
          <dl className="dp-overview-amount">
            <dt>{d.status === 2 ? "Settled milestone" : "Frozen in escrow"}</dt>
            <dd>
              <Money amount={d.milestoneAmount} />
            </dd>
          </dl>
        </div>
      </header>
      {!read.deployment.ready && (
        <p role="status" className="small text-muted mb-4">
          Rechecking the network. Showing the last verified case; actions are
          paused.
        </p>
      )}
      <div className="grid-main dp-detail">
        <div className="stack">
          <section
            className={`dp-hero ${d.status === 2 ? "dp-hero-final" : hasAction ? "dp-hero-action" : stage === "Ready to finalize" ? "dp-hero-warning" : ""}`}
            aria-label="Case status"
          >
            <div className="dp-hero-top">
              <span className="dp-eyebrow">
                {d.status === 2
                  ? "OUTCOME"
                  : hasAction
                    ? "YOUR NEXT STEP"
                    : "CURRENT STAGE"}
              </span>
              <Button
                variant="ghost"
                size="sm"
                disabled={read.isFetching}
                onClick={() => void read.refetch()}
              >
                <RefreshCw size={13} aria-hidden="true" />
                Refresh case
              </Button>
            </div>
            <div className="dp-hero-copy">
              <h2>{stageCopy.title}</h2>
              <p>{stageCopy.text}</p>
            </div>
            {d.status === 2 && (
              <>
                {d.fallbackApplied && (
                  <p className="dp-fallback">
                    No two-vote majority was recorded, so the contract applied
                    the 50/50 fallback.
                  </p>
                )}
                <dl
                  className="breakdown dp-settlement"
                  data-testid="case-settlement"
                  aria-label="Settlement"
                >
                  <div>
                    <dt>Freelancer gross ({d.freelancerBps / 100}%)</dt>
                    <dd>
                      <Money amount={allocation.freelancerGross} />
                    </dd>
                  </div>
                  <div>
                    <dt>Service fee (1% of freelancer gross)</dt>
                    <dd>
                      <Money amount={allocation.serviceFee} />
                    </dd>
                  </div>
                  <div>
                    <dt>Client refund</dt>
                    <dd>
                      <Money amount={allocation.clientRefund} />
                    </dd>
                  </div>
                  <div>
                    <dt>Freelancer net</dt>
                    <dd>
                      <Money amount={allocation.freelancerNet} />
                    </dd>
                  </div>
                </dl>
              </>
            )}
            {allowed.respond && (
              <div className="dp-action" aria-label="Your response">
                <h3>Your response</h3>
                <p className="small text-muted">
                  You can record one response before the deadline. Write your
                  side and attach supporting files if you like; only their
                  combined fingerprint is recorded on-chain.
                </p>
                <SubmissionComposer
                  key={`${deploymentScope(manifest)}:${account}:response:${id}`}
                  manifest={manifest}
                  projectId={d.projectId}
                  index={Number(d.milestoneIndex)}
                  disputeId={id}
                  category="response"
                  textLabel="Your written response"
                  textHint="Explain your side of the disagreement and what outcome you consider fair. Visible only to the other party and the assigned jurors."
                  prepareLabel="Prepare response"
                  canUpload
                  onPrepared={({ file }) => {
                    setResponse(file.content_hash);
                    setAttachment({ file, scope: deploymentScope(manifest) });
                  }}
                  onCleared={() => {
                    setResponse("");
                    setAttachment(undefined);
                  }}
                />
                <div className="button-row dp-action-submit">
                  <ReviewedAction
                    title="Record response"
                    closeAfterConfirmed={false}
                    details={details}
                    disabled={read.isFetching || !validEvidenceHash(response)}
                    submit={(context) =>
                      executeCaseAction(context, "respond", id, response)
                    }
                    onConfirmed={async (receipt, context) => {
                      if (
                        attachment?.scope ===
                          deploymentScope(context.manifest) &&
                        attachment.file.content_hash ===
                          response.toLowerCase() &&
                        attachment.file.project_id === String(d.projectId) &&
                        attachment.file.milestone_index ===
                          Number(d.milestoneIndex) &&
                        attachment.file.dispute_id === String(id) &&
                        attachment.file.uploader ===
                          context.account.toLowerCase()
                      ) {
                        try {
                          await backendRequest(
                            fileAssociationUrl(
                              context.manifest,
                              attachment.file.id,
                            ),
                            "POST",
                            {
                              transactionHash: receipt.transactionHash,
                              disputeId: String(id),
                            },
                          );
                        } catch {
                          toast(
                            "Response confirmed on-chain. Retry the private file association separately; do not resubmit the response.",
                          );
                        }
                      }
                    }}
                  >
                    <p>
                      Record your response once. Its fingerprint commits your
                      written response and attachments; it doesn’t extend
                      deadlines or change the jurors.
                    </p>
                    <p className="mt-2 small">
                      <Hash value={response} />
                    </p>
                  </ReviewedAction>
                </div>
              </div>
            )}
            {role === "Juror" && d.status !== 2 && (
              <div className="dp-action" aria-label="Your vote">
                <h3>Your recorded vote: {VOTES[view.vote]}</h3>
                <div className="vote-options dp-votes">
                  {[1, 2, 3].map((vote) => (
                    <div className="dp-vote-option" key={vote}>
                      <ReviewedAction
                        variant="secondary"
                        title={`Vote: ${VOTES[vote]}`}
                        details={details}
                        disabled={!allowed.vote || read.isFetching}
                        submit={(context) =>
                          executeCaseAction(context, "vote", id, vote)
                        }
                      >
                        <p>
                          <strong>{VOTES[vote]}.</strong> {voteEffect[vote]}{" "}
                          Your vote is public and can’t be changed. Two matching
                          votes decide the ruling; the case is finalized after
                          voting closes.
                        </p>
                      </ReviewedAction>
                      <span className="dp-vote-effect">{voteHint[vote]}</span>
                    </div>
                  ))}
                </div>
                <p className="small text-muted">
                  {allowed.vote
                    ? "Votes are public and permanent once confirmed."
                    : view.vote !== 0
                      ? "You have already voted."
                      : stage === "Response window"
                        ? "Voting opens when the response deadline is reached."
                        : "Voting is closed for this case."}
                </p>
              </div>
            )}
            {allowed.finalize && (
              <div className="button-row dp-action-submit">
                <ReviewedAction
                  title="Finalize dispute"
                  details={details}
                  disabled={read.isFetching}
                  submit={(context) =>
                    executeCaseAction(context, "finalize", id)
                  }
                >
                  <p>
                    The contract computes the ruling from the recorded votes,
                    settles the disputed milestone once, releases the jurors’
                    locked stake and reserves their rewards. You don’t choose
                    the outcome.
                  </p>
                </ReviewedAction>
              </div>
            )}
            {d.status !== 2 && !allowed.finalize && (
              <p className="small text-muted">
                Finalization becomes available to anyone strictly after the
                voting deadline, even if jurors abstain.
              </p>
            )}
            {role === "Juror" && d.status === 2 && (
              <div className="dp-action" aria-label="Juror reward">
                <h3>
                  Claimable reward: <Money amount={view.claimable} />
                </h3>
                <p className="small text-muted">
                  {view.claimed
                    ? "Your 4 mUSD reward was claimed for this case."
                    : "Every assigned juror, including those who didn’t vote, can claim 4 mUSD once."}
                </p>
                {allowed.claim && (
                  <div className="button-row dp-action-submit">
                    <ReviewedAction
                      title="Claim 4 mUSD reward"
                      details={{ ...details, amount: view.claimable }}
                      disabled={read.isFetching}
                      submit={(context) =>
                        executeCaseAction(context, "claim", id)
                      }
                    >
                      <p>
                        Claim this case’s fixed juror reward to your own wallet.
                        It can only be claimed once.
                      </p>
                    </ReviewedAction>
                  </div>
                )}
              </div>
            )}
            {role === "Viewer" && (
              <p className="small text-muted">
                You’re not a party or juror in this case. You can finalize it
                after the voting deadline, but can’t respond, vote or claim
                rewards.
              </p>
            )}
          </section>
          <Card label="Arbitration timeline" className="dp-timeline-panel">
            <CardHeading
              title="Arbitration timeline"
              description="Deadlines use blockchain time (UTC)."
            />
            <CardBody>
              <dl className="dp-facts">
                <div>
                  <dt>
                    {d.status === 2 ? "Settled milestone" : "Frozen milestone"}
                  </dt>
                  <dd className="dp-fact-amount">
                    <Money amount={d.milestoneAmount} />
                  </dd>
                </div>
                <div>
                  <dt>Response deadline</dt>
                  <dd>{chainDate(d.responseDeadline)}</dd>
                </div>
                <div>
                  <dt>Voting deadline</dt>
                  <dd>{chainDate(d.votingDeadline)}</dd>
                </div>
                <div>
                  <dt>Votes recorded</dt>
                  <dd>
                    {votesCast} of {d.jurors.length}
                  </dd>
                </div>
              </dl>
              <ol className="dp-stages">
                {stages.map((s, index) => {
                  const state = stageState(index);
                  return (
                    <li
                      key={s.title}
                      className={`dp-stage dp-stage-${state}`}
                      aria-current={state === "current" ? "step" : undefined}
                    >
                      <span className="dp-stage-dot" aria-hidden="true">
                        {state === "done" && (
                          <Check size={11} strokeWidth={3} />
                        )}
                      </span>
                      <div className="dp-stage-text">
                        <h3>
                          {s.title}
                          {state === "current" && (
                            <span className="sr-only"> (current)</span>
                          )}
                        </h3>
                        <p className="dp-stage-when">{s.when}</p>
                        <p className="dp-stage-note">{s.note}</p>
                      </div>
                    </li>
                  );
                })}
              </ol>
              <p className="dp-timeline-foot small text-faint">
                Latest chain time {chainDate(view.now)}. Reaching a deadline
                only opens the next step; nothing is paid until the finalize
                transaction is confirmed.
              </p>
            </CardBody>
          </Card>
          <Card label="Evidence">
            <CardHeading
              title="Case record"
              description="Dispute reason, response and additional evidence in the order they were submitted. Private to the parties and assigned jurors."
            />
            <CardBody className="dp-record">
              {caseFiles ?? (
                <p className="small text-muted">
                  Only the parties and the assigned jurors can read case
                  submissions.
                </p>
              )}
              {evidenceOpen && (
                <div className="dp-action dp-add" aria-label="Add evidence">
                  <h3>Add evidence</h3>
                  <SubmissionComposer
                    key={`${deploymentScope(manifest)}:${account}:evidence:${id}`}
                    manifest={manifest}
                    projectId={d.projectId}
                    index={Number(d.milestoneIndex)}
                    disputeId={id}
                    category="evidence"
                    final
                    textLabel="Additional evidence"
                    textHint="Add context, clarifications or links. Saved immediately and can’t be edited."
                    prepareLabel="Add evidence"
                    canUpload
                    onPrepared={() =>
                      void queries.invalidateQueries({
                        queryKey: ["private-files"],
                      })
                    }
                  />
                </div>
              )}
              <p className="small text-faint">
                Parties can add written evidence and files until the response
                deadline. Additional evidence is kept off-chain, can’t be edited
                and stays readable by the parties and assigned jurors after the
                case closes.
              </p>
              <Disclosure plain summary="On-chain fingerprints">
                <div className="address-line">
                  <span className="label">Opening evidence</span>
                  <Hash value={d.evidenceHash} />
                </div>
                <div className="address-line">
                  <span className="label">Response</span>
                  {ZERO.test(d.responseHash) ? (
                    <span className="small text-muted">
                      No response recorded
                    </span>
                  ) : (
                    <Hash value={d.responseHash} />
                  )}
                </div>
              </Disclosure>
            </CardBody>
          </Card>
        </div>
        <aside className="stack dp-aside" aria-label="Case summary">
          <Card label="Jurors">
            <CardHeading
              title="Jurors"
              description={`Votes are public · ${votesCast} of ${d.jurors.length} recorded`}
            />
            <CardBody className="pt-1!">
              <ul className="dp-jurors">
                {d.jurors.map((juror, index) => {
                  const you = juror.toLowerCase() === account.toLowerCase();
                  return (
                    <li className="dp-juror" key={juror}>
                      <span className="dp-juror-head">
                        <span className="dp-juror-name">
                          Juror {index + 1}
                          {you && (
                            <>
                              {" "}
                              <span className="you-tag">You</span>
                            </>
                          )}
                        </span>
                        <span
                          className={`dp-ballot ${view.ballots[index] ? "dp-ballot-cast" : ""}`}
                        >
                          {view.ballots[index] ? (
                            <CheckCircle2 size={14} aria-hidden="true" />
                          ) : null}
                          {VOTES[view.ballots[index]]}
                        </span>
                      </span>
                      <Hash value={juror} label="Copy juror address" />
                    </li>
                  );
                })}
              </ul>
            </CardBody>
          </Card>
          <Card label="Parties">
            <CardHeading title="Parties" />
            <CardBody className="pt-1!">
              {(
                [
                  ["Client", d.client],
                  ["Freelancer", d.freelancer],
                  ["Opened by (paid 15 mUSD)", d.opener],
                ] as const
              ).map(([label, address]) => (
                <div className="address-line" key={label}>
                  <span className="label">{label}</span>
                  <Hash value={address} label={`Copy ${label} address`} />
                </div>
              ))}
            </CardBody>
          </Card>
          <Disclosure summary="Technical details">
            <KeyValue
              stacked
              items={[
                {
                  label: "Milestone state",
                  value: MILESTONE_STATES[view.milestoneState],
                },
                {
                  label: "Juror collateral",
                  value:
                    view.assignment.state === 2
                      ? "Unlocked for this case"
                      : view.assignment.state === 1
                        ? "100 mUSD locked per assigned juror"
                        : "Assignment unavailable",
                },
                {
                  label: "Treasury fee (3 mUSD)",
                  value: view.feeReceived
                    ? "Received on-chain"
                    : "Not received yet",
                },
                {
                  label: "Total service fees (all projects)",
                  value: <Money amount={view.treasuryServiceFees} />,
                },
                {
                  label: "Total dispute fees (all cases)",
                  value: <Money amount={view.treasuryDisputeFees} />,
                },
                { label: "Latest chain time", value: chainDate(view.now) },
              ]}
            />
            <Notice tone="neutral" className="mt-3">
              <p>
                Deadlines use blockchain time. Responses must arrive before the
                response deadline; votes are accepted from that deadline until
                the voting deadline inclusive.
              </p>
            </Notice>
          </Disclosure>
        </aside>
      </div>
      <div className="dp-activity">
        <ChainHistory projectIds={[d.projectId]} detail disputeIds={[id]} />
      </div>
    </>
  );
}

"use client";
import { SubmissionComposer } from "./submission-composer";
import { projectLabel, rawIdLabel } from "@/lib/display-ids";
import Link from "next/link";
import { useState } from "react";
import {
  ArrowDown,
  ArrowLeft,
  Check,
  Clock,
  LockKeyhole,
  RefreshCw,
} from "lucide-react";
import { useChainProject } from "@/lib/blockchain/hooks/use-projects";
import { useProtocolTransaction } from "@/lib/blockchain/hooks/use-protocol-transaction";
import {
  executeEscrowAction,
  type EscrowAction,
} from "@/lib/blockchain/escrow-actions";
import {
  PROJECT_STATES,
  chainDate,
  normalAllocation,
  projectActions,
  projectRole,
  validEvidenceHash,
  type ChainMilestone,
  type ChainProject,
} from "@/lib/blockchain/projects";
import { deploymentScope } from "@/lib/blockchain/session";
import { describeError } from "@/lib/blockchain/errors";
import { timeUntil } from "@/lib/format";
import { useWorkflowSession } from "./workflow-provider";
import { useUi } from "./providers";
import {
  Button,
  Card,
  CardBody,
  CardHeading,
  Disclosure,
  EmptyState,
  Hash,
  KeyValue,
  LoadingRow,
  Notice,
  StatusBadge,
} from "./ui";
import { Dialog } from "./dialog";
import { Money } from "./money";
import {
  TransactionFeedback,
  TransactionSuccess,
  successTitle,
} from "./transaction-feedback";
import { ChainHistory } from "./chain-history";
import { ProjectArbitration } from "./project-arbitration";
import {
  usePersistentProject,
  ProjectMetadataEditor,
} from "./project-metadata";
import { PrivateFiles, fileAssociationUrl } from "./private-files";
import { backendRequest } from "@/lib/auth-client";
import type { FileRecord } from "@/lib/files";

const labels: Record<EscrowAction, string> = {
  approveToken: "Approve mUSD for escrow",
  fund: "Fund escrow",
  accept: "Accept project",
  submit: "Submit milestone",
  approve: "Approve & pay milestone",
  release: "Release payment after review period",
};
const roleText = {
  Client: "You’re the client",
  Freelancer: "You’re the freelancer",
  Viewer: "Viewing only",
};
function milestoneStatus(
  project: ChainProject,
  m: ChainMilestone,
  index: number,
) {
  if (m.state === 3) return "Settled";
  if (m.state === 2) return "Disputed";
  if (m.state === 1) return "In review";
  return index === project.currentMilestone && project.state === 2
    ? "Active"
    : "Pending";
}
/** Visual position of a milestone on the progress track. */
function milestonePhase(
  project: ChainProject,
  m: ChainMilestone,
  index: number,
) {
  if (m.state === 3) return "settled";
  if (m.state === 2) return "disputed";
  if (index === project.currentMilestone && project.state === 2)
    return "current";
  return "upcoming";
}
function PayoutBreakdown({
  amount,
  feeBps,
}: {
  amount: bigint;
  feeBps: number;
}) {
  const allocation = normalAllocation(amount, feeBps);
  return (
    <dl className="breakdown" aria-label="Payout if approved">
      <div>
        <dt>Milestone amount</dt>
        <dd>
          <Money amount={allocation.gross} />
        </dd>
      </div>
      <div>
        <dt>Service fee ({feeBps / 100}%)</dt>
        <dd>
          <Money amount={allocation.serviceFee} />
        </dd>
      </div>
      <div>
        <dt>Freelancer receives</dt>
        <dd>
          <Money amount={allocation.freelancerNet} />
        </dd>
      </div>
    </dl>
  );
}
export function ChainProjectDetail({ id }: { id: bigint }) {
  const read = useChainProject(id);
  const tx = useProtocolTransaction();
  const session = useWorkflowSession();
  const { toast } = useUi();
  const [action, setAction] = useState<EscrowAction>();
  const [reviewContext, setReviewContext] = useState<{
    scope: string;
    actor: string;
    projectId: bigint;
    milestoneIndex?: number;
  }>();
  const [evidence, setEvidence] = useState("");
  const [selectedFile, setSelectedFile] = useState<{
    file: FileRecord;
    scope: string;
  }>();
  const [error, setError] = useState("");
  // The reviewed action whose lifecycle the dialog is showing, and its result.
  const [running, setRunning] = useState<EscrowAction>();
  const [outcome, setOutcome] = useState<{
    amount?: bigint;
    warning?: string;
  }>();
  const closeDialog = () => {
    setAction(undefined);
    setRunning(undefined);
    setOutcome(undefined);
  };
  const view = read.view;
  const config = read.deployment.data;
  const project = view?.project;
  const account = read.deployment.address;
  const localMetadata =
    project &&
    config &&
    account &&
    [project.client.toLowerCase(), project.freelancer.toLowerCase()].includes(
      account.toLowerCase(),
    )
      ? session.metadata(
          deploymentScope(config.manifest),
          id,
          project.metadataHash,
        )
      : undefined;
  const persistent = usePersistentProject(config?.manifest, id, !!project);
  const metadata = persistent.project
    ? {
        title: persistent.project.title,
        description: persistent.project.description,
        milestones: project!.milestones.map(
          (_, i) =>
            persistent.project!.milestones.find((m) => m.onchain_index === i)
              ?.name || `Milestone ${i + 1}`,
        ),
      }
    : localMetadata;
  const busy = tx.isBusy();
  const sameReviewContext =
    !!config &&
    !!reviewContext &&
    reviewContext.scope === deploymentScope(config.manifest) &&
    reviewContext.actor === account?.toLowerCase() &&
    reviewContext.projectId === id &&
    (reviewContext.milestoneIndex === undefined ||
      reviewContext.milestoneIndex === project?.currentMilestone);
  function reviewAction(kind: EscrowAction) {
    if (!config || !account) return;
    setReviewContext({
      scope: deploymentScope(config.manifest),
      actor: account.toLowerCase(),
      projectId: id,
      milestoneIndex: ["submit", "approve", "release"].includes(kind)
        ? project?.currentMilestone
        : undefined,
    });
    setAction(kind);
  }
  const actionAllowed =
    !!action &&
    !!project &&
    !!account &&
    !!view &&
    projectActions(project, account, view.now)[
      action === "approveToken" ? "fund" : action
    ];
  async function confirm() {
    if (!action || !project) return;
    const kind = action;
    if (!sameReviewContext) {
      setError(
        "The wallet, deployment or milestone changed. Review this action again before signing.",
      );
      setAction(undefined);
      return;
    }
    // Keep the dialog open through signing, confirmation and the result.
    setRunning(kind);
    setOutcome(undefined);
    setError("");
    const amount =
      kind === "fund" || kind === "approveToken"
        ? project.total
        : kind === "approve" || kind === "release"
          ? project.milestones[project.currentMilestone]?.amount
          : undefined;
    try {
      const receipt = await tx.execute(
        (context) =>
          executeEscrowAction(
            context,
            kind,
            id,
            evidence,
            undefined,
            reviewContext!.milestoneIndex,
          ),
        {
          kind: labels[kind],
          expectedScope: reviewContext!.scope,
          projectId: id,
          milestoneIndex: ["submit", "approve", "release"].includes(kind)
            ? project.currentMilestone
            : undefined,
          amount:
            kind === "fund" || kind === "approveToken"
              ? project.total
              : kind === "approve" || kind === "release"
                ? project.milestones[project.currentMilestone]?.amount
                : undefined,
        },
      );
      if (receipt?.status === "success") {
        toast(`${labels[kind]} confirmed.`);
        let warning: string | undefined;
        if (
          kind === "submit" &&
          config &&
          selectedFile &&
          selectedFile.scope === deploymentScope(config.manifest) &&
          selectedFile.file.uploader === account?.toLowerCase() &&
          selectedFile.file.content_hash === evidence.toLowerCase() &&
          selectedFile.file.project_id === String(id) &&
          selectedFile.file.milestone_index === reviewContext!.milestoneIndex
        ) {
          try {
            await backendRequest(
              fileAssociationUrl(config.manifest, selectedFile.file.id),
              "POST",
              { transactionHash: receipt.transactionHash },
            );
          } catch (e) {
            warning = `Milestone confirmed on-chain. Linking your submission needs a retry: ${e instanceof Error ? e.message : "Backend unavailable."} Don’t submit again; it can be linked without a new transaction.`;
          }
        }
        setEvidence("");
        setOutcome({ amount, warning });
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : describeError(e).message);
    }
  }
  const role = project && account ? projectRole(project, account) : "Viewer";
  const available =
    project && account && view
      ? projectActions(project, account, view.now)
      : undefined;
  const current = project?.milestones[project.currentMilestone];
  const disabled = busy || read.isFetching;

  function nextStep() {
    if (!project || !view || !available) return null;
    const expired = project.state < 2 && view.now > project.acceptBy;
    if (expired)
      return (
        <div className="pd-next pd-next--warning">
          <span className="pd-next-eyebrow">Acceptance window closed</span>
          <h2>This project can no longer be funded or accepted</h2>
          <p>
            The acceptance deadline ({chainDate(project.acceptBy)}) has passed.
            Any funded budget remains recorded in escrow; refund handling is not
            available in this interface yet.
          </p>
        </div>
      );
    if (available.fund)
      return (
        <div className="pd-next pd-next--action" aria-label="Next step">
          <span className="pd-next-eyebrow">Next step</span>
          <h2>Fund the escrow</h2>
          <p>
            Deposit the full budget of <Money amount={project.total} />. The
            freelancer can accept once it’s funded, and each milestone is paid
            out only when you approve it. Fund by {chainDate(project.acceptBy)}.
          </p>
          <KeyValue
            className="pd-next-figures"
            items={[
              { label: "Your balance", value: <Money amount={view.balance} /> },
              {
                label: "Approved for escrow",
                value: <Money amount={view.allowance} />,
                testId: "escrow-allowance",
              },
              {
                label: "Needed to fund",
                value: <Money amount={project.total} />,
              },
            ]}
          />
          {view.balance < project.total && (
            <p className="form-error" role="alert" aria-label="Funding balance">
              Insufficient mUSD balance for the full budget. Top up this wallet
              with development tokens first.
            </p>
          )}
          <div className="button-row pd-next-actions">
            {view.allowance < project.total ? (
              <Button
                disabled={disabled || view.balance < project.total}
                onClick={() => reviewAction("approveToken")}
              >
                1. Approve mUSD
              </Button>
            ) : (
              <span className="chip pd-chip-done">
                <Check size={12} aria-hidden="true" /> mUSD approved
              </span>
            )}
            <Button
              variant={view.allowance < project.total ? "secondary" : "primary"}
              disabled={
                disabled ||
                view.balance < project.total ||
                view.allowance < project.total
              }
              onClick={() => reviewAction("fund")}
            >
              2. Fund escrow
            </Button>
          </div>
          <p className="pd-next-note">
            Two separate wallet confirmations: approval lets the escrow contract
            take exactly the budget; funding moves it.
          </p>
        </div>
      );
    if (available.accept)
      return (
        <div className="pd-next pd-next--action" aria-label="Next step">
          <span className="pd-next-eyebrow">Next step</span>
          <h2>Review and accept this project</h2>
          <p>
            The client has funded <Money amount={project.total} /> in escrow.
            Accepting commits you to the milestones below. Accept by{" "}
            {chainDate(project.acceptBy)}.
          </p>
          <span className="pd-deadline">
            <Clock size={13} aria-hidden="true" />
            {timeUntil(project.acceptBy, view.now)}
          </span>
          <div className="button-row pd-next-actions">
            <Button disabled={disabled} onClick={() => reviewAction("accept")}>
              Accept project
            </Button>
          </div>
        </div>
      );
    const n = project.currentMilestone + 1;
    /** A status or an action that lives on the current milestone below. */
    const step = (
      title: string,
      text: React.ReactNode,
      options: { deadline?: bigint; jump?: string } = {},
    ) => (
      <div
        className={`pd-next ${options.jump ? "pd-next--action" : "pd-next--status"}`}
        aria-label="Next step"
      >
        <span className="pd-next-eyebrow">
          {options.jump ? "Next step" : "Status"}
        </span>
        <h2>{title}</h2>
        <p>{text}</p>
        {options.deadline !== undefined && options.deadline > view.now && (
          <span className="pd-deadline">
            <Clock size={13} aria-hidden="true" />
            {timeUntil(options.deadline, view.now)}
          </span>
        )}
        {options.jump && (
          <div className="button-row pd-next-actions">
            <a className="btn btn-primary" href={`#milestone-${n}`}>
              {options.jump}
              <ArrowDown size={15} aria-hidden="true" />
            </a>
          </div>
        )}
      </div>
    );
    if (project.state === 0)
      return step(
        "Waiting for the client to fund escrow",
        <>Funding must happen by {chainDate(project.acceptBy)}.</>,
        { deadline: project.acceptBy },
      );
    if (project.state === 1)
      return step(
        "Waiting for the freelancer to accept",
        <>
          The budget is in escrow. Acceptance closes{" "}
          {chainDate(project.acceptBy)}.
        </>,
        { deadline: project.acceptBy },
      );
    if (project.state === 3)
      return step(
        "All milestones are settled",
        "This project is complete. Payouts are listed under Activity.",
      );
    if (project.state === 4)
      return step("This project is closed", "No further actions are possible.");
    if (!current) return null;
    if (current.state === 2)
      return step(
        `Milestone ${n} is in dispute`,
        "Its funds are frozen until jurors decide. Follow the case from the milestone below.",
      );
    if (current.state === 1)
      return role === "Client"
        ? step(
            `Review milestone ${n}`,
            <>
              Download and check the delivery, then approve payment by{" "}
              {chainDate(current.reviewEnd)}. If there’s a problem you can open
              a dispute instead.
            </>,
            {
              deadline: current.reviewEnd,
              jump: available.approve ? "Go to the delivery" : undefined,
            },
          )
        : step(
            `Milestone ${n} is with the client for review`,
            <>
              The review window ends {chainDate(current.reviewEnd)}. After that,
              you can release the payment yourself.
            </>,
            {
              deadline: current.reviewEnd,
              jump: available.release ? "Go to payment release" : undefined,
            },
          );
    return role === "Freelancer"
      ? step(
          `Deliver milestone ${n}`,
          <>
            Upload your work privately and submit it by{" "}
            {chainDate(current.dueAt)} (a 48-hour grace period applies).
          </>,
          {
            deadline: current.dueAt,
            jump: available.submit ? "Start your delivery" : undefined,
          },
        )
      : step(
          `Milestone ${n} is in progress`,
          <>The freelancer’s delivery is due {chainDate(current.dueAt)}.</>,
          { deadline: current.dueAt },
        );
  }

  const hasTitle = !!metadata?.title;
  const settledCount =
    project?.milestones.filter((m) => m.state === 3).length ?? 0;

  return (
    <>
      <Link href="/projects" className="back-button">
        <ArrowLeft size={16} aria-hidden="true" />
        Back to projects
      </Link>
      <header className="panel pd-overview">
        {(hasTitle || (project && account)) && (
          <div className="pd-overview-top">
            <p className="pd-overview-meta">
              {hasTitle && <span>{projectLabel(id)}</span>}
              {project && account && (
                <span className="pd-role">{roleText[role]}</span>
              )}
            </p>
            {project && account && (
              <StatusBadge status={PROJECT_STATES[project.state]} />
            )}
          </div>
        )}
        <h1>{metadata?.title ?? projectLabel(id)}</h1>
        {(metadata || project) && (
          <p className="pd-overview-description">
            {metadata
              ? metadata.description
              : "No saved description for this project."}
          </p>
        )}
        {project && account && (
          <dl className="pd-metrics">
            <div>
              <dt>Total budget</dt>
              <dd>
                <Money amount={project.total} />
              </dd>
            </div>
            <div>
              <dt>In escrow</dt>
              <dd>
                <Money amount={project.escrowRemaining} />
              </dd>
            </div>
            <div className="pd-metrics-progress">
              <dt>Milestone progress</dt>
              <dd>
                {settledCount} of {project.milestoneCount} settled
                <span className="pd-segments" aria-hidden="true">
                  {project.milestones.map((m, index) => (
                    <span
                      key={index}
                      className={`pd-segment pd-segment--${milestonePhase(project, m, index)}`}
                    />
                  ))}
                </span>
              </dd>
            </div>
          </dl>
        )}
      </header>
      <div className="stack">
        {!action && <TransactionFeedback state={tx.state} />}
        {!action && error && (
          <p role="alert" className="form-error">
            {error}
          </p>
        )}
        {busy && (
          <Notice tone="info">
            <p>
              A wallet request is pending. Wait for its confirmation, or check{" "}
              <Link className="text-link" href="/transactions">
                Transactions
              </Link>{" "}
              before retrying.
            </p>
          </Notice>
        )}
        {view && !read.deployment.ready && (
          <p role="status" className="small text-muted">
            Rechecking the network. Showing the last verified project; actions
            are paused.
          </p>
        )}
        {read.deployment.ready && read.isError && (
          <Card>
            <EmptyState
              title="Project unavailable"
              description={
                read.error instanceof Error
                  ? read.error.message
                  : "Refresh the verified project data."
              }
              action={
                <Button variant="secondary" onClick={() => void read.refetch()}>
                  Retry project
                </Button>
              }
            />
          </Card>
        )}
        {read.deployment.ready && !view && !read.isError && (
          <LoadingRow label="Loading project from escrow…" />
        )}
        {view && project && account && available && (
          <div className="grid-main pd-layout">
            <div className="stack pd-main">
              {nextStep()}
              <Card label="Milestones" className="pd-milestones">
                <CardHeading
                  title="Milestones"
                  description="Paid in order · 72-hour client review"
                />
                <ol className="pd-track">
                  {project.milestones.map((m, index) => {
                    const isCurrent =
                      index === project.currentMilestone && project.state === 2;
                    const status = milestoneStatus(project, m, index);
                    const phase = milestonePhase(project, m, index);
                    const name =
                      metadata?.milestones[index] ?? `Milestone ${index + 1}`;
                    const files = config && (
                      <PrivateFiles
                        key={`${deploymentScope(config.manifest)}:${account}:${index}`}
                        manifest={config.manifest}
                        projectId={id}
                        index={index}
                        category="deliverable"
                        submittedHash={
                          m.state !== 0 &&
                          m.evidenceHash !== `0x${"0".repeat(64)}`
                            ? m.evidenceHash
                            : undefined
                        }
                        canUpload={isCurrent && available.submit}
                      />
                    );
                    const hasEvidence =
                      m.evidenceHash !== `0x${"0".repeat(64)}`;
                    const fingerprint = hasEvidence && (
                      <p className="small text-muted">
                        Submitted fingerprint <Hash value={m.evidenceHash} />
                      </p>
                    );
                    return (
                      <li
                        className={`pd-ms pd-ms--${phase}`}
                        key={index}
                        id={`milestone-${index + 1}`}
                      >
                        <span className="pd-ms-node" aria-hidden="true">
                          {m.state === 3 ? (
                            <Check size={14} strokeWidth={3} />
                          ) : (
                            index + 1
                          )}
                        </span>
                        <div className="pd-ms-head">
                          <div className="pd-ms-title">
                            <h3>{name}</h3>
                            <span className="pd-ms-amount">
                              <Money amount={m.amount} />
                            </span>
                          </div>
                          <div className="pd-ms-meta">
                            <StatusBadge status={status} />
                            <span>Due {chainDate(m.dueAt)}</span>
                            {m.submittedAt > 0n && (
                              <span>Submitted {chainDate(m.submittedAt)}</span>
                            )}
                            {m.state === 1 && (
                              <span className="pd-ms-deadline">
                                Review deadline {chainDate(m.reviewEnd)}
                              </span>
                            )}
                          </div>
                        </div>
                        {isCurrent ? (
                          <div className="pd-ms-body">
                            {m.state === 2 && (
                              <Notice tone="warning">
                                <p>
                                  <LockKeyhole
                                    size={13}
                                    className="inline mr-1"
                                    aria-hidden="true"
                                  />
                                  Frozen while the dispute is resolved.
                                  Approval, submission and release are
                                  unavailable.
                                </p>
                              </Notice>
                            )}
                            {available.submit && (
                              <div
                                className="pd-task"
                                aria-label="Deliver milestone"
                              >
                                <h4 className="pd-task-title">
                                  Deliver this milestone
                                </h4>
                                {config && (
                                  <SubmissionComposer
                                    key={`${deploymentScope(config.manifest)}:${account}:${index}`}
                                    manifest={config.manifest}
                                    projectId={id}
                                    index={index}
                                    category="deliverable"
                                    textLabel="Submission notes"
                                    textHint="Describe the completed work, add relevant links and explain how to review it. Private to you and the client; only a fingerprint goes on-chain."
                                    canUpload
                                    onPrepared={({ file }) => {
                                      setEvidence(file.content_hash);
                                      setSelectedFile({
                                        file,
                                        scope: deploymentScope(config.manifest),
                                      });
                                    }}
                                    onCleared={() => {
                                      setEvidence("");
                                      setSelectedFile(undefined);
                                    }}
                                  />
                                )}
                                <div className="button-row pd-task-actions">
                                  <Button
                                    disabled={
                                      disabled || !validEvidenceHash(evidence)
                                    }
                                    onClick={() => reviewAction("submit")}
                                  >
                                    Submit milestone
                                  </Button>
                                </div>
                              </div>
                            )}
                            {m.state === 1 && (
                              <div
                                className="pd-task"
                                aria-label="Review milestone"
                              >
                                <h4 className="pd-task-title">
                                  {role === "Client"
                                    ? "Review the delivery"
                                    : "Waiting for client review"}
                                </h4>
                                <div className="pd-part pd-work">
                                  {files}
                                  {fingerprint && (
                                    <Disclosure
                                      plain
                                      summary="On-chain fingerprint"
                                    >
                                      {fingerprint}
                                    </Disclosure>
                                  )}
                                </div>
                                <div className="pd-part pd-pay">
                                  <h5 className="pd-part-label">Payment</h5>
                                  <PayoutBreakdown
                                    amount={m.amount}
                                    feeBps={project.feeBps}
                                  />
                                  {(available.approve || available.release) && (
                                    <div className="button-row pd-task-actions">
                                      {available.approve && (
                                        <Button
                                          disabled={disabled}
                                          onClick={() =>
                                            reviewAction("approve")
                                          }
                                        >
                                          Approve & pay milestone
                                        </Button>
                                      )}
                                      {available.release && (
                                        <Button
                                          disabled={disabled}
                                          onClick={() =>
                                            reviewAction("release")
                                          }
                                        >
                                          Release payment after review period
                                        </Button>
                                      )}
                                    </div>
                                  )}
                                  {role === "Freelancer" &&
                                    !available.release && (
                                      <p className="small text-muted">
                                        You can release the payment yourself
                                        strictly after the review deadline (
                                        {timeUntil(m.reviewEnd, view.now)}).
                                      </p>
                                    )}
                                </div>
                              </div>
                            )}
                            {!available.submit && m.state === 0 && (
                              <div className="pd-part pd-work">{files}</div>
                            )}
                            {m.state !== 0 && (
                              <div className="pd-ms-dispute">
                                <ProjectArbitration
                                  project={project}
                                  index={index}
                                />
                              </div>
                            )}
                          </div>
                        ) : (
                          m.state !== 0 && (
                            <div className="pd-ms-body">
                              {m.state === 3 && (
                                <p className="small text-muted">
                                  Settled once. A dispute ruling may have split
                                  or refunded it — see Activity for the exact
                                  payout.
                                </p>
                              )}
                              <Disclosure
                                plain
                                summary="Files and submission details"
                              >
                                <div className="pd-part pd-work">
                                  {fingerprint}
                                  {files}
                                  <ProjectArbitration
                                    project={project}
                                    index={index}
                                  />
                                </div>
                              </Disclosure>
                            </div>
                          )
                        )}
                      </li>
                    );
                  })}
                </ol>
              </Card>
              <ChainHistory projectIds={[id]} detail />
            </div>
            <aside className="stack pd-aside" aria-label="Project summary">
              <Card label="Agreement">
                <CardHeading title="Agreement" />
                <CardBody className="pt-2!">
                  <KeyValue
                    items={[
                      ...(project.state < 2
                        ? [
                            {
                              label: "Accept by",
                              value: chainDate(project.acceptBy),
                            },
                          ]
                        : []),
                      {
                        label: "Service fee",
                        value: `${project.feeBps / 100}% of payouts`,
                      },
                    ]}
                  />
                  <h3 className="pd-aside-label">People</h3>
                  {(
                    [
                      ["Client", project.client],
                      ["Freelancer", project.freelancer],
                    ] as const
                  ).map(([label, address]) => (
                    <div className="address-line pd-person" key={label}>
                      <span className="label">
                        {label}
                        {address.toLowerCase() === account.toLowerCase() &&
                          " (you)"}
                      </span>
                      <Hash value={address} label={`Copy ${label} address`} />
                    </div>
                  ))}
                </CardBody>
              </Card>
              {role !== "Viewer" && config && (
                <Disclosure summary="Edit project details">
                  <ProjectMetadataEditor
                    key={`${deploymentScope(config.manifest)}:${account}:${persistent.project?.revision ?? "new"}`}
                    manifest={config.manifest}
                    id={id}
                    project={persistent.project}
                    fallback={localMetadata}
                    count={project.milestoneCount}
                  />
                </Disclosure>
              )}
              <Disclosure summary="Technical details">
                <KeyValue
                  stacked
                  items={[
                    { label: "Project ID", value: id.toString() },
                    ...(config
                      ? [
                          {
                            label: "Network (chain ID)",
                            value: String(config.manifest.chainId),
                          },
                          {
                            label: "Escrow contract",
                            value: (
                              <Hash
                                value={
                                  config.manifest.contracts.TrustEscrow.address
                                }
                                label="Copy escrow contract address"
                              />
                            ),
                          },
                        ]
                      : []),
                    {
                      label: "Metadata hash (Keccak-256)",
                      value: <Hash value={project.metadataHash} full />,
                    },
                    { label: "Latest chain time", value: chainDate(view.now) },
                    {
                      label: "Description source",
                      value: persistent.project
                        ? "Saved project details"
                        : localMetadata
                          ? "This browser session only"
                          : "Not available",
                    },
                  ]}
                />
                <Button
                  variant="secondary"
                  size="sm"
                  className="mt-3"
                  disabled={read.isFetching}
                  onClick={() => void read.refetch()}
                >
                  <RefreshCw size={13} aria-hidden="true" />
                  Refresh project
                </Button>
              </Disclosure>
            </aside>
          </div>
        )}
      </div>
      <Dialog
        open={!!action}
        onClose={closeDialog}
        title={action ? labels[action] : "Review action"}
      >
        {running && outcome ? (
          <TransactionSuccess
            title={successTitle(labels[running])}
            amount={outcome.amount}
            hash={tx.state.hash}
            warning={outcome.warning}
            returnLabel="Back to project"
            onReturn={closeDialog}
          />
        ) : running ? (
          <div className="stack">
            <TransactionFeedback state={tx.state} />
            {error && (
              <p role="alert" className="form-error">
                {error}
              </p>
            )}
            {busy ? (
              <Button className="btn-block" disabled>
                Request pending…
              </Button>
            ) : (
              <div className="dialog-actions">
                <Button variant="ghost" onClick={closeDialog}>
                  Close
                </Button>
                {!tx.state.hash && (
                  <Button
                    onClick={() => {
                      tx.reset();
                      setRunning(undefined);
                      setError("");
                    }}
                  >
                    Try again
                  </Button>
                )}
              </div>
            )}
          </div>
        ) : (
          <div className="stack-sm">
            <p>
              {action === "approveToken"
                ? "Allow the escrow contract to take exactly the project budget from your wallet. This doesn’t deposit anything yet."
                : action === "fund"
                  ? "Move the full budget from your wallet into escrow. It stays there until milestones are approved or disputes are settled."
                  : action === "approve" || action === "release"
                    ? "Settle the current milestone and pay the freelancer, minus the 1% service fee. A milestone can only be paid once."
                    : action === "submit"
                      ? "Record your deliverable’s fingerprint on-chain and start the client’s 72-hour review window. The file itself stays private."
                      : "Accept this funded project and its milestones."}
            </p>
            {project && ["fund", "approveToken"].includes(action ?? "") && (
              <KeyValue
                items={[
                  { label: "Amount", value: <Money amount={project.total} /> },
                ]}
              />
            )}
            {project &&
              project.milestones[project.currentMilestone] &&
              ["approve", "release"].includes(action ?? "") && (
                <PayoutBreakdown
                  amount={project.milestones[project.currentMilestone].amount}
                  feeBps={project.feeBps}
                />
              )}
            {action === "submit" && (
              <p className="small text-muted">
                Commits your written notes and attachments by fingerprint{" "}
                <Hash value={evidence} />. The content stays private; it can’t
                be changed after confirmation.
              </p>
            )}
            {!sameReviewContext && (
              <Notice tone="warning">
                <p>
                  The wallet, deployment or milestone changed. Close this dialog
                  and review the action again.
                </p>
              </Notice>
            )}
            <p className="small text-faint">
              {projectLabel(id)} ({rawIdLabel(id)}) · Acting as{" "}
              {account ?? "your connected wallet"}
            </p>
            <div className="dialog-actions">
              <Button variant="ghost" onClick={closeDialog}>
                Cancel
              </Button>
              <Button
                disabled={
                  busy ||
                  !read.deployment.ready ||
                  read.isFetching ||
                  !actionAllowed ||
                  !sameReviewContext
                }
                onClick={() => void confirm()}
              >
                Confirm in wallet
              </Button>
            </div>
          </div>
        )}
      </Dialog>
    </>
  );
}

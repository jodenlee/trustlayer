"use client";
import { projectLabel } from "@/lib/display-ids";
import { networkLabel } from "@/lib/blockchain/network";
import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { ArrowLeft, Check, Plus, Trash2 } from "lucide-react";
import Link from "next/link";
import { parseMUSD, formatMUSD, dateLabel } from "@/lib/format";
import {
  Button,
  Field,
  Hash,
  Input,
  KeyValue,
  Notice,
  PageHeading,
  Spinner,
} from "./ui";
import { Money } from "./money";
import { Dialog } from "./dialog";
import { useRouter } from "next/navigation";
import { useVerifiedDeployment } from "@/lib/blockchain/hooks/use-protocol";
import { useProtocolTransaction } from "@/lib/blockchain/hooks/use-protocol-transaction";
import { localClient } from "@/lib/blockchain/config";
import { createEscrowProject } from "@/lib/blockchain/escrow-actions";
import {
  createdProjectFromReceipt,
  validateProjectDraft,
  type ProjectDraft,
} from "@/lib/blockchain/projects";
import { deploymentScope } from "@/lib/blockchain/session";
import { useWorkflowSession } from "./workflow-provider";
import { useUi } from "./providers";
import {
  TransactionFeedback,
  TransactionSuccess,
} from "./transaction-feedback";
import { describeError, IntegrationError } from "@/lib/blockchain/errors";
import { useBackendAuth } from "./auth-provider";
import { syncConfirmedProject } from "@/lib/metadata-client";
import {
  classifyUnmined,
  nonceGapMessage,
  type PoolClient,
} from "@/lib/blockchain/pool";

interface DraftMilestone {
  title: string;
  description?: string;
  amount: string;
  due: string;
}
const blankMilestone = (): DraftMilestone => ({
  title: "",
  amount: "",
  due: "",
});
export function ProjectForm() {
  const deployment = useVerifiedDeployment();
  const tx = useProtocolTransaction();
  const session = useWorkflowSession();
  const router = useRouter();
  const { toast } = useUi();
  const auth = useBackendAuth();
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [freelancer, setFreelancer] = useState("");
  const [milestones, setMilestones] = useState<DraftMilestone[]>([
    blankMilestone(),
  ]);
  const [error, setError] = useState("");
  const [review, setReview] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const [creating, setCreating] = useState(false);
  const [synchronizing, setSynchronizing] = useState(false);
  const [rechecking, setRechecking] = useState(false);
  const creatingRef = useRef(false);
  const dialogFeedback = useRef<HTMLDivElement>(null);
  const [creationConfirmed, setCreationConfirmed] = useState(false);
  /** The confirmed creation, read from its canonical receipt. */
  const [created, setCreated] = useState<{
    id: bigint;
    hash: `0x${string}`;
    title: string;
    total: bigint;
    metadataFailed: boolean;
  }>();
  const focusMilestone = useRef<number | null>(null);
  const [reviewedDraft, setReviewedDraft] = useState<{
    draft: ProjectDraft;
    prepared: ReturnType<typeof validateProjectDraft>;
  }>();
  const [reviewContext, setReviewContext] = useState<{
    scope: string;
    actor: string;
  }>();
  const sameReviewContext =
    !!reviewContext &&
    !!deployment.verified &&
    reviewContext.scope === deploymentScope(deployment.verified.manifest) &&
    reviewContext.actor === deployment.address?.toLowerCase();
  useEffect(() => {
    if (review && (tx.state.phase !== "idle" || error))
      dialogFeedback.current?.scrollIntoView({ block: "nearest" });
  }, [review, tx.state.phase, error]);
  const total = milestones.reduce(
    (sum, m) => sum + (parseMUSD(m.amount) ?? 0n),
    0n,
  );
  function update(index: number, key: keyof DraftMilestone, value: string) {
    setMilestones((current) =>
      current.map((m, i) => (i === index ? { ...m, [key]: value } : m)),
    );
  }
  function addMilestone() {
    if (milestones.length >= 5) return;
    focusMilestone.current = milestones.length;
    setMilestones((current) =>
      current.length >= 5 ? current : [...current, blankMilestone()],
    );
  }
  function removeMilestone(index: number) {
    focusMilestone.current = null;
    setMilestones((current) => current.filter((_, j) => j !== index));
  }
  // Move focus to a newly added milestone so it can be filled in straight away.
  useEffect(() => {
    const index = focusMilestone.current;
    if (index === null) return;
    focusMilestone.current = null;
    document.getElementById(`milestone-${index}-title`)?.focus();
  }, [milestones.length]);
  // An unresolved creation from this form: reopen it instead of a new draft.
  const pendingCreation =
    tx.state.phase === "unconfirmed" && !!tx.state.hash && !!reviewedDraft;
  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (pendingCreation) {
      setReview(true);
      return;
    }
    if (creatingRef.current || tx.isBusy() || creationConfirmed) {
      setError(
        "A project request is already pending or confirmed. Check Transactions before creating another project.",
      );
      return;
    }
    setReviewing(true);
    try {
      const now = deployment.ready
        ? (await localClient.getBlock({ blockTag: "latest" })).timestamp
        : BigInt(Math.floor(Date.now() / 1000));
      const draft = {
        title,
        description,
        freelancer,
        milestones: milestones.map((m) => ({ ...m })),
      };
      const prepared = validateProjectDraft(draft, now, deployment.address);
      setReviewedDraft({ draft, prepared });
      setError("");
      setReviewContext(
        deployment.verified && deployment.address
          ? {
              scope: deploymentScope(deployment.verified.manifest),
              actor: deployment.address.toLowerCase(),
            }
          : undefined,
      );
      setReview(true);
    } catch (failure) {
      setError(
        failure instanceof IntegrationError
          ? failure.message
          : "Unable to read chain time. Check the local node before reviewing.",
      );
    } finally {
      setReviewing(false);
    }
  }
  /**
   * After a canonical successful receipt: read the project ID from that
   * receipt's logs and synchronize metadata idempotently. Never sends another
   * blockchain transaction; also used when a delayed receipt is recovered.
   */
  async function finishCreation(
    transactionHash: `0x${string}`,
    config: NonNullable<typeof deployment.verified>,
    account: `0x${string}`,
    draft: ProjectDraft,
    prepared: ReturnType<typeof validateProjectDraft>,
  ) {
    setCreationConfirmed(true);
    const receipt = await localClient.getTransactionReceipt({
      hash: transactionHash,
    });
    const id = await createdProjectFromReceipt(
      receipt.logs,
      config.contracts.TrustEscrow.address,
      account,
    );
    session.saveMetadata(
      deploymentScope(config.manifest),
      id,
      prepared.metadata,
    );
    let synchronized = false;
    if (auth.session?.address === account.toLowerCase()) {
      setSynchronizing(true);
      const sync = await syncConfirmedProject(config.manifest, id, {
        title: draft.title,
        description: draft.description,
        milestones: draft.milestones.map((m, index) => ({
          index,
          name: m.title,
          description: m.description?.trim() || m.title,
        })),
      });
      synchronized = sync.synced;
    }
    toast(
      auth.session
        ? synchronized
          ? `${projectLabel(id)} created on-chain. Metadata synchronized. Funding is a separate step.`
          : `${projectLabel(id)} created on-chain. Metadata not synchronized; retry in Project metadata. Do not create another project.`
        : `${projectLabel(id)} created. Funding is a separate step.`,
    );
    // Show the outcome inside the review dialog; the person opens the new
    // project themselves. Nothing here can send another transaction.
    setCreated({
      id,
      hash: transactionHash,
      title: draft.title.trim(),
      total: prepared.total,
      metadataFailed: !!auth.session && !synchronized,
    });
    setReview(true);
  }
  function viewCreatedProject() {
    if (!created) return;
    setReview(false);
    router.push(`/projects/${created.id}`);
  }
  /**
   * Re-check an unresolved creation by its original hash. Success completes
   * the same creation; a revert frees the form for a new attempt; anything
   * else keeps the attempt blocked with the node's explanation.
   */
  async function recheckCreation() {
    const hash = tx.state.hash;
    const config = deployment.verified;
    const account = deployment.address;
    if (!hash || !reviewedDraft || rechecking) return;
    if (!config || !account) {
      setError(
        "The local network is being re-verified. Wait for it (or use Retry verification), then check the receipt again. Do not resubmit.",
      );
      return;
    }
    setRechecking(true);
    setError("");
    const attempt = session
      .attempts()
      .find((a) => a.state.hash?.toLowerCase() === hash.toLowerCase());
    try {
      const receipt = await localClient
        .getTransactionReceipt({ hash })
        .catch(() => undefined);
      if (!receipt) {
        const status = await classifyUnmined(
          localClient as unknown as PoolClient,
          hash,
        );
        setError(
          status.kind === "nonce-gap"
            ? nonceGapMessage(status.nonce, status.expected)
            : status.kind === "unknown"
              ? "The local node has no record of this transaction. It may have been sent to a different network. It is not confirmed; check MetaMask's network before retrying."
              : status.kind === "nonce-used"
                ? "Another transaction from this wallet used the same nonce, so this one can no longer be mined. Check Transactions before creating the project again."
                : "Still waiting to be mined. Check again shortly; do not resubmit.",
        );
        return;
      }
      const sent = await localClient.getTransaction({ hash });
      if (
        sent.from.toLowerCase() !== account.toLowerCase() ||
        sent.to?.toLowerCase() !==
          config.contracts.TrustEscrow.address.toLowerCase()
      )
        throw new Error(
          "This receipt does not belong to a project creation by this wallet.",
        );
      if (attempt)
        session.update(attempt.id, {
          ...attempt.state,
          phase: receipt.status === "success" ? "confirmed" : "reverted",
          blockNumber: receipt.blockNumber,
          message:
            receipt.status === "success"
              ? "Receipt verified after a delayed confirmation."
              : "The mined transaction reverted.",
        });
      if (receipt.status !== "success") {
        tx.reset();
        setError(
          "The transaction was mined but reverted, so no project was created. You can review and submit again.",
        );
        return;
      }
      await finishCreation(
        hash,
        config,
        account,
        reviewedDraft.draft,
        reviewedDraft.prepared,
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : describeError(e).message);
    } finally {
      setRechecking(false);
    }
  }
  async function createProject() {
    const config = deployment.verified;
    const account = deployment.address;
    if (creatingRef.current || tx.isBusy() || creationConfirmed) {
      setError(
        "A project request is already pending or confirmed. Check Transactions before retrying.",
      );
      return;
    }
    creatingRef.current = true;
    setCreating(true);
    setError("");
    try {
      if (!account)
        throw new IntegrationError(
          "disconnected",
          "Connect your client wallet before creating a project.",
        );
      if (!deployment.supported)
        throw new IntegrationError(
          "network",
          `Switch your wallet to ${networkLabel}.`,
        );
      if (!config)
        throw new IntegrationError(
          "deployment",
          "The deployment is not verified. Check the local node and exported manifest, then review again.",
        );
      if (!sameReviewContext || !reviewedDraft)
        throw new IntegrationError(
          "disconnected",
          "The wallet or deployment changed. Review the draft again before signing.",
        );
      const { draft, prepared } = reviewedDraft;
      // Start observable lifecycle tracking before any asynchronous write preflight.
      // createEscrowProject revalidates the reviewed draft using fresh chain time.
      const result = await tx.execute(
        (context) => createEscrowProject(context, draft),
        {
          kind: "Project created",
          amount: prepared.total,
          expectedScope: reviewContext!.scope,
        },
      );
      if (!result) return;
      await finishCreation(
        result.transactionHash,
        config,
        account,
        draft,
        prepared,
      );
    } catch (e) {
      setError(
        e instanceof IntegrationError
          ? describeError(e).message
          : e instanceof Error
            ? e.message
            : "Project creation failed. Check transaction history before retrying.",
      );
    } finally {
      creatingRef.current = false;
      setCreating(false);
      setSynchronizing(false);
    }
  }
  const reviewTitle = reviewedDraft?.draft.title ?? title;
  const reviewDescription = reviewedDraft?.draft.description ?? description;
  const reviewTotal = reviewedDraft?.prepared.total ?? total;
  const reviewCount =
    reviewedDraft?.draft.milestones.length ?? milestones.length;
  const phase = tx.state.phase;
  const signed =
    creationConfirmed ||
    phase === "submitted" ||
    phase === "confirming" ||
    phase === "confirmed";
  const showSteps =
    !created && (creating || creationConfirmed || synchronizing);
  const steps: { label: string; state: "done" | "current" | "upcoming" }[] = [
    {
      label: "Approve in your wallet",
      state: signed
        ? "done"
        : phase === "validating" || phase === "awaiting-signature"
          ? "current"
          : "upcoming",
    },
    {
      label: creationConfirmed ? "Recorded on-chain" : "Record on-chain",
      state: creationConfirmed
        ? "done"
        : phase === "submitted" || phase === "confirming"
          ? "current"
          : "upcoming",
    },
    ...(auth.session
      ? [
          {
            label: synchronizing
              ? "Saving project details…"
              : "Save project details",
            state: synchronizing ? ("current" as const) : ("upcoming" as const),
          },
        ]
      : []),
  ];
  return (
    <>
      <Link href="/projects" className="back-button">
        <ArrowLeft size={16} aria-hidden="true" />
        Back to projects
      </Link>
      <PageHeading
        title="New project"
        description="Describe the work, name the freelancer and split payment into milestones. You’ll fund escrow after it’s created."
      />
      {created && !review ? (
        <Notice tone="success" title={`${projectLabel(created.id)} created`}>
          <p>
            {created.metadataFailed
              ? "Its details weren’t saved yet. Retry from the project page; do not create another project."
              : "Fund escrow from the project page to get started."}
          </p>
          <div className="mt-2">
            <Button size="sm" onClick={viewCreatedProject}>
              View project
            </Button>
          </div>
        </Notice>
      ) : (
        !review && (
          <div className="mb-4">
            <TransactionFeedback state={tx.state} />
          </div>
        )
      )}
      <form
        noValidate
        className="pc-layout"
        onSubmit={(event) => void onSubmit(event)}
      >
        <div className="pc-main">
          <section className="panel pc-section" aria-labelledby="pc-info">
            <SectionHead
              step={1}
              id="pc-info"
              title="Project information"
              description="A clear name and scope help you both agree on what’s delivered."
            />
            <div className="form-stack">
              <Field id="project-title" label="Project name">
                <Input
                  id="project-title"
                  maxLength={100}
                  placeholder="e.g. Brand & website refresh"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  required
                />
              </Field>
              <Field
                id="scope"
                label="Scope of work"
                hint="What will be delivered and how it will be reviewed. Don’t include confidential material."
              >
                <textarea
                  id="scope"
                  className="textarea"
                  aria-describedby="scope-hint"
                  maxLength={2000}
                  placeholder="What will be delivered, and how will it be reviewed?"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  required
                />
              </Field>
            </div>
          </section>
          <section className="panel pc-section" aria-labelledby="pc-freelancer">
            <SectionHead
              step={2}
              id="pc-freelancer"
              title="Freelancer"
              description="Who will do the work and receive the payouts."
            />
            <Field
              id="freelancer"
              label="Freelancer wallet address"
              hint="Ask the freelancer for their wallet address. Only that wallet can accept the project."
            >
              <Input
                id="freelancer"
                className="pc-address"
                aria-describedby="freelancer-hint"
                spellCheck={false}
                autoComplete="off"
                placeholder="0x…"
                value={freelancer}
                onChange={(e) => setFreelancer(e.target.value.trim())}
                required
              />
            </Field>
          </section>
          <section className="panel pc-section" aria-labelledby="pc-milestones">
            <SectionHead
              step={3}
              id="pc-milestones"
              title="Milestones"
              description="Up to five, paid in order. Due dates are in UTC and each must be later than the one before; the first must be more than 7 days away."
              aside={
                <div className="pc-running-total">
                  <span>Total</span>
                  <Money amount={total} />
                </div>
              }
            />
            <ol className="pc-milestones">
              {milestones.map((m, i) => {
                const amount = parseMUSD(m.amount);
                const orderHint = dueOrderHint(milestones, i);
                return (
                  <li key={i} className="pc-milestone">
                    <div className="pc-milestone-head">
                      <span className="pc-milestone-num" aria-hidden="true">
                        {i + 1}
                      </span>
                      <h3>Milestone {i + 1}</h3>
                      <span className="pc-milestone-amount">
                        {amount !== null ? <Money amount={amount} /> : null}
                      </span>
                      {milestones.length > 1 && (
                        <Button
                          variant="ghost"
                          className="icon-button pc-remove"
                          aria-label={`Remove milestone ${i + 1}`}
                          onClick={() => removeMilestone(i)}
                        >
                          <Trash2 size={15} />
                        </Button>
                      )}
                    </div>
                    <div className="form-stack">
                      <Field id={`milestone-${i}-title`} label="Deliverable">
                        <Input
                          id={`milestone-${i}-title`}
                          placeholder="e.g. Discovery & direction"
                          value={m.title}
                          maxLength={120}
                          onChange={(e) => update(i, "title", e.target.value)}
                        />
                      </Field>
                      <div className="field-grid">
                        <Field
                          id={`milestone-${i}-amount`}
                          label="Amount (mUSD)"
                        >
                          <Input
                            id={`milestone-${i}-amount`}
                            inputMode="decimal"
                            placeholder="0.00"
                            value={m.amount}
                            onChange={(e) =>
                              update(i, "amount", e.target.value)
                            }
                          />
                        </Field>
                        <Field id={`milestone-${i}-due`} label="Due date (UTC)">
                          <Input
                            id={`milestone-${i}-due`}
                            type="date"
                            aria-describedby={
                              orderHint ? `milestone-${i}-order` : undefined
                            }
                            value={m.due}
                            onChange={(e) => update(i, "due", e.target.value)}
                          />
                          {orderHint && (
                            <p
                              id={`milestone-${i}-order`}
                              className="pc-order-hint"
                            >
                              {orderHint}
                            </p>
                          )}
                        </Field>
                      </div>
                      <Field
                        id={`milestone-${i}-description`}
                        label="Milestone description (optional)"
                      >
                        <textarea
                          className="textarea pc-short-textarea"
                          id={`milestone-${i}-description`}
                          maxLength={4000}
                          rows={2}
                          value={m.description ?? ""}
                          onChange={(e) =>
                            update(i, "description", e.target.value)
                          }
                        />
                      </Field>
                    </div>
                  </li>
                );
              })}
            </ol>
            <div className="pc-add-row">
              <Button
                variant="secondary"
                className="pc-add"
                disabled={milestones.length >= 5}
                onClick={addMilestone}
              >
                <Plus size={15} aria-hidden="true" />
                Add milestone {milestones.length >= 5 && "(limit reached)"}
              </Button>
              <span className="pc-count">{milestones.length} of 5</span>
            </div>
          </section>
        </div>
        <aside className="pc-aside">
          <section className="panel pc-summary" aria-labelledby="pc-review">
            <SectionHead
              step={4}
              id="pc-review"
              title="Review"
              description="Check the total, then review the draft before signing."
            />
            <div className="pc-total">
              <span className="pc-total-label">Project total</span>
              <span className="pc-total-value">
                <Money amount={total} />
              </span>
              <span className="pc-total-note">
                {milestones.length}{" "}
                {milestones.length === 1 ? "milestone" : "milestones"} · funded
                after creation
              </span>
            </div>
            <ol className="pc-breakdown" aria-label="Milestone amounts">
              {milestones.map((m, i) => {
                const amount = parseMUSD(m.amount);
                return (
                  <li key={i}>
                    <span className="pc-breakdown-name">
                      {i + 1}. {m.title.trim() || `Milestone ${i + 1}`}
                    </span>
                    <span className="pc-breakdown-amount">
                      {amount !== null ? <Money amount={amount} /> : "—"}
                    </span>
                  </li>
                );
              })}
            </ol>
            <KeyValue
              className="pc-terms"
              items={[
                { label: "Payment token", value: "MockUSD (mUSD)" },
                { label: "Service fee", value: "1% of each payout" },
                { label: "Review window", value: "72 hours" },
              ]}
            />
            <p className="pc-fine">
              The service fee is taken from the freelancer’s payouts, not added
              to your total.
            </p>
            <Notice tone="neutral" className="pc-privacy">
              <p>
                The project name and descriptions are saved privately after
                creation. Only a fingerprint, wallet addresses, amounts and
                deadlines go on-chain.
              </p>
            </Notice>
            <Button
              className="btn-block"
              type="submit"
              disabled={
                reviewing ||
                creating ||
                (tx.isBusy() && !pendingCreation) ||
                creationConfirmed
              }
            >
              {reviewing
                ? "Checking draft…"
                : pendingCreation
                  ? "Check pending creation"
                  : "Review draft"}
            </Button>
            {error && !review && (
              <p
                role="alert"
                aria-label="Draft validation"
                className="form-error"
              >
                {error}
              </p>
            )}
          </section>
        </aside>
      </form>
      <Dialog
        open={review}
        onClose={() => setReview(false)}
        title="Review your project draft"
      >
        {created ? (
          <TransactionSuccess
            title="Project created"
            summary={
              <>
                {projectLabel(created.id)} · {created.title}. Funding escrow is
                the next step, from the project page.
              </>
            }
            amount={created.total}
            hash={created.hash}
            warning={
              created.metadataFailed
                ? "The project exists on-chain, but its name and descriptions weren’t saved. Open the project and retry saving its details there. Do not create another project."
                : undefined
            }
            returnLabel="View project"
            onReturn={viewCreatedProject}
          />
        ) : (
          <div className="stack-sm">
            <span className="chip w-fit">Local draft · not created</span>
            <div className="min-w-0">
              <h3 className="pc-review-title">{reviewTitle}</h3>
              <p className="small text-muted mt-1 whitespace-pre-wrap break-words">
                {reviewDescription}
              </p>
            </div>
            <KeyValue
              items={[
                { label: "Milestones", value: reviewCount },
                { label: "Budget", value: `${formatMUSD(reviewTotal)} mUSD` },
                ...(reviewedDraft
                  ? [
                      {
                        label: "Freelancer",
                        value: (
                          <Hash value={reviewedDraft.prepared.freelancer} />
                        ),
                      },
                    ]
                  : []),
              ]}
            />
            {reviewedDraft && (
              <div className="pc-schedule">
                <h4>Payment schedule · mUSD</h4>
                <ol>
                  {reviewedDraft.draft.milestones.map((m, i) => (
                    <li key={i}>
                      <span className="pc-schedule-num" aria-hidden="true">
                        {i + 1}
                      </span>
                      <span className="pc-schedule-main">
                        <span className="pc-schedule-name">{m.title}</span>
                        <span className="pc-schedule-due">
                          Due {dateLabel(m.due)} UTC
                        </span>
                      </span>
                      <span className="pc-schedule-amount">
                        <Money
                          amount={reviewedDraft.prepared.amounts[i]}
                          unit={false}
                        />
                      </span>
                    </li>
                  ))}
                </ol>
              </div>
            )}
            <p className="small text-muted">
              {deployment.ready
                ? "This creates an unfunded project with you as the client. Check the amounts and dates — they can’t be changed later. Funding is a separate step afterwards."
                : "Connect a wallet to a verified local deployment to create this project. This is still an unsubmitted local draft."}{" "}
              Creating needs a little local ETH for gas, but no mUSD.
            </p>
            {!deployment.ready && deployment.isConnected && (
              <Notice tone="warning" role="status">
                <p>
                  {!deployment.supported
                    ? `Switch your wallet to ${networkLabel}.`
                    : deployment.error
                      ? describeError(deployment.error).message
                      : "Verifying the local deployment. Wait for verification before signing."}
                </p>
              </Notice>
            )}
            <div ref={dialogFeedback} className="stack-sm">
              {showSteps && (
                <ol className="pc-steps" aria-label="Creation progress">
                  {steps.map((s) => (
                    <li key={s.label} className={`pc-steps-${s.state}`}>
                      <span className="pc-steps-dot" aria-hidden="true">
                        {s.state === "done" ? (
                          <Check size={11} strokeWidth={3} />
                        ) : s.state === "current" ? (
                          <Spinner />
                        ) : null}
                      </span>
                      {s.label}
                      {s.state !== "upcoming" && (
                        <span className="sr-only">
                          {s.state === "done" ? " (done)" : " (in progress)"}
                        </span>
                      )}
                    </li>
                  ))}
                </ol>
              )}
              <TransactionFeedback state={tx.state} />
              {error && (
                <p
                  role="alert"
                  aria-label="Project creation"
                  className="form-error"
                >
                  {error}
                </p>
              )}
            </div>
            <Button
              className="btn-block"
              disabled={
                !deployment.ready ||
                creating ||
                tx.isBusy() ||
                creationConfirmed ||
                !sameReviewContext
              }
              onClick={() => void createProject()}
            >
              {synchronizing
                ? "Project confirmed · saving details…"
                : creating
                  ? "Creating project…"
                  : creationConfirmed
                    ? "Project confirmed · check Transactions"
                    : deployment.ready
                      ? "Create project in wallet"
                      : "Create project · not enabled"}
            </Button>
            {tx.state.phase === "unconfirmed" && tx.state.hash && (
              <Button
                variant="secondary"
                className="btn-block"
                disabled={rechecking || creating}
                onClick={() => void recheckCreation()}
              >
                {rechecking ? "Checking receipt…" : "Check receipt again"}
              </Button>
            )}
            {deployment.ready && !sameReviewContext && (
              <p className="small text-muted">
                The connection changed since draft review. Continue editing,
                then review again.
              </p>
            )}
            <Button
              className="btn-block"
              variant="ghost"
              onClick={() => setReview(false)}
            >
              Continue editing
            </Button>
          </div>
        )}
      </Dialog>
    </>
  );
}

function SectionHead({
  step,
  id,
  title,
  description,
  aside,
}: {
  step: number;
  id: string;
  title: string;
  description: string;
  aside?: ReactNode;
}) {
  return (
    <header className="pc-section-head">
      <span className="pc-step" aria-hidden="true">
        {step}
      </span>
      <div className="min-w-0">
        <h2 id={id}>
          <span className="sr-only">Step {step}: </span>
          {title}
        </h2>
        <p>{description}</p>
      </div>
      {aside}
    </header>
  );
}

const isoDate = (value: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  Number.isFinite(Date.parse(`${value}T00:00:00Z`));
/**
 * Inline guidance only: the authoritative ordering rule is enforced by
 * `validateProjectDraft` when the draft is reviewed.
 */
function dueOrderHint(milestones: DraftMilestone[], index: number) {
  if (index === 0) return undefined;
  const previous = milestones[index - 1].due;
  const current = milestones[index].due;
  if (!isoDate(previous) || !isoDate(current) || current > previous)
    return undefined;
  return `Pick a date after milestone ${index}’s (${dateLabel(previous)} UTC).`;
}

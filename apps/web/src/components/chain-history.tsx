"use client";
import { disputeLabel, projectLabel } from "@/lib/display-ids";
import Link from "next/link";
import { createElement, useState, type ReactNode } from "react";
import { useConnection } from "wagmi";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  ArrowDownToLine,
  ArrowLeftRight,
  ArrowUpFromLine,
  Archive,
  BadgeCheck,
  CheckCircle2,
  CircleSlash,
  Clock,
  Coins,
  ExternalLink,
  FileUp,
  FolderPlus,
  Gavel,
  Handshake,
  Hourglass,
  KeyRound,
  Landmark,
  Lock,
  LockOpen,
  MessageSquareReply,
  PiggyBank,
  Receipt,
  Scale,
  ShieldCheck,
  UserCheck,
  UserPlus,
  Vote,
  Wallet,
  XCircle,
  type LucideIcon,
} from "lucide-react";
import { useVerifiedDeployment } from "@/lib/blockchain/hooks/use-protocol";
import { explorerTxUrl, isLocalNetwork } from "@/lib/blockchain/network";
import {
  accountPool,
  classifyUnmined,
  nonceGapMessage,
  type PoolClient,
} from "@/lib/blockchain/pool";
import {
  useProjectHistory,
  useWalletProjects,
} from "@/lib/blockchain/hooks/use-projects";
import { useWorkflowSession } from "./workflow-provider";
import { localClient } from "@/lib/blockchain/config";
import { verifyManifest } from "@/lib/blockchain/deployment";
import { chainDate } from "@/lib/blockchain/projects";
import { describeError } from "@/lib/blockchain/errors";
import type { HistoryEntry } from "@/lib/blockchain/history";
import type { TransactionPhase } from "@/lib/blockchain/transactions";
import {
  Button,
  Card,
  CardBody,
  CardFooter,
  CardHeading,
  Disclosure,
  EmptyState,
  Hash,
  LoadingRow,
  Notice,
  PageHeading,
  StatusBadge,
} from "./ui";
import { Money } from "./money";
import { useWalletCases } from "@/lib/blockchain/hooks/use-arbitration";

export function HashCopy({ hash }: { hash: `0x${string}` }) {
  return <Hash value={hash} label="Copy transaction hash" />;
}

/* ---------- Presentation helpers (display only) ---------- */

/** One consistent icon per action type, for chain events and session requests alike. */
const ICONS: [RegExp, LucideIcon][] = [
  [/allowance|spending|approve mUSD|approve stake|dispute fee$/i, KeyRound],
  [/reward.*(claim)|^claim/i, Coins],
  [/rewards reserved/i, PiggyBank],
  [/protocol fee/i, Landmark],
  [/opening fee/i, Receipt],
  [/vote/i, Vote],
  [/verdict/i, Scale],
  [/finaliz/i, ShieldCheck],
  [/respon/i, MessageSquareReply],
  [/dispute/i, Gavel],
  [/withdraw/i, ArrowUpFromLine],
  [/unlock/i, LockOpen],
  [/lock/i, Lock],
  [/stake|deposit/i, ArrowDownToLine],
  [/regist/i, UserCheck],
  [/assign/i, UserPlus],
  [/fund/i, Wallet],
  [/settled|release|approve|pay/i, BadgeCheck],
  [/submit|deliver/i, FileUp],
  [/accept/i, Handshake],
  [/creat/i, FolderPlus],
  [/clos|refund/i, Archive],
];
function iconFor(kind: string): LucideIcon {
  return ICONS.find(([pattern]) => pattern.test(kind))?.[1] ?? ArrowLeftRight;
}
function toneFor(kind: string) {
  return /dispute|vote|verdict|respon/i.test(kind) ? "warning" : "";
}
function ActivityIcon({ kind }: { kind: string }) {
  return (
    <span className={`act-icon ${toneFor(kind)}`} aria-hidden="true">
      {createElement(iconFor(kind), { size: 17 })}
    </span>
  );
}
const MAX_DATE = 8_640_000_000_000n;
const dayFormat = new Intl.DateTimeFormat("en-GB", {
  weekday: "short",
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});
const timeFormat = new Intl.DateTimeFormat("en-GB", {
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
  timeZone: "UTC",
});
/** Chain timestamps are UTC seconds; never the browser clock. */
function dayOf(timestamp?: bigint) {
  if (!timestamp || timestamp > MAX_DATE) return undefined;
  return dayFormat.format(new Date(Number(timestamp) * 1000));
}
function timeOf(timestamp: bigint) {
  if (timestamp > MAX_DATE) return chainDate(timestamp);
  return `${timeFormat.format(new Date(Number(timestamp) * 1000))} UTC`;
}
/** Consecutive grouping keeps the block order of the (newest-first) history. */
function groupByDay(entries: HistoryEntry[]) {
  const groups: { label: string; entries: HistoryEntry[] }[] = [];
  for (const entry of entries) {
    const label = dayOf(entry.timestamp) ?? "Date not loaded";
    const last = groups.at(-1);
    if (last && last.label === label) last.entries.push(entry);
    else groups.push({ label, entries: [entry] });
  }
  return groups;
}
function References({
  disputeId,
  projectId,
  milestoneIndex,
}: {
  disputeId?: bigint;
  projectId?: bigint;
  milestoneIndex?: number;
}) {
  return (
    <>
      {disputeId !== undefined && (
        <>
          {" "}
          ·{" "}
          <Link className="text-link" href={`/disputes/${disputeId}`}>
            {disputeLabel(disputeId)}
          </Link>
        </>
      )}
      {projectId !== undefined && (
        <>
          {" "}
          ·{" "}
          <Link className="text-link" href={`/projects/${projectId}`}>
            {projectLabel(projectId)}
          </Link>
        </>
      )}
      {milestoneIndex !== undefined && ` · Milestone ${milestoneIndex + 1}`}
    </>
  );
}
/** Hash, block and explorer link: technical details stay collapsed. */
function TechnicalDetails({
  hash,
  children,
}: {
  hash: `0x${string}`;
  children?: ReactNode;
}) {
  const url = explorerTxUrl(hash);
  return (
    <Disclosure plain summary="Transaction details" className="act-details">
      <div className="act-details-body">
        <HashCopy hash={hash} />
        {children}
        {url && (
          <a
            className="text-link"
            href={url}
            target="_blank"
            rel="noreferrer noopener"
          >
            View on block explorer
            <ExternalLink size={12} aria-hidden="true" />
          </a>
        )}
      </div>
    </Disclosure>
  );
}

/* ---------- Confirmed on-chain activity ---------- */

export function ChainHistory({
  projectIds,
  detail = false,
  disputeIds = [],
}: {
  projectIds: bigint[];
  detail?: boolean;
  disputeIds?: bigint[];
}) {
  const history = useProjectHistory(projectIds, disputeIds);
  return (
    <Card label="Activity" className="act-card">
      <CardHeading
        title={detail ? "Activity" : "On-chain activity"}
        description={
          detail
            ? "Payouts and fees, as confirmed"
            : "Confirmed on the blockchain, newest first."
        }
      />
      {history.error ? (
        <EmptyState
          title="Event history unavailable"
          description={history.error.message}
          action={
            <Button variant="secondary" onClick={() => void history.refetch()}>
              Retry history
            </Button>
          }
        />
      ) : !history.deployment.readable ? (
        <EmptyState
          title="Waiting for the local network"
          description="Activity loads once your wallet and the contracts are verified."
        />
      ) : history.isPending ? (
        <LoadingRow label="Loading on-chain activity…" />
      ) : history.entries.length ? (
        // A responsive feed that keeps table semantics for assistive tech.
        <div
          role="table"
          aria-label="Confirmed on-chain events"
          className="act-feed"
        >
          {groupByDay(history.entries).map((group) => (
            <div
              role="rowgroup"
              aria-label={group.label}
              className="act-group"
              key={`${group.label}:${group.entries[0].id}`}
            >
              <div className="act-day" aria-hidden="true">
                {group.label}
              </div>
              {group.entries.map((e) => (
                <div role="row" className="act-row" key={e.id}>
                  <div role="cell" className="act-main">
                    <ActivityIcon kind={e.kind} />
                    <div className="act-text">
                      <span className="act-title">{e.kind}</span>
                      <p className="act-meta">
                        {e.activity ?? "Related project event"}
                        <References
                          disputeId={e.disputeId}
                          projectId={e.projectId}
                          milestoneIndex={e.milestoneIndex}
                        />
                      </p>
                      {e.freelancerNet !== undefined && (
                        <p className="act-breakdown">
                          Freelancer net <Money amount={e.freelancerNet} /> ·
                          Fee <Money amount={e.serviceFee!} /> · Client refund{" "}
                          <Money amount={e.clientRefund!} />
                        </p>
                      )}
                    </div>
                  </div>
                  <div role="cell" className="act-amount">
                    {e.amount !== undefined ? (
                      <Money amount={e.amount} />
                    ) : (
                      <span className="sr-only">No amount</span>
                    )}
                  </div>
                  <div role="cell" className="act-when">
                    <span className="act-confirmed">Confirmed</span>
                    {" · "}
                    {e.timestamp ? (
                      <time title={chainDate(e.timestamp)}>
                        {timeOf(e.timestamp)}
                      </time>
                    ) : (
                      `Block ${e.blockNumber}`
                    )}
                  </div>
                  <div role="cell" className="act-tech">
                    <TechnicalDetails hash={e.hash}>
                      <span>Block {e.blockNumber.toString()}</span>
                      {e.timestamp ? (
                        <span>{chainDate(e.timestamp)}</span>
                      ) : null}
                    </TechnicalDetails>
                  </div>
                </div>
              ))}
            </div>
          ))}
        </div>
      ) : (
        <EmptyState
          title={
            history.hasNextPage
              ? "No matching events in these blocks"
              : "No activity yet"
          }
          description={
            history.hasNextPage
              ? "Load earlier blocks to see older activity."
              : "Confirmed transactions will appear here."
          }
        />
      )}
      <CardFooter>
        {history.data?.pages[0] && (
          <span className="act-range">
            Blocks {history.data.pages.at(-1)!.fromBlock.toString()}–
            {history.data.pages[0].toBlock.toString()}
          </span>
        )}
        <span className="ml-auto button-row">
          {history.hasNextPage && (
            <Button
              variant="secondary"
              size="sm"
              disabled={history.isFetching || !history.deployment.ready}
              onClick={() => void history.fetchNextPage()}
            >
              Load earlier events
            </Button>
          )}
          <Button
            variant="ghost"
            size="sm"
            disabled={history.isFetching || !history.deployment.ready}
            onClick={() => void history.refetch()}
          >
            Refresh events
          </Button>
        </span>
      </CardFooter>
    </Card>
  );
}

/* ---------- This tab's wallet requests ---------- */

const PHASES: Record<
  TransactionPhase,
  {
    label: string;
    tone: "neutral" | "info" | "success" | "warning" | "danger";
    icon: typeof Clock;
  }
> = {
  idle: { label: "Not started", tone: "neutral", icon: Clock },
  validating: { label: "Checking", tone: "neutral", icon: Clock },
  "awaiting-signature": {
    label: "Waiting for wallet",
    tone: "warning",
    icon: Clock,
  },
  submitted: { label: "Submitted", tone: "info", icon: Clock },
  confirming: { label: "Confirming", tone: "info", icon: Clock },
  confirmed: { label: "Confirmed", tone: "success", icon: CheckCircle2 },
  rejected: { label: "Declined in wallet", tone: "neutral", icon: XCircle },
  reverted: { label: "Reverted", tone: "danger", icon: AlertCircle },
  failed: { label: "Not completed", tone: "danger", icon: AlertCircle },
  unconfirmed: {
    label: "Confirmation unknown",
    tone: "warning",
    icon: AlertCircle,
  },
  cancelled: { label: "Cancelled", tone: "neutral", icon: CircleSlash },
  replaced: { label: "Replaced", tone: "neutral", icon: CircleSlash },
};
function PhaseBadge({ phase }: { phase: TransactionPhase }) {
  const known = PHASES[phase] ?? {
    label: phase,
    tone: "neutral" as const,
    icon: Clock,
  };
  return (
    <StatusBadge
      status={known.label}
      tone={known.tone}
      icon={known.icon}
      title={phase}
    />
  );
}
function useSessionAttempts(confirmedOnly: boolean) {
  const session = useWorkflowSession();
  const { address, chainId } = useConnection();
  const attempts = session
    .attempts()
    .filter(
      (a) =>
        a.actor.toLowerCase() === address?.toLowerCase() &&
        a.manifest.chainId === chainId &&
        (!confirmedOnly || a.state.phase === "confirmed"),
    )
    .slice()
    .reverse()
    .slice(0, confirmedOnly ? 5 : undefined);
  return { session, attempts };
}
export function SessionHistory({
  confirmedOnly = false,
}: {
  confirmedOnly?: boolean;
}) {
  const { session, attempts } = useSessionAttempts(confirmedOnly);
  const queryClient = useQueryClient();
  const [checking, setChecking] = useState<number>();
  const [error, setError] = useState("");
  return (
    <Card label="Requests this session" className="act-card">
      <CardHeading
        title={
          confirmedOnly
            ? "Recently confirmed this session"
            : "Requests this session"
        }
        description="Requests from this tab, including pending ones."
      />
      {error && (
        <p role="alert" className="form-error act-alert">
          {error}
        </p>
      )}
      {attempts.length ? (
        <ul className="act-list" aria-label="Session transaction tracking">
          {attempts.map((a) => (
            <li className="act-row act-request" key={String(a.id)}>
              <div className="act-main">
                <ActivityIcon kind={a.kind} />
                <div className="act-text">
                  <span className="act-title">{a.kind}</span>
                  <p className="act-meta">
                    <PhaseBadge phase={a.state.phase} />
                    {a.projectId !== undefined &&
                      ` · ${projectLabel(a.projectId)}`}
                    <References
                      disputeId={a.disputeId}
                      milestoneIndex={a.milestoneIndex}
                    />
                  </p>
                  {a.state.message && (
                    <p className="act-message">{a.state.message}</p>
                  )}
                </div>
              </div>
              <div className="act-amount">
                {a.amount !== undefined && <Money amount={a.amount} />}
              </div>
              <div className="act-when">
                {a.timestamp ? (
                  <time title={chainDate(a.timestamp)}>
                    {chainDate(a.timestamp)}
                  </time>
                ) : (
                  "Unavailable until mined"
                )}
              </div>
              <div className="act-tech">
                {a.state.hash ? (
                  <TechnicalDetails hash={a.state.hash}>
                    {a.state.blockNumber !== undefined && (
                      <span>Block {a.state.blockNumber.toString()}</span>
                    )}
                  </TechnicalDetails>
                ) : (
                  <span className="small text-faint">Not submitted</span>
                )}
                {a.state.hash &&
                  ["unconfirmed", "confirming", "submitted"].includes(
                    a.state.phase,
                  ) && (
                    <Button
                      variant="secondary"
                      size="sm"
                      className="act-check"
                      disabled={checking !== undefined}
                      onClick={async () => {
                        setChecking(a.id);
                        setError("");
                        try {
                          await verifyManifest(localClient, a.manifest);
                          const receipt =
                            await localClient.getTransactionReceipt({
                              hash: a.state.hash!,
                            });
                          const transaction = await localClient.getTransaction({
                            hash: a.state.hash!,
                          });
                          if (
                            transaction.from.toLowerCase() !==
                            a.actor.toLowerCase()
                          )
                            throw new Error(
                              "Receipt sender does not match this session request.",
                            );
                          session.update(a.id, {
                            ...a.state,
                            phase:
                              receipt.status === "success"
                                ? a.state.replacementReason === "replaced" ||
                                  a.state.replacementReason === "cancelled"
                                  ? a.state.replacementReason
                                  : "confirmed"
                                : "reverted",
                            blockNumber: receipt.blockNumber,
                            message:
                              receipt.status === "success"
                                ? a.state.replacementReason === "replaced" ||
                                  a.state.replacementReason === "cancelled"
                                  ? "Replacement receipt verified; the original action was not confirmed."
                                  : "Receipt verified on the original deployment."
                                : "The mined transaction reverted.",
                          });
                          session.timestamp(
                            a.id,
                            (
                              await localClient.getBlock({
                                blockNumber: receipt.blockNumber,
                              })
                            ).timestamp,
                          );
                          await queryClient.invalidateQueries({
                            queryKey: ["trustlayer"],
                          });
                        } catch (e) {
                          const status = await classifyUnmined(
                            localClient as unknown as PoolClient,
                            a.state.hash!,
                          ).catch(() => undefined);
                          setError(
                            status?.kind === "nonce-gap"
                              ? nonceGapMessage(status.nonce, status.expected)
                              : status?.kind === "pending"
                                ? "Receipt remains unresolved: still waiting to be mined. Check again shortly; do not resubmit."
                                : status?.kind === "unknown"
                                  ? "Receipt remains unresolved: the local node has no record of this transaction."
                                  : `Receipt remains unresolved. ${e instanceof Error ? e.message : describeError(e).message}`,
                          );
                        } finally {
                          setChecking(undefined);
                        }
                      }}
                    >
                      {checking === a.id ? "Checking…" : "Check receipt"}
                    </Button>
                  )}
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState
          title="No transaction requests this session"
          description="Wallet requests you make in this tab will appear here."
        />
      )}
    </Card>
  );
}

/* ---------- The node's unmined transactions ---------- */

/** The local node's own view of this wallet's unmined transactions (read-only). */
export function PoolTransactions() {
  const deployment = useVerifiedDeployment();
  const address = deployment.address;
  const pool = useQuery({
    queryKey: ["trustlayer", "pool", address, deployment.chainId],
    enabled: deployment.readable && !!address,
    refetchInterval: 10_000,
    gcTime: 0,
    queryFn: () => accountPool(localClient as unknown as PoolClient, address!),
  });
  const data = pool.data;
  if (
    !data ||
    (!data.transactions.length && data.pendingNonce === data.latestNonce)
  )
    return null;
  const stuck = data.transactions.filter((t) => t.status === "queued");
  return (
    <Card
      label={
        isLocalNetwork ? "Waiting in the local node" : "Waiting to be mined"
      }
      className="act-card act-pool"
    >
      <CardHeading
        title={
          isLocalNetwork ? "Waiting in the local node" : "Waiting to be mined"
        }
        description={`Transactions from this wallet that the node has received but not mined. The chain expects nonce ${data.latestNonce} next.`}
      />
      <ul
        className="act-list"
        aria-label="Unmined transactions in the local node"
      >
        {data.transactions.map((t) => (
          <li className="act-row act-pool-row" key={t.hash}>
            <div className="act-main">
              <span
                className={`act-icon ${t.status === "queued" ? "danger" : "warning"}`}
                aria-hidden="true"
              >
                <Hourglass size={17} />
              </span>
              <div className="act-text">
                {t.status === "queued" ? (
                  <StatusBadge status="Stuck (nonce gap)" tone="danger" />
                ) : (
                  <StatusBadge status="Pending" tone="warning" />
                )}
                <p className="act-meta">Nonce {String(t.nonce)}</p>
              </div>
            </div>
            <div className="act-tech">
              <HashCopy hash={t.hash} />
            </div>
          </li>
        ))}
      </ul>
      {stuck.length > 0 && (
        <CardBody>
          <Notice tone="warning" title="These can never be mined as they are">
            <p>
              Your wallet signed them with nonce{" "}
              {stuck.map((t) => t.nonce).join(", ")}, but this chain expects{" "}
              {data.latestNonce}. They did not execute and nothing was paid. Do
              not resubmit and do not send other transactions from this wallet
              yet: filling the gap would make them execute later.
            </p>
            <ol className="list-decimal pl-5 mt-2 grid gap-1">
              <li>
                Stop using this wallet in TrustLayer. Note the hashes above.
              </li>
              <li>
                In a terminal, remove exactly these queued hashes from the local
                node: <code>npm.cmd run dev:drop-queued -- --hash 0x…</code>{" "}
                (one <code>--hash</code> per transaction). It refuses anything
                that is mined or not nonce-gapped.
              </li>
              <li>
                In MetaMask, on the local network with this account selected:
                Settings → Advanced → Clear activity and nonce data. This only
                resets MetaMask’s local history so it uses nonce{" "}
                {data.latestNonce}.
              </li>
              <li>Reload TrustLayer and submit the action once.</li>
            </ol>
          </Notice>
        </CardBody>
      )}
    </Card>
  );
}

/* ---------- /transactions ---------- */

export function WalletTransactions() {
  const projects = useWalletProjects();
  const cases = useWalletCases();
  // Pending and unresolved requests lead the page; an empty session list
  // follows the confirmed history instead of pushing it down.
  const { attempts } = useSessionAttempts(false);
  const session = <SessionHistory />;
  return (
    <>
      <PageHeading
        title="Transactions"
        description="Confirmed activity and this session’s requests."
      />
      <div className="stack">
        <PoolTransactions />
        {attempts.length > 0 && session}
        {(projects.hasNextPage || cases.error || cases.hasNextPage) && (
          <div className="act-scope">
            {projects.hasNextPage && (
              <Notice tone="neutral">
                <p>Activity covers your most recent projects.</p>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={projects.isFetching || !projects.deployment.ready}
                  onClick={() => void projects.fetchNextPage()}
                >
                  Load earlier wallet projects
                </Button>
              </Notice>
            )}
            {cases.error && (
              <p role="alert" className="form-error">
                Case discovery unavailable; related case history may be
                incomplete.
              </p>
            )}
            {cases.hasNextPage && (
              <Notice tone="neutral">
                <p>Activity covers your most recent disputes.</p>
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={cases.isFetching || !cases.deployment.ready}
                  onClick={() => void cases.fetchNextPage()}
                >
                  Load earlier wallet disputes
                </Button>
              </Notice>
            )}
          </div>
        )}
        <ChainHistory
          projectIds={[
            ...new Set([
              ...projects.projects.map((p) => p.id),
              ...cases.cases.map((c) => c.dispute.projectId),
            ]),
          ]}
          disputeIds={cases.cases.map((c) => c.id)}
        />
        {attempts.length === 0 && session}
      </div>
    </>
  );
}

"use client";
import { disputeLabel, projectLabel } from "@/lib/display-ids";
import Link from "next/link";
import { useUrlFilter } from "@/lib/url-filter";
import { ChevronRight, RefreshCw } from "lucide-react";
import { useWalletCases } from "@/lib/blockchain/hooks/use-arbitration";
import {
  caseActions,
  caseRole,
  caseStage,
  VOTES,
} from "@/lib/blockchain/arbitration";
import { chainDate } from "@/lib/blockchain/projects";
import { describeError } from "@/lib/blockchain/errors";
import { timeUntil } from "@/lib/format";
import {
  Button,
  Card,
  CardFooter,
  CardHeading,
  EmptyState,
  LoadingRow,
  PageHeading,
  StatusBadge,
} from "./ui";
import { Money } from "./money";

const FILTERS = [
  "All cases",
  "Open",
  "Needs action",
  "Response window",
  "Voting open",
  "Ready to finalize",
  "Finalized",
] as const;
const roleText = {
  Client: "Client",
  Freelancer: "Freelancer",
  Juror: "Juror",
  Viewer: "Viewer",
};
export function ChainDisputes({ jurorOnly = false }: { jurorOnly?: boolean }) {
  const data = useWalletCases();
  // The full Disputes page keeps its filter in the URL; the juror workspace
  // embeds this list and keeps local state.
  const [filter, setFilter] = useUrlFilter(
    "stage",
    FILTERS,
    "All cases",
    !jurorOnly,
  );
  const account = data.deployment.address;
  const items = data.cases.filter(
    (c) => !jurorOnly || caseRole(c.dispute, account!) === "Juror",
  );
  type Item = (typeof items)[number];
  const actionsFor = (c: Item) =>
    caseActions(c.dispute, account!, data.now, c.vote, c.claimable);
  const needsAction = (c: Item) => {
    const a = actionsFor(c);
    return a.respond || a.vote || a.finalize || a.claim;
  };
  const rows = items.filter((c) =>
    filter === "All cases"
      ? true
      : filter === "Open"
        ? // Every unresolved phase (response, voting, ready to finalize):
          // the same status test the Overview "Open disputes" count uses.
          c.dispute.status === 1
        : filter === "Needs action"
          ? needsAction(c)
          : caseStage(c.dispute, data.now) === filter,
  );
  const actionCount = items.filter(needsAction).length;
  // This wallet's next step, from the same rules that gate the case actions.
  const nextStep = (c: Item) => {
    const a = actionsFor(c);
    return a.respond
      ? "Respond"
      : a.vote
        ? "Vote"
        : a.claim
          ? "Claim reward"
          : a.finalize
            ? "Finalize"
            : undefined;
  };
  // The deadline that matters now, or the stored on-chain outcome.
  const deadlineFor = (c: Item) => {
    const d = c.dispute;
    const stage = caseStage(d, data.now);
    if (d.status === 2)
      return {
        label: "Outcome",
        value: d.fallbackApplied ? "50/50 fallback" : VOTES[d.ruling],
      };
    if (stage === "Response window")
      return {
        label: "Response closes",
        value: chainDate(d.responseDeadline),
        left: timeUntil(d.responseDeadline, data.now),
      };
    if (stage === "Voting open")
      return {
        label: "Voting closes",
        value: chainDate(d.votingDeadline),
        left: timeUntil(d.votingDeadline, data.now),
      };
    return { label: "Voting closed", value: chainDate(d.votingDeadline) };
  };
  const list = (
    <ul
      className="dp-list"
      aria-label={jurorOnly ? "Juror assignments" : "On-chain disputes"}
    >
      {rows.map((c) => {
        const d = c.dispute;
        const step = nextStep(c);
        const deadline = deadlineFor(c);
        return (
          <li key={String(c.id)} className="dp-row">
            <div className="dp-row-main">
              <div className="dp-row-title">
                <Link className="dp-row-link" href={`/disputes/${c.id}`}>
                  {disputeLabel(c.id)}
                </Link>
                <StatusBadge status={caseStage(d, data.now)} />
              </div>
              <p className="dp-row-meta">
                {projectLabel(d.projectId)} · Milestone{" "}
                {Number(d.milestoneIndex) + 1} · You:{" "}
                {roleText[caseRole(d, account!)]}
              </p>
            </div>
            <div className="dp-row-cell dp-cell-amount">
              <span className="dp-row-label">
                {d.status === 2 ? "Settled" : "Frozen"}
              </span>
              <span className="dp-row-amount">
                <Money amount={d.milestoneAmount} />
              </span>
            </div>
            <div className="dp-row-cell dp-cell-deadline">
              <span className="dp-row-label">{deadline.label}</span>
              <span className="dp-row-value">{deadline.value}</span>
              {deadline.left && (
                <span className="dp-row-left">{deadline.left}</span>
              )}
            </div>
            <div className="dp-row-next">
              {step ? (
                <span className="dp-next">{step}</span>
              ) : c.claimed ? (
                <span className="dp-next-quiet">Your reward claimed</span>
              ) : (
                <span className="dp-next-quiet">Nothing to do</span>
              )}
              {c.claimable > 0n && (
                <span className="dp-next-quiet">
                  Reward to claim <Money amount={c.claimable} />
                </span>
              )}
            </div>
            <ChevronRight
              size={18}
              aria-hidden="true"
              className="dp-row-chevron"
            />
          </li>
        );
      })}
    </ul>
  );
  return (
    <>
      {!jurorOnly && (
        <PageHeading
          title="Disputes"
          description="Your cases and jury assignments."
        />
      )}
      <Card
        label={jurorOnly ? "Your assignments" : "Disputes"}
        className="dp-panel"
      >
        {jurorOnly && (
          <CardHeading
            title="Your assignments"
            description="Each assignment locks 100 mUSD of stake until it’s finalized."
          />
        )}
        <div
          className={
            jurorOnly ? "dp-toolbar dp-toolbar-embedded" : "dp-toolbar"
          }
        >
          <div
            className="dp-filters"
            role="group"
            aria-label="Filter on-chain disputes"
          >
            {FILTERS.map((stage) => (
              <button
                key={stage}
                type="button"
                aria-pressed={stage === filter}
                onClick={() => setFilter(stage)}
              >
                {stage}
                {stage === "Needs action" && actionCount > 0 && (
                  <span className="dp-filter-count" aria-hidden="true">
                    {actionCount}
                  </span>
                )}
              </button>
            ))}
          </div>
        </div>
        {!data.deployment.readable ? (
          <EmptyState
            title="Waiting for the local network"
            description="Disputes load once your wallet and the contracts are verified."
          />
        ) : data.error ? (
          <EmptyState
            title="Couldn’t load disputes"
            description={describeError(data.error).message}
            action={
              <Button variant="secondary" onClick={() => void data.refetch()}>
                Try again
              </Button>
            }
          />
        ) : data.isPending ? (
          <LoadingRow label="Loading on-chain disputes…" />
        ) : !rows.length ? (
          <EmptyState
            title={
              items.length
                ? "No disputes match this filter"
                : jurorOnly
                  ? "No assignments yet"
                  : "No disputes"
            }
            description={
              data.hasNextPage
                ? "Load earlier disputes to keep looking."
                : items.length
                  ? "Try another filter."
                  : jurorOnly
                    ? "When you’re eligible, you’ll be assigned to cases in rotation. They’ll appear here."
                    : "Disputes on your projects, or cases you’re assigned to as a juror, will appear here."
            }
          />
        ) : (
          list
        )}
        {data.deployment.readable && (
          <CardFooter>
            <span>
              {items.length} {items.length === 1 ? "case" : "cases"}
              {data.hasNextPage ? " in the most recent IDs" : ""}
            </span>
            <span className="ml-auto button-row">
              {data.hasNextPage && (
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={data.isFetching || !data.deployment.ready}
                  onClick={() => void data.fetchNextPage()}
                >
                  Load earlier disputes
                </Button>
              )}
              <Button
                variant="ghost"
                size="sm"
                disabled={data.isFetching || !data.deployment.ready}
                onClick={() => void data.refetch()}
              >
                <RefreshCw size={13} aria-hidden="true" />
                Refresh disputes
              </Button>
            </span>
          </CardFooter>
        )}
      </Card>
    </>
  );
}

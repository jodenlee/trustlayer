"use client";
import { projectLabel } from "@/lib/display-ids";
import Link from "next/link";
import { useState } from "react";
import { ChevronRight, Plus, RefreshCw, Search } from "lucide-react";
import { useWalletProjects } from "@/lib/blockchain/hooks/use-projects";
import { useVerifiedDeployment } from "@/lib/blockchain/hooks/use-protocol";
import {
  PROJECT_STATES,
  projectActions,
  projectRole,
  type ChainProject,
} from "@/lib/blockchain/projects";
import { deploymentScope } from "@/lib/blockchain/session";
import { describeError } from "@/lib/blockchain/errors";
import { useWorkflowSession } from "./workflow-provider";
import {
  Button,
  ButtonLink,
  Card,
  CardFooter,
  EmptyState,
  Input,
  LoadingRow,
  MilestoneProgress,
  PageHeading,
  StatusBadge,
} from "./ui";
import { Money } from "./money";
import { useProjectTitles } from "./project-metadata";

/**
 * Display names for projects: saved metadata when signed in, otherwise this
 * session's creation draft, otherwise "Project #<id + 1>". Never fabricated.
 */
export function useProjectNames(projects: ChainProject[]) {
  const deployment = useVerifiedDeployment();
  const session = useWorkflowSession();
  const manifest = deployment.readable ? deployment.data?.manifest : undefined;
  const scope = deployment.data
    ? deploymentScope(deployment.data.manifest)
    : "";
  const titles = useProjectTitles(
    manifest,
    projects.map((p) => p.id),
  );
  return new Map(
    projects.map((p) => [
      String(p.id),
      titles.get(String(p.id)) ??
        session.metadata(scope, p.id, p.metadataHash)?.title ??
        projectLabel(p.id),
    ]),
  );
}
const roleLabel = {
  Client: "You’re the client",
  Freelancer: "You’re the freelancer",
  Viewer: "Viewer",
};

type NextStep = { label: string; tone: "action" | "wait" | "done" };
/**
 * The next step for this wallet, derived only from the loaded on-chain state
 * and the chain time of that read. Actions mirror `projectActions`; anything
 * else is a neutral description of who the project is waiting on.
 */
function nextStep(
  project: ChainProject,
  account: `0x${string}`,
  now: bigint,
): NextStep {
  const role = projectRole(project, account);
  const actions = projectActions(project, account, now);
  const n = project.currentMilestone + 1;
  const milestone = project.milestones[project.currentMilestone];
  if (actions.fund) return { label: "Fund escrow", tone: "action" };
  if (actions.accept) return { label: "Accept the project", tone: "action" };
  if (actions.submit) return { label: `Submit milestone ${n}`, tone: "action" };
  if (actions.approve)
    return { label: `Review milestone ${n}`, tone: "action" };
  if (actions.release)
    return { label: `Release milestone ${n} payment`, tone: "action" };
  switch (project.state) {
    case 0:
      return now > project.acceptBy
        ? { label: "Funding window ended", tone: "done" }
        : { label: "Waiting for the client to fund", tone: "wait" };
    case 1:
      return now > project.acceptBy
        ? { label: "Acceptance window ended", tone: "done" }
        : { label: "Waiting for the freelancer to accept", tone: "wait" };
    case 2:
      if (milestone?.state === 2)
        return { label: `Milestone ${n} is in dispute`, tone: "wait" };
      if (milestone?.state === 1)
        return role === "Freelancer"
          ? { label: `Milestone ${n} awaiting client review`, tone: "wait" }
          : { label: `Milestone ${n} submitted`, tone: "wait" };
      return { label: `Milestone ${n} in progress`, tone: "wait" };
    case 3:
      return { label: "All milestones paid", tone: "done" };
    default:
      return { label: "No further steps", tone: "done" };
  }
}

/**
 * Wallet projects as a semantic table: spaced rows on wide screens, one card
 * per project on phones (CSS only, explicit roles keep table semantics).
 * `now` is the chain time of the read; without it the next-step column is
 * omitted rather than guessed.
 */
export function ChainProjectTable({
  projects,
  names,
  account,
  now,
}: {
  projects: ChainProject[];
  names: Map<string, string>;
  account: `0x${string}`;
  now?: bigint;
}) {
  const showNext = now !== undefined && now > 0n;
  return (
    <div className="pl-list">
      <table
        className={`pl-table ${showNext ? "" : "pl-table-compact"}`}
        role="table"
        aria-label="On-chain wallet projects"
      >
        <caption className="sr-only">On-chain wallet projects</caption>
        <thead role="rowgroup">
          <tr role="row">
            <th role="columnheader" scope="col">
              Project
            </th>
            <th role="columnheader" scope="col">
              Status
            </th>
            <th role="columnheader" scope="col" className="pl-num">
              Total
            </th>
            <th role="columnheader" scope="col">
              Milestones
            </th>
            {showNext && (
              <th role="columnheader" scope="col">
                Next step
              </th>
            )}
          </tr>
        </thead>
        <tbody role="rowgroup">
          {projects.map((p) => {
            const step = showNext ? nextStep(p, account, now) : undefined;
            return (
              <tr role="row" key={String(p.id)} className="pl-row">
                <td role="cell" className="pl-cell-main">
                  <Link className="pl-title" href={`/projects/${p.id}`}>
                    {names.get(String(p.id)) ?? projectLabel(p.id)}
                  </Link>
                  <p className="pl-meta">
                    {(names.get(String(p.id)) ?? projectLabel(p.id)) !==
                      projectLabel(p.id) && (
                      <>
                        <span>{projectLabel(p.id)}</span>
                        <span aria-hidden="true">·</span>
                      </>
                    )}
                    <span>{roleLabel[projectRole(p, account)]}</span>
                  </p>
                </td>
                <td role="cell" className="pl-cell-status">
                  <StatusBadge status={PROJECT_STATES[p.state] ?? "Unknown"} />
                </td>
                <td role="cell" className="pl-cell-amount pl-num">
                  <span className="pl-label">Total</span>
                  <Money amount={p.total} />
                </td>
                <td role="cell" className="pl-cell-progress">
                  <span className="pl-label">Milestones</span>
                  <MilestoneProgress
                    completed={p.currentMilestone}
                    total={p.milestoneCount}
                  />
                </td>
                {step && (
                  <td role="cell" className="pl-cell-next">
                    <span className={`pl-next pl-next-${step.tone}`}>
                      {step.label}
                      <ChevronRight size={14} aria-hidden="true" />
                    </span>
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
const FILTERS = [
  "All projects",
  "Needs action",
  "Unfunded",
  "Awaiting acceptance",
  "Active",
  "Completed",
  "Closed",
] as const;
const ROLE_FILTERS = ["Any role", "Client", "Freelancer"] as const;
export function ChainProjects() {
  const data = useWalletProjects();
  const [search, setSearch] = useState("");
  const [filter, setFilter] =
    useState<(typeof FILTERS)[number]>("All projects");
  const [role, setRole] = useState<(typeof ROLE_FILTERS)[number]>("Any role");
  const { deployment } = data;
  const items = data.projects;
  const names = useProjectNames(items);
  const now = data.data?.pages[0]?.now ?? 0n;
  const needsAction = (p: ChainProject) => {
    if (!deployment.address) return false;
    const a = projectActions(p, deployment.address, now);
    return a.fund || a.accept || a.submit || a.approve || a.release;
  };
  const actionCount = items.filter(needsAction).length;
  const rows = items.filter(
    (p) =>
      (filter === "All projects" ||
        (filter === "Needs action"
          ? needsAction(p)
          : PROJECT_STATES[p.state] === filter)) &&
      (role === "Any role" ||
        (!!deployment.address &&
          projectRole(p, deployment.address) === role)) &&
      `${p.id} ${projectLabel(p.id)} ${names.get(String(p.id)) ?? ""} ${p.client} ${p.freelancer}`
        .toLowerCase()
        .includes(search.trim().toLowerCase()),
  );
  const filtered =
    filter !== "All projects" || role !== "Any role" || !!search.trim();
  return (
    <>
      <PageHeading
        title="Projects"
        description="Every escrow project where this wallet is the client or the freelancer."
        action={
          <ButtonLink href="/projects/new">
            <Plus size={16} aria-hidden="true" />
            New project
          </ButtonLink>
        }
      />
      <Card label="Projects" className="pl-panel">
        <div className="pl-toolbar">
          <div className="search-field pl-search">
            <Search size={15} aria-hidden="true" />
            <Input
              aria-label="Search on-chain projects"
              placeholder="Search by name, number or address"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <div className="pl-filters">
            <div
              className="pl-chips"
              role="group"
              aria-label="Filter on-chain projects"
            >
              {FILTERS.map((s) => (
                <button
                  key={s}
                  type="button"
                  className="pl-chip"
                  aria-pressed={filter === s}
                  onClick={() => setFilter(s)}
                >
                  {s}
                  {s === "Needs action" && actionCount > 0 && (
                    <span className="pl-chip-count">
                      <span className="sr-only">: </span>
                      {actionCount}
                    </span>
                  )}
                </button>
              ))}
            </div>
            <div
              className="pl-role"
              role="group"
              aria-label="Filter by your role"
            >
              {ROLE_FILTERS.map((r) => (
                <button
                  key={r}
                  type="button"
                  aria-pressed={role === r}
                  onClick={() => setRole(r)}
                >
                  {r === "Any role" ? "Any role" : `As ${r.toLowerCase()}`}
                </button>
              ))}
            </div>
          </div>
        </div>
        {!deployment.readable ? (
          <EmptyState
            title="Waiting for the local network"
            description="Projects load once your wallet and the contracts are verified."
          />
        ) : data.isError ? (
          <EmptyState
            title="Couldn’t load your projects"
            description={describeError(data.error).message}
            action={
              <Button variant="secondary" onClick={() => void data.refetch()}>
                Retry project reads
              </Button>
            }
          />
        ) : data.isPending ? (
          <LoadingRow label="Loading on-chain projects…" />
        ) : rows.length ? (
          <ChainProjectTable
            names={names}
            projects={rows}
            account={deployment.address!}
            now={now}
          />
        ) : (
          <EmptyState
            title={
              items.length
                ? "No matching projects"
                : data.hasNextPage
                  ? "No projects in the most recent IDs"
                  : "No on-chain projects yet"
            }
            description={
              items.length
                ? "Try another filter or search term."
                : data.hasNextPage
                  ? "Load earlier projects to keep looking."
                  : "Create a project, or share your wallet address with a client so they can name you as the freelancer."
            }
            action={
              items.length && filtered ? (
                <Button
                  variant="secondary"
                  onClick={() => {
                    setFilter("All projects");
                    setRole("Any role");
                    setSearch("");
                  }}
                >
                  Clear filters
                </Button>
              ) : !items.length && !data.hasNextPage ? (
                <ButtonLink href="/projects/new" variant="secondary">
                  Create a project
                </ButtonLink>
              ) : undefined
            }
          />
        )}
        {deployment.readable && (
          <CardFooter>
            <span>
              {filtered && items.length
                ? `${rows.length} of ${items.length} loaded`
                : `${items.length} ${items.length === 1 ? "project" : "projects"}`}
              {data.hasNextPage ? " in the most recent IDs" : ""}
            </span>
            <span className="ml-auto button-row">
              {data.hasNextPage && (
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={data.isFetching || !deployment.ready}
                  onClick={() => void data.fetchNextPage()}
                >
                  Load earlier projects
                </Button>
              )}
              <Button
                variant="ghost"
                size="sm"
                disabled={data.isFetching || !deployment.ready}
                onClick={() => void data.refetch()}
              >
                <RefreshCw size={13} aria-hidden="true" />
                Refresh projects
              </Button>
            </span>
          </CardFooter>
        )}
      </Card>
    </>
  );
}

"use client";
import { disputeLabel, displayNumber, projectLabel } from "@/lib/display-ids";
import Link from "next/link";
import {
  ArrowRight,
  BadgeCheck,
  ChevronRight,
  Coins,
  FileUp,
  Gavel,
  Handshake,
  Plus,
  Scale,
  Wallet,
} from "lucide-react";
import { useWalletProjects } from "@/lib/blockchain/hooks/use-projects";
import { useWalletCases } from "@/lib/blockchain/hooks/use-arbitration";
import { useTokenBalance } from "@/lib/blockchain/hooks/use-protocol";
import { attentionItems, type AttentionItem } from "@/lib/attention";
import { describeError } from "@/lib/blockchain/errors";
import {
  chainDate,
  PROJECT_STATES,
  projectRole,
  type ChainProject,
} from "@/lib/blockchain/projects";
import { timeUntil } from "@/lib/format";
import {
  Button,
  ButtonLink,
  EmptyState,
  LoadingRow,
  MilestoneProgress,
  PageHeading,
  StatusBadge,
} from "./ui";
import { Money } from "./money";
import { useProjectNames } from "./chain-projects";
import { useProfile } from "./shell";

const copy: Record<
  AttentionItem["kind"],
  { title: (i: AttentionItem) => string; icon: typeof Wallet; tone?: string }
> = {
  fund: { title: () => "Fund escrow to start the project", icon: Wallet },
  accept: { title: () => "Review and accept this project", icon: Handshake },
  submit: {
    title: (i) => `Deliver milestone ${(i.milestone ?? 0) + 1}`,
    icon: FileUp,
  },
  approve: {
    title: (i) => `Review milestone ${(i.milestone ?? 0) + 1}`,
    icon: BadgeCheck,
  },
  release: {
    title: (i) => `Release payment for milestone ${(i.milestone ?? 0) + 1}`,
    icon: Coins,
  },
  respond: {
    title: (i) => `Respond to dispute #${displayNumber(i.disputeId!)}`,
    icon: Gavel,
    tone: "warning",
  },
  vote: {
    title: (i) => `Vote on dispute #${displayNumber(i.disputeId!)}`,
    icon: Scale,
    tone: "warning",
  },
  finalize: {
    title: (i) => `Finalize dispute #${displayNumber(i.disputeId!)}`,
    icon: Gavel,
  },
  claim: { title: () => "Claim your juror reward", icon: Coins },
};
/** Jury work is shown as its own group so assignments are easy to spot. */
const JURY_KINDS: AttentionItem["kind"][] = ["vote", "claim"];
/** Under a day of chain time left: the deadline is highlighted. */
const SOON_SECONDS = 86_400n;

function context(item: AttentionItem, name?: string) {
  const project =
    name ??
    (item.projectId !== undefined ? projectLabel(item.projectId) : "Project");
  switch (item.kind) {
    case "release":
      return `${project} · The client’s 72-hour review window has passed`;
    case "finalize":
      return `${project} · Voting has closed; anyone involved can settle it`;
    case "claim":
      return `${project} · ${disputeLabel(item.disputeId!)} is finalized`;
    default:
      return project;
  }
}
function AttentionRow({
  item,
  now,
  name,
}: {
  item: AttentionItem;
  now: bigint;
  name?: string;
}) {
  const { title, icon: Icon, tone } = copy[item.kind];
  const label = title(item);
  const soon =
    item.deadline !== undefined && item.deadline - now < SOON_SECONDS;
  return (
    <li className="ov-task">
      <span className={`ov-task-icon ${tone ?? ""}`} aria-hidden="true">
        <Icon size={18} />
      </span>
      <div className="ov-task-main">
        <h3>{label}</h3>
        <p className="ov-task-meta">
          {context(item, name)}
          {item.amount !== undefined && (
            <>
              {" · "}
              <Money amount={item.amount} />
            </>
          )}
        </p>
        {item.deadline !== undefined && (
          <p className={`ov-due ${soon ? "ov-due-soon" : ""}`}>
            <span className="ov-due-left">{timeUntil(item.deadline, now)}</span>
            <span className="ov-due-date">
              {" · "}
              {chainDate(item.deadline)}
            </span>
          </p>
        )}
      </div>
      <Link
        className="btn btn-secondary btn-sm ov-task-open"
        href={item.href}
        aria-label={`${label}: open`}
      >
        Open
        <ArrowRight size={14} aria-hidden="true" />
      </Link>
    </li>
  );
}
function Attention({
  items,
  now,
  names,
}: {
  items: AttentionItem[];
  now: bigint;
  names: Map<string, string>;
}) {
  if (!items.length)
    return (
      <EmptyState
        title="You’re all caught up"
        description="Deadlines and actions that need you will appear here."
      />
    );
  const jury = items.filter((i) => JURY_KINDS.includes(i.kind));
  const work = items.filter((i) => !JURY_KINDS.includes(i.kind));
  const row = (item: AttentionItem) => (
    <AttentionRow
      key={item.key}
      item={item}
      now={now}
      name={
        item.projectId !== undefined
          ? names.get(String(item.projectId))
          : undefined
      }
    />
  );
  const grouped = jury.length > 0 && work.length > 0;
  return (
    <div className="ov-task-groups">
      {work.length > 0 && (
        <div>
          {grouped && <p className="ov-group-label">Projects and disputes</p>}
          <ul className="ov-task-list">{work.map(row)}</ul>
        </div>
      )}
      {jury.length > 0 && (
        <div>
          <p className="ov-group-label">
            <Scale size={14} aria-hidden="true" />
            Jury duty
          </p>
          <ul className="ov-task-list">{jury.map(row)}</ul>
        </div>
      )}
    </div>
  );
}
const roleLabel = {
  Client: "Client",
  Freelancer: "Freelancer",
  Viewer: "Viewer",
};
function ProjectRow({
  project: p,
  name,
  account,
}: {
  project: ChainProject;
  name: string;
  account: `0x${string}`;
}) {
  return (
    <li className="ov-project">
      <span className="ov-project-mark" aria-hidden="true">
        {name.trim().charAt(0).toUpperCase() || "#"}
      </span>
      <div className="ov-project-main">
        <Link className="ov-project-title" href={`/projects/${p.id}`}>
          {name}
        </Link>
        <p className="ov-project-meta">
          {name === projectLabel(p.id)
            ? roleLabel[projectRole(p, account)]
            : `${projectLabel(p.id)} · ${roleLabel[projectRole(p, account)]}`}
        </p>
      </div>
      <div className="ov-project-side">
        <span className="ov-project-amount">
          <Money amount={p.total} />
        </span>
        <StatusBadge status={PROJECT_STATES[p.state] ?? "Unknown"} />
      </div>
      <div className="ov-project-progress">
        <MilestoneProgress
          completed={p.currentMilestone}
          total={p.milestoneCount}
        />
      </div>
    </li>
  );
}
export function Overview() {
  const projects = useWalletProjects();
  const cases = useWalletCases();
  const balance = useTokenBalance();
  const profile = useProfile();
  const { deployment } = projects;
  const names = useProjectNames(projects.projects);
  const account = deployment.address;
  const projectNow = projects.data?.pages[0]?.now ?? 0n;
  const loaded = deployment.readable && projects.isSuccess;
  const casesLoaded = deployment.readable && cases.isSuccess;
  const items =
    loaded && casesLoaded && account
      ? attentionItems(
          projects.projects,
          cases.cases,
          account,
          projectNow,
          cases.now,
        )
      : [];
  const first = profile.data?.profile.display_name?.trim().split(/\s+/)[0];
  const escrow = projects.projects.reduce((n, p) => n + p.escrowRemaining, 0n);
  const openCases = cases.cases.filter((c) => c.dispute.status === 1).length;
  const active = projects.projects.filter((p) => p.state === 2).length;
  const completed = projects.projects.filter((p) => p.state === 3).length;
  const partial = projects.hasNextPage || cases.hasNextPage;
  const ready = loaded && casesLoaded && !projects.isError && !cases.isError;
  const urgent = ready && items.length > 0;

  const attention = (
    <section
      className={`ov-section ov-attention ${urgent ? "ov-attention-active" : ""}`}
      aria-label="Needs your attention"
    >
      <div className="ov-section-head">
        <div className="min-w-0">
          <div className="ov-title-row">
            <h2>Needs your attention</h2>
            {urgent && (
              <span className="ov-count">
                {items.length}
                <span className="sr-only">
                  {items.length === 1 ? " action" : " actions"}
                </span>
              </span>
            )}
          </div>
          {partial && <p>Based on your most recent projects and disputes.</p>}
        </div>
      </div>
      {!deployment.readable ? (
        <EmptyState
          title="Waiting for the local network"
          description="Your projects load once the wallet and contracts are verified."
        />
      ) : projects.isError || cases.isError ? (
        <EmptyState
          title="Couldn’t load your activity"
          description={describeError(projects.error ?? cases.error).message}
          action={
            <Button
              variant="secondary"
              onClick={() => {
                void projects.refetch();
                void cases.refetch();
              }}
            >
              Try again
            </Button>
          }
        />
      ) : !loaded || !casesLoaded ? (
        <LoadingRow label="Loading your projects and disputes…" />
      ) : (
        <Attention items={items} now={projectNow} names={names} />
      )}
    </section>
  );

  return (
    <>
      <PageHeading
        title={first ? `Welcome back, ${first}` : "Overview"}
        action={
          <ButtonLink href="/projects/new">
            <Plus size={16} aria-hidden="true" />
            New project
          </ButtonLink>
        }
      />
      <div className="ov">
        {urgent && attention}
        <section className="ov-summary" aria-label="Account summary">
          <div className="ov-balance">
            <p className="ov-balance-label">
              <Wallet size={16} aria-hidden="true" />
              Wallet balance
            </p>
            <p className="ov-balance-value" data-testid="live-balance">
              {balance.token ? <Money amount={balance.token.balance} /> : "—"}
            </p>
            <div className="ov-balance-foot">
              <span className="ov-escrow">
                Held in escrow{" "}
                <strong>{loaded ? <Money amount={escrow} /> : "—"}</strong>
              </span>
              <Link className="text-link small" href="/transactions">
                Transactions
                <ArrowRight size={14} aria-hidden="true" />
              </Link>
            </div>
          </div>
          {/* Each figure opens the list pre-filtered to exactly what it
              counts (same status tests), even when the count is zero. */}
          <ul className="ov-stats" aria-label="Summary">
            {[
              {
                label: "Active projects",
                value: loaded ? active : "—",
                href: "/projects?status=active",
              },
              {
                label: "Completed",
                value: loaded ? completed : "—",
                href: "/projects?status=completed",
              },
              {
                label: "Open disputes",
                value: casesLoaded ? openCases : "—",
                href: "/disputes?stage=open",
              },
            ].map((stat) => (
              <li key={stat.label}>
                <Link className="ov-stat" href={stat.href}>
                  <span className="ov-stat-label">{stat.label}</span>
                  <span className="ov-stat-value">
                    {stat.value}
                    <ChevronRight
                      size={16}
                      className="ov-stat-chevron"
                      aria-hidden="true"
                    />
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
        {balance.deployment.ready && balance.isError && (
          <p role="alert" aria-label="Token read error" className="form-error">
            Token read failed. {describeError(balance.error).message}
          </p>
        )}
        {!urgent && attention}
        <section className="ov-section" aria-label="Recent projects">
          <div className="ov-section-head">
            <h2>Recent projects</h2>
            {projects.projects.length > 0 && (
              <Link className="text-link small" href="/projects">
                All projects
                <ArrowRight size={14} aria-hidden="true" />
              </Link>
            )}
          </div>
          {!loaded ? (
            deployment.readable && !projects.isError ? (
              <LoadingRow label="Loading on-chain projects…" />
            ) : null
          ) : projects.projects.length ? (
            <ul className="ov-project-list">
              {projects.projects.slice(0, 5).map((p) => (
                <ProjectRow
                  key={String(p.id)}
                  project={p}
                  name={names.get(String(p.id)) ?? projectLabel(p.id)}
                  account={account!}
                />
              ))}
            </ul>
          ) : (
            <EmptyState
              title="No projects yet"
              description="Create a project to agree milestones with a freelancer, or share your wallet address with a client so they can add you."
              action={
                <ButtonLink href="/projects/new" variant="secondary">
                  Create your first project
                </ButtonLink>
              }
            />
          )}
        </section>
      </div>
    </>
  );
}

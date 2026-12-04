"use client";
import { activeNetwork, isLocalNetwork } from "@/lib/blockchain/network";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import {
  BriefcaseBusiness,
  Gavel,
  History,
  House,
  LayoutGrid,
  LogOut,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Scale,
  UserRound,
  Wallet,
} from "lucide-react";
import { useConnection } from "wagmi";
import { Logo } from "./brand";
import { useUi } from "./providers";
import { Button, ButtonLink, Notice } from "./ui";
import { SwitchNetworkButton, walletNetwork } from "./wallet";
import { useBackendAuth } from "./auth-provider";
import { backendRequest, type BackendProfile } from "@/lib/auth-client";
import { useVerifiedDeployment } from "@/lib/blockchain/hooks/use-protocol";
import { describeError, shortenAddress } from "@/lib/blockchain/errors";
import { localChain } from "@/lib/blockchain/config";
import {
  setSidebarCollapsed,
  useSidebarCollapsed,
} from "@/lib/sidebar-preference";

const navigation = [
  { href: "/dashboard", title: "Overview", icon: LayoutGrid },
  { href: "/projects", title: "Projects", icon: BriefcaseBusiness },
  { href: "/disputes", title: "Disputes", icon: Gavel },
  { href: "/juror", title: "Jury", icon: Scale },
  { href: "/transactions", title: "Transactions", icon: History },
];
function isActive(pathname: string, href: string) {
  if (href === "/projects")
    return pathname === href || /^\/projects\/(?!new)/.test(pathname);
  return pathname === href || pathname.startsWith(`${href}/`);
}
/** The signed-in user's saved display name, when one exists. */
export function useProfile() {
  const auth = useBackendAuth();
  return useQuery({
    queryKey: ["backend-profile", auth.session?.address],
    enabled: !!auth.session,
    queryFn: () => backendRequest<{ profile: BackendProfile }>("/api/profile"),
    gcTime: 0,
  });
}
export function initials(
  name: string | undefined,
  address: string | undefined,
) {
  const parts = name?.trim().split(/\s+/).filter(Boolean) ?? [];
  if (parts.length)
    return parts
      .slice(0, 2)
      .map((p) => p[0])
      .join("")
      .toUpperCase();
  return address ? address.slice(2, 4).toUpperCase() : "TL";
}
/** Compact network indicator; the no-real-value disclosure lives on sign-in and Profile. */
export function NetworkPill() {
  const { chainId } = useConnection();
  const onNetwork = chainId === localChain.id;
  return (
    <span
      className="network-pill"
      title={`${walletNetwork(chainId)}${onNetwork ? (isLocalNetwork ? " · development network" : " · test network") : ""}`}
    >
      <span
        className={`net-dot ${onNetwork ? "" : "warn"}`}
        aria-hidden="true"
      />
      {onNetwork
        ? isLocalNetwork
          ? "Local"
          : activeNetwork.name
        : walletNetwork(chainId)}
    </span>
  );
}
function AccountFooter() {
  const { address } = useConnection();
  const { openWallet } = useUi();
  const auth = useBackendAuth();
  const router = useRouter();
  const profile = useProfile();
  const name = profile.data?.profile.display_name?.trim();
  return (
    <div className="account-card" aria-label="Signed-in account">
      <Link
        href="/settings"
        className="account-row"
        data-tip={name || "Profile"}
      >
        <span className="avatar" aria-hidden="true">
          {initials(name, address)}
        </span>
        <span className="min-w-0 nav-label">
          <span className="account-name">
            {name || (address ? shortenAddress(address) : "Wallet")}
          </span>
          <NetworkPill />
        </span>
      </Link>
      <div className="account-actions">
        <Button
          variant="secondary"
          size="sm"
          aria-label="Manage wallet"
          data-tip="Wallet"
          onClick={openWallet}
        >
          <Wallet size={14} aria-hidden="true" />
          <span className="nav-label">Wallet</span>
        </Button>
        <Button
          variant="ghost"
          size="sm"
          disabled={auth.busy}
          data-tip="Sign out"
          onClick={async () => {
            await auth.logout();
            router.replace("/sign-in");
          }}
        >
          <LogOut size={14} aria-hidden="true" />
          <span className="nav-label">Sign out</span>
        </Button>
      </div>
    </div>
  );
}
/** One place for network/deployment problems instead of repeating them per page. */
export function DeploymentNotice() {
  const deployment = useVerifiedDeployment();
  if (!deployment.isConnected) return null;
  if (!deployment.supported)
    return (
      <Notice tone="warning" title="Wrong network" className="global-notice">
        <p>
          Your wallet is on {walletNetwork(deployment.chainId)}. Switch to
          continue.
        </p>
        <div className="mt-2">
          <SwitchNetworkButton />
        </div>
      </Notice>
    );
  if (deployment.isError) {
    const error = describeError(deployment.error);
    return (
      <Notice
        tone="danger"
        role="alert"
        label="Deployment setup"
        className="global-notice"
        title={
          error.kind === "deployment"
            ? "Local setup required"
            : "Local blockchain unavailable"
        }
      >
        <p>{error.message}</p>
        <div className="mt-2">
          <Button
            variant="secondary"
            size="sm"
            onClick={() => void deployment.refetch()}
          >
            Retry verification
          </Button>
        </div>
      </Notice>
    );
  }
  if (!deployment.readable)
    return (
      <p role="status" className="small text-muted global-notice">
        Verifying network…
      </p>
    );
  return null;
}
/** Mobile and tablet: five destinations with a central Create action. */
function BottomNav() {
  const pathname = usePathname();
  const items = [
    { href: "/dashboard", title: "Home", icon: House },
    { href: "/projects", title: "Projects", icon: BriefcaseBusiness },
    { href: "/projects/new", title: "Create", icon: Plus, create: true },
    { href: "/disputes", title: "Disputes", icon: Gavel },
    { href: "/settings", title: "Profile", icon: UserRound },
  ];
  return (
    <nav className="bottom-nav" aria-label="Primary">
      {items.map(({ href, title, icon: Icon, create }) => {
        const active = create
          ? pathname === href
          : isActive(pathname, href) ||
            (href === "/settings" &&
              ["/juror", "/transactions"].some((p) => isActive(pathname, p)));
        return (
          <Link
            key={href}
            href={href}
            className={`bottom-nav-item ${create ? "create" : ""} ${active ? "active" : ""}`}
            aria-current={active ? "page" : undefined}
            aria-label={create ? "Create project" : undefined}
          >
            <span className="bottom-nav-icon">
              <Icon
                size={create ? 22 : 21}
                strokeWidth={create ? 2.4 : 1.9}
                aria-hidden="true"
              />
            </span>
            {!create && <span className="bottom-nav-label">{title}</span>}
          </Link>
        );
      })}
    </nav>
  );
}
function TopBar() {
  const { address } = useConnection();
  const { openWallet } = useUi();
  const profile = useProfile();
  return (
    <header className="topbar">
      <Logo />
      <div className="topbar-end">
        <NetworkPill />
        <button
          type="button"
          className="avatar avatar-button"
          aria-label="Manage wallet"
          onClick={openWallet}
        >
          {initials(profile.data?.profile.display_name, address)}
        </button>
      </div>
    </header>
  );
}
export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const collapsed = useSidebarCollapsed();
  return (
    <div className="app-shell">
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <aside className="sidebar" id="workspace-sidebar">
        <div className="sidebar-brand">
          <Logo />
          <button
            type="button"
            className="sidebar-toggle"
            aria-controls="workspace-sidebar"
            aria-expanded={!collapsed}
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            data-tip={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            onClick={() => setSidebarCollapsed(!collapsed)}
          >
            {collapsed ? (
              <PanelLeftOpen size={18} strokeWidth={1.8} aria-hidden="true" />
            ) : (
              <PanelLeftClose size={18} strokeWidth={1.8} aria-hidden="true" />
            )}
          </button>
        </div>
        <ButtonLink href="/projects/new" className="sidebar-cta">
          <Plus size={16} aria-hidden="true" />
          <span className="nav-label">New project</span>
        </ButtonLink>
        <nav aria-label="Workspace navigation" className="workspace-nav">
          {[
            ...navigation,
            { href: "/settings", title: "Profile", icon: UserRound },
          ].map(({ href, title, icon: Icon }) => (
            <Link
              href={href}
              key={href}
              className={`nav-link ${isActive(pathname, href) ? "active" : ""}`}
              aria-current={isActive(pathname, href) ? "page" : undefined}
              data-tip={title}
            >
              <Icon size={18} strokeWidth={1.8} aria-hidden="true" />
              <span className="nav-label">{title}</span>
            </Link>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <AccountFooter />
        </div>
      </aside>
      <div className="app-body">
        <TopBar />
        <main id="main" className="app-main">
          <DeploymentNotice />
          {/* Keyed by route: only a navigation replays the entrance, never a
              background refetch. Providers live above the shell. */}
          <div key={pathname} className="page-enter">
            {children}
          </div>
        </main>
        <BottomNav />
      </div>
    </div>
  );
}

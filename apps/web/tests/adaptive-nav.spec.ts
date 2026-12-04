import { test, expect, type Page, type TestInfo } from "@playwright/test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { arbitrationRpc, jurorA } from "../test-support/arbitration-rpc";
import { escrowRpc } from "../test-support/escrow-rpc";
import { installWallet } from "./wallet-fixture";
import { installAuth, signIn } from "./auth-fixture";

/**
 * Adaptive navigation. A desktop browser (fine, hovering pointer) keeps its
 * sidebar when a wallet side panel narrows the window: expanded when wide,
 * an automatic 72px rail between 600 and 1023px, the bottom bar only below
 * 600px. Touch-first phones and tablets keep the bottom bar. The automatic
 * rail never overwrites the user's own sidebar preference.
 */
const sidebar = (page: Page) => page.locator(".sidebar");
const bottomNav = (page: Page) =>
  page.getByRole("navigation", { name: "Primary" });
const workspaceNav = (page: Page) =>
  page.getByRole("navigation", { name: "Workspace navigation" });

async function shot(page: Page, info: TestInfo, name: string) {
  if (!process.env.SHOT_DIR) return;
  const dir = join(process.env.SHOT_DIR, info.project.name);
  mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: join(dir, `${name}.png`), scale: "css" });
}
async function width(page: Page, w: number) {
  await page.setViewportSize({ width: w, height: 900 });
}
async function expectLayout(page: Page, mode: "expanded" | "rail" | "mobile") {
  if (mode === "mobile") {
    await expect(bottomNav(page)).toBeVisible();
    await expect(workspaceNav(page)).toBeHidden();
  } else {
    await expect(bottomNav(page)).toBeHidden();
    await expect(workspaceNav(page)).toBeVisible();
    await expect
      .poll(async () => Math.round((await sidebar(page).boundingBox())!.width))
      .toBe(mode === "rail" ? 72 : 248);
    // Content starts after the sidebar; nothing reserves bottom-bar space.
    const sideRight = (await sidebar(page).boundingBox())!.width;
    const main = (await page.locator("#main").boundingBox())!;
    expect(main.x).toBeGreaterThanOrEqual(sideRight - 0.5);
    const padBottom = await page
      .locator("#main")
      .evaluate((m) => parseFloat(getComputedStyle(m).paddingBottom));
    // Desktop gutter only (72px), never bottom-bar space (64px bar + gap).
    expect(padBottom).toBeLessThanOrEqual(72);
  }
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
}
const stored = (page: Page) =>
  page.evaluate(() => localStorage.getItem("tl-sidebar"));

test("a desktop browser keeps its sidebar as the window narrows and restores the preference", async ({
  page,
}, info) => {
  test.skip(info.project.name !== "desktop", "Fine-pointer desktop only.");
  await installWallet(page, { forwardRpc: true });
  await installAuth(page);
  await escrowRpc({ state: 2, milestoneState: 1 }).install(page);
  await signIn(page, "/dashboard");

  await expectLayout(page, "expanded");
  await shot(page, info, "nav-1440-expanded");
  for (const w of [1280, 1024]) {
    await width(page, w);
    await expectLayout(page, "expanded");
  }
  // Wallet side panel open: typical extension-panel widths keep the sidebar.
  for (const w of [900, 820, 768, 640]) {
    await width(page, w);
    await expectLayout(page, "rail");
  }
  await shot(page, info, "nav-640-rail");
  // The automatic rail is not a stored preference.
  expect(await stored(page)).toBeNull();
  await width(page, 1440);
  await expectLayout(page, "expanded");

  // A manual collapse is remembered across narrow and wide again.
  await page
    .getByRole("button", { name: "Collapse sidebar", exact: true })
    .click();
  await expectLayout(page, "rail");
  expect(await stored(page)).toBe("collapsed");
  await width(page, 820);
  await expectLayout(page, "rail");
  await width(page, 1440);
  await expectLayout(page, "rail");
  expect(await stored(page)).toBe("collapsed");
  await page
    .getByRole("button", { name: "Expand sidebar", exact: true })
    .click();
  await expectLayout(page, "expanded");
  expect(await stored(page)).toBeNull();

  // Very narrow windows fall back to the bottom bar.
  await width(page, 560);
  await expectLayout(page, "mobile");
  await width(page, 1440);
  await expectLayout(page, "expanded");
  // The session survived every resize.
  await expect(page).toHaveURL(/\/dashboard$/);
});

test("the compact rail stays keyboard accessible and dialogs stay centred", async ({
  page,
}, info) => {
  test.skip(info.project.name !== "desktop", "Fine-pointer desktop only.");
  await installWallet(page, { forwardRpc: true });
  await installAuth(page);
  await escrowRpc({ state: 2, milestoneState: 1 }).install(page);
  await signIn(page, "/dashboard");
  await width(page, 820);
  await expectLayout(page, "rail");
  // Names stay available to keyboard and assistive tech in the rail.
  const projects = workspaceNav(page).getByRole("link", {
    name: "Projects",
    exact: true,
  });
  await projects.focus();
  await expect(projects).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/projects$/);
  // Wallet management remains reachable from the rail's account controls.
  await page
    .locator(".sidebar")
    .getByRole("button", { name: "Manage wallet", exact: true })
    .click();
  const dialog = page.getByRole("dialog", { name: "Wallet connection" });
  await expect(dialog).toBeVisible();
  await dialog.evaluate((d) =>
    Promise.all(d.getAnimations().map((a) => a.finished)),
  );
  const box = (await dialog.boundingBox())!;
  expect(Math.abs(box.x + box.width / 2 - 410)).toBeLessThanOrEqual(1);
  await shot(page, info, "nav-820-rail-wallet-dialog");
  await expect(dialog.locator(".net-id")).toContainText("Hardhat Local");
  await page.keyboard.press("Escape");
  await expect(
    page.locator(".sidebar").getByRole("button", { name: "Sign out" }),
  ).toBeVisible();
});

test("a pending transaction survives the window narrowing and widening", async ({
  page,
}, info) => {
  test.skip(info.project.name !== "desktop", "Fine-pointer desktop only.");
  const state = arbitrationRpc();
  await installWallet(page, { forwardRpc: true, account: jurorA });
  await installAuth(page);
  await state.install(page);
  await signIn(page, "/juror");
  state.defer(true);
  await page
    .getByRole("button", { name: "Approve stake allowance", exact: true })
    .click();
  const dialog = page.getByRole("dialog", { name: "Approve stake allowance" });
  await dialog
    .getByRole("button", { name: "Confirm in wallet", exact: true })
    .click();
  await expect(
    dialog.getByText("Waiting for confirmation…", { exact: true }),
  ).toBeVisible();
  await width(page, 768);
  await expect(
    dialog.getByText("Waiting for confirmation…", { exact: true }),
  ).toBeVisible();
  await width(page, 1440);
  state.defer(false);
  await expect(dialog.getByTestId("tx-success")).toBeVisible();
  expect(state.writes).toEqual(["approve"]);
  await expect(page).toHaveURL(/\/juror$/);
});

test("touch-first phones and tablets keep the bottom navigation", async ({
  page,
}, info) => {
  test.skip(info.project.name === "desktop", "Touch devices only.");
  await installWallet(page, { forwardRpc: true });
  await installAuth(page);
  await escrowRpc().install(page);
  await signIn(page, "/dashboard");
  await expectLayout(page, "mobile");
  await expect(page.locator(".topbar .net-id")).toContainText("Local");
  await shot(page, info, "nav-touch-bottom-bar");
});

test("wallet and network identity across sign-in states", async ({
  page,
}, info) => {
  test.skip(info.project.name === "tablet", "Desktop and phone cover this.");
  await installWallet(page, { forwardRpc: true });
  await installAuth(page);
  await escrowRpc().install(page);
  await page.goto("/sign-in");
  // Disconnected: no wallet identity yet.
  const connect = page.getByRole("button", {
    name: "Connect with MetaMask",
    exact: true,
  });
  await expect(connect).toBeVisible();
  const identity = page.getByRole("group", { name: "Connected wallet" });
  await expect(identity).toHaveCount(0);
  await connect.click();
  // Connected, not signed in: address, network and a wallet-connection check;
  // the Sign in with Ethereum step is still required.
  await expect(identity).toContainText("0x1111…1111");
  await expect(identity.locator(".net-id")).toContainText("Hardhat Local");
  await expect(identity).toContainText("Connected");
  await expect(identity).not.toContainText(/signed in/i);
  await expect(
    page.getByRole("button", { name: "Sign in with Ethereum", exact: true }),
  ).toBeVisible();
  // No pill or leading dot styling remains.
  expect(
    await identity.evaluate((e) => getComputedStyle(e).borderRadius),
  ).not.toBe("999px");
  await shot(page, info, "signin-connected-identity");
  // Authenticated (local development): the account card shows the local
  // network by its accurate name, never "Sepolia".
  await page
    .getByRole("button", { name: "Sign in with Ethereum", exact: true })
    .click();
  await expect(page).not.toHaveURL(/\/sign-in/);
  const net =
    info.project.name === "desktop"
      ? page.locator(".account-card .net-id")
      : page.locator(".topbar .net-id");
  await expect(net).toContainText("Local");
  await expect(net).not.toContainText("Sepolia");
  if (info.project.name === "desktop")
    await shot(page, info, "sidebar-account-card");
});

test("an unsupported network shows a warning identity and the switch action", async ({
  page,
}, info) => {
  test.skip(info.project.name === "tablet", "Desktop and phone cover this.");
  await installWallet(page, { forwardRpc: true, chainId: 1 });
  await installAuth(page);
  await escrowRpc().install(page);
  await page.goto("/sign-in");
  await page
    .getByRole("button", { name: "Connect with MetaMask", exact: true })
    .click();
  const identity = page.getByRole("group", { name: "Connected wallet" });
  const net = identity.locator(".net-id");
  await expect(net).toHaveClass(/net-id--warn/);
  await expect(net).toContainText("Ethereum (1)");
  // Wallet connected, but no "Connected" check while on the wrong network.
  await expect(identity).not.toContainText("Connected");
  await expect(
    page.getByRole("button", { name: "Switch to Hardhat Local" }),
  ).toBeVisible();
  await shot(page, info, "signin-wrong-network");
});

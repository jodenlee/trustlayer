import { expect, test, type Page, type TestInfo } from "@playwright/test";
import { copyFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { arbitrationRpc, jurorA } from "../test-support/arbitration-rpc";
import { escrowRpc } from "../test-support/escrow-rpc";
import { installWallet, accountA } from "./wallet-fixture";
import { completeSignIn, installAuth, signIn } from "./auth-fixture";

/**
 * Layout audit of every route and key dialog state on each viewport, using
 * the local mocked chain and backend (no real transactions). Asserts no
 * horizontal overflow and that nothing is hidden behind fixed navigation;
 * saves screenshots to SHOT_DIR when it is set.
 */
const assertLayout = !process.env.AUDIT_BEFORE;

async function shot(page: Page, info: TestInfo, name: string) {
  await page.waitForLoadState("networkidle").catch(() => {});
  await page.evaluate(() => document.fonts?.ready);
  if (assertLayout) {
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
      `${name}: horizontal overflow`,
    ).toBe(true);
    // The last element of the page can scroll fully above a fixed bottom bar.
    const hidden = await page.evaluate(() => {
      const nav = document.querySelector<HTMLElement>(".bottom-nav");
      const main = document.querySelector<HTMLElement>("#main");
      if (!nav || !main || getComputedStyle(nav).display === "none")
        return false;
      window.scrollTo(0, document.documentElement.scrollHeight);
      const navTop = nav.getBoundingClientRect().top;
      const last = main.lastElementChild?.getBoundingClientRect();
      return !!last && last.bottom > navTop + 1;
    });
    expect(hidden, `${name}: content hidden behind bottom navigation`).toBe(
      false,
    );
    await page.evaluate(() => window.scrollTo(0, 0));
  }
  const file = info.outputPath(`${name}.png`);
  await page.screenshot({ path: file, fullPage: true, scale: "css" });
  if (process.env.SHOT_DIR) {
    const dir = join(process.env.SHOT_DIR, info.project.name);
    mkdirSync(dir, { recursive: true });
    copyFileSync(file, join(dir, `${name}.png`));
  }
}

/** Full navigation; re-authenticates through the real UI when required. */
async function visit(page: Page, url: string) {
  await page.goto(url);
  const connect = page.getByRole("button", {
    name: "Connect with MetaMask",
    exact: true,
  });
  await expect(page.getByRole("main").or(connect).first()).toBeVisible();
  if (await connect.isVisible()) {
    await connect.click();
    const sign = page.getByRole("button", {
      name: "Sign in with Ethereum",
      exact: true,
    });
    // Either the session is restored (back on the page) or a signature is asked.
    await expect
      .poll(
        async () =>
          (await sign.isVisible()) || !page.url().includes("/sign-in"),
      )
      .toBe(true);
    if (await sign.isVisible()) await completeSignIn(page, url);
    await expect(page).not.toHaveURL(/\/sign-in/);
  }
}
async function enter(
  page: Page,
  state: { install: (page: Page) => Promise<void> },
  url: string,
  account: string = accountA,
) {
  await installWallet(page, { forwardRpc: true, account });
  await installAuth(page);
  await state.install(page);
  await signIn(page, url);
  await expect(page.getByRole("main")).toBeVisible();
}

test("sign-in", async ({ page }, info) => {
  await installWallet(page, { forwardRpc: true });
  await installAuth(page);
  await escrowRpc().install(page);
  await page.goto("/sign-in");
  const connect = page.getByRole("button", {
    name: "Connect with MetaMask",
    exact: true,
  });
  await expect(connect).toBeVisible();
  // Brand heading is the logo + wordmark; one generic injected option only.
  await expect(
    page.getByRole("heading", { level: 1, name: "TrustLayer" }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: /Injected/ })).toHaveCount(0);
  const art = page.locator(".si-art");
  if (await art.isVisible()) {
    // Decorative pattern: hidden from assistive tech, never intercepts
    // input, confined to the left column, no hard divider.
    await expect(art).toHaveAttribute("aria-hidden", "true");
    expect(await art.evaluate((e) => getComputedStyle(e).pointerEvents)).toBe(
      "none",
    );
    const artBox = (await art.boundingBox())!;
    const mainBox = (await page.getByRole("main").boundingBox())!;
    expect(artBox.x + artBox.width).toBeLessThanOrEqual(mainBox.x + 1);
    expect(
      await art.evaluate((e) => getComputedStyle(e).borderRightWidth),
    ).toBe("0px");
    expect(
      await page
        .locator(".si-art-fine")
        .evaluate((e) => getComputedStyle(e).animationName),
    ).toBe("si-drift-fine");
  }
  // A normal first-time sign-in shows no session notice.
  await expect(page.locator(".si-session")).toHaveCount(0);
  await shot(page, info, "01-sign-in");
  // Connected state: the next action is Sign in with Ethereum, with the same
  // icon box and height as the MetaMask button.
  const connectBox = (await connect.boundingBox())!;
  const connectIcon = (await connect.locator(".si-btn-icon").boundingBox())!;
  await connect.click();
  const signButton = page.getByRole("button", {
    name: "Sign in with Ethereum",
    exact: true,
  });
  await expect(signButton).toBeVisible();
  const signBox = (await signButton.boundingBox())!;
  const signIcon = (await signButton.locator(".si-btn-icon").boundingBox())!;
  expect(signBox.height).toBeCloseTo(connectBox.height, 0);
  expect(signBox.width).toBeCloseTo(connectBox.width, 0);
  expect(signIcon.width).toBeCloseTo(connectIcon.width, 0);
  expect(signIcon.height).toBeCloseTo(connectIcon.height, 0);
  // The sign-in explanation now lives only in About & security.
  await expect(page.getByText(/one-time message/)).toBeHidden();
  await shot(page, info, "01b-sign-in-connected");
  // Returning after a session ended: compact notice; dismissing only hides it.
  await page.goto("/sign-in?next=%2Fdashboard&ended=1");
  const notice = page
    .getByRole("status")
    .filter({ hasText: "Sign-in required" });
  await expect(notice).toBeVisible();
  await expect(notice).toContainText("Sign in again to continue.");
  await shot(page, info, "01c-sign-in-session-ended");
  await notice.getByRole("button", { name: "Dismiss notice" }).click();
  await expect(notice).toHaveCount(0);
  await expect(page).toHaveURL(/\/sign-in/);
  await expect(
    page
      .getByRole("button", { name: "Sign in with Ethereum", exact: true })
      .or(connect),
  ).toBeVisible();
  // Reduced motion leaves a static pattern.
  await page.emulateMedia({ reducedMotion: "reduce" });
  if (await art.isVisible())
    expect(
      await page
        .locator(".si-art-fine")
        .evaluate((e) => getComputedStyle(e).animationName),
    ).toBe("none");
});

test("card hover lifts interactive cards without shifting layout", async ({
  page,
}, info) => {
  test.skip(info.project.name !== "desktop", "Hover needs a fine pointer.");
  const state = escrowRpc({ state: 2, milestoneState: 1 });
  await enter(page, state, "/settings");
  const shortcut = page
    .getByRole("navigation", { name: "Account shortcuts" })
    .getByRole("link", { name: "Transactions", exact: true });
  const before = (await shortcut.boundingBox())!;
  const layout = await page.evaluate(
    () => document.documentElement.scrollHeight,
  );
  await page.mouse.move(before.x + 20, before.y + before.height / 2);
  await page.waitForTimeout(250);
  // Visual-only change: no reflow of the document.
  expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBe(
    layout,
  );
  await shot(page, info, "14-hover-profile");
  await visit(page, "/dashboard");
  const project = page.locator(".ov-project").first();
  await expect(project).toBeVisible();
  const box = (await project.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.waitForTimeout(250);
  await shot(page, info, "15-hover-overview");
});

test("client workspace pages", async ({ page }, info) => {
  const state = escrowRpc({ state: 2, milestoneState: 1 });
  await enter(page, state, "/dashboard");
  await shot(page, info, "02-overview");
  await visit(page, "/projects");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await shot(page, info, "03-projects");
  await visit(page, "/projects/0");
  await expect(page.getByRole("heading", { name: "Milestones" })).toBeVisible();
  await shot(page, info, "04-project-detail");
  await visit(page, "/projects/new");
  await expect(page.getByLabel("Project name")).toBeVisible();
  await shot(page, info, "05-new-project");
  await visit(page, "/transactions");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await shot(page, info, "06-transactions");
  await visit(page, "/settings");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await shot(page, info, "07-profile-settings");
});

test("dispute pages", async ({ page }, info) => {
  const state = arbitrationRpc({ opened: true });
  await enter(page, state, "/disputes", jurorA);
  await shot(page, info, "08-disputes");
  await visit(page, "/disputes/0");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await shot(page, info, "09-dispute-detail");
});

test("juror workspace and transaction lifecycle", async ({ page }, info) => {
  const state = arbitrationRpc();
  await enter(page, state, "/juror", jurorA);
  await expect(page.getByTestId("stake-allowance")).toBeVisible();
  await shot(page, info, "10-juror");
  await page
    .getByRole("button", { name: "Approve stake allowance", exact: true })
    .click();
  const dialog = page.getByRole("dialog", {
    name: "Approve stake allowance",
  });
  await expect(dialog).toBeVisible();
  await shot(page, info, "11-tx-review");
  await dialog
    .getByRole("button", { name: "Confirm in wallet", exact: true })
    .click();
  await expect(
    assertLayout
      ? dialog.getByTestId("tx-success")
      : dialog.getByRole("button", { name: "Confirmed", exact: true }),
  ).toBeVisible();
  await shot(page, info, "12-tx-success");
});

test("desktop sidebar collapses, persists and keeps right columns sticky", async ({
  page,
}, info) => {
  test.skip(info.project.name !== "desktop", "Desktop sidebar only.");
  const state = escrowRpc({ state: 2, milestoneState: 1 });
  await enter(page, state, "/projects/0");
  await expect(page.getByRole("heading", { name: "Milestones" })).toBeVisible();
  const sidebar = page.locator(".sidebar");
  const nav = page.getByRole("navigation", { name: "Workspace navigation" });
  const expanded = (await sidebar.boundingBox())!.width;
  await page
    .getByRole("button", { name: "Collapse sidebar", exact: true })
    .click();
  // Icon-only rail; content reclaims the space; names stay accessible.
  await expect.poll(async () => (await sidebar.boundingBox())!.width).toBe(72);
  expect(expanded).toBeGreaterThan(200);
  await expect
    .poll(() =>
      page.evaluate(
        () => getComputedStyle(document.querySelector(".app-body")!).marginLeft,
      ),
    )
    .toBe("72px");
  await expect(nav.getByRole("link", { name: "Projects" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await shot(page, info, "13-sidebar-collapsed");
  // The preference survives a full reload and is applied before hydration
  // (the test wallet reconnects through the normal sign-in flow).
  await visit(page, "/projects/0");
  expect(
    await page.evaluate(() => document.documentElement.dataset.sidebar),
  ).toBe("collapsed");
  await expect(
    page.getByRole("button", { name: "Expand sidebar", exact: true }),
  ).toBeVisible();
  await expect(sidebar).toHaveCSS("width", "72px");
  // The right-hand column stays in view while the page scrolls.
  await page.setViewportSize({ width: 1440, height: 640 });
  const aside = page.locator(".pd-aside");
  await page.evaluate(() => window.scrollTo(0, 600));
  await expect
    .poll(async () => Math.round((await aside.boundingBox())!.y))
    .toBeLessThanOrEqual(24);
  expect((await aside.boundingBox())!.y).toBeGreaterThanOrEqual(0);
  await page
    .getByRole("button", { name: "Expand sidebar", exact: true })
    .click();
  await expect
    .poll(async () => (await sidebar.boundingBox())!.width)
    .toBe(expanded);
  // The New project summary remains sticky too.
  await visit(page, "/projects/new");
  await page.evaluate(() => window.scrollTo(0, 500));
  await expect
    .poll(async () =>
      Math.round((await page.locator(".pc-aside").boundingBox())!.y),
    )
    .toBeLessThanOrEqual(24);
});

// Additional widths, audited on the mobile project only.
for (const width of [360, 430, 768, 1024]) {
  test.describe(`width ${width}`, () => {
    test.use({ viewport: { width, height: 800 } });
    test(`all workspace routes fit at ${width}px`, async ({ page }, info) => {
      test.skip(
        info.project.name !== "mobile",
        "Narrow widths use the mobile project.",
      );
      // Nine full page loads, each re-verifying the wallet session.
      test.setTimeout(120_000);
      const state = arbitrationRpc({ opened: true });
      await enter(page, state, "/dashboard");
      await shot(page, info, `w${width}-overview`);
      for (const [route, name] of [
        ["/projects", "projects"],
        ["/projects/0", "project-detail"],
        ["/projects/new", "new-project"],
        ["/disputes", "disputes"],
        ["/disputes/0", "dispute-detail"],
        ["/juror", "juror"],
        ["/transactions", "transactions"],
        ["/settings", "profile"],
      ] as const) {
        await visit(page, route);
        await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
        await shot(page, info, `w${width}-${name}`);
      }
    });
  });
}

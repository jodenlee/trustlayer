import { test, expect, type Page } from "@playwright/test";
import { arbitrationRpc } from "../test-support/arbitration-rpc";
import { installWallet } from "./wallet-fixture";
import { completeSignIn, installAuth, signIn } from "./auth-fixture";

/**
 * Overview statistics open the matching pre-filtered list. Filters live in
 * the URL, so they survive refreshes, direct links and back/forward. Fixture:
 * one Active project (client) with one open dispute, nothing completed.
 */
async function enter(page: Page) {
  const state = arbitrationRpc({ opened: true });
  await installWallet(page, { forwardRpc: true });
  await installAuth(page);
  await state.install(page);
  await signIn(page, "/dashboard");
  return state;
}
const summary = (page: Page) => page.getByRole("list", { name: "Summary" });
const stat = (page: Page, label: string) =>
  summary(page).getByRole("link", { name: new RegExp(`^${label}`) });
async function count(page: Page, label: string) {
  const link = stat(page, label);
  await expect(link).toContainText(/\d/);
  return Number((await link.innerText()).replace(/\D+/g, ""));
}
/**
 * Full page loads (refresh, typed URL) re-verify the wallet in this fixture;
 * signing back in returns to the same URL, query included.
 */
async function load(page: Page, url: RegExp, target?: string) {
  if (target) await page.goto(target);
  else await page.reload();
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
    await expect
      .poll(
        async () =>
          (await sign.isVisible()) || !page.url().includes("/sign-in"),
      )
      .toBe(true);
    if (await sign.isVisible()) await completeSignIn(page);
  }
  await expect(page).toHaveURL(url);
}
const projectRows = (page: Page) =>
  page
    .getByRole("table", { name: "On-chain wallet projects" })
    .getByRole("rowgroup")
    .last()
    .getByRole("row");
const disputeRows = (page: Page) =>
  page.getByRole("list", { name: "On-chain disputes" }).getByRole("listitem");

test("each Overview statistic is a link to its matching filtered list", async ({
  page,
}) => {
  await enter(page);
  const active = await count(page, "Active projects");
  const completed = await count(page, "Completed");
  const open = await count(page, "Open disputes");
  expect([active, completed, open]).toEqual([1, 0, 1]);

  // Active projects → Projects filtered to Active, same count.
  await stat(page, "Active projects").click();
  await expect(page).toHaveURL(/\/projects\?status=active$/);
  const filters = page.getByRole("group", { name: "Filter on-chain projects" });
  await expect(
    filters.getByRole("button", { name: /^Active/ }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(projectRows(page)).toHaveCount(active);

  // Back returns to Overview; forward restores the filtered list.
  await page.goBack();
  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(summary(page)).toBeVisible();
  await page.goForward();
  await expect(page).toHaveURL(/\/projects\?status=active$/);
  await expect(
    filters.getByRole("button", { name: /^Active/ }),
  ).toHaveAttribute("aria-pressed", "true");

  // The filter survives a full refresh.
  await load(page, /\/projects\?status=active$/);
  await expect(
    filters.getByRole("button", { name: /^Active/ }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(projectRows(page)).toHaveCount(active);

  // Filters can still be changed or cleared normally (URL follows).
  await filters.getByRole("button", { name: /^All projects/ }).click();
  await expect(page).toHaveURL(/\/projects$/);
  await expect(
    filters.getByRole("button", { name: /^All projects/ }),
  ).toHaveAttribute("aria-pressed", "true");

  // A zero count is still a working link.
  await load(page, /\/dashboard$/, "/dashboard");
  await expect(stat(page, "Completed")).toContainText("0");
  await stat(page, "Completed").click();
  await expect(page).toHaveURL(/\/projects\?status=completed$/);
  await expect(
    filters.getByRole("button", { name: /^Completed/ }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(projectRows(page)).toHaveCount(completed);

  // Open disputes → every unresolved phase, matching the count.
  await load(page, /\/dashboard$/, "/dashboard");
  await stat(page, "Open disputes").click();
  await expect(page).toHaveURL(/\/disputes\?stage=open$/);
  await expect(
    page
      .getByRole("group", { name: "Filter on-chain disputes" })
      .getByRole("button", { name: /^Open/ }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(disputeRows(page)).toHaveCount(open);
});

test("statistic rows are full-width keyboard-accessible links with a chevron", async ({
  page,
}) => {
  await enter(page);
  for (const label of ["Active projects", "Completed", "Open disputes"]) {
    const link = stat(page, label);
    const row = (await link.boundingBox())!;
    const item = (await link.locator("xpath=..").boundingBox())!;
    // The link spans the whole row (minus a small hover inset on phones)
    // and is a comfortable target.
    expect(row.width).toBeGreaterThanOrEqual(item.width - 6);
    expect(row.height).toBeGreaterThanOrEqual(44);
    await expect(link.locator(".ov-stat-chevron")).toBeVisible();
  }
  // Keyboard: focus reaches the link and Enter follows it.
  await stat(page, "Open disputes").focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/disputes\?stage=open$/);
});

test("a direct link to a filtered view selects the filter", async ({
  page,
}) => {
  await enter(page);
  await load(page, /\/disputes\?stage=open$/, "/disputes?stage=open");
  await expect(
    page
      .getByRole("group", { name: "Filter on-chain disputes" })
      .getByRole("button", { name: /^Open/ }),
  ).toHaveAttribute("aria-pressed", "true");
  // Unknown values fall back to the default filter.
  await load(
    page,
    /\/projects\?status=not-a-status$/,
    "/projects?status=not-a-status",
  );
  await expect(
    page
      .getByRole("group", { name: "Filter on-chain projects" })
      .getByRole("button", { name: /^All projects/ }),
  ).toHaveAttribute("aria-pressed", "true");
});

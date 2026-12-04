import { test, expect, type Locator, type Page } from "@playwright/test";
import { escrowRpc } from "../test-support/escrow-rpc";
import { installWallet, accountB } from "./wallet-fixture";
import { installAuth, signIn } from "./auth-fixture";

/**
 * Modal dialogs are centred on the VIEWPORT (not the content column beside
 * the sidebar), stay inside it with edge spacing, scroll internally when tall,
 * and never cause horizontal overflow. Runs on desktop, tablet and mobile.
 */
/** Measure the settled position, after the short open transition. */
async function settled(dialog: Locator) {
  await dialog.evaluate((d) =>
    Promise.all(d.getAnimations().map((a) => a.finished)),
  );
}
async function expectCentred(page: Page, dialog: Locator) {
  await expect(dialog).toBeVisible();
  await settled(dialog);
  const box = (await dialog.boundingBox())!;
  const vp = page.viewportSize()!;
  // Horizontally centred within a pixel, with at least 16px edge spacing.
  expect(Math.abs(box.x + box.width / 2 - vp.width / 2)).toBeLessThanOrEqual(1);
  expect(box.x).toBeGreaterThanOrEqual(15.5);
  expect(box.x + box.width).toBeLessThanOrEqual(vp.width - 15.5);
  // Vertically centred and fully inside the viewport with spacing.
  expect(Math.abs(box.y + box.height / 2 - vp.height / 2)).toBeLessThanOrEqual(
    1,
  );
  expect(box.y).toBeGreaterThanOrEqual(23.5);
  expect(box.y + box.height).toBeLessThanOrEqual(vp.height - 23.5);
  // Fixed to the viewport, not to the scrolled document.
  expect(await dialog.evaluate((d) => getComputedStyle(d).position)).toBe(
    "fixed",
  );
  // No horizontal overflow inside the dialog or on the page.
  const overflow = await dialog.evaluate((d) => ({
    dialog: d.scrollWidth - d.clientWidth,
    page: document.documentElement.scrollWidth - window.innerWidth,
  }));
  expect(overflow.dialog).toBeLessThanOrEqual(0);
  expect(overflow.page).toBeLessThanOrEqual(0);
  return box;
}

async function openDraftReview(page: Page, milestones = 1) {
  const state = escrowRpc({ empty: true });
  await installWallet(page, { forwardRpc: true });
  await installAuth(page);
  await state.install(page);
  await signIn(page, "/projects/new");
  await page.getByLabel("Project name").fill("Dialog layout");
  await page.getByLabel("Scope of work").fill("Layout regression");
  await page.getByLabel("Freelancer wallet address").fill(accountB);
  for (let i = 0; i < milestones; i++) {
    if (i > 0)
      await page.getByRole("button", { name: /^Add milestone/ }).click();
    await page
      .getByLabel("Deliverable", { exact: true })
      .nth(i)
      .fill(`Part ${i + 1}`);
    await page.getByLabel("Amount (mUSD)").nth(i).fill("10");
    // Due dates must strictly increase.
    await page
      .getByLabel("Due date (UTC)")
      .nth(i)
      .fill(`2030-12-${String(10 + i).padStart(2, "0")}`);
    await page
      .getByLabel("Milestone description (optional)")
      .nth(i)
      .fill(`Detailed acceptance criteria for part ${i + 1}. `.repeat(6));
  }
  // Open from a scrolled page: the dialog must not follow the document.
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await page.getByRole("button", { name: "Review draft", exact: true }).click();
  return page.getByRole("dialog", { name: "Review your project draft" });
}

test("transaction review dialog is centred on the viewport after scrolling", async ({
  page,
}) => {
  const dialog = await openDraftReview(page);
  const before = await expectCentred(page, dialog);
  // Scrolling the page underneath (scroll is locked) does not move it.
  await page.mouse.wheel(0, 800);
  await page.evaluate(() => window.scrollBy(0, 400));
  const after = (await dialog.boundingBox())!;
  expect(after.x).toBeCloseTo(before.x, 0);
  expect(after.y).toBeCloseTo(before.y, 0);
  // Existing keyboard behaviour is preserved: focus is inside, Escape closes.
  expect(await dialog.evaluate((d) => d.contains(document.activeElement))).toBe(
    true,
  );
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
});

test("a large dialog fits the viewport and scrolls internally to every control", async ({
  page,
}) => {
  const dialog = await openDraftReview(page, 5);
  const vp = page.viewportSize()!;
  const box = (await dialog.boundingBox())!;
  // Constrained to the viewport height minus spacing, never taller.
  expect(box.height).toBeLessThanOrEqual(vp.height - 48 + 1);
  await expectCentred(page, dialog);
  // The final action is reachable by scrolling inside the dialog, with the
  // heading and close button kept in place (sticky).
  const action = dialog.getByRole("button", {
    name: "Create project in wallet",
    exact: true,
  });
  await action.scrollIntoViewIfNeeded();
  await expect(action).toBeInViewport();
  await expect(
    dialog.getByRole("button", { name: "Close dialog", exact: true }),
  ).toBeInViewport();
  await dialog
    .getByRole("button", { name: "Close dialog", exact: true })
    .click();
  await expect(dialog).toHaveCount(0);
});

test("wallet connection dialog is centred and sits above the navigation", async ({
  page,
}) => {
  await installWallet(page);
  await installAuth(page);
  await signIn(page, "/dashboard");
  await page
    .getByRole("button", { name: "Manage wallet", exact: true })
    .first()
    .click();
  const dialog = page.getByRole("dialog", { name: "Wallet connection" });
  const box = await expectCentred(page, dialog);
  // The topmost element at the dialog's centre is the dialog itself, so it
  // is layered above the fixed sidebar/topbar.
  const topmost = await page.evaluate(
    ([x, y]) =>
      document
        .elementFromPoint(x, y)
        ?.closest("dialog")
        ?.getAttribute("aria-labelledby") ?? null,
    [box.x + box.width / 2, box.y + 30],
  );
  expect(topmost).toBe(await dialog.getAttribute("aria-labelledby"));
});

test("dialogs animate in, close immediately for input, and respect reduced motion", async ({
  page,
}) => {
  const dialog = await openDraftReview(page);
  await expect(dialog).toBeVisible();
  // Opening is a short fade/scale that settles at full opacity and size.
  await settled(dialog);
  expect(
    await dialog.evaluate((d) => ({
      opacity: getComputedStyle(d).opacity,
      transform: getComputedStyle(d).transform,
    })),
  ).toEqual({
    opacity: "1",
    // Identity: either no transform or the unit matrix.
    transform: expect.stringMatching(/^(none|matrix\(1, 0, 0, 1, 0, 0\))$/),
  });
  const box = (await dialog.boundingBox())!;
  // Closing is synchronous: the dialog leaves the accessibility tree at once
  // and, while it fades, never intercepts clicks on the page underneath.
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  const hit = await page.evaluate(
    ([x, y]) => !!document.elementFromPoint(x, y)?.closest("dialog"),
    [box.x + box.width / 2, box.y + box.height / 2],
  );
  expect(hit).toBe(false);
  await expect(
    page.getByRole("button", { name: "Review draft", exact: true }),
  ).toBeEnabled();
  // Reduced motion: no dialog transition and no page entrance animation.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.getByRole("button", { name: "Review draft", exact: true }).click();
  const again = page.getByRole("dialog", { name: "Review your project draft" });
  await expect(again).toBeVisible();
  expect(await again.evaluate((d) => d.getAnimations().length)).toBe(0);
  expect(
    await page.evaluate(
      () =>
        getComputedStyle(document.querySelector(".page-enter")!).animationName,
    ),
  ).toBe("none");
});

test("phones and tablets get a fixed bottom navigation with comfortable targets", async ({
  page,
}) => {
  test.skip(
    (page.viewportSize()?.width ?? 0) >= 1024,
    "Desktop uses the sidebar.",
  );
  await installWallet(page);
  await installAuth(page);
  await signIn(page, "/dashboard");
  const nav = page.getByRole("navigation", { name: "Primary" });
  await expect(nav).toBeVisible();
  const box = (await nav.boundingBox())!;
  const vp = page.viewportSize()!;
  expect(box.y + box.height).toBeCloseTo(vp.height, 0);
  expect(box.width).toBeCloseTo(vp.width, 0);
  for (const name of [
    "Home",
    "Projects",
    "Create project",
    "Disputes",
    "Profile",
  ]) {
    const item = (await nav
      .getByRole("link", { name, exact: true })
      .boundingBox())!;
    expect(item.height, name).toBeGreaterThanOrEqual(44);
  }
  // The central action creates a project; browser back returns home.
  await nav.getByRole("link", { name: "Create project", exact: true }).click();
  await expect(page).toHaveURL(/\/projects\/new$/);
  await page.goBack();
  await expect(page).toHaveURL(/\/dashboard$/);
  // The sidebar is not forced onto narrow screens.
  await expect(
    page.getByRole("navigation", { name: "Workspace navigation" }),
  ).toBeHidden();
});

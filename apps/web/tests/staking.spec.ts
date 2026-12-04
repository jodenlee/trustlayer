import { test, expect, type Page } from "@playwright/test";
import type { Address } from "viem";
import {
  arbitrationRpc,
  jurorA,
  jurorB,
} from "../test-support/arbitration-rpc";
import { installWallet } from "./wallet-fixture";
import { installAuth, signIn, switchAccount } from "./auth-fixture";

/**
 * Juror staking: an exact, replaceable allowance (which moves nothing) is
 * shown and managed separately from depositing stake. All figures are the
 * fixture chain's actual ERC-20 allowance and balances.
 */
const unit = 1_000_000n;
type State = ReturnType<typeof arbitrationRpc>;

function allowanceOf(state: State, owner: Address) {
  return (
    state.allowances.get(
      state.allowanceKey(owner, state.manifest.contracts.JurorRegistry.address),
    ) ?? 0n
  );
}
function setAllowance(state: State, owner: Address, amount: bigint) {
  state.allowances.set(
    state.allowanceKey(owner, state.manifest.contracts.JurorRegistry.address),
    amount,
  );
}
async function open(page: Page, state: State, actor: Address = jurorA) {
  await installWallet(page, { forwardRpc: true, account: actor });
  await installAuth(page);
  await state.install(page);
  await signIn(page, "/juror");
  await expect(page.getByTestId("stake-allowance")).toBeVisible();
}
async function review(page: Page, title: string) {
  await page.getByRole("button", { name: title, exact: true }).click();
  const dialog = page.getByRole("dialog", { name: title, exact: true });
  await dialog
    .getByRole("button", { name: "Confirm in wallet", exact: true })
    .click();
  return dialog;
}
async function confirmed(page: Page, title: string) {
  const dialog = await review(page, title);
  await expect(dialog.getByTestId("tx-success")).toBeVisible();
  await dialog
    .getByRole("button", { name: "Close dialog", exact: true })
    .click();
}
const allowanceShown = (page: Page) => page.getByTestId("stake-allowance");
const deposit = (page: Page) =>
  page.getByRole("button", { name: "Deposit stake", exact: true });

test("zero allowance, exact approval, partial deposit and the remaining allowance", async ({
  page,
}) => {
  const state = arbitrationRpc();
  await open(page, state);
  // Initial zero allowance is visible; deposit stays visible but disabled.
  await expect(allowanceShown(page)).toContainText("0.00");
  await expect(page.getByTestId("stake-max")).toContainText("0.00");
  await expect(deposit(page)).toBeDisabled();
  await expect(page.getByTestId("deposit-blocked")).toContainText(
    "Approve an allowance first",
  );
  // Exact approval: the on-chain allowance equals the entered total.
  await page.getByLabel("New allowance total (mUSD)").fill("150.5");
  await confirmed(page, "Approve stake allowance");
  expect(allowanceOf(state, jurorA)).toBe(150_500_000n);
  await expect(allowanceShown(page)).toContainText("150.50");
  // Approval moved nothing.
  await expect(page.getByTestId("juror-deposited")).toContainText("100.00");
  await expect(page.getByTestId("stake-balance")).toContainText("1,000.00");
  // Allowance management stays available once sufficient.
  await expect(
    page.getByRole("button", { name: "Approve stake allowance", exact: true }),
  ).toBeDisabled();
  await expect(
    page.getByRole("button", { name: "Revoke allowance", exact: true }),
  ).toBeEnabled();
  // Partial deposit from the existing allowance.
  await page.getByLabel("Deposit amount (mUSD)").fill("40");
  await expect(
    page.getByRole("list", { name: "Deposit requirements" }),
  ).toContainText("Wallet balance covers this amount");
  await confirmed(page, "Deposit stake");
  await expect(allowanceShown(page)).toContainText("110.50");
  await expect(page.getByTestId("juror-deposited")).toContainText("140.00");
  await expect(page.getByTestId("juror-available")).toContainText("140.00");
  await expect(page.getByTestId("stake-balance")).toContainText("960.00");
  expect(allowanceOf(state, jurorA)).toBe(110_500_000n);
  expect(state.writes).toEqual(["approve", "depositStake"]);
});

test("an existing allowance survives a refresh, and replacing it needs a confirmed reset to zero", async ({
  page,
}) => {
  const state = arbitrationRpc();
  setAllowance(state, jurorA, 80n * unit);
  await open(page, state);
  await expect(allowanceShown(page)).toContainText("80.00");
  // A full page load keeps no client state: after signing in again the
  // allowance is the fresh on-chain value, and the field starts from it.
  await page.reload();
  // The session may be restored directly, or the sign-in page may need the
  // wallet reconnected first; either way the page reads the chain afresh.
  const connect = page.getByRole("button", {
    name: "Connect with MetaMask",
    exact: true,
  });
  const sign = page.getByRole("button", {
    name: "Sign in with Ethereum",
    exact: true,
  });
  await expect(allowanceShown(page).or(connect).or(sign)).toBeVisible();
  if (await connect.isVisible()) await connect.click();
  await expect(allowanceShown(page).or(sign)).toBeVisible();
  if (await sign.isVisible()) await sign.click();
  await expect(allowanceShown(page)).toContainText("80.00");
  await expect(page.getByLabel("New allowance total (mUSD)")).toHaveValue("80");
  // A different non-zero total: no direct replacement is offered.
  await page.getByLabel("New allowance total (mUSD)").fill("200");
  await expect(page.getByTestId("allowance-reset-note")).toContainText(
    "it’s set to 0 first",
  );
  await expect(
    page.getByRole("button", { name: "Approve stake allowance", exact: true }),
  ).toHaveCount(0);
  await confirmed(page, "Reset allowance to 0");
  expect(allowanceOf(state, jurorA)).toBe(0n);
  await expect(allowanceShown(page)).toContainText("0.00");
  // Only after the confirmed reset can the new exact amount be approved, and
  // only through a second explicit action.
  expect(state.writes).toEqual(["approve"]);
  await confirmed(page, "Approve stake allowance");
  expect(allowanceOf(state, jurorA)).toBe(200n * unit);
  await expect(allowanceShown(page)).toContainText("200.00");
  expect(state.writes).toEqual(["approve", "approve"]);
});

test("revoking sets the allowance to zero without touching stake", async ({
  page,
}) => {
  const state = arbitrationRpc();
  setAllowance(state, jurorA, 50n * unit);
  await open(page, state);
  await confirmed(page, "Revoke allowance");
  expect(allowanceOf(state, jurorA)).toBe(0n);
  await expect(allowanceShown(page)).toContainText("0.00");
  await expect(
    page.getByRole("button", { name: "Revoke allowance", exact: true }),
  ).toHaveCount(0);
  await expect(page.getByTestId("juror-deposited")).toContainText("100.00");
});

test("insufficient allowance or balance keeps the deposit visible but disabled, and Max uses the lower limit", async ({
  page,
}) => {
  const state = arbitrationRpc();
  setAllowance(state, jurorA, 50n * unit);
  await open(page, state);
  await page.getByLabel("Deposit amount (mUSD)").fill("60");
  await expect(deposit(page)).toBeVisible();
  await expect(deposit(page)).toBeDisabled();
  await expect(page.getByTestId("deposit-blocked")).toContainText(
    "more than your approved allowance",
  );
  await page.getByRole("button", { name: "Max", exact: true }).click();
  await expect(page.getByLabel("Deposit amount (mUSD)")).toHaveValue("50");
  await expect(deposit(page)).toBeEnabled();
  // Lower wallet balance than allowance: the balance is the limit.
  state.balances.set(jurorA.toLowerCase(), 30_250_000n);
  await page
    .getByRole("button", { name: "Refresh juror balances", exact: true })
    .click();
  await expect(page.getByTestId("stake-max")).toContainText("30.25");
  await expect(deposit(page)).toBeDisabled();
  await expect(page.getByTestId("deposit-blocked")).toContainText(
    "wallet balance is lower",
  );
  await page.getByRole("button", { name: "Max", exact: true }).click();
  await expect(page.getByLabel("Deposit amount (mUSD)")).toHaveValue("30.25");
  expect(state.writes).toEqual([]);
});

test("switching wallets shows the new account's own allowance", async ({
  page,
}) => {
  const state = arbitrationRpc();
  setAllowance(state, jurorA, 0n);
  setAllowance(state, jurorB, 70n * unit);
  await open(page, state, jurorA);
  await expect(allowanceShown(page)).toContainText("0.00");
  await switchAccount(page, jurorB);
  await expect(allowanceShown(page)).toContainText("70.00");
  await expect(page.getByTestId("stake-max")).toContainText("70.00");
});

test("a rejected signature or failed approval leaves the allowance unchanged", async ({
  page,
}) => {
  const state = arbitrationRpc();
  await open(page, state);
  state.reject();
  const rejected = await review(page, "Approve stake allowance");
  await expect(
    rejected.getByText(
      "Request rejected in your wallet. Nothing was confirmed.",
      { exact: true },
    ),
  ).toBeVisible();
  await rejected
    .getByRole("button", { name: "Close dialog", exact: true })
    .click();
  expect(state.writes).toEqual([]);
  state.revert();
  const failed = await review(page, "Approve stake allowance");
  await expect(
    failed.getByText("Transaction failed", { exact: true }),
  ).toBeVisible();
  expect(allowanceOf(state, jurorA)).toBe(0n);
  await failed
    .getByRole("button", { name: "Close dialog", exact: true })
    .click();
  await expect(allowanceShown(page)).toContainText("0.00");
});

test("an unregistered wallet sees Become a juror first; after registering it is replaced by the stake action", async ({
  page,
}) => {
  const state = arbitrationRpc({ jurorsReady: false });
  await installWallet(page, { forwardRpc: true, account: jurorA });
  await installAuth(page);
  await state.install(page);
  await signIn(page, "/juror");
  const register = page.getByRole("region", { name: "Become a juror" });
  const status = page.getByRole("region", { name: "Juror status" });
  await expect(register).toBeVisible();
  await expect(
    register.getByRole("heading", { name: "Become a juror" }),
  ).toBeVisible();
  await expect(register).toContainText("100.00");
  await expect(page.getByText("GET STARTED")).toHaveCount(0);
  // Registration comes before the staking overview.
  expect(
    await register.evaluate(
      (r, s) =>
        !!(r.compareDocumentPosition(s!) & Node.DOCUMENT_POSITION_FOLLOWING),
      await status.elementHandle(),
    ),
  ).toBe(true);
  // Full brand outline, no left accent.
  const border = await register.evaluate((r) => {
    const s = getComputedStyle(r);
    return [s.borderLeftWidth, s.borderTopWidth, s.borderLeftColor];
  });
  expect(border[0]).toBe(border[1]);
  expect(border[2]).toBe("rgb(31, 92, 77)");
  await confirmed(page, "Register as juror");
  // Registered but not yet eligible: no registration card; Add stake first.
  await expect(register).toHaveCount(0);
  await expect(page.getByText("Not eligible", { exact: true })).toBeVisible();
  const addStake = status.getByRole("link", { name: "Add stake" });
  await expect(addStake).toBeVisible();
  await addStake.click();
  await expect(page).toHaveURL(/#manage-stake$/);
  await expect(
    page.getByRole("region", { name: "Manage stake" }),
  ).toBeInViewport();
});

test("a registered, eligible juror sees no registration card or stake prompt", async ({
  page,
}) => {
  const state = arbitrationRpc();
  await open(page, state);
  await expect(page.getByText("Eligible", { exact: true })).toBeVisible();
  await expect(
    page.getByRole("region", { name: "Become a juror" }),
  ).toHaveCount(0);
  await expect(
    page
      .getByRole("region", { name: "Juror status" })
      .getByRole("link", { name: "Add stake" }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("region", { name: "Manage stake" }),
  ).toBeVisible();
});

test("eligibility still requires 100 mUSD of available stake", async ({
  page,
}) => {
  const state = arbitrationRpc();
  await open(page, state);
  await expect(page.getByText("Eligible", { exact: true })).toBeVisible();
  await page.getByLabel("Withdraw amount (mUSD)").fill("0.000001");
  await confirmed(page, "Withdraw unlocked stake");
  await expect(page.getByText("Not eligible", { exact: true })).toBeVisible();
  await page.getByLabel("New allowance total (mUSD)").fill("0.000001");
  await confirmed(page, "Approve stake allowance");
  await page.getByRole("button", { name: "Max", exact: true }).click();
  await expect(page.getByLabel("Deposit amount (mUSD)")).toHaveValue(
    "0.000001",
  );
  await confirmed(page, "Deposit stake");
  await expect(page.getByTestId("juror-available")).toContainText("100.00");
  await expect(page.getByText("Eligible", { exact: true })).toBeVisible();
  expect(allowanceOf(state, jurorA)).toBe(0n);
});

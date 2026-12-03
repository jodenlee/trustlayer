import { maxUint256 } from "viem";
import { parseMUSD } from "../format";

/**
 * Exact-amount ERC-20 allowance rules shared by the UI and the fresh-state
 * transaction checks. An approval REPLACES the current allowance; it is never
 * added to it. To avoid the ERC-20 allowance-change race (a spender using the
 * old allowance and then the new one), a non-zero allowance is changed to a
 * different non-zero amount only via a confirmed reset to zero first.
 * Unlimited (max uint256) approvals are never produced.
 */
export type AllowanceStep =
  /** The on-chain allowance already equals the requested total. */
  | { kind: "unchanged" }
  /** Current allowance is zero: approve the exact requested total. */
  | { kind: "approve"; amount: bigint }
  /** Current allowance is non-zero and differs: set it to zero first. */
  | { kind: "reset"; target: bigint }
  /** Requested total is zero: revoke the current allowance. */
  | { kind: "revoke" };

export function allowanceStep(current: bigint, target: bigint): AllowanceStep {
  if (target === current) return { kind: "unchanged" };
  if (target === 0n) return { kind: "revoke" };
  if (current === 0n) return { kind: "approve", amount: target };
  return { kind: "reset", target };
}

/** Why an exact allowance amount cannot be requested, or undefined if valid. */
export function invalidAllowance(amount: bigint | null): string | undefined {
  if (amount === null)
    return "Enter an amount with at most six decimal places.";
  if (amount < 0n) return "The allowance cannot be negative.";
  if (amount >= maxUint256)
    return "Unlimited approvals are not allowed. Enter an exact amount.";
  return undefined;
}

export interface DepositCheck {
  /** Largest amount depositable now: the lower of balance and allowance. */
  max: bigint;
  balanceOk: boolean;
  allowanceOk: boolean;
  /** User-facing reason the deposit is blocked, if it is. */
  reason?: string;
}

export function depositCheck(
  amount: bigint | null,
  balance: bigint,
  allowance: bigint,
): DepositCheck {
  const max = balance < allowance ? balance : allowance;
  if (amount === null || amount <= 0n)
    return {
      max,
      balanceOk: false,
      allowanceOk: false,
      reason: "Enter a positive amount with at most six decimal places.",
    };
  const balanceOk = amount <= balance;
  const allowanceOk = amount <= allowance;
  return {
    max,
    balanceOk,
    allowanceOk,
    reason: !balanceOk
      ? "Your wallet balance is lower than this amount."
      : !allowanceOk
        ? allowance === 0n
          ? "Approve an allowance first. It must be confirmed before you deposit."
          : "This is more than your approved allowance. Deposit less, or update the allowance first."
        : undefined,
  };
}

/** Parse an allowance total; unlike amounts, zero is valid (it revokes). */
export function parseAllowanceInput(value: string): bigint | null {
  const v = value.trim();
  if (/^0+(\.0{1,6})?$/.test(v)) return 0n;
  return parseMUSD(v);
}

/** Plain six-decimal input text for an exact bigint amount (no grouping). */
export function amountInput(amount: bigint): string {
  const whole = amount / 1_000_000n;
  const fraction = (amount % 1_000_000n)
    .toString()
    .padStart(6, "0")
    .replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : whole.toString();
}

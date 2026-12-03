import test from "node:test";
import assert from "node:assert/strict";
import { maxUint256 } from "viem";
import {
  allowanceStep,
  amountInput,
  depositCheck,
  invalidAllowance,
  parseAllowanceInput,
} from "../src/lib/blockchain/allowance";

const unit = 1_000_000n;

test("allowance steps: approve from zero, reset before replacing, revoke, unchanged", () => {
  assert.deepEqual(allowanceStep(0n, 100n * unit), {
    kind: "approve",
    amount: 100n * unit,
  });
  // Increasing or decreasing a non-zero allowance always resets first.
  assert.deepEqual(allowanceStep(100n * unit, 150n * unit), {
    kind: "reset",
    target: 150n * unit,
  });
  assert.deepEqual(allowanceStep(100n * unit, 40n * unit), {
    kind: "reset",
    target: 40n * unit,
  });
  assert.deepEqual(allowanceStep(100n * unit, 0n), { kind: "revoke" });
  assert.deepEqual(allowanceStep(100n * unit, 100n * unit), {
    kind: "unchanged",
  });
  assert.deepEqual(allowanceStep(0n, 0n), { kind: "unchanged" });
});

test("allowance input: exact six-decimal amounts, zero allowed, no unlimited", () => {
  assert.equal(parseAllowanceInput("0"), 0n);
  assert.equal(parseAllowanceInput("0.000000"), 0n);
  assert.equal(parseAllowanceInput("12.345678"), 12_345_678n);
  assert.equal(parseAllowanceInput("1.2345678"), null);
  assert.equal(parseAllowanceInput("-1"), null);
  assert.equal(invalidAllowance(0n), undefined);
  assert.equal(invalidAllowance(100n * unit), undefined);
  assert.match(invalidAllowance(maxUint256) ?? "", /Unlimited/);
  assert.match(invalidAllowance(null) ?? "", /six decimal/);
});

test("deposit limits: the lower of balance and allowance; clear reasons", () => {
  const ok = depositCheck(40n * unit, 1000n * unit, 100n * unit);
  assert.equal(ok.max, 100n * unit);
  assert.equal(ok.reason, undefined);
  const noAllowance = depositCheck(10n * unit, 1000n * unit, 0n);
  assert.equal(noAllowance.allowanceOk, false);
  assert.match(noAllowance.reason ?? "", /Approve an allowance first/);
  const overAllowance = depositCheck(150n * unit, 1000n * unit, 100n * unit);
  assert.match(overAllowance.reason ?? "", /more than your approved allowance/);
  const poor = depositCheck(60n * unit, 50n * unit, 500n * unit);
  assert.equal(poor.max, 50n * unit);
  assert.equal(poor.balanceOk, false);
  assert.match(poor.reason ?? "", /wallet balance is lower/);
  assert.ok(depositCheck(null, 1n, 1n).reason);
  assert.ok(depositCheck(0n, 1n, 1n).reason);
});

test("Max fills the exact bigint amount without rounding or grouping", () => {
  assert.equal(amountInput(100n * unit), "100");
  assert.equal(amountInput(1_234_567_890_123n), "1234567.890123");
  assert.equal(amountInput(10_500_000n), "10.5");
  assert.equal(amountInput(0n), "0");
});

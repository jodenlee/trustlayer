import test from "node:test";
import assert from "node:assert/strict";
import {
  FAILED,
  IN_FLIGHT,
  returnLabelFor,
  successTitle,
} from "../src/components/transaction-feedback";

test("success titles are action-specific with a safe fallback", () => {
  const cases: [string, string][] = [
    ["Submit milestone", "Milestone submitted"],
    ["Approve & pay milestone", "Payment successful"],
    ["Fund escrow", "Escrow funded"],
    ["Open dispute", "Dispute opened"],
    ["Record response", "Response recorded"],
    ["Vote: Split", "Vote submitted"],
    ["Deposit stake", "Stake deposited"],
    ["Claim 4 mUSD reward", "Reward claimed"],
    ["Approve 15 mUSD dispute fee", "Dispute fee approved"],
    ["Approve stake allowance", "Allowance approved"],
    ["Revoke allowance", "Allowance revoked"],
    ["Something new", "Something new confirmed"],
  ];
  for (const [action, title] of cases)
    assert.equal(successTitle(action), title, action);
});

test("the return action goes back to the page the action started from", () => {
  assert.equal(returnLabelFor("/projects/0"), "Back to project");
  assert.equal(returnLabelFor("/disputes/3"), "Back to dispute");
  assert.equal(returnLabelFor("/juror"), "Back to Jury");
  assert.equal(returnLabelFor("/dashboard"), "Done");
});

test("in-flight and failure phases never overlap, and success is neither", () => {
  for (const phase of IN_FLIGHT) assert.ok(!FAILED.includes(phase), phase);
  assert.ok(!IN_FLIGHT.includes("confirmed"));
  assert.ok(!FAILED.includes("confirmed"));
  // A delayed confirmation is a failure-to-confirm state, never a success.
  assert.ok(FAILED.includes("unconfirmed"));
});

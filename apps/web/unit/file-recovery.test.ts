import test from "node:test";
import assert from "node:assert/strict";
import type { Hex } from "viem";
import { fixtureManifest } from "../test-support/protocol";
import { findSubmissionTransaction } from "../src/lib/blockchain/file-recovery";
import { uint256Schema } from "../src/lib/server/validation";
import { fileStateLabel, type FileRecord } from "../src/lib/files";

const hashA = `0x${"1".repeat(64)}` as Hex;
const hashB = `0x${"2".repeat(64)}` as Hex;

test("project ID 0 and milestone index 0 are valid identifiers, not missing values", () => {
  assert.equal(uint256Schema.parse("0"), "0");
  assert.equal(uint256Schema.parse("1"), "1");
  for (const bad of ["", "00", "-1", "01", "0x0"])
    assert.equal(uint256Schema.safeParse(bad).success, false, bad);
});

function eventClient(
  events: { projectId: bigint; index: bigint; hash: Hex; tx: Hex }[],
) {
  const calls: { args: unknown; fromBlock: bigint; toBlock: bigint }[] = [];
  return {
    calls,
    client: {
      getBlock: async () => ({ number: 500n }),
      getContractEvents: async (q: {
        args: { projectId: bigint; index: bigint };
        fromBlock: bigint;
        toBlock: bigint;
      }) => {
        calls.push({
          args: q.args,
          fromBlock: q.fromBlock,
          toBlock: q.toBlock,
        });
        return events
          .filter(
            (e) => e.projectId === q.args.projectId && e.index === q.args.index,
          )
          .map((e) => ({
            args: { evidenceHash: e.hash },
            transactionHash: e.tx,
            blockNumber: 100n,
            blockHash: `0x${"c".repeat(64)}`,
            // Confirmed logs carry an index; the paginator drops pending ones.
            logIndex: Number(e.projectId),
          }));
      },
    } as never,
  };
}

test("submission lookup queries exactly project 0 / milestone 0 and matches the exact hash", async () => {
  const tx0 = `0x${"a".repeat(64)}` as Hex;
  const tx1 = `0x${"b".repeat(64)}` as Hex;
  const { client, calls } = eventClient([
    { projectId: 0n, index: 0n, hash: hashA, tx: tx0 },
    { projectId: 1n, index: 0n, hash: hashB, tx: tx1 },
  ]);
  const manifest = fixtureManifest();
  assert.equal(
    await findSubmissionTransaction(client, manifest, 0n, 0, hashA),
    tx0,
  );
  // Indexed topics are the bigint 0, never undefined (which would match all).
  assert.ok(calls.length > 0);
  for (const call of calls)
    assert.deepEqual(call.args, { projectId: 0n, index: 0n });
  // Project 1 resolves independently; a mismatched hash finds nothing.
  assert.equal(
    await findSubmissionTransaction(client, manifest, 1n, 0, hashB),
    tx1,
  );
  assert.equal(
    await findSubmissionTransaction(client, manifest, 0n, 0, hashB),
    undefined,
  );
});

test("file states are distinguished for the people who can see them", () => {
  const base: FileRecord = {
    id: "f",
    category: "deliverable",
    filename: "d.pdf",
    media_type: "application/pdf",
    byte_size: 1,
    content_hash: hashA,
    status: "ready",
    uploader: "0x1",
    project_id: "0",
    milestone_index: 0,
    dispute_id: null,
    transaction_hash: null,
    created_at: "2026-12-03T00:00:00.000Z",
    kind: "file",
    manifest_id: null,
  };
  assert.equal(fileStateLabel(base), "Uploaded · not submitted yet");
  assert.equal(
    fileStateLabel({ ...base, association: "pending" }),
    "Submitted on-chain · file link pending",
  );
  assert.equal(
    fileStateLabel({ ...base, status: "linked", transaction_hash: hashB }),
    "Submitted · Confirmed on-chain reference",
  );
  assert.equal(fileStateLabel({ ...base, status: "failed" }), "Upload failed");
  assert.equal(
    fileStateLabel({ ...base, category: "evidence" }),
    "Off-chain case attachment",
  );
});

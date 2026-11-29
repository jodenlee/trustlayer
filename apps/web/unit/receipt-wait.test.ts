import test from "node:test";
import assert from "node:assert/strict";
import { HttpRequestError, WaitForTransactionReceiptTimeoutError } from "viem";
import {
  isTransientRpcError,
  waitWithRecovery,
} from "../src/lib/blockchain/receipt-wait";

const transient = () =>
  new HttpRequestError({ url: "https://rpc.example", status: 503 });

function clock() {
  let t = 0;
  const slept: number[] = [];
  return {
    slept,
    now: () => t,
    sleep: async (ms: number) => {
      slept.push(ms);
      t += ms;
    },
    advance: (ms: number) => (t += ms),
  };
}

test("transient RPC errors are recognised through the cause chain", () => {
  assert.equal(isTransientRpcError(transient()), true);
  assert.equal(
    isTransientRpcError(new Error("wrapped", { cause: transient() })),
    true,
  );
  assert.equal(isTransientRpcError({ status: 429 }), true);
  assert.equal(
    isTransientRpcError(
      new WaitForTransactionReceiptTimeoutError({
        hash: `0x${"1".repeat(64)}`,
      }),
    ),
    false,
  );
  assert.equal(isTransientRpcError(new Error("execution reverted")), false);
});

test("a delayed confirmation survives temporary RPC failures within the original deadline", async () => {
  const c = clock();
  const remaining: number[] = [];
  let calls = 0;
  const receipt = await waitWithRecovery(
    async (ms) => {
      remaining.push(ms);
      calls++;
      c.advance(10_000); // time spent polling before the failure
      if (calls < 3) throw transient();
      return "receipt";
    },
    {
      totalMs: 300_000,
      maxRecoveries: 6,
      backoffMs: (n) => 2000 * 2 ** (n - 1),
      now: c.now,
      sleep: c.sleep,
    },
  );
  assert.equal(receipt, "receipt");
  assert.deepEqual(c.slept, [2000, 4000]);
  // Each resumed watch only gets the time left on the original deadline.
  assert.deepEqual(remaining, [300_000, 288_000, 274_000]);
});

test("receipt timeouts and non-transport errors are never retried", async () => {
  for (const error of [
    new WaitForTransactionReceiptTimeoutError({ hash: `0x${"2".repeat(64)}` }),
    new Error("The receipt does not match the tracked transaction."),
  ]) {
    let calls = 0;
    await assert.rejects(
      waitWithRecovery(
        async () => {
          calls++;
          throw error;
        },
        {
          totalMs: 300_000,
          maxRecoveries: 6,
          backoffMs: () => 1,
          sleep: async () => {},
        },
      ),
      (e) => e === error,
    );
    assert.equal(calls, 1);
  }
});

test("recovery is bounded by count and by the overall deadline", async () => {
  let calls = 0;
  await assert.rejects(
    waitWithRecovery(
      async () => {
        calls++;
        throw transient();
      },
      {
        totalMs: 300_000,
        maxRecoveries: 2,
        backoffMs: () => 1,
        sleep: async () => {},
      },
    ),
    HttpRequestError,
  );
  assert.equal(calls, 3);
  const c = clock();
  calls = 0;
  await assert.rejects(
    waitWithRecovery(
      async () => {
        calls++;
        c.advance(295_000);
        throw transient();
      },
      {
        totalMs: 300_000,
        maxRecoveries: 6,
        backoffMs: () => 10_000,
        now: c.now,
        sleep: c.sleep,
      },
    ),
    HttpRequestError,
  );
  assert.equal(calls, 1);
});

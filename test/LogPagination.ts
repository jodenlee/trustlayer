import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { HttpRequestError } from "viem";
import {
  LogQueryError,
  classifyLogError,
  paginateLogs,
  type LogRangeMemo,
} from "../packages/contracts/src/logs.js";
import {
  checkLogPagination,
  type LogClient,
} from "../scripts/lib/log-check.js";

type Log = {
  blockNumber: bigint;
  logIndex: number;
  blockHash: string;
  transactionHash: string;
  address: string;
};
/** Two logs per block, deterministic. */
const chain = (from: bigint, to: bigint): Log[] => {
  const out: Log[] = [];
  for (let b = from; b <= to; b++)
    for (let i = 0; i < 2; i++)
      out.push({
        blockNumber: b,
        logIndex: i,
        blockHash: `0xb${b}`,
        transactionHash: `0xt${b}${i}`,
        address: "0xa",
      });
  return out;
};
/** Alchemy free-tier rejection, as viem surfaces it (HTTP 400, JSON-RPC -32600). */
const alchemyError = (from: bigint, limit: bigint) =>
  new HttpRequestError({
    url: "https://eth-sepolia.g.alchemy.com/v2/SECRET",
    status: 400,
    details: JSON.stringify({
      code: -32600,
      message: `Under the Free tier plan, you can make eth_getLogs requests with up to a ${limit} block range. Based on your parameters, this block range should work: [0x${from.toString(16)}, 0x${(from + limit - 1n).toString(16)}]. Upgrade to PAYG for expanded block range.`,
    }),
  });
const noSleep = { sleep: async () => {} };

/** A provider that enforces an inclusive block-span limit. */
function limited(
  limit: bigint,
  style: "alchemy" | "generic" | "results" = "alchemy",
) {
  const calls: [bigint, bigint][] = [];
  const fetch = async (from: bigint, to: bigint) => {
    calls.push([from, to]);
    if (to - from + 1n > limit) {
      if (style === "alchemy") throw alchemyError(from, limit);
      if (style === "results")
        throw new Error("query returned more than 10000 results");
      throw new Error("block range is too large");
    }
    return chain(from, to);
  };
  return { fetch, calls };
}

describe("Provider-compatible eth_getLogs pagination", () => {
  it("classifies a real viem/Alchemy range rejection and reads the suggested span", () => {
    const c = classifyLogError(alchemyError(100n, 10n));
    assert.equal(c.kind, "range");
    assert.equal(c.kind === "range" && c.suggested, 10n);
  });
  it("adapts to a 10-block provider using its suggested range, without gaps or duplicates", async () => {
    const p = limited(10n);
    const r = await paginateLogs(p.fetch, 1000n, 1199n, {
      initialChunk: 200n,
      ...noSleep,
    });
    assert.equal(r.chunk, 10n);
    assert.equal(
      r.requests,
      21,
      "one rejected request, then 20 ten-block chunks",
    );
    assert.deepEqual(r.logs, chain(1000n, 1199n));
    for (const [from, to] of p.calls.slice(1)) assert.ok(to - from + 1n <= 10n);
    // Chunks are contiguous: each starts exactly one block after the previous end.
    const ok = p.calls.slice(1);
    for (let i = 1; i < ok.length; i++)
      assert.equal(ok[i][0], ok[i - 1][1] + 1n);
    assert.equal(ok[0][0], 1000n);
    assert.equal(ok.at(-1)![1], 1199n);
  });
  it("halves the chunk when a provider gives no suggestion", async () => {
    const p = limited(7n, "generic");
    const r = await paginateLogs(p.fetch, 0n, 99n, {
      initialChunk: 64n,
      ...noSleep,
    });
    assert.ok(r.chunk <= 7n);
    assert.deepEqual(r.logs, chain(0n, 99n));
  });
  it("shrinks on result-count limits too", async () => {
    const p = limited(25n, "results");
    const r = await paginateLogs(p.fetch, 0n, 99n, {
      initialChunk: 100n,
      ...noSleep,
    });
    assert.deepEqual(r.logs, chain(0n, 99n));
  });
  it("reuses a learned limit across calls (no repeated rejections)", async () => {
    const memo: LogRangeMemo = {};
    const p = limited(10n);
    await paginateLogs(p.fetch, 0n, 49n, {
      initialChunk: 200n,
      memo,
      ...noSleep,
    });
    const before = p.calls.length;
    const r = await paginateLogs(p.fetch, 50n, 99n, {
      initialChunk: 200n,
      memo,
      ...noSleep,
    });
    assert.equal(memo.ceiling, 10n);
    assert.equal(r.requests, 5);
    assert.equal(p.calls.length - before, 5);
  });
  it("grows the chunk only while no limit has been seen, up to maxChunk", async () => {
    const calls: [bigint, bigint][] = [];
    const r = await paginateLogs(
      async (from, to) => {
        calls.push([from, to]);
        return [];
      },
      0n,
      999n,
      { initialChunk: 10n, maxChunk: 80n, ...noSleep },
    );
    assert.ok(calls.every(([f, t]) => t - f + 1n <= 80n));
    assert.equal(r.chunk, 80n);
  });
  it("deduplicates overlapping provider responses and returns chain order", async () => {
    const r = await paginateLogs(
      async (from, to) => [...chain(from, to), ...chain(from, from)].reverse(),
      0n,
      29n,
      { initialChunk: 10n, ...noSleep },
    );
    assert.deepEqual(r.logs, chain(0n, 29n));
  });
  it("drops logs a provider returns outside the requested range", async () => {
    const r = await paginateLogs(
      async (from, to) => chain(from - 1n, to + 1n),
      10n,
      19n,
      noSleep,
    );
    assert.deepEqual(r.logs, chain(10n, 19n));
  });
  it("retries rate limits with bounded exponential backoff, then succeeds", async () => {
    const waits: number[] = [];
    let failures = 2;
    const r = await paginateLogs(
      async (from, to) => {
        if (failures-- > 0)
          throw new HttpRequestError({
            url: "https://rpc",
            status: 429,
            details: "Too Many Requests",
          });
        return chain(from, to);
      },
      0n,
      9n,
      { sleep: async (ms) => void waits.push(ms), baseDelayMs: 100 },
    );
    assert.deepEqual(waits, [100, 200]);
    assert.equal(r.logs.length, 20);
  });
  it("reports a persistent rate limit as an error, never as empty history", async () => {
    await assert.rejects(
      paginateLogs(
        async () => {
          throw new HttpRequestError({
            url: "https://rpc",
            status: 429,
            details: "compute units per second exceeded",
          });
        },
        0n,
        9n,
        { maxRetries: 2, ...noSleep },
      ),
      (e) =>
        e instanceof LogQueryError &&
        e.kind === "rate-limited" &&
        /rate-limiting/.test(e.message),
    );
  });
  it("reports an unreachable RPC after bounded retries", async () => {
    let calls = 0;
    await assert.rejects(
      paginateLogs(
        async () => {
          calls++;
          throw new Error("fetch failed");
        },
        0n,
        9n,
        { maxRetries: 3, ...noSleep },
      ),
      (e) => e instanceof LogQueryError && e.kind === "unavailable",
    );
    assert.equal(calls, 4);
  });
  it("does not retry permanent rejections", async () => {
    let calls = 0;
    await assert.rejects(
      paginateLogs(
        async () => {
          calls++;
          throw new HttpRequestError({
            url: "https://rpc",
            status: 400,
            details: "Please specify an address in your request",
          });
        },
        0n,
        9n,
        noSleep,
      ),
      (e) =>
        e instanceof LogQueryError &&
        e.kind === "rejected" &&
        /specify an address/.test(e.message),
    );
    assert.equal(calls, 1);
  });
  it("fails clearly when even a single block is refused", async () => {
    await assert.rejects(
      paginateLogs(
        async () => {
          throw new Error("block range is too large");
        },
        0n,
        9n,
        { initialChunk: 1n, ...noSleep },
      ),
      (e) => e instanceof LogQueryError && e.kind === "range",
    );
  });
  it("enforces a request budget", async () => {
    await assert.rejects(
      paginateLogs(async () => [], 0n, 999n, {
        initialChunk: 1n,
        maxChunk: 1n,
        maxRequests: 50,
        ...noSleep,
      }),
      /more than 50 RPC requests/,
    );
  });
  it("sends nothing for an empty range and never redacts to an RPC URL", async () => {
    let calls = 0;
    const r = await paginateLogs(
      async () => {
        calls++;
        return [];
      },
      10n,
      9n,
      noSleep,
    );
    assert.equal(calls, 0);
    assert.equal(r.logs.length, 0);
    await assert.rejects(
      paginateLogs(
        async () => {
          throw new Error(
            "bad thing at https://eth-sepolia.g.alchemy.com/v2/SECRETKEY",
          );
        },
        0n,
        0n,
        noSleep,
      ),
      (e) =>
        e instanceof LogQueryError &&
        !/SECRETKEY/.test(e.message) &&
        !/SECRETKEY/.test(e.detail ?? ""),
    );
  });
});

describe("Preflight event-history check", () => {
  const client = (
    fetch: (from: bigint, to: bigint) => Promise<Log[]>,
  ): LogClient => ({
    getLogs: ({ fromBlock, toBlock }) => fetch(fromBlock, toBlock),
  });
  it("passes a 10-block provider through pagination and reports its limit", async () => {
    const findings = await checkLogPagination(
      client(limited(10n).fetch),
      "test RPC",
      5000n,
      120n,
      noSleep,
    );
    assert.deepEqual(
      findings.map((f) => f.level),
      ["PASS", "PASS", "PASS"],
    );
    assert.match(
      findings[0].message,
      /21 paginated request\(s\).*range limit: 10 blocks/,
    );
    assert.match(
      findings[2].message,
      /20 request\(s\) per 200-block activity page.*about 48 request/,
    );
  });
  it("fails a provider whose chunked and single-block results differ", async () => {
    const findings = await checkLogPagination(
      client(async (from, to) =>
        to - from > 0n ? chain(from, to).slice(1) : chain(from, to),
      ),
      "flaky RPC",
      5000n,
      undefined,
      noSleep,
    );
    assert.ok(
      findings.some(
        (f) => f.level === "FAIL" && /chunk boundaries/.test(f.area),
      ),
    );
  });
  it("fails, with an understandable message, when the provider is unavailable", async () => {
    const findings = await checkLogPagination(
      client(async () => {
        throw new Error("fetch failed");
      }),
      "down RPC",
      5000n,
      undefined,
      noSleep,
    );
    assert.equal(findings[0].level, "FAIL");
    assert.match(findings[0].message, /could not be reached/);
  });
  it("warns when a provider's limit makes history pages very expensive", async () => {
    const findings = await checkLogPagination(
      client(limited(2n).fetch),
      "tiny RPC",
      5000n,
      undefined,
      noSleep,
    );
    assert.equal(findings.at(-1)!.level, "WARN");
  });
});

import {
  LogQueryError,
  paginateLogs,
  type LogLike,
  type LogRangeMemo,
  type PaginateOptions,
} from "../../packages/contracts/src/logs.js";
import type { Finding } from "./preflight.js";

/** Minimal client surface: any viem public client satisfies it. */
export interface LogClient {
  getLogs(args: {
    address: `0x${string}`[];
    fromBlock: bigint;
    toBlock: bigint;
  }): Promise<(LogLike & { address: string })[]>;
}
/** Busy Sepolia contract (WETH) used before TrustLayer is deployed, so the check sees real events. */
export const SEPOLIA_SAMPLE_ADDRESSES: `0x${string}`[] = [
  "0xfFf9976782d46CC05630D1f6eBAb18b2324d6B14",
];
export const HISTORY_WINDOW = 200n;
const BOUNDARY_WINDOW = 25n;
const key = (l: LogLike & { address: string }) =>
  `${l.blockNumber}:${l.logIndex}:${l.address.toLowerCase()}`;

/**
 * Prove that event history can actually be retrieved through this RPC the way
 * TrustLayer reads it: a full 200-block history window via pagination, and a
 * chunk-boundary consistency check (detected chunk size vs single blocks).
 * Read-only. Never requires a single large eth_getLogs request.
 */
export async function checkLogPagination(
  client: LogClient,
  label: string,
  head: bigint,
  exportSpan: bigint | undefined,
  options: Pick<
    PaginateOptions,
    "sleep" | "minIntervalMs" | "baseDelayMs"
  > = {},
  /** Contracts to query, as the app does (some RPCs reject address-less queries). */
  addresses: `0x${string}`[] = SEPOLIA_SAMPLE_ADDRESSES,
): Promise<Finding[]> {
  const area = `Event history via ${label}`;
  const memo: LogRangeMemo = {};
  const read = (from: bigint, to: bigint) =>
    client.getLogs({ address: addresses, fromBlock: from, toBlock: to });
  const from = head >= HISTORY_WINDOW ? head - HISTORY_WINDOW + 1n : 0n;
  try {
    const page = await paginateLogs(read, from, head, {
      initialChunk: HISTORY_WINDOW,
      memo,
      maxRequests: 400,
      ...options,
    });
    const limit = memo.ceiling;
    const findings: Finding[] = [
      {
        level: "PASS",
        area,
        message: `Retrieved a ${head - from + 1n}-block history window in ${page.requests} paginated request(s) (${page.logs.length} logs). Provider range limit: ${limit === undefined ? `none detected (≥ ${HISTORY_WINDOW} blocks)` : `${limit} blocks`}.`,
      },
    ];
    // Boundary consistency: chunked vs one-block-at-a-time over a small window.
    const bFrom = head >= BOUNDARY_WINDOW ? head - BOUNDARY_WINDOW + 1n : 0n;
    const chunked = await paginateLogs(read, bFrom, head, {
      initialChunk: limit ?? 10n,
      memo: {},
      ...options,
    });
    const single = await paginateLogs(read, bFrom, head, {
      initialChunk: 1n,
      maxChunk: 1n,
      memo: {},
      ...options,
    });
    const a = chunked.logs.map(key).join(",");
    const b = single.logs.map(key).join(",");
    findings.push(
      a === b
        ? {
            level: "PASS",
            area: `${area}: chunk boundaries`,
            message: `${chunked.logs.length} logs over ${bFrom}–${head} match exactly between ${chunked.requests} chunked and ${single.requests} single-block requests (no gaps, duplicates or reordering).`,
          }
        : {
            level: "FAIL",
            area: `${area}: chunk boundaries`,
            message:
              "Chunked and single-block results differ; the provider returns inconsistent logs.",
          },
    );
    const perPage =
      limit === undefined ? 1n : (HISTORY_WINDOW + limit - 1n) / limit;
    findings.push({
      level: perPage > 50n ? "WARN" : "PASS",
      area: `${area}: request budget`,
      message: `${perPage} request(s) per 200-block activity page${exportSpan !== undefined ? `; export of the ${exportSpan}-block deployment range needs about ${limit === undefined ? 4n : 4n * ((exportSpan + limit - 1n) / limit)} request(s)` : ""}.${perPage > 50n ? " Consider an RPC with larger eth_getLogs ranges." : ""}`,
    });
    return findings;
  } catch (error) {
    const message =
      error instanceof LogQueryError
        ? error.message
        : "Event queries failed for an unexpected reason.";
    return [{ level: "FAIL", area, message }];
  }
}

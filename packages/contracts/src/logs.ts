/**
 * Provider-compatible eth_getLogs pagination.
 *
 * Public RPC providers cap log queries (Alchemy's free tier: 10 blocks,
 * others by block span or result count) and rate-limit bursts. This splits an
 * inclusive block range into sequential chunks, shrinks the chunk when the
 * provider rejects a range (using the provider's suggested range when it
 * gives one), remembers the learned ceiling, retries transient failures with
 * bounded exponential backoff, and returns de-duplicated logs in chain order.
 * Failures are thrown as LogQueryError with a user-readable message; an RPC
 * problem is never reported as "no events".
 */
export type LogQueryErrorKind =
  "range" | "rate-limited" | "unavailable" | "rejected";
export class LogQueryError extends Error {
  constructor(
    readonly kind: LogQueryErrorKind,
    message: string,
    readonly detail?: string,
  ) {
    super(message);
    this.name = "LogQueryError";
  }
}
/** Shared, mutable knowledge about one RPC endpoint's limits. */
export interface LogRangeMemo {
  /** Largest inclusive block span the provider has been seen to accept. */
  ceiling?: bigint;
}
export interface PaginateOptions {
  /** First chunk size (inclusive block span). Default 2000. */
  initialChunk?: bigint;
  /** Never request more than this span. Default 10,000. */
  maxChunk?: bigint;
  /** Retries per chunk for rate limits / transient failures. Default 4. */
  maxRetries?: number;
  /** Backoff base and cap in milliseconds. Defaults 500 / 8000. */
  baseDelayMs?: number;
  maxDelayMs?: number;
  /** Minimum spacing between requests (sequential pacing). Default 0. */
  minIntervalMs?: number;
  /** Hard request budget for one call, preventing runaway scans. Default 2000. */
  maxRequests?: number;
  /** Learned limits shared across calls to the same endpoint. */
  memo?: LogRangeMemo;
  sleep?: (ms: number) => Promise<void>;
}
export interface LogLike {
  blockNumber: bigint | null;
  logIndex: number | null;
  blockHash?: string | null;
  transactionHash?: string | null;
}
export interface PaginatedLogs<T> {
  logs: T[];
  requests: number;
  /** Final chunk span used (the provider's effective limit if it imposed one). */
  chunk: bigint;
}

type Classified =
  | { kind: "range"; suggested?: bigint; text: string; detail?: string }
  | { kind: "rate-limited" | "unavailable"; text: string; detail?: string }
  | { kind: "rejected"; text: string; detail?: string };

/** Collect message/details/status/code from an error and its causes (viem nests them). */
function describe(error: unknown) {
  const parts: string[] = [];
  let detail: string | undefined;
  let status: number | undefined;
  let code: number | undefined;
  const seen = new Set<unknown>();
  let current = error;
  while (
    current &&
    typeof current === "object" &&
    !seen.has(current) &&
    seen.size < 8
  ) {
    seen.add(current);
    const e = current as {
      message?: unknown;
      shortMessage?: unknown;
      details?: unknown;
      status?: unknown;
      code?: unknown;
      body?: unknown;
      cause?: unknown;
    };
    for (const value of [e.shortMessage, e.message, e.details])
      if (typeof value === "string") parts.push(value);
    // viem puts the provider's own error text in `details`.
    if (typeof e.details === "string" && !detail) detail = e.details;
    if (e.body !== undefined)
      parts.push(typeof e.body === "string" ? e.body : JSON.stringify(e.body));
    if (typeof e.status === "number") status ??= e.status;
    if (typeof e.code === "number") code ??= e.code;
    current = e.cause;
  }
  if (typeof error === "string") parts.push(error);
  return {
    text: parts.join(" | "),
    status,
    code,
    detail: detail ?? parts[0] ?? "",
  };
}
/** Exported for tests: decide how a failed log request should be handled. */
export function classifyLogError(error: unknown): Classified {
  const { text, status, code, detail } = describe(error);
  if (
    status === 429 ||
    /rate.?limit|too many requests|compute units|capacity|throughput|exceeded the quota|daily request count/i.test(
      text,
    )
  )
    return { kind: "rate-limited", text, detail };
  const suggestion = /\[\s*0x([0-9a-f]+)\s*,\s*0x([0-9a-f]+)\s*\]/i.exec(text);
  if (
    /block range|range (is )?too (large|wide|big)|exceeds? (the )?(max(imum)?|allowed)? ?(block )?range|more than \d+ (results|logs)|too many (results|logs)|response size|log response|query returned more than|limit the query|block span/i.test(
      text,
    )
  )
    return {
      kind: "range",
      text,
      detail,
      suggested: suggestion
        ? BigInt(`0x${suggestion[2]}`) - BigInt(`0x${suggestion[1]}`) + 1n
        : undefined,
    };
  if (
    (status !== undefined && status >= 500) ||
    /timed? ?out|timeout|fetch failed|network|econnreset|econnrefused|enotfound|socket|service unavailable|bad gateway|gateway time|temporarily/i.test(
      text,
    ) ||
    code === -32603
  )
    return { kind: "unavailable", text, detail };
  return { kind: "rejected", text, detail };
}
const short = (text: string) =>
  text
    .replace(/https?:\/\/[^\s"'|]+/g, "<rpc>")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 200);
const minBig = (a: bigint, b: bigint) => (a < b ? a : b);

export async function paginateLogs<T extends LogLike>(
  fetchRange: (fromBlock: bigint, toBlock: bigint) => Promise<T[]>,
  fromBlock: bigint,
  toBlock: bigint,
  options: PaginateOptions = {},
): Promise<PaginatedLogs<T>> {
  const maxChunk = options.maxChunk ?? 10_000n;
  const maxRetries = options.maxRetries ?? 4;
  const base = options.baseDelayMs ?? 500;
  const cap = options.maxDelayMs ?? 8000;
  const budget = options.maxRequests ?? 2000;
  const sleep =
    options.sleep ??
    ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const memo = options.memo ?? {};
  let chunk = minBig(options.initialChunk ?? 2000n, maxChunk);
  if (memo.ceiling !== undefined) chunk = minBig(chunk, memo.ceiling);
  if (chunk < 1n) chunk = 1n;
  const collected: T[] = [];
  let requests = 0;
  let lastRequest = 0;
  let successes = 0;
  let start = fromBlock;
  while (start <= toBlock) {
    let end = minBig(start + chunk - 1n, toBlock);
    let retries = 0;
    for (;;) {
      if (++requests > budget)
        throw new LogQueryError(
          "unavailable",
          `Event history needs more than ${budget} RPC requests for this range; narrow the range or use an RPC with larger log limits.`,
        );
      if (options.minIntervalMs) {
        const wait = lastRequest + options.minIntervalMs - Date.now();
        if (wait > 0) await sleep(wait);
        lastRequest = Date.now();
      }
      try {
        const logs = await fetchRange(start, end);
        collected.push(...logs);
        break;
      } catch (error) {
        const c = classifyLogError(error);
        if (c.kind === "range") {
          const span = end - start + 1n;
          if (span <= 1n)
            throw new LogQueryError(
              "range",
              "The RPC provider rejects even single-block event queries. Use an RPC endpoint that supports eth_getLogs.",
              short(c.text),
            );
          let next =
            c.suggested !== undefined && c.suggested >= 1n
              ? minBig(c.suggested, span - 1n)
              : span / 2n;
          if (next < 1n) next = 1n;
          memo.ceiling =
            memo.ceiling === undefined ? next : minBig(memo.ceiling, next);
          chunk = next;
          end = minBig(start + chunk - 1n, toBlock);
          continue;
        }
        if (c.kind === "rate-limited" || c.kind === "unavailable") {
          if (++retries > maxRetries)
            throw new LogQueryError(
              c.kind,
              c.kind === "rate-limited"
                ? "The blockchain RPC provider is rate-limiting event requests. Wait a minute and try again."
                : "The blockchain RPC provider could not be reached for event history. Check the connection and try again.",
              short(c.text),
            );
          await sleep(Math.min(cap, base * 2 ** (retries - 1)));
          continue;
        }
        throw new LogQueryError(
          "rejected",
          `The RPC provider rejected an event-history request: ${short(c.detail || c.text) || "unknown error"}`,
          short(c.text),
        );
      }
    }
    start = end + 1n;
    // Grow only while the provider has never refused a range.
    if (memo.ceiling === undefined && ++successes >= 3 && chunk < maxChunk) {
      chunk = minBig(chunk * 2n, maxChunk);
      successes = 0;
    }
  }
  const unique = new Map<string, T>();
  for (const log of collected) {
    if (log.blockNumber == null || log.logIndex == null) continue;
    if (log.blockNumber < fromBlock || log.blockNumber > toBlock) continue;
    unique.set(`${log.blockHash ?? log.blockNumber}:${log.logIndex}`, log);
  }
  const logs = [...unique.values()].sort((a, b) =>
    a.blockNumber! === b.blockNumber!
      ? a.logIndex! - b.logIndex!
      : a.blockNumber! < b.blockNumber!
        ? -1
        : 1,
  );
  return { logs, requests, chunk };
}

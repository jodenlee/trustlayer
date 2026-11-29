/**
 * Waiting for a public-network receipt can take minutes (two confirmations).
 * viem abandons the whole wait on the first polling error its transport
 * retries could not absorb, so a brief provider outage or rate limit would
 * turn a healthy transaction into "confirmation could not be established".
 *
 * This resumes watching the SAME hash after transient transport failures,
 * within the original overall deadline and a bounded number of recoveries.
 * It never resubmits anything. Receipt timeouts and any non-transport error
 * (revert decoding, replacement handling, invalid responses) stay final.
 */
const TRANSIENT = new Set([
  "HttpRequestError",
  "TimeoutError",
  "LimitExceededRpcError",
  "ResourceUnavailableRpcError",
  "InternalRpcError",
]);

export function isTransientRpcError(error: unknown) {
  for (let e = error, depth = 0; e && depth < 8; depth++) {
    const name = (e as { name?: unknown }).name;
    if (typeof name === "string" && TRANSIENT.has(name)) return true;
    const status = (e as { status?: unknown }).status;
    if (status === 429 || (typeof status === "number" && status >= 500))
      return true;
    e = (e as { cause?: unknown }).cause;
  }
  return false;
}

export interface ResilientWaitOptions {
  totalMs: number;
  maxRecoveries: number;
  backoffMs: (recovery: number) => number;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  /** Called before each recovery, e.g. for diagnostics. */
  onRecover?: (error: unknown, recovery: number) => void;
}

export async function waitWithRecovery<T>(
  attempt: (remainingMs: number) => Promise<T>,
  options: ResilientWaitOptions,
): Promise<T> {
  const now = options.now ?? Date.now;
  const sleep =
    options.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  const deadline = now() + options.totalMs;
  for (let recovery = 0; ; recovery++) {
    try {
      return await attempt(Math.max(1, deadline - now()));
    } catch (error) {
      const delay = options.backoffMs(recovery + 1);
      if (
        recovery >= options.maxRecoveries ||
        !isTransientRpcError(error) ||
        now() + delay >= deadline
      )
        throw error;
      options.onRecover?.(error, recovery + 1);
      await sleep(delay);
    }
  }
}

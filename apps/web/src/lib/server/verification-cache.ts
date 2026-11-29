/**
 * Reuse a successful deployment verification for a short time on public
 * networks. A public deployment's identity cannot change (immutable runtime
 * code, finalized anchor block), so re-verifying it on every API request only
 * multiplies RPC usage under concurrent visitors. Failures are never cached,
 * and per-request authorization reads (participants, jurors) stay fresh.
 * Local chains can be reset at any time and must not use this cache.
 */
export function memoizeVerification<T>(
  load: () => Promise<T>,
  ttlMs: number,
  now: () => number = Date.now,
) {
  let cached: { at: number; value: Promise<T> } | undefined;
  return () => {
    const t = now();
    if (!cached || t - cached.at >= ttlMs) {
      const value = load();
      const entry = { at: t, value };
      cached = entry;
      value.catch(() => {
        if (cached === entry) cached = undefined;
      });
    }
    return cached.value;
  };
}
export const PUBLIC_VERIFICATION_TTL_MS = 5 * 60_000;

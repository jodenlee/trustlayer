/**
 * Read-only diagnosis of a deployed app's AUTH_ORIGIN. A PATCH to
 * /api/profile WITHOUT a session cookie is evaluated by the exact-origin
 * check first and then stops at "unauthenticated": it creates no nonce,
 * consumes no rate-limit budget, needs no signature and writes nothing.
 */
export type OriginVerdict =
  | "accepted" // origin check passed (401 unauthenticated)
  | "rejected" // 403 origin_rejected: the deployment's AUTH_ORIGIN differs
  | "setup" // 503: AUTH_ORIGIN missing/invalid or backend unavailable
  | "unexpected";

export function classifyOriginProbe(status: number, code?: string): OriginVerdict {
  if (status === 401 && code === "unauthenticated") return "accepted";
  if (status === 403 && code === "origin_rejected") return "rejected";
  if (status === 503) return "setup";
  return "unexpected";
}

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export async function probeOrigin(fetchImpl: FetchLike, base: string, origin: string) {
  const r = await fetchImpl(new URL("/api/profile", base).href, {
    method: "PATCH",
    headers: { origin, "content-type": "application/json" },
    body: "{}",
    redirect: "manual",
  });
  let code: string | undefined;
  try {
    code = ((await r.json()) as { error?: { code?: string } }).error?.code;
  } catch {
    code = undefined;
  }
  return { status: r.status, code, verdict: classifyOriginProbe(r.status, code) };
}

export interface OriginReport {
  ok: boolean;
  lines: string[];
}

/** Check that `origin` is accepted and every `rejected` origin is refused. */
export async function checkDeployedOrigin(
  fetchImpl: FetchLike,
  origin: string,
  options: { previous?: string } = {},
): Promise<OriginReport> {
  const lines: string[] = [];
  let ok = true;
  const own = await probeOrigin(fetchImpl, origin, origin);
  if (own.verdict === "accepted") lines.push(`PASS ${origin} accepts its own origin (AUTH_ORIGIN matches).`);
  else {
    ok = false;
    lines.push(
      own.verdict === "rejected"
        ? `FAIL ${origin} rejects its own origin: the running deployment has a different AUTH_ORIGIN. Set AUTH_ORIGIN=${origin} for Production and create a NEW production deployment.`
        : own.verdict === "setup"
          ? `FAIL ${origin} returned 503: AUTH_ORIGIN is missing/invalid or the backend is unavailable.`
          : `FAIL ${origin} returned an unexpected ${own.status} ${own.code ?? ""}.`,
    );
  }
  const others = ["https://origin-check.invalid", ...(options.previous ? [options.previous] : [])];
  for (const other of others) {
    const r = await probeOrigin(fetchImpl, origin, other);
    if (r.verdict === "rejected") lines.push(`PASS ${other} is rejected.`);
    else {
      ok = false;
      lines.push(
        r.verdict === "accepted"
          ? `FAIL ${other} is ACCEPTED: the deployment still uses AUTH_ORIGIN=${other}.`
          : `FAIL ${other} returned ${r.status} ${r.code ?? ""}.`,
      );
    }
  }
  if (options.previous) {
    const r = await fetchImpl(new URL("/", options.previous).href, { redirect: "manual" });
    const location = r.headers.get("location") ?? "";
    lines.push(
      r.status >= 300 && r.status < 400 && location.startsWith(origin)
        ? `INFO ${options.previous} redirects (${r.status}) to ${location}.`
        : `INFO ${options.previous} does not redirect to ${origin} (HTTP ${r.status}).`,
    );
  }
  return { ok, lines };
}

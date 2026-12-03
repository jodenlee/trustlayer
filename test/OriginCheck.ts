import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { checkDeployedOrigin, classifyOriginProbe, type FetchLike } from "../scripts/lib/origin-check.js";

const NEW = "https://trustlayer-escrow.vercel.app";
const OLD = "https://trustlayer-sepolia.vercel.app";

/** Simulates a deployment whose exact-origin check compares against `configured`. */
function deployment(configured: string, calls: { origin?: string; method?: string; cookie?: string | null }[] = []): FetchLike {
  return async (url, init) => {
    const headers = new Headers(init?.headers);
    calls.push({ origin: headers.get("origin") ?? undefined, method: init?.method, cookie: headers.get("cookie") });
    if (url.startsWith(OLD) && (init?.method ?? "GET") === "GET")
      return new Response(null, { status: 301, headers: { location: `${NEW}/` } });
    const ok = headers.get("origin") === configured;
    return Response.json(
      { error: { code: ok ? "unauthenticated" : "origin_rejected" } },
      { status: ok ? 401 : 403 },
    );
  };
}

describe("deployed AUTH_ORIGIN check", () => {
  it("classifies probe responses", () => {
    assert.equal(classifyOriginProbe(401, "unauthenticated"), "accepted");
    assert.equal(classifyOriginProbe(403, "origin_rejected"), "rejected");
    assert.equal(classifyOriginProbe(503, "backend_setup"), "setup");
    assert.equal(classifyOriginProbe(200), "unexpected");
  });

  it("passes when the deployment accepts only the new production origin", async () => {
    const calls: { origin?: string; method?: string; cookie?: string | null }[] = [];
    const report = await checkDeployedOrigin(deployment(NEW, calls), NEW, { previous: OLD });
    assert.equal(report.ok, true, report.lines.join("\n"));
    assert.ok(report.lines.some((l) => l.includes(`${OLD} redirects (301)`)));
    // Read-only: no cookies are ever sent, so no session or write can occur.
    assert.ok(calls.every((c) => !c.cookie));
  });

  it("diagnoses a stale deployment that still uses the previous domain", async () => {
    const report = await checkDeployedOrigin(deployment(OLD), NEW, { previous: OLD });
    assert.equal(report.ok, false);
    assert.match(report.lines.join("\n"), /rejects its own origin: the running deployment has a different AUTH_ORIGIN/);
    assert.match(report.lines.join("\n"), /trustlayer-sepolia\.vercel\.app is ACCEPTED/);
  });

  it("fails if an unrelated origin were ever accepted", async () => {
    const report = await checkDeployedOrigin(deployment("https://origin-check.invalid"), NEW);
    assert.equal(report.ok, false);
  });
});

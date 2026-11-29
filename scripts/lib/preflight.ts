/**
 * Pure readiness rules for a public-network (Sepolia) deployment. The CLI in
 * scripts/sepolia-preflight.ts gathers facts read-only and feeds them here.
 */
export type Level = "PASS" | "WARN" | "FAIL" | "INFO";
export interface Finding {
  level: Level;
  area: string;
  message: string;
}
const finding = (level: Level, area: string, message: string): Finding => ({
  level,
  area,
  message,
});

/** Provider API keys often live in the path or query; flag anything key-like. */
export function looksKeyed(url: URL) {
  return (
    !!url.username ||
    !!url.password ||
    /(?:api[-_]?key|apikey|token|key)=/i.test(url.search) ||
    url.pathname.split("/").some((part) => /^[A-Za-z0-9_-]{24,}$/.test(part))
  );
}
/** The browser RPC is shipped to every visitor: HTTPS and credential-free. */
export function checkBrowserRpc(value: string | undefined): Finding[] {
  const area = "Browser RPC (NEXT_PUBLIC_TRUSTLAYER_RPC_URL)";
  if (!value)
    return [
      finding(
        "FAIL",
        area,
        "Not set; the Sepolia build needs a public HTTPS RPC.",
      ),
    ];
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return [finding("FAIL", area, "Not a valid URL.")];
  }
  if (url.protocol !== "https:")
    return [finding("FAIL", area, "Must use HTTPS.")];
  if (url.username || url.password)
    return [
      finding(
        "FAIL",
        area,
        "Contains credentials; it is visible to every visitor.",
      ),
    ];
  if (looksKeyed(url))
    return [
      finding(
        "WARN",
        area,
        "Looks like it embeds an API key. Use a key-free public endpoint or a key restricted to your site's origin.",
      ),
    ];
  return [finding("PASS", area, "HTTPS and credential-free.")];
}
export function checkServerRpc(value: string | undefined): Finding[] {
  const area = "Server RPC (TRUSTLAYER_SERVER_RPC_URL)";
  if (!value)
    return [
      finding("INFO", area, "Not set; the server will use the browser RPC."),
    ];
  try {
    if (new URL(value).protocol !== "https:")
      return [finding("FAIL", area, "Must use HTTPS.")];
  } catch {
    return [finding("FAIL", area, "Not a valid URL.")];
  }
  return [
    finding(
      "PASS",
      area,
      "HTTPS (kept server-side; never exposed to browsers).",
    ),
  ];
}
/** SIWE binds to the exact origin; production cookies require HTTPS (__Host- + Secure). */
export function checkOrigin(value: string | undefined): Finding[] {
  const area = "AUTH_ORIGIN";
  if (!value)
    return [
      finding(
        "FAIL",
        area,
        "Not set; SIWE needs the exact public HTTPS origin.",
      ),
    ];
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return [finding("FAIL", area, "Not a valid URL.")];
  }
  if (url.origin !== value)
    return [
      finding(
        "FAIL",
        area,
        "Must be an origin only (scheme://host[:port]), no path or trailing slash.",
      ),
    ];
  if (url.protocol !== "https:")
    return [
      finding(
        "FAIL",
        area,
        "Production requires HTTPS (Secure __Host- session cookies).",
      ),
    ];
  if (["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))
    return [
      finding("FAIL", area, "Must be the public hostname, not loopback."),
    ];
  return [
    finding(
      "PASS",
      area,
      "Exact HTTPS origin; production cookies will be __Host- prefixed, Secure, HttpOnly, SameSite=Strict.",
    ),
  ];
}
/** Checks the hosted web build's environment by key; values are never printed. */
export function checkWebEnv(
  env: Record<string, string | undefined>,
): Finding[] {
  const out: Finding[] = [];
  const chain = env.NEXT_PUBLIC_TRUSTLAYER_CHAIN_ID;
  out.push(
    chain === "11155111"
      ? finding(
          "PASS",
          "NEXT_PUBLIC_TRUSTLAYER_CHAIN_ID",
          "11155111 (Sepolia).",
        )
      : finding(
          "FAIL",
          "NEXT_PUBLIC_TRUSTLAYER_CHAIN_ID",
          `Must be 11155111 for the Sepolia build (found ${chain ?? "unset"}).`,
        ),
  );
  out.push(...checkBrowserRpc(env.NEXT_PUBLIC_TRUSTLAYER_RPC_URL));
  out.push(...checkServerRpc(env.TRUSTLAYER_SERVER_RPC_URL));
  out.push(...checkOrigin(env.AUTH_ORIGIN));
  for (const key of Object.keys(env))
    if (
      /^NEXT_PUBLIC_/.test(key) &&
      /KEY|SECRET|PRIVATE|PASSWORD|SERVICE_ROLE|DATABASE/i.test(key)
    )
      out.push(
        finding(
          "FAIL",
          key,
          "A NEXT_PUBLIC_ variable looks secret; NEXT_PUBLIC_ values are embedded in browser bundles.",
        ),
      );
  for (const key of [
    "DATABASE_URL",
    "SUPABASE_URL",
    "SUPABASE_SERVICE_ROLE_KEY",
    "SUPABASE_STORAGE_BUCKET",
  ])
    out.push(
      env[key]
        ? finding("PASS", key, "Set (value not shown).")
        : finding("FAIL", key, "Not set."),
    );
  if (env.DATABASE_MIGRATION_URL)
    out.push(
      finding(
        "WARN",
        "DATABASE_MIGRATION_URL",
        "Owner credentials should not be part of the hosted runtime environment.",
      ),
    );
  return out;
}
/** Deployer funds must cover the rehearsed deployment cost with margin. */
export function checkDeployerFunds(
  balance: bigint,
  estimatedCost: bigint,
  margin = 2n,
): Finding {
  const area = "Deployer balance";
  if (balance === 0n)
    return finding(
      "FAIL",
      area,
      "The deployer has no SepoliaETH. Fund it from a faucet first.",
    );
  if (balance < estimatedCost * margin)
    return finding(
      "FAIL",
      area,
      `Insufficient: needs at least ${margin}x the estimated deployment cost.`,
    );
  return finding(
    "PASS",
    area,
    `Covers ${margin}x the estimated deployment cost.`,
  );
}
export function summarize(findings: Finding[]) {
  const failed = findings.filter((f) => f.level === "FAIL").length;
  const warned = findings.filter((f) => f.level === "WARN").length;
  return { failed, warned, ready: failed === 0 };
}

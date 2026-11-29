/**
 * Read-only check that the hosted app's RPCs can serve TrustLayer's event
 * history through pagination. Needs no keystore or private key.
 *   $env:TRUSTLAYER_WEB_ENV_FILE = 'sepolia.env'
 *   npm.cmd run sepolia:rpc-logs
 * Prints hostnames only; RPC URLs and keys are never printed.
 */
import { existsSync, readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { createPublicClient, http } from "viem";
import { SEPOLIA_CHAIN_ID } from "../packages/contracts/src/index.js";
import { checkLogPagination, type LogClient } from "./lib/log-check.js";
import { summarize, type Finding } from "./lib/preflight.js";

const file = process.env.TRUSTLAYER_WEB_ENV_FILE;
if (!file || !existsSync(file))
  throw new Error("Set TRUSTLAYER_WEB_ENV_FILE to the hosted env file.");
const env = parseEnv(readFileSync(file, "utf8")) as Record<
  string,
  string | undefined
>;
const findings: Finding[] = [];
for (const [label, url] of [
  ["browser RPC", env.NEXT_PUBLIC_TRUSTLAYER_RPC_URL],
  ["server RPC", env.TRUSTLAYER_SERVER_RPC_URL],
] as const) {
  if (!url) {
    findings.push({ level: "INFO", area: label, message: "Not set." });
    continue;
  }
  const host = new URL(url).hostname;
  const client = createPublicClient({
    transport: http(url, { retryCount: 0, timeout: 15_000 }),
  });
  try {
    if ((await client.getChainId()) !== SEPOLIA_CHAIN_ID) {
      findings.push({
        level: "FAIL",
        area: label,
        message: `${host} is not a Sepolia endpoint.`,
      });
      continue;
    }
    const head = await client.getBlockNumber({ cacheTime: 0 });
    findings.push(
      ...(await checkLogPagination(
        client as unknown as LogClient,
        `${label} (${host})`,
        head,
        undefined,
        { minIntervalMs: 120 },
      )),
    );
  } catch {
    findings.push({
      level: "FAIL",
      area: label,
      message: `${host} could not be reached.`,
    });
  }
}
for (const f of findings)
  console.log(`  ${f.level.padEnd(4)}  ${f.area}: ${f.message}`);
const summary = summarize(findings);
console.log(
  `\n${summary.ready ? "OK" : "PROBLEMS"}: ${summary.failed} failing, ${summary.warned} warning(s). Read-only; nothing was sent.`,
);
if (!summary.ready) process.exitCode = 1;

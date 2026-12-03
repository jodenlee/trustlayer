/**
 * Read-only check that a deployed app accepts exactly its configured origin.
 *   $env:TRUSTLAYER_WEB_ENV_FILE = 'sepolia.env'
 *   npm.cmd run sepolia:origin-check                       # AUTH_ORIGIN from the env file
 *   npm.cmd run sepolia:origin-check -- --previous https://old.example
 * Sends no cookies, signatures or transactions and writes nothing.
 * AUTH_ORIGIN is a public URL; no other variable is read.
 */
import { existsSync, readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { checkDeployedOrigin } from "./lib/origin-check.js";

const args = process.argv.slice(2);
const flag = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
let origin = flag("--origin");
if (!origin) {
  const file = process.env.TRUSTLAYER_WEB_ENV_FILE;
  if (!file || !existsSync(file))
    throw new Error("Pass --origin https://… or set TRUSTLAYER_WEB_ENV_FILE to the hosted env file.");
  origin = (parseEnv(readFileSync(file, "utf8")) as Record<string, string | undefined>).AUTH_ORIGIN;
}
if (!origin || new URL(origin).origin !== origin || !origin.startsWith("https://"))
  throw new Error("AUTH_ORIGIN must be an exact https:// origin without a trailing slash.");

const report = await checkDeployedOrigin(fetch, origin, { previous: flag("--previous") });
console.log(report.lines.join("\n"));
console.log(report.ok ? "\nOrigin check PASSED (read-only)." : "\nOrigin check FAILED (read-only).");
process.exitCode = report.ok ? 0 : 1;

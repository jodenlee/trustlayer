import "server-only";
import { ACTIVE_RPC_URL, activeNetwork } from "../blockchain/network";

/**
 * Server-side RPC for authorization reads. May be a private provider URL with
 * an API key (TRUSTLAYER_SERVER_RPC_URL): it is never sent to browsers or
 * logged. Falls back to the public browser RPC.
 */
export function serverRpcUrl(
  env: Record<string, string | undefined> = process.env,
) {
  const value = env.TRUSTLAYER_SERVER_RPC_URL || ACTIVE_RPC_URL;
  const url = new URL(value);
  if (activeNetwork.kind === "local") {
    if (
      url.protocol !== "http:" ||
      !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)
    )
      throw new Error("The local network server RPC must be loopback.");
  } else if (url.protocol !== "https:")
    throw new Error(`${activeNetwork.name} server RPC must use HTTPS.`);
  return value;
}

import {
  getAddress,
  isAddress,
  parseUnits,
  zeroAddress,
  type Address,
} from "viem";

/**
 * MockUSD has a fixed 1,000,000 mUSD supply minted to the deployer and no mint
 * function. Test wallets are funded by ordinary transfers from that holder.
 * Targets are top-ups: a recipient already at or above its target receives
 * nothing, so re-running a distribution never double-pays.
 */
export const MAX_RECIPIENT_MUSD = 10_000n * 10n ** 6n;
export const MAX_RECIPIENTS = 50;
export interface DistributionEntry {
  address: string;
  musd: string;
}
export interface PlannedTransfer {
  to: Address;
  amount: bigint;
  current: bigint;
  target: bigint;
}
/** Parse and validate an untrusted recipient list (JSON array of {address, musd}). */
export function parseDistribution(value: unknown) {
  if (!Array.isArray(value) || !value.length)
    throw new Error("The distribution file must be a non-empty JSON array.");
  if (value.length > MAX_RECIPIENTS)
    throw new Error(`At most ${MAX_RECIPIENTS} recipients per run.`);
  const seen = new Set<string>();
  return value.map((entry: DistributionEntry, index) => {
    if (
      !entry ||
      typeof entry.address !== "string" ||
      !isAddress(entry.address)
    )
      throw new Error(`Entry ${index + 1}: invalid address.`);
    const address = getAddress(entry.address);
    if (address === zeroAddress)
      throw new Error(`Entry ${index + 1}: zero address.`);
    if (seen.has(address))
      throw new Error(`Entry ${index + 1}: duplicate recipient ${address}.`);
    seen.add(address);
    if (typeof entry.musd !== "string" || !/^\d+(\.\d{1,6})?$/.test(entry.musd))
      throw new Error(
        `Entry ${index + 1}: mUSD amount must be a decimal string with at most six decimals.`,
      );
    const target = parseUnits(entry.musd, 6);
    if (target <= 0n || target > MAX_RECIPIENT_MUSD)
      throw new Error(
        `Entry ${index + 1}: target must be between 0 and ${MAX_RECIPIENT_MUSD / 10n ** 6n} mUSD.`,
      );
    return { address, target };
  });
}
/** Compute top-up transfers and refuse anything unsafe before a transaction is sent. */
export function planDistribution(input: {
  recipients: { address: Address; target: bigint }[];
  balances: Map<string, bigint>;
  holder: Address;
  holderBalance: bigint;
  protectedAddresses: Address[];
}) {
  const protectedSet = new Set(
    input.protectedAddresses.map((a) => a.toLowerCase()),
  );
  const transfers: PlannedTransfer[] = [];
  for (const r of input.recipients) {
    if (r.address.toLowerCase() === input.holder.toLowerCase())
      throw new Error(`${r.address} is the token holder itself.`);
    if (protectedSet.has(r.address.toLowerCase()))
      throw new Error(`${r.address} is a TrustLayer contract, not a wallet.`);
    const current = input.balances.get(r.address.toLowerCase()) ?? 0n;
    if (current < r.target)
      transfers.push({
        to: r.address,
        amount: r.target - current,
        current,
        target: r.target,
      });
  }
  const total = transfers.reduce((n, t) => n + t.amount, 0n);
  if (total > input.holderBalance)
    throw new Error(
      `The holder has insufficient mUSD for this distribution (needs ${total}, has ${input.holderBalance} base units).`,
    );
  return { transfers, total };
}

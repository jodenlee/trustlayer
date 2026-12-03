/**
 * User-facing numbering. On-chain project and dispute IDs are zero-based
 * uint256 values; people count from one. Display only: contract calls, API
 * parameters, routes, database keys and events always use the raw ID.
 */
export function displayNumber(id: bigint | number | string): string {
  const raw = BigInt(id);
  if (raw < 0n) throw new RangeError("On-chain IDs are never negative.");
  return (raw + 1n).toString();
}
export const projectLabel = (id: bigint | number | string) =>
  `Project #${displayNumber(id)}`;
export const disputeLabel = (id: bigint | number | string) =>
  `Dispute #${displayNumber(id)}`;
/** Raw identifier for technical details, e.g. "on-chain ID 0". */
export const rawIdLabel = (id: bigint | number | string) =>
  `on-chain ID ${BigInt(id).toString()}`;

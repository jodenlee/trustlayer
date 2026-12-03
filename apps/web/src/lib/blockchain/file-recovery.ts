import {
  DisputeArbitrationAbi,
  TrustEscrowAbi,
  type LocalDeployment,
} from "@trustlayer/contracts";
import { paginateLogs } from "@trustlayer/contracts/logs";
import type { Hash, Hex, PublicClient } from "viem";
import { historyLogOptions } from "./history";

type LogClient = Pick<PublicClient, "getBlock" | "getContractEvents">;
interface ReferenceLog {
  args: unknown;
  transactionHash: Hash | null;
  blockNumber: bigint | null;
  blockHash: Hash | null;
  logIndex: number | null;
}
export type ReferenceTarget =
  | { category: "deliverable"; projectId: bigint; index: number }
  | { category: "opening"; projectId: bigint; index: number; disputeId: bigint }
  | { category: "response"; disputeId: bigint };

/**
 * Find the confirmed transaction that committed `hash` on-chain: a milestone
 * submission, dispute opening or dispute response, from the contracts'
 * indexed events. Read-only: it recovers a private-file association after the
 * original browser session lost track of the receipt. The server re-verifies
 * the receipt (canonical block, success, sender = uploader, matching event)
 * before linking anything.
 */
export async function findReferenceTransaction(
  client: LogClient,
  manifest: LocalDeployment,
  target: ReferenceTarget,
  hash: Hex,
): Promise<Hash | undefined> {
  const latest = (await client.getBlock({ blockTag: "latest" })).number;
  const from = BigInt(manifest.deploymentBlock ?? "0");
  if (latest === null || latest < from) return undefined;
  const read = (fromBlock: bigint, toBlock: bigint): Promise<ReferenceLog[]> =>
    (target.category === "deliverable"
      ? client.getContractEvents({
          address: manifest.contracts.TrustEscrow.address,
          abi: TrustEscrowAbi,
          eventName: "MilestoneSubmitted",
          args: { projectId: target.projectId, index: BigInt(target.index) },
          fromBlock,
          toBlock,
        })
      : target.category === "opening"
        ? client.getContractEvents({
            address: manifest.contracts.DisputeArbitration.address,
            abi: DisputeArbitrationAbi,
            eventName: "DisputeOpened",
            args: {
              disputeId: target.disputeId,
              projectId: target.projectId,
              milestoneIndex: BigInt(target.index),
            },
            fromBlock,
            toBlock,
          })
        : client.getContractEvents({
            address: manifest.contracts.DisputeArbitration.address,
            abi: DisputeArbitrationAbi,
            eventName: "DisputeResponded",
            args: { disputeId: target.disputeId },
            fromBlock,
            toBlock,
          })
    ).then((logs) =>
      (logs as readonly ReferenceLog[]).map((log) => ({
        args: log.args,
        transactionHash: log.transactionHash,
        blockNumber: log.blockNumber,
        blockHash: log.blockHash,
        logIndex: log.logIndex,
      })),
    );
  const { logs } = await paginateLogs(read, from, latest, historyLogOptions);
  const match = [...logs]
    .reverse()
    .find(
      (log) =>
        (log.args as { evidenceHash?: Hex }).evidenceHash?.toLowerCase() ===
        hash.toLowerCase(),
    );
  return match?.transactionHash ?? undefined;
}

/** Milestone deliverables (kept for existing callers). */
export const findSubmissionTransaction = (
  client: LogClient,
  manifest: LocalDeployment,
  projectId: bigint,
  index: number,
  hash: Hex,
) =>
  findReferenceTransaction(
    client,
    manifest,
    { category: "deliverable", projectId, index },
    hash,
  );

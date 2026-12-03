import { TrustEscrowAbi, type LocalDeployment } from "@trustlayer/contracts";
import { paginateLogs } from "@trustlayer/contracts/logs";
import type { Hash, Hex, PublicClient } from "viem";
import { historyLogOptions } from "./history";

type LogClient = Pick<PublicClient, "getBlock" | "getContractEvents">;

/**
 * Find the confirmed transaction that submitted `hash` for a milestone, from
 * the escrow's indexed MilestoneSubmitted event. Read-only: used to recover a
 * private-file association after the original browser session lost track of
 * the receipt. The server re-verifies the receipt (canonical block, success,
 * sender = uploader, matching event) before linking anything.
 */
export async function findSubmissionTransaction(
  client: LogClient,
  manifest: LocalDeployment,
  projectId: bigint,
  index: number,
  hash: Hex,
): Promise<Hash | undefined> {
  const latest = (await client.getBlock({ blockTag: "latest" })).number;
  const from = BigInt(manifest.deploymentBlock ?? "0");
  if (latest === null || latest < from) return undefined;
  const { logs } = await paginateLogs(
    (fromBlock, toBlock) =>
      client.getContractEvents({
        address: manifest.contracts.TrustEscrow.address,
        abi: TrustEscrowAbi,
        eventName: "MilestoneSubmitted",
        args: { projectId, index: BigInt(index) },
        fromBlock,
        toBlock,
      }),
    from,
    latest,
    historyLogOptions,
  );
  const match = [...logs]
    .reverse()
    .find(
      (log) =>
        (log.args as { evidenceHash?: Hex }).evidenceHash?.toLowerCase() ===
        hash.toLowerCase(),
    );
  return match?.transactionHash ?? undefined;
}

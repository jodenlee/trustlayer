import test from "node:test";
import assert from "node:assert/strict";
import {
  HttpRequestError,
  encodeAbiParameters,
  encodeEventTopics,
  type Address,
} from "viem";
import { MockUSDAbi, getContracts } from "@trustlayer/contracts";
import { LogQueryError } from "@trustlayer/contracts/logs";
import { accountA, fixtureManifest } from "../test-support/protocol";
import { readHistoryPage } from "../src/lib/blockchain/history";
import type { ReadClient } from "../src/lib/blockchain/projects";

const contracts = getContracts(fixtureManifest(), 31337);
const LIMIT = 10n;
function approvalLog(blockNumber: bigint) {
  return {
    address: contracts.MockUSD.address,
    blockNumber,
    logIndex: 0,
    blockHash: `0x${blockNumber.toString(16).padStart(64, "0")}`,
    transactionHash: `0x${"ab".repeat(32)}`,
    data: encodeAbiParameters([{ type: "uint256" }], [5_000_000n]),
    topics: encodeEventTopics({
      abi: MockUSDAbi,
      eventName: "Approval",
      args: { owner: accountA, spender: contracts.TrustEscrow.address },
    }),
  };
}
function client(options: { failWith?: Error } = {}) {
  const calls: { address: Address[]; from: bigint; to: bigint }[] = [];
  const read = {
    async getBlock() {
      return { number: 1199n, timestamp: 1n };
    },
    async getLogs(args: {
      address: Address[];
      fromBlock: bigint;
      toBlock: bigint;
    }) {
      calls.push({
        address: args.address,
        from: args.fromBlock,
        to: args.toBlock,
      });
      if (options.failWith) throw options.failWith;
      if (args.toBlock - args.fromBlock + 1n > LIMIT)
        throw new HttpRequestError({
          url: "https://eth-sepolia.example/v2/KEY",
          status: 400,
          details: JSON.stringify({
            code: -32600,
            message: `you can make eth_getLogs requests with up to a 10 block range. this block range should work: [0x${args.fromBlock.toString(16)}, 0x${(args.fromBlock + 9n).toString(16)}]`,
          }),
        });
      return args.fromBlock <= 1100n && args.toBlock >= 1100n
        ? [approvalLog(1100n)]
        : [];
    },
  };
  return { read: read as unknown as ReadClient, calls };
}

test("activity history pages through a 10-block eth_getLogs limit with one multi-address query per chunk", async () => {
  const c = client();
  const page = await readHistoryPage(c.read, contracts, accountA, [], 0n);
  assert.equal(page.fromBlock, 1000n);
  assert.equal(page.toBlock, 1199n);
  const accepted = c.calls.filter((x) => x.to - x.from + 1n <= LIMIT);
  assert.equal(accepted.length, 20);
  assert.ok(accepted.every((x) => x.address.length === 4));
  for (let i = 1; i < accepted.length; i++)
    assert.equal(accepted[i].from, accepted[i - 1].to + 1n);
  assert.equal(page.entries.length, 1);
  assert.equal(page.entries[0].kind, "mUSD allowance approved");
  assert.equal(page.entries[0].amount, 5_000_000n);
  assert.equal(page.entries[0].blockNumber, 1100n);
});

test("an RPC failure is reported as an error, never as an empty history page", async () => {
  await assert.rejects(
    readHistoryPage(
      client({
        failWith: new HttpRequestError({
          url: "https://rpc.example",
          status: 429,
          details: "Too Many Requests",
        }),
      }).read,
      contracts,
      accountA,
      [],
      0n,
    ),
    (e) => e instanceof LogQueryError && e.kind === "rate-limited",
  );
  await assert.rejects(
    readHistoryPage(
      client({ failWith: new Error("fetch failed") }).read,
      contracts,
      accountA,
      [],
      0n,
    ),
    (e) => e instanceof LogQueryError && /could not be reached/.test(e.message),
  );
});

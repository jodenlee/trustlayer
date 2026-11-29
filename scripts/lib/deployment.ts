import assert from "node:assert/strict";
import { resolve } from "node:path";
import {
  BaseError,
  ContractFunctionRevertedError,
  getAddress,
  keccak256,
  zeroAddress,
  type Address,
} from "viem";
import type { HardhatViemHelpers } from "@nomicfoundation/hardhat-viem/types";
import {
  CONTRACT_NAMES,
  isSupportedChainId,
  networkFor,
  type ContractName,
  type TrustLayerDeployment,
  assertLocalRpcUrl,
  parseDeployment,
} from "../../packages/contracts/src/index.js";
import {
  abiHash,
  assertRuntimeMatches,
  type CompiledContracts,
} from "./artifacts.js";
import {
  paginateLogs,
  type LogLike,
  type LogRangeMemo,
  type PaginateOptions,
} from "../../packages/contracts/src/logs.js";

export type ProtocolAddresses = Record<ContractName, Address>;

export function deploymentPath(root: string, id: string) {
  if (!/^[a-z][a-z\d_-]*$/i.test(id))
    throw new Error("Invalid Ignition deployment ID");
  return resolve(
    root,
    "ignition",
    "deployments",
    id,
    "deployed_addresses.json",
  );
}

export function readIgnitionAddresses(value: unknown): ProtocolAddresses {
  if (!value || typeof value !== "object")
    throw new Error("Invalid Ignition address file");
  const entries = CONTRACT_NAMES.map((name) => {
    const address = (value as Record<string, unknown>)[
      `TrustLayerPhase2D#${name}`
    ];
    if (typeof address !== "string" || getAddress(address) === zeroAddress)
      throw new Error(`Missing Phase2D address: ${name}`);
    return [name, getAddress(address)] as const;
  });
  if (
    new Set(entries.map(([, address]) => address)).size !==
    CONTRACT_NAMES.length
  )
    throw new Error("Duplicate Ignition address");
  return Object.fromEntries(entries) as ProtocolAddresses;
}

export async function getProtocolContracts(
  viem: HardhatViemHelpers,
  addresses: ProtocolAddresses,
) {
  const [token, escrow, registry, arbitration, treasury] = await Promise.all([
    viem.getContractAt("MockUSD", addresses.MockUSD),
    viem.getContractAt("TrustEscrow", addresses.TrustEscrow),
    viem.getContractAt("JurorRegistry", addresses.JurorRegistry),
    viem.getContractAt("DisputeArbitration", addresses.DisputeArbitration),
    viem.getContractAt("ProtocolTreasury", addresses.ProtocolTreasury),
  ]);
  return { token, escrow, registry, arbitration, treasury };
}

export interface VerifyOptions {
  deploymentId: string;
  ephemeral: boolean;
  fresh: boolean;
  /** Local (31337) only: the uncredentialed loopback RPC recorded in the manifest. */
  rpcUrl?: string;
  /** Public networks: verify at this (finalized) block instead of the head. */
  snapshotBlock?: bigint;
  /** Public networks: first deployment block; lower bound for event queries. */
  deploymentBlock?: bigint;
  /** eth_getLogs pagination tuning (tests and constrained providers). */
  logOptions?: PaginateOptions;
}
/**
 * Verify a deployed Phase2D stack and build its manifest. Every read is pinned
 * to one snapshot block so a moving public chain cannot mix states. Local
 * chains keep their original rules (head snapshot, loopback RPC, no advance).
 */
export async function verifyDeployment(
  viem: HardhatViemHelpers,
  addresses: ProtocolAddresses,
  compiled: CompiledContracts,
  options: VerifyOptions,
) {
  const client = await viem.getPublicClient();
  const chainId = await client.getChainId();
  if (!isSupportedChainId(chainId))
    throw new Error(`Unsupported chain ${chainId}`);
  const network = networkFor(chainId);
  const local = network.kind === "local";
  if (local) assertLocalRpcUrl(options.rpcUrl ?? "");
  else {
    if (options.rpcUrl !== undefined)
      throw new Error("Public-network manifests must not record an RPC URL");
    if (options.ephemeral)
      throw new Error("Public-network deployments cannot be ephemeral");
    if (
      options.snapshotBlock === undefined ||
      options.deploymentBlock === undefined
    )
      throw new Error(
        "Public-network verification requires snapshot and deployment blocks",
      );
  }
  deploymentPath(".", options.deploymentId);
  assert.equal(
    new Set(Object.values(addresses).map((address) => getAddress(address)))
      .size,
    5,
    "Five distinct contract addresses required",
  );
  const snapshot = await client.getBlock(
    options.snapshotBlock !== undefined
      ? { blockNumber: options.snapshotBlock }
      : {},
  );
  if (!snapshot.hash || snapshot.number === null)
    throw new Error("Missing verification block");
  const at = { blockNumber: snapshot.number };
  const fromBlock = options.deploymentBlock ?? 0n;
  if (fromBlock > snapshot.number)
    throw new Error("Deployment block is after the verification snapshot");
  const { token, escrow, registry, arbitration, treasury } =
    await getProtocolContracts(viem, addresses);
  const contracts = {} as TrustLayerDeployment["contracts"];
  for (const name of CONTRACT_NAMES) {
    const code = await client.getCode({ address: addresses[name], ...at });
    if (!code || code === "0x")
      throw new Error(`Missing deployed code: ${name}`);
    assertRuntimeMatches(code, compiled[name]);
    contracts[name] = {
      address: getAddress(addresses[name]),
      abiHash: abiHash(compiled[name].abi),
      runtimeCodeHash: keccak256(code),
    };
  }
  const references = await Promise.all([
    escrow.read.paymentToken(at),
    registry.read.stakingToken(at),
    arbitration.read.paymentToken(at),
    treasury.read.paymentToken(at),
    escrow.read.treasury(at),
    arbitration.read.protocolTreasury(at),
    treasury.read.escrow(at),
    treasury.read.arbitration(at),
    arbitration.read.escrow(at),
    arbitration.read.registry(at),
    escrow.read.arbitrationContract(at),
    registry.read.arbitrationContract(at),
  ]);
  const expected = [
    addresses.MockUSD,
    addresses.MockUSD,
    addresses.MockUSD,
    addresses.MockUSD,
    addresses.ProtocolTreasury,
    addresses.ProtocolTreasury,
    addresses.TrustEscrow,
    addresses.DisputeArbitration,
    addresses.TrustEscrow,
    addresses.JurorRegistry,
    addresses.DisputeArbitration,
    addresses.DisputeArbitration,
  ];
  assert.deepEqual(
    references.map((address) => getAddress(address)),
    expected.map((address) => getAddress(address)),
    "Contract reference/configuration mismatch",
  );
  assert.equal(await escrow.read.usesProtocolTreasury(at), true);
  assert.equal(await arbitration.read.isConfigured(at), true);
  assert.equal(await token.read.decimals(at), 6);
  assert.equal(await token.read.symbol(at), "mUSD");
  const unit = 10n ** 6n;
  assert.deepEqual(
    await Promise.all([
      escrow.read.SERVICE_FEE_BPS(at),
      escrow.read.ACCEPTANCE_WINDOW(at),
      escrow.read.DELIVERY_GRACE(at),
      escrow.read.REVIEW_WINDOW(at),
      registry.read.MIN_STAKE(at),
      registry.read.STAKE_PER_DISPUTE(at),
      registry.read.JURORS_PER_DISPUTE(at),
      arbitration.read.DISPUTE_FEE(at),
      arbitration.read.JUROR_FEE_PORTION(at),
      arbitration.read.PROTOCOL_FEE_PORTION(at),
      arbitration.read.JUROR_REWARD(at),
      arbitration.read.RESPONSE_WINDOW(at),
      arbitration.read.VOTING_WINDOW(at),
      treasury.read.DISPUTE_PROTOCOL_FEE(at),
    ]),
    [
      100,
      7n * 86400n,
      48n * 3600n,
      72n * 3600n,
      100n * unit,
      100n * unit,
      3n,
      15n * unit,
      12n * unit,
      3n * unit,
      4n * unit,
      12n * 3600n,
      24n * 3600n,
      3n * unit,
    ],
  );
  const [
    treasuryOwner,
    escrowConfigurator,
    registryConfigurator,
    treasuryConfigurator,
  ] = await Promise.all([
    treasury.read.owner(at),
    escrow.read.arbitrationConfigurator(at),
    registry.read.arbitrationConfigurator(at),
    arbitration.read.treasuryConfigurator(at),
  ]);
  const authorities = {
    treasuryOwner,
    escrowConfigurator,
    registryConfigurator,
    treasuryConfigurator,
  };
  for (const address of Object.values(authorities))
    assert.notEqual(
      address,
      zeroAddress,
      "Missing configuration/treasury authority",
    );

  // Bounded, provider-compatible pagination (public RPCs cap eth_getLogs
  // spans, e.g. 10 blocks); sequential so a free-tier RPC is not flooded.
  const memo: LogRangeMemo = {};
  const page = <T extends LogLike>(
    read: (from: bigint, to: bigint) => Promise<T[]>,
  ) =>
    paginateLogs(read, fromBlock, snapshot.number, {
      memo,
      ...options.logOptions,
    }).then((r) => r.logs);
  const events = [
    await page((from, to) =>
      client.getContractEvents({
        address: escrow.address,
        abi: escrow.abi,
        eventName: "ArbitrationContractConfigured",
        fromBlock: from,
        toBlock: to,
      }),
    ),
    await page((from, to) =>
      client.getContractEvents({
        address: registry.address,
        abi: registry.abi,
        eventName: "ArbitrationContractConfigured",
        fromBlock: from,
        toBlock: to,
      }),
    ),
    await page((from, to) =>
      client.getContractEvents({
        address: treasury.address,
        abi: treasury.abi,
        eventName: "SourcesConfigured",
        fromBlock: from,
        toBlock: to,
      }),
    ),
    await page((from, to) =>
      client.getContractEvents({
        address: arbitration.address,
        abi: arbitration.abi,
        eventName: "ProtocolTreasuryConfigured",
        fromBlock: from,
        toBlock: to,
      }),
    ),
  ];
  for (const logs of events)
    assert.equal(
      logs.length,
      1,
      "Each one-time configuration event must occur exactly once",
    );
  const attempts = [
    client.simulateContract({
      address: escrow.address,
      abi: escrow.abi,
      functionName: "setArbitrationContract",
      args: [arbitration.address],
      account: escrowConfigurator,
      ...at,
    }),
    client.simulateContract({
      address: registry.address,
      abi: registry.abi,
      functionName: "setArbitrationContract",
      args: [arbitration.address],
      account: registryConfigurator,
      ...at,
    }),
    client.simulateContract({
      address: arbitration.address,
      abi: arbitration.abi,
      functionName: "setProtocolTreasury",
      args: [treasury.address],
      account: treasuryConfigurator,
      ...at,
    }),
    client.simulateContract({
      address: treasury.address,
      abi: treasury.abi,
      functionName: "configureSources",
      args: [escrow.address, arbitration.address],
      account: treasuryOwner,
      ...at,
    }),
  ];
  await Promise.all(
    attempts.map((attempt) =>
      assert.rejects(attempt, (error) => {
        if (!(error instanceof BaseError)) return false;
        const cause = error.walk(
          (inner) => inner instanceof ContractFunctionRevertedError,
        );
        return (
          cause instanceof ContractFunctionRevertedError &&
          cause.data?.errorName === "InvalidState"
        );
      }),
    ),
  );
  if (options.fresh) {
    assert.equal(
      treasuryOwner,
      escrowConfigurator,
      "Fresh module treasury owner must be the deployer",
    );
    assert.equal(registryConfigurator, escrowConfigurator);
    assert.equal(treasuryConfigurator, escrowConfigurator);
    assert.equal(await treasury.read.pendingOwner(at), zeroAddress);
    const counters = await Promise.all([
      escrow.read.nextProjectId(at),
      escrow.read.totalEscrowLiability(at),
      registry.read.registeredJurorCount(at),
      registry.read.totalStaked(at),
      registry.read.totalLockedStake(at),
      arbitration.read.nextDisputeId(at),
      arbitration.read.totalDisputeFeesHeld(at),
      arbitration.read.pendingJurorFees(at),
      arbitration.read.pendingProtocolFees(at),
      arbitration.read.reservedJurorRewards(at),
      arbitration.read.totalJurorRewardsReserved(at),
      arbitration.read.totalJurorRewardsClaimed(at),
      arbitration.read.totalProtocolFeesTransferred(at),
      treasury.read.availableRevenue(at),
      treasury.read.totalRevenueReceived(at),
      treasury.read.totalWithdrawn(at),
      ...[
        escrow.address,
        registry.address,
        arbitration.address,
        treasury.address,
      ].map((address) => token.read.balanceOf([address], at)),
    ]);
    assert.ok(
      counters.every((value) => value === 0n),
      "Fresh deployment contains existing funds or protocol state",
    );
    assert.equal(await token.read.totalSupply(at), 1_000_000n * unit);
    assert.equal(
      await token.read.balanceOf([escrowConfigurator], at),
      await token.read.totalSupply(at),
    );
  }
  if (local)
    assert.equal(
      await client.getBlockNumber({ cacheTime: 0 }),
      snapshot.number,
      "Chain advanced during export; retry after transactions settle",
    );
  const manifest = parseDeployment({
    schemaVersion: 1,
    module: "TrustLayerPhase2D",
    chainId,
    deploymentId: options.deploymentId,
    ...(local
      ? { rpcUrl: assertLocalRpcUrl(options.rpcUrl!) }
      : { deploymentBlock: fromBlock.toString() }),
    ephemeral: options.ephemeral,
    verifiedAt: new Date().toISOString(),
    verifiedBlock: { number: snapshot.number.toString(), hash: snapshot.hash },
    token: { symbol: "mUSD", decimals: 6 },
    contracts,
    authorities,
  });
  return {
    ...manifest,
    verification: {
      freshStateVerified: options.fresh,
      configurationEventCounts: events.map((logs) => logs.length),
      repeatedConfigurationRejected: true,
      runtimeMatchesCompiledArtifacts: true,
    },
  };
}

import assert from "node:assert/strict";
import { after, describe, it } from "node:test";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { network } from "hardhat";
import { getAddress, type Address } from "viem";
import phase2D from "../ignition/modules/Phase2D.js";
import {
  LOCAL_CHAIN_ID,
  MockUSDAbi,
  SEPOLIA_CHAIN_ID,
  assertDeploymentOnChain,
  getContracts,
  networkFor,
  parseDeployment,
  parseLocalDeployment,
} from "../packages/contracts/src/index.js";
import { readCompiledContracts } from "../scripts/lib/artifacts.js";
import { writeDeploymentExport } from "../scripts/lib/manifest-output.js";
import {
  journalBlockRange,
  publicExportPath,
  verifyPublicDeployment,
} from "../scripts/lib/public-export.js";
import {
  parseDistribution,
  planDistribution,
} from "../scripts/lib/distribution.js";
import {
  checkBrowserRpc,
  checkDeployerFunds,
  checkOrigin,
  checkWebEnv,
  summarize,
} from "../scripts/lib/preflight.js";

const root = fileURLToPath(new URL("../", import.meta.url));
const localManifestPath = join(
  root,
  "packages/contracts/generated/deployments/31337.json",
);
const digest = async (path: string) =>
  createHash("sha256")
    .update(await readFile(path))
    .digest("hex");

describe("Sepolia readiness (in-process rehearsal, chain 11155111)", async () => {
  const localBefore = await digest(localManifestPath);
  const connection = await network.create("sepoliaRehearsal");
  const temp = await mkdtemp(join(tmpdir(), "trustlayer-sepolia-"));
  after(async () => {
    await connection.close();
    await rm(temp, { recursive: true, force: true });
    // The local export must never be touched by public-network tooling.
    assert.equal(
      await digest(localManifestPath),
      localBefore,
      "Local 31337 manifest changed",
    );
  });
  const client = await connection.viem.getPublicClient();
  const compiled = await readCompiledContracts(root);
  const p = await connection.ignition.deploy(phase2D);
  const addresses = {
    MockUSD: p.token.address,
    TrustEscrow: p.escrow.address,
    JurorRegistry: p.registry.address,
    DisputeArbitration: p.arbitration.address,
    ProtocolTreasury: p.treasury.address,
  };
  const head = await client.getBlockNumber();

  it("runs on chain 11155111 with public-network settings", async () => {
    assert.equal(await client.getChainId(), SEPOLIA_CHAIN_ID);
    const info = networkFor(SEPOLIA_CHAIN_ID);
    assert.equal(info.kind, "public");
    assert.equal(info.confirmations, 2);
    assert.equal(info.defaultRpcUrl, undefined);
  });

  it("exports a verified public manifest anchored at a finalized block, without RPC URL or local markers", async () => {
    const manifest = await verifyPublicDeployment(
      connection.viem,
      addresses,
      compiled,
      {
        deploymentId: "trustlayer-sepolia-rehearsal",
        firstBlock: 1n,
        lastBlock: head,
        fresh: true,
      },
    );
    assert.equal(manifest.chainId, SEPOLIA_CHAIN_ID);
    assert.equal(manifest.rpcUrl, undefined);
    assert.equal(manifest.chainIdentity, undefined);
    assert.equal(manifest.hardhatInstanceId, undefined);
    assert.equal(manifest.deploymentBlock, "1");
    assert.equal(manifest.ephemeral, false);
    const parsed = parseDeployment(JSON.parse(JSON.stringify(manifest)));
    await assertDeploymentOnChain(client, parsed);
    assert.equal(
      getContracts(parsed, SEPOLIA_CHAIN_ID).TrustEscrow.address,
      getAddress(addresses.TrustEscrow),
    );
    assert.throws(
      () => getContracts(parsed, LOCAL_CHAIN_ID),
      /Wallet chain does not match/,
    );
    assert.throws(() => parseLocalDeployment(parsed), /Unsupported deployment/);
  });

  it("exports consistently through a provider limited to tiny eth_getLogs ranges", async () => {
    // 2-block chunks force chunk boundaries throughout the deployment range;
    // every one-time configuration event must still be found exactly once.
    const finalized = await client.getBlock({ blockTag: "finalized" });
    const constrained = await verifyPublicDeployment(
      connection.viem,
      addresses,
      compiled,
      {
        deploymentId: "trustlayer-sepolia-rehearsal",
        firstBlock: 1n,
        lastBlock: head,
        fresh: false,
        logOptions: { initialChunk: 2n, maxChunk: 2n },
      },
    );
    assert.deepEqual(
      constrained.verification.configurationEventCounts,
      [1, 1, 1, 1],
    );
    assert.equal(
      constrained.verifiedBlock.number,
      finalized.number!.toString(),
    );
    assert.equal(constrained.verifiedBlock.hash, finalized.hash);
  });

  it("refuses to export before the deployment is finalized", async () => {
    await assert.rejects(
      verifyPublicDeployment(connection.viem, addresses, compiled, {
        deploymentId: "x-early",
        firstBlock: 1n,
        lastBlock: head + 100n,
        fresh: false,
      }),
      /not finalized yet/,
    );
  });

  it("writes only the per-chain public file and never replaces a different deployment", async () => {
    assert.throws(
      () => publicExportPath(root, SEPOLIA_CHAIN_ID, join(temp, "31337.json")),
      /over the local 31337 export/,
    );
    assert.match(publicExportPath(root, SEPOLIA_CHAIN_ID), /11155111\.json$/);
    const manifest = parseDeployment(
      JSON.parse(
        JSON.stringify(
          await verifyPublicDeployment(connection.viem, addresses, compiled, {
            deploymentId: "trustlayer-sepolia-rehearsal",
            firstBlock: 1n,
            lastBlock: head,
            fresh: false,
          }),
        ),
      ),
    );
    const path = join(temp, "11155111.json");
    const first = await writeDeploymentExport(path, manifest, client);
    const again = await writeDeploymentExport(
      path,
      { ...manifest, verifiedAt: new Date().toISOString() },
      client,
    );
    assert.equal(
      again.verifiedAt,
      first.verifiedAt,
      "Existing anchor is preserved",
    );
    const other = {
      ...manifest,
      contracts: {
        ...manifest.contracts,
        MockUSD: {
          ...manifest.contracts.MockUSD,
          address: getAddress(addresses.TrustEscrow),
        },
      },
    };
    await assert.rejects(
      writeDeploymentExport(path, other, client),
      /different contracts/,
    );
  });

  it("rejects unsafe public manifests", () => {
    const base = {
      schemaVersion: 1,
      module: "TrustLayerPhase2D",
      chainId: SEPOLIA_CHAIN_ID,
      deploymentId: "d",
      ephemeral: false,
      verifiedAt: new Date().toISOString(),
      verifiedBlock: { number: "10", hash: `0x${"1".repeat(64)}` },
      deploymentBlock: "2",
      token: { symbol: "mUSD", decimals: 6 },
    };
    for (const [change, pattern] of [
      [
        { rpcUrl: "https://eth-sepolia.example/v2/SECRET" },
        /must not contain an RPC URL/,
      ],
      [
        { chainIdentity: { number: "1", hash: `0x${"2".repeat(64)}` } },
        /local chain markers/,
      ],
      [{ deploymentBlock: undefined }, /require the deployment block/],
      [{ deploymentBlock: "11" }, /after the verification anchor/],
      [{ ephemeral: true }, /cannot be ephemeral/],
      [{ chainId: 1 }, /Unsupported deployment/],
    ] as const)
      assert.throws(() => parseDeployment({ ...base, ...change }), pattern);
  });

  it("distributes fixed-supply MockUSD by idempotent top-ups, refusing unsafe recipients", async () => {
    const [deployer, a, b] = await connection.viem.getWalletClients();
    const token = { address: addresses.MockUSD, abi: MockUSDAbi } as const;
    const supply = await client.readContract({
      ...token,
      functionName: "totalSupply",
    });
    const recipients = parseDistribution([
      { address: a.account.address, musd: "500" },
      { address: b.account.address, musd: "200.5" },
    ]);
    const protectedAddresses = Object.values(addresses) as Address[];
    const run = async () => {
      const balances = new Map<string, bigint>();
      for (const r of recipients)
        balances.set(
          r.address.toLowerCase(),
          await client.readContract({
            ...token,
            functionName: "balanceOf",
            args: [r.address],
          }),
        );
      const holderBalance = await client.readContract({
        ...token,
        functionName: "balanceOf",
        args: [deployer.account.address],
      });
      const plan = planDistribution({
        recipients,
        balances,
        holder: deployer.account.address,
        holderBalance,
        protectedAddresses,
      });
      for (const t of plan.transfers)
        await client.waitForTransactionReceipt({
          hash: await deployer.writeContract({
            ...token,
            functionName: "transfer",
            args: [t.to, t.amount],
          }),
        });
      return plan;
    };
    const first = await run();
    assert.equal(first.total, 700_500_000n);
    const second = await run();
    assert.equal(second.transfers.length, 0, "A re-run sends nothing");
    assert.equal(
      await client.readContract({
        ...token,
        functionName: "balanceOf",
        args: [a.account.address],
      }),
      500_000_000n,
    );
    assert.equal(
      await client.readContract({ ...token, functionName: "totalSupply" }),
      supply,
      "No minting",
    );
    const balances = new Map<string, bigint>();
    assert.throws(
      () =>
        planDistribution({
          recipients: [
            { address: getAddress(addresses.TrustEscrow), target: 1n },
          ],
          balances,
          holder: deployer.account.address,
          holderBalance: supply,
          protectedAddresses,
        }),
      /TrustLayer contract/,
    );
    assert.throws(
      () =>
        planDistribution({
          recipients: [{ address: deployer.account.address, target: 1n }],
          balances,
          holder: deployer.account.address,
          holderBalance: supply,
          protectedAddresses,
        }),
      /token holder itself/,
    );
    assert.throws(
      () =>
        planDistribution({
          recipients: [{ address: a.account.address, target: 10n }],
          balances,
          holder: deployer.account.address,
          holderBalance: 5n,
          protectedAddresses,
        }),
      /insufficient mUSD/,
    );
    assert.throws(
      () =>
        parseDistribution([
          { address: a.account.address, musd: "1" },
          { address: a.account.address, musd: "2" },
        ]),
      /duplicate/,
    );
    assert.throws(
      () => parseDistribution([{ address: a.account.address, musd: "10001" }]),
      /between 0 and 10000/,
    );
    assert.throws(
      () =>
        parseDistribution([{ address: a.account.address, musd: "1.1234567" }]),
      /six decimals/,
    );
  });

  it("reads the deployment block range from an Ignition journal", () => {
    const journal = [
      JSON.stringify({
        type: "DEPLOYMENT_INITIALIZE",
        chainId: SEPOLIA_CHAIN_ID,
      }),
      JSON.stringify({
        type: "TRANSACTION_CONFIRM",
        receipt: { blockNumber: 7012, status: "SUCCESS" },
      }),
      JSON.stringify({
        type: "TRANSACTION_CONFIRM",
        receipt: { blockNumber: 7009, status: "SUCCESS" },
      }),
    ].join("\n");
    assert.deepEqual(journalBlockRange(journal), { first: 7009n, last: 7012n });
    assert.throws(
      () =>
        journalBlockRange(
          JSON.stringify({
            type: "TRANSACTION_CONFIRM",
            receipt: { blockNumber: 1, status: "FAILURE" },
          }),
        ),
      /failed transaction/,
    );
    assert.throws(() => journalBlockRange(""), /No confirmed/);
  });
});

describe("Sepolia preflight rules", () => {
  it("requires a credential-free HTTPS browser RPC", () => {
    assert.equal(checkBrowserRpc(undefined)[0].level, "FAIL");
    assert.equal(checkBrowserRpc("http://rpc.example")[0].level, "FAIL");
    assert.equal(
      checkBrowserRpc("https://user:pass@rpc.example")[0].level,
      "FAIL",
    );
    assert.equal(
      checkBrowserRpc(
        "https://eth-sepolia.g.example/v2/AbCdEfGhIjKlMnOpQrStUvWxYz012345",
      )[0].level,
      "WARN",
    );
    assert.equal(
      checkBrowserRpc("https://rpc.example/?apikey=abc")[0].level,
      "WARN",
    );
    assert.equal(
      checkBrowserRpc("https://ethereum-sepolia-rpc.publicnode.com")[0].level,
      "PASS",
    );
  });
  it("requires an exact public HTTPS origin for SIWE and Secure cookies", () => {
    assert.equal(checkOrigin("http://127.0.0.1:3000")[0].level, "FAIL");
    assert.equal(checkOrigin("https://localhost")[0].level, "FAIL");
    assert.equal(checkOrigin("https://app.example.com/")[0].level, "FAIL");
    assert.equal(checkOrigin("https://app.example.com")[0].level, "PASS");
  });
  it("flags secrets exposed through NEXT_PUBLIC_ variables and missing server settings", () => {
    const findings = checkWebEnv({
      NEXT_PUBLIC_TRUSTLAYER_CHAIN_ID: "11155111",
      NEXT_PUBLIC_TRUSTLAYER_RPC_URL: "https://rpc.example",
      NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY: "x",
      AUTH_ORIGIN: "https://app.example.com",
    });
    assert.ok(
      findings.some(
        (f) =>
          f.area === "NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY" &&
          f.level === "FAIL",
      ),
    );
    assert.ok(
      findings.some((f) => f.area === "DATABASE_URL" && f.level === "FAIL"),
    );
    assert.equal(summarize(findings).ready, false);
    assert.equal(
      checkWebEnv({ NEXT_PUBLIC_TRUSTLAYER_CHAIN_ID: "31337" })[0].level,
      "FAIL",
    );
  });
  it("requires deployer funds with a 2x margin", () => {
    assert.equal(checkDeployerFunds(0n, 10n).level, "FAIL");
    assert.equal(checkDeployerFunds(19n, 10n).level, "FAIL");
    assert.equal(checkDeployerFunds(20n, 10n).level, "PASS");
  });
});

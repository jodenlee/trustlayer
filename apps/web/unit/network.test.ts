import { after, before, beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { parseSiweMessage } from "viem/siwe";
import type { PublicClient } from "viem";
import {
  LOCAL_CHAIN_ID,
  SEPOLIA_CHAIN_ID,
  networkFor,
} from "@trustlayer/contracts/metadata";
import { resolveNetwork } from "../src/lib/blockchain/network";
import { validateManifest } from "../src/lib/blockchain/deployment";
import { testDatabase } from "../test-support/database";
import { fixtureManifest } from "../test-support/protocol";
import { BackendService } from "../src/lib/server/service";
import { chainAuthority } from "../src/lib/server/chain";
import {
  nonceSchema,
  scopeSchema,
  servedChainId,
} from "../src/lib/server/validation";
import { ApiError } from "../src/lib/server/errors";

describe("Active network configuration", () => {
  it("defaults to the local chain and its loopback RPC", () => {
    const n = resolveNetwork({});
    assert.equal(n.chainId, LOCAL_CHAIN_ID);
    assert.equal(n.rpcUrl, "http://127.0.0.1:8545");
    assert.equal(n.kind, "local");
  });
  it("configures Sepolia only with an explicit, credential-free HTTPS RPC", () => {
    assert.throws(
      () => resolveNetwork({ chainId: "11155111" }),
      /requires NEXT_PUBLIC_TRUSTLAYER_RPC_URL/,
    );
    assert.throws(
      () =>
        resolveNetwork({
          chainId: "11155111",
          rpcUrl: "http://rpc.example",
        }),
      /HTTPS/,
    );
    assert.throws(
      () =>
        resolveNetwork({
          chainId: "11155111",
          rpcUrl: "https://user:secret@rpc.example",
        }),
      /credentials/,
    );
    const n = resolveNetwork({
      chainId: "11155111",
      rpcUrl: "https://ethereum-sepolia-rpc.publicnode.com",
    });
    assert.equal(n.chainId, SEPOLIA_CHAIN_ID);
    assert.equal(n.confirmations, 2);
    assert.equal(n.explorerUrl, "https://sepolia.etherscan.io");
  });
  it("rejects unsupported chains and non-loopback local RPCs", () => {
    assert.throws(() => resolveNetwork({ chainId: "1" }), /not a supported/);
    assert.throws(
      () => resolveNetwork({ chainId: "31337", rpcUrl: "https://rpc.example" }),
      /loopback/,
    );
  });
  it("public networks wait longer and need more confirmations than local", () => {
    assert.ok(
      networkFor(SEPOLIA_CHAIN_ID).receiptTimeoutMs >
        networkFor(LOCAL_CHAIN_ID).receiptTimeoutMs,
    );
    assert.equal(networkFor(LOCAL_CHAIN_ID).confirmations, 1);
  });
  it("a local build refuses a Sepolia manifest (deployment identity)", () => {
    const sepolia = {
      ...fixtureManifest(),
      chainId: SEPOLIA_CHAIN_ID,
      rpcUrl: undefined,
      chainIdentity: undefined,
      deploymentBlock: "1",
    };
    assert.throws(
      () => validateManifest(sepolia),
      /configured for Hardhat Local/,
    );
  });
});

describe(
  "Backend chain and deployment isolation",
  { concurrency: false },
  () => {
    const a = privateKeyToAccount(generatePrivateKey());
    const origin = "https://app.example.com";
    const manifest = fixtureManifest();
    let fixture: Awaited<ReturnType<typeof testDatabase>>;
    const client = {
      async getBlock() {
        return { number: 10n };
      },
      async getBlockNumber() {
        return 10n;
      },
      async readContract() {
        return 0n;
      },
    } as unknown as PublicClient;
    const authority = chainAuthority(async () => ({ manifest, client }));
    before(async () => {
      fixture = await testDatabase();
    });
    after(async () => {
      await fixture?.pg.close();
    });
    beforeEach(async () => {
      await fixture.pg.exec(
        "RESET ROLE; TRUNCATE trustlayer.profiles,trustlayer.deployments,trustlayer.auth_nonces,trustlayer.auth_sessions,trustlayer.auth_rate_limits CASCADE; SET ROLE trustlayer_server",
      );
    });
    async function login(service: BackendService) {
      const challenge = await service.nonce(a.address.toLowerCase());
      const signature = await a.signMessage({ message: challenge.message });
      return {
        challenge,
        ...(await service.verify(
          challenge.message,
          signature,
          challenge.challenge,
        )),
      };
    }
    it("binds SIWE messages and sessions to the served chain", async () => {
      const sepolia = new BackendService(
        fixture.db,
        origin,
        authority,
        undefined,
        SEPOLIA_CHAIN_ID,
      );
      const result = await login(sepolia);
      assert.equal(
        parseSiweMessage(result.challenge.message).chainId,
        SEPOLIA_CHAIN_ID,
      );
      assert.equal(result.session.chainId, SEPOLIA_CHAIN_ID);
      assert.equal(
        (await sepolia.session(result.token))?.chainId,
        SEPOLIA_CHAIN_ID,
      );
      // The same database used by a local-chain server never accepts it.
      const local = new BackendService(fixture.db, origin, authority);
      assert.equal(await local.session(result.token), null);
    });
    it("rejects a signed message issued for another chain", async () => {
      const local = new BackendService(fixture.db, origin, authority);
      const challenge = await local.nonce(a.address.toLowerCase());
      const signature = await a.signMessage({ message: challenge.message });
      const sepolia = new BackendService(
        fixture.db,
        origin,
        authority,
        undefined,
        SEPOLIA_CHAIN_ID,
      );
      await assert.rejects(
        sepolia.verify(challenge.message, signature, challenge.challenge),
        (e) => e instanceof ApiError && e.code === "invalid_message",
      );
    });
    it("request validation accepts only the served chain", () => {
      assert.equal(servedChainId({}), LOCAL_CHAIN_ID);
      assert.equal(
        servedChainId({ NEXT_PUBLIC_TRUSTLAYER_CHAIN_ID: "11155111" }),
        SEPOLIA_CHAIN_ID,
      );
      assert.throws(() =>
        nonceSchema.parse({ address: a.address, chainId: SEPOLIA_CHAIN_ID }),
      );
      assert.throws(() =>
        scopeSchema.parse({
          chainId: "11155111",
          escrowAddress: manifest.contracts.TrustEscrow.address,
          deploymentHash: manifest.verifiedBlock.hash,
        }),
      );
    });
    it("authorization refuses another deployment's scope", async () => {
      await assert.rejects(
        authority.project(
          {
            chainId: "31337",
            escrowAddress: manifest.contracts.TrustEscrow.address.toLowerCase(),
            deploymentHash: `0x${"9".repeat(64)}`,
          },
          "0",
          a.address.toLowerCase(),
        ),
        (e) => e instanceof ApiError && e.code === "deployment_changed",
      );
      await assert.rejects(
        authority.project(
          {
            chainId: "31337",
            escrowAddress: `0x${"1".repeat(40)}`,
            deploymentHash: manifest.verifiedBlock.hash.toLowerCase(),
          },
          "0",
          a.address.toLowerCase(),
        ),
        (e) => e instanceof ApiError && e.code === "deployment_changed",
      );
    });
  },
);

import test from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

// The served network is fixed at build time; render the shared identity as a
// Sepolia build would (public, key-free browser RPC; no network access here).
process.env.NEXT_PUBLIC_TRUSTLAYER_CHAIN_ID = "11155111";
process.env.NEXT_PUBLIC_TRUSTLAYER_RPC_URL =
  "https://ethereum-sepolia-rpc.publicnode.com";

const { NetworkIdentity, WalletIdentity } =
  await import("../src/components/network-identity");

test("Sepolia shows the Ethereum mark and the name, without a pill or dot", () => {
  const html = renderToStaticMarkup(
    createElement(NetworkIdentity, { chainId: 11155111 }),
  );
  assert.match(html, /class="net-id "/);
  assert.match(html, /net-id-eth/);
  assert.match(html, /viewBox="0 0 12 20"/); // the Ethereum diamond
  assert.match(html, />Sepolia<\/span>$/);
  assert.doesNotMatch(html, /net-dot|network-pill|Local/);
});

test("a different network is a warning that names the wallet's network", () => {
  const html = renderToStaticMarkup(
    createElement(NetworkIdentity, { chainId: 1 }),
  );
  assert.match(html, /net-id--warn/);
  assert.match(html, /Ethereum \(1\)/);
  assert.doesNotMatch(html, /Sepolia</);
});

test("no wallet connection is shown as such", () => {
  const html = renderToStaticMarkup(
    createElement(NetworkIdentity, { connected: false }),
  );
  assert.match(html, /net-id--off/);
  assert.match(html, /Not connected/);
});

test("the connected wallet card marks connection, not sign-in", () => {
  const html = renderToStaticMarkup(
    createElement(WalletIdentity, {
      address: "0x1111111111111111111111111111111111111111",
      chainId: 11155111,
    }),
  );
  assert.match(html, /aria-label="Connected wallet"/);
  assert.match(html, /0x1111…1111/);
  assert.match(html, /Sepolia/);
  assert.match(html, /Connected/);
  assert.doesNotMatch(html, /[Ss]igned in/);
  const wrong = renderToStaticMarkup(
    createElement(WalletIdentity, {
      address: "0x1111111111111111111111111111111111111111",
      chainId: 1,
    }),
  );
  assert.doesNotMatch(wrong, /Connected</);
});

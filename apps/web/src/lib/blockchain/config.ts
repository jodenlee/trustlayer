import { createConfig, http } from "wagmi";
import { injected } from "wagmi/connectors";
import { createPublicClient, defineChain, type Chain } from "viem";
import { sepolia } from "viem/chains";
import { ACTIVE_RPC_URL, activeNetwork } from "./network";

/** The one chain this app instance serves (local Anvil by default, or Sepolia). */
export const activeChain: Chain =
  activeNetwork.key === "sepolia"
    ? defineChain({
        ...sepolia,
        rpcUrls: { default: { http: [ACTIVE_RPC_URL] } },
      })
    : defineChain({
        id: activeNetwork.chainId,
        name: activeNetwork.name,
        nativeCurrency: { name: "Local Ether", symbol: "ETH", decimals: 18 },
        rpcUrls: { default: { http: [ACTIVE_RPC_URL] } },
        testnet: true,
      });
/** Historical name; the active chain may be public. */
export const localChain = activeChain;
const timeout = activeNetwork.kind === "local" ? 5000 : 15_000;
export const localClient = createPublicClient({
  chain: activeChain,
  transport: http(ACTIVE_RPC_URL, {
    retryCount: activeNetwork.kind === "local" ? 0 : 2,
    timeout,
  }),
});
export function makeWalletConfig() {
  return createConfig({
    chains: [activeChain],
    ssr: true,
    multiInjectedProviderDiscovery: true,
    connectors: [
      injected({ shimDisconnect: true, unstable_shimAsyncInject: 1500 }),
    ],
    transports: {
      [activeChain.id]: http(ACTIVE_RPC_URL, {
        retryCount: activeNetwork.kind === "local" ? 0 : 2,
        timeout,
      }),
    },
  });
}
declare module "wagmi" {
  interface Register {
    config: ReturnType<typeof makeWalletConfig>;
  }
}

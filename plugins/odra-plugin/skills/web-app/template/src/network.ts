// Everything that differs between Casper networks. Testnet by default;
// `VITE_NETWORK=mainnet npm run build` builds the mainnet site, `VITE_NETWORK=nctl npm run dev`
// reads from a local node.
export interface Network {
  /** The name in CSPR.click's network switch. */
  label: string;
  /** The chain name transactions are signed for. */
  chainName: string;
  /**
   * A node the page calls directly (it must allow cross-origin requests), without `/rpc`. Unset:
   * the page reads through CSPR.click's proxy to CSPR.cloud, which the app id turns on
   * (console.cspr.build).
   */
  rpcUrl?: string;
  /**
   * Optional: a node that serves `speculative_exec`, for the generated client's getters. The page
   * does not need one; it reads stored fields (reader.ts). Set `VITE_SPECULATIVE_RPC_URL` to use
   * the getters.
   */
  speculativeRpcUrl: string;
  /** Block explorer. */
  explorerUrl: string;
  /** Addresses of the deployed contracts, written by `sync-contracts.sh`. */
  contractsPath: string;
}

const SPECULATIVE_RPC_URL: string | undefined = import.meta.env.VITE_SPECULATIVE_RPC_URL;

const NETWORKS: Record<string, Network> = {
  // A local NCTL node, after setup-nctl's enable-speculative.sh (it allows cross-origin requests).
  // Reads only: wallets do not send transactions to a local network.
  nctl: {
    label: "NCTL",
    chainName: "casper-net-1",
    rpcUrl: "http://localhost:11101",
    speculativeRpcUrl: SPECULATIVE_RPC_URL ?? "http://localhost:25101",
    explorerUrl: "https://testnet.cspr.live",
    contractsPath: "./contracts.casper-net-1.json",
  },
  // Testnet and mainnet: reads go through CSPR.click's proxy (no rpcUrl).
  testnet: {
    label: "Testnet",
    chainName: "casper-test",
    speculativeRpcUrl: SPECULATIVE_RPC_URL ?? "",
    explorerUrl: "https://testnet.cspr.live",
    contractsPath: "./contracts.casper-test.json",
  },
  mainnet: {
    label: "Mainnet",
    chainName: "casper",
    speculativeRpcUrl: SPECULATIVE_RPC_URL ?? "",
    explorerUrl: "https://cspr.live",
    contractsPath: "./contracts.casper.json",
  },
};

export const NETWORK_NAME: string = import.meta.env.VITE_NETWORK ?? "testnet";
export const NETWORK: Network = NETWORKS[NETWORK_NAME];
if (!NETWORK) throw new Error(`Unknown VITE_NETWORK "${NETWORK_NAME}"`);

// Where the page of each other network is published, for the network switch in CSPR.click's top
// bar. publish-pages.sh sets these (relative: `../` is the mainnet page seen from `/testnet/`)
// once that network's page exists; unset, the switch is not shown.
const SITE_URLS: Record<string, string | undefined> = {
  mainnet: import.meta.env.VITE_MAINNET_URL,
  testnet: import.meta.env.VITE_TESTNET_URL,
};
export const OTHER_SITES: { label: string; url: string }[] = Object.entries(SITE_URLS)
  .filter(([name, url]) => name !== NETWORK_NAME && !!url)
  .map(([name, url]) => ({ label: NETWORKS[name].label, url: url! }));

// The page's own id from https://console.cspr.build (VITE_CSPR_CLICK_APP_ID), with the "RPC node"
// proxy on: testnet and mainnet reads go through it. `csprclick-template`, the public id, works
// on localhost only and has no proxy, so with it the wallet works but every read fails with 403.
export const CSPR_CLICK_APP_ID: string =
  import.meta.env.VITE_CSPR_CLICK_APP_ID ?? "csprclick-template";

export const transactionUrl = (hash: string) => `${NETWORK.explorerUrl}/transaction/${hash}`;
export const accountUrl = (publicKey: string) => `${NETWORK.explorerUrl}/account/${publicKey}`;
export const contractUrl = (packageHash: string) =>
  `${NETWORK.explorerUrl}/contract-package/${packageHash.replace(/^hash-/, "")}`;
/** Explorer page of an `Address` value read from a contract (`address.value`). */
export const addressUrl = (address: string) =>
  address.startsWith("hash-") || address.startsWith("contract-package-")
    ? contractUrl(address.replace(/^contract-package-/, "hash-"))
    : `${NETWORK.explorerUrl}/account/${address.replace(/^(entity-account-|account-hash-)/, "")}`;

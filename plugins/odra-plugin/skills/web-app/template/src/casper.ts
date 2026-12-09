// The Casper plumbing every page needs: start the contract client, connect a wallet through
// CSPR.click, send transactions and report what happened to them. Nothing here depends on the
// contracts of the project - main.ts does.
import init, {
  AccountInfo,
  Address,
  Contracts,
  CsprClickCallbacks,
  OdraWasmClient,
  TransactionResult,
  TransactionStatus,
  U512,
  setGas,
} from "contract-client";
import { CSPR_CLICK_APP_ID, NETWORK, NETWORK_NAME, OTHER_SITES, accountUrl } from "./network";
import { NodeError } from "./reader";

const CSPR_CLICK_VERSION = "2.1.0";
export const MOTES_PER_CSPR = 1_000_000_000n;

export interface Casper {
  client: OdraWasmClient;
  contracts: Contracts;
}

export interface Handlers {
  /** The connected account changed; `null` after sign out. */
  onAccount(account: AccountInfo | null): void;
  /** A transaction was sent (no result yet), or finished (`result.error` is set if it failed). */
  onTransaction(state: "sent" | "done" | "failed", result: TransactionResult): void;
}

let account: AccountInfo | null = null;

/** The connected account, if any. */
export const currentAccount = () => account;

/**
 * Starts the contract client, then CSPR.click. The order matters: the client subscribes to
 * CSPR.click's `csprclick:loaded` event, so it has to be running before the script is added.
 * CSPR.click draws its own top bar: sign in, the account menu, the theme and network switches.
 */
export async function startCasper(appName: string, handlers: Handlers): Promise<Casper> {
  await init();
  // The client builds and signs transactions (CSPR.click sends them); the page reads through
  // reader.ts. Its own node calls (getBalance) and getters need NETWORK.rpcUrl and
  // NETWORK.speculativeRpcUrl, which testnet and mainnet leave empty.
  const client = new OdraWasmClient(NETWORK.rpcUrl ?? "", NETWORK.speculativeRpcUrl, NETWORK.chainName);
  const contracts = await Contracts.fromPath(NETWORK.contractsPath);

  const setAccount = (next: AccountInfo | null) => {
    account = next;
    handlers.onAccount(next);
  };
  CsprClickCallbacks.onSignedIn(setAccount);
  CsprClickCallbacks.onSwitchedAccount(setAccount);
  CsprClickCallbacks.onUnsolicitedAccountChange(setAccount);
  CsprClickCallbacks.onSignedOut(() => setAccount(null));
  CsprClickCallbacks.onDisconnected(() => setAccount(null));
  CsprClickCallbacks.onTransactionStatusUpdate(
    (status: TransactionStatus, result: TransactionResult) => {
      if (status === TransactionStatus.SENT) handlers.onTransaction("sent", result);
      else if (status === TransactionStatus.PROCESSED)
        handlers.onTransaction(result.error ? "failed" : "done", result);
      else if (status === TransactionStatus.ERROR) handlers.onTransaction("failed", result);
    },
  );

  // A visitor who signed in on an earlier visit is still signed in: ask for the account once
  // CSPR.click is up. Without an account the call fails, which means "not signed in".
  window.addEventListener(
    "csprclick:loaded",
    () => {
      client.getActiveAccount().then(setAccount, () => {});
    },
    { once: true },
  );

  loadCsprClick(appName);
  return { client, contracts };
}

/** Light or dark, as index.html set it before the first paint. */
const currentTheme = (): "light" | "dark" =>
  document.documentElement.dataset.theme === "dark" ? "dark" : "light";

function onThemeChanged(theme: "light" | "dark") {
  document.documentElement.dataset.theme = theme;
  try {
    localStorage.setItem("theme", theme);
  } catch {
    // Storage blocked: the choice lasts until the page is closed.
  }
}

// Icon of the "View in the explorer" item: an arrow out of a box, drawn in the menu's grey.
const EXPLORER_ICON =
  "data:image/svg+xml,%3csvg xmlns='http://www.w3.org/2000/svg' width='16' height='16' viewBox='0 0 16 16' fill='none' stroke='%23888' stroke-width='1.5' stroke-linecap='round' stroke-linejoin='round'%3e%3cpath d='M9 2h5v5M14 2 7 9M12 9.5V13a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h3.5'/%3e%3c/svg%3e";

/**
 * The account menu of the top bar. CSPR.click adds "Switch account" and "Sign out" after these.
 * Own items are `{ label, icon, onClick }`, the icon an image URL.
 */
function accountMenuItems() {
  const items: unknown[] = [
    "AccountCardMenuItem",
    "CopyHashMenuItem",
    {
      label: "View in the explorer",
      icon: EXPLORER_ICON,
      onClick: () => account && window.open(accountUrl(account.publicKey), "_blank", "noopener"),
    },
  ];
  // Buying CSPR with a card only makes sense where CSPR is real.
  if (NETWORK_NAME === "mainnet") items.push("BuyCSPRMenuItem");
  return items;
}

/**
 * The network switch of the top bar. Each network is a separate build of the page (other
 * contracts, another app id), so switching goes to the page of the other network: the
 * addresses publish-pages.sh builds in. Without one (npm run dev, or before the other network is
 * published) there is nothing to switch to and the bar shows no switch.
 */
function networkSettings() {
  if (OTHER_SITES.length === 0) return undefined;
  return {
    networks: [NETWORK.label, ...OTHER_SITES.map((site) => site.label)],
    currentNetwork: NETWORK.label,
    onNetworkSwitch: (label: string) => {
      const site = OTHER_SITES.find((s) => s.label === label);
      if (!site) return;
      (window as any).csprclickUI?.setNetwork?.(label);
      window.location.href = new URL(site.url, document.baseURI).href;
    },
  };
}

function loadCsprClick(appName: string) {
  const w = window as any;
  // Both objects must exist before the script runs.
  w.clickUIOptions = {
    uiContainer: "csprclick-ui",
    rootAppElement: "#root",
    // CSPR.click's own top bar, with its "CSPR products" menu (which cannot be hidden). A page
    // that draws its own sign-in and account controls sets this to false.
    showTopBar: true,
    show1ClickModal: true,
    defaultTheme: currentTheme(),
    onThemeChanged,
    accountMenuItems: accountMenuItems(),
    networkSettings: networkSettings(),
  };
  w.clickSDKOptions = {
    appName,
    appId: CSPR_CLICK_APP_ID,
    contentMode: "iframe",
    providers: ["casper-wallet", "ledger", "metamask-snap"],
    chainName: NETWORK.chainName,
  };
  if (document.getElementById("csprclick-client")) return;
  const script = document.createElement("script");
  script.id = "csprclick-client";
  script.async = true;
  script.src = `https://cdn.cspr.click/ui/v${CSPR_CLICK_VERSION}/csprclick-client-${CSPR_CLICK_VERSION}.js`;
  document.head.appendChild(script);
}

/**
 * Sends a transaction: `gasCspr` is the most it may spend on fees (part of what is not used comes
 * back). Opens the wallet prompt; resolves when the transaction is processed or cancelled.
 * Progress arrives through `Handlers.onTransaction`.
 */
export async function send(
  gasCspr: number,
  call: () => Promise<TransactionResult>,
): Promise<TransactionResult> {
  setGas(BigInt(gasCspr) * MOTES_PER_CSPR);
  return call();
}

/**
 * Only for the generated client's getters (speculative execution, `VITE_SPECULATIVE_RPC_URL`):
 * they need a gas limit too, although nothing is paid. Reads through reader.ts need nothing.
 */
export function prepareRead(gasCspr = 5) {
  setGas(BigInt(gasCspr) * MOTES_PER_CSPR);
}

/**
 * Runs a read that may fail for an expected reason, and gives `fallback` instead. For a stored
 * field use `(await storage.read(...)) ?? fallback` instead: a field never written reads `null`.
 * This one hides every other failure of the read too (the network as well).
 */
export function readOr<T>(fallback: T, call: () => Promise<T>): Promise<T> {
  return call().catch(() => fallback);
}

/**
 * A failed read in words for the status line: which value, and why. Where the page reads from
 * is named when that is the problem (no answer, or the CSPR.click proxy refusing with 403: off
 * for this app id, or the method not on its list); otherwise the message is the node's or the
 * reader's (a field path or key the schema does not know, a getter that reverted).
 */
export function describeReadError(what: string, e: unknown): string {
  const text = e instanceof Error ? e.message : String(e);
  if (e instanceof NodeError && e.status === 403) {
    const fix =
      CSPR_CLICK_APP_ID === "csprclick-template"
        ? "the development app id has no proxy: build with VITE_CSPR_CLICK_APP_ID"
        : "turn on RPC node for this app id in console.cspr.build and allow the read methods";
    return `Could not read ${what}: the CSPR.click proxy refused (${fix})`;
  }
  return `Could not read ${what}: ${text}`;
}

/**
 * An `Address` for a client call, from any form a page meets: `account-hash-…` and `hash-…`, and
 * `entity-account-…` / `contract-package-…`, which is what `address.value` writes. The Odra 2.11
 * client cannot read the last two back (`VmError(Deserialization)`; 2.12 can), so they are turned
 * into the first two. A fresh object each time: a client call frees the `Address` passed to it.
 */
export const addr = (text: string) =>
  new Address(
    text
      .trim()
      .replace(/^entity-account-/, "account-hash-")
      .replace(/^contract-package-/, "hash-"),
  );

/** "12.5" -> 12_500_000_000 motes, without going through floating point. `null` if not a number. */
export function parseCspr(text: string): U512 | null {
  const match = /^(\d+)(?:[.,](\d{1,9}))?$/.exec(text.trim());
  if (!match) return null;
  const motes = BigInt(match[1]) * MOTES_PER_CSPR + BigInt((match[2] ?? "").padEnd(9, "0"));
  return U512.fromBigInt(motes);
}

/**
 * A CSPR amount read from storage (motes as text, `null` if never written) -> "12.50 CSPR".
 * Rounds down; no floating point.
 */
export function formatMotes(motes: string | null, precision = 2): string {
  if (motes === null) return "–";
  const value = BigInt(motes);
  const whole = value / MOTES_PER_CSPR;
  const fraction = (value % MOTES_PER_CSPR).toString().padStart(9, "0").slice(0, precision);
  return `${whole.toLocaleString("en-US")}${precision > 0 ? `.${fraction}` : ""} CSPR`;
}

/** Motes -> "12.50 CSPR". */
export const formatCspr = (motes: U512, precision = 2) =>
  `${motes.formatter(9).fmtWithPrecision(precision)} CSPR`;

/** Shortens a public key or hash for display. */
export const short = (text: string) =>
  text.length > 20 ? `${text.slice(0, 10)}…${text.slice(-6)}` : text;

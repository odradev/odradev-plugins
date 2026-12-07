// The page of the dapp. Everything specific to the contracts lives in this file; casper.ts and
// network.ts stay as they are.
import { AccountInfo, TransactionResult, __CONTRACT__WasmClient } from "contract-client";
import { Casper, currentAccount, prepareRead, short, startCasper } from "./casper";
import { contractUrl, transactionUrl } from "./network";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

let casper: Casper;
let contract: __CONTRACT__WasmClient;

function setStatus(text: string, kind: "" | "ok" | "err" = "", link?: string) {
  const status = $("status");
  status.className = kind;
  status.textContent = text;
  if (link) {
    const a = document.createElement("a");
    a.href = link;
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    a.textContent = " View in the explorer";
    status.append(a);
  }
}

/** Reads the contract and draws it. Called at start and after every successful transaction. */
async function refresh() {
  prepareRead();
  // Read entry points here, one `await contract.<getter>()` each, and put the values on the page.
  // A getter that reverts when the thing is not there goes through readOr() from ./casper:
  //   const metadata = await readOr([], () => contract.tokenMetadata(id));
  $("summary").textContent = "Connected to the contract.";
}

/**
 * The visitor signed in, switched account or signed out (`null`). CSPR.click's top bar shows the
 * account itself; parts of the page about the visitor ("your balance") are read in refresh().
 */
function onAccount(_account: AccountInfo | null) {
  if (contract) refresh().catch(console.error);
}

/** Turns a failed transaction into a sentence. Map the contract's error codes here. */
function describeError(result: TransactionResult): string {
  // switch (result.errorCode) { case __CONTRACT__Errors.Something: return "…"; }
  return result.error ?? "The transaction failed.";
}

function onTransaction(state: "sent" | "done" | "failed", result: TransactionResult) {
  const link = result.txHash ? transactionUrl(result.txHash) : undefined;
  if (state === "sent") setStatus("Transaction sent, waiting for the network…", "", link);
  if (state === "failed") setStatus(describeError(result), "err", link);
  if (state === "done") {
    setStatus("Done.", "ok", link);
    refresh().catch(console.error);
  }
}

/**
 * Runs a state-changing call, e.g. `transact(() => send(10, () => contract.doSomething(arg)))`.
 * Asks the user to connect first (the same wallet dialog as the top bar's sign-in); the wallet
 * then shows the transaction for approval.
 */
export async function transact(call: () => Promise<TransactionResult>) {
  if (!currentAccount()) {
    await casper.client.signIn();
    return;
  }
  try {
    setStatus("Confirm the transaction in your wallet…");
    const result = await call();
    if (result.isCancelled) setStatus("Cancelled.");
  } catch (e) {
    setStatus(String(e), "err");
  }
}

async function main() {
  casper = await startCasper("__TITLE__", { onAccount, onTransaction });
  const info = casper.contracts.get("__CONTRACT__");
  contract = new __CONTRACT__WasmClient(casper.client, info.address);

  const link = $<HTMLAnchorElement>("contract-link");
  link.textContent = short(info.package_hash);
  link.href = contractUrl(info.package_hash);

  // Wire the buttons and forms of the page to `transact(...)` here.

  await refresh();
}

main().catch((e) => {
  console.error(e);
  setStatus(`Could not start: ${e}`, "err");
});

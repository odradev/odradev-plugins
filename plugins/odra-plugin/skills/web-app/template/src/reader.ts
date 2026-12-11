// Reads contract state: the stored fields of a contract, straight from the node, decoded with the
// contract's schema file by odra-storage-reader. No wallet, no key, no simulated call.
//
// The node is reached through CSPR.click's proxy to CSPR.cloud (testnet, mainnet), turned on for
// the app id in console.cspr.build, or directly (a local NCTL node, `NETWORK.rpcUrl`).
import initReader, { StorageReader } from "contract-reader";
import { NETWORK } from "./network";

/** A field the contract stores, as `storage.fields()` lists it. */
export interface Field {
  /** Dotted path, as `read()` takes it: `balances`, `token.total_supply`. */
  path: string;
  /** Types of the keys `read()` needs after the path: one per mapping on the way. */
  keys: string[];
  /** The type of the value. */
  type: unknown;
}

export interface Storage {
  /**
   * The value of a stored field, as text: numbers in decimal (`"1000000000"`, motes for CSPR),
   * `true`/`false`, an address as `Key::Account(<hex>)` (`addressOf()` turns it into
   * `account-hash-<hex>`), an empty `Option` as `None`. `null` when nothing was ever written
   * there: an empty mapping entry, a field not set yet. `keys` are the keys of the mappings on
   * the path, in order; an address as `account-hash-…` / `hash-…` (`keyOf()`).
   */
  read(path: string, ...keys: string[]): Promise<string | null>;
  /** Every field that can be read, with the keys it needs. */
  fields(): Field[];
  /** The hash of the contract's current version: one read, which proves the node answers. */
  contractHash(): Promise<string>;
}

// The node's answer for a key that holds nothing.
const QUERY_FAILED = -32003;

/** The node (or the proxy in front of it) could not be reached or refused the request. */
export class NodeError extends Error {
  constructor(
    /** HTTP status, 0 when there was no answer. 403 from the proxy: off for the app id. */
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** The node answered with a JSON-RPC error, with its code. */
export class RpcError extends Error {
  constructor(
    readonly code: number,
    message: string,
  ) {
    super(message);
  }
}

let readerReady: Promise<unknown> | undefined;

/**
 * Opens the storage of a deployed contract: `name` as in Odra.toml (its schema is
 * `schemas/<name>.json`, copied by sync-contracts.sh), `packageHash` from contracts.<chain>.json.
 */
export async function openStorage(name: string, packageHash: string): Promise<Storage> {
  readerReady ??= initReader();
  await readerReady;
  const response = await fetch(`./schemas/${name}.json`);
  if (!response.ok) throw new Error(`No schema file for ${name}: run sync-contracts.sh`);
  const reader = new StorageReader(await response.text());

  // The storage belongs to the current version of the contract in the package.
  let contractHash: Promise<string> | undefined;
  const currentContract = () =>
    (contractHash ??= rpc("query_global_state", { state_identifier: null, key: packageHash, path: [] })
      .then((result) => reader.currentContractHash(result.stored_value))
      .catch((e) => {
        contractHash = undefined;
        throw e;
      }));

  return {
    fields: () => reader.readableFields(),
    contractHash: currentContract,
    async read(path, ...keys) {
      const location = reader.locate(path, keys);
      const contract = await currentContract();
      try {
        const result =
          location.kind === "named_key"
            ? await rpc("query_global_state", { state_identifier: null, key: contract, path: [location.name] })
            : await rpc("state_get_dictionary_item", {
                state_root_hash: (await rpc("chain_get_state_root_hash", [])).state_root_hash,
                dictionary_identifier: {
                  ContractNamedKey: {
                    key: contract,
                    dictionary_name: location.dictionaryName,
                    dictionary_item_key: location.dictionaryItemKey,
                  },
                },
              });
        return reader.decode(result.stored_value.CLValue, location);
      } catch (e) {
        if (e instanceof RpcError && e.code === QUERY_FAILED) return null;
        throw e;
      }
    },
  };
}

/**
 * The key of an address for `read()`: `account-hash-…` / `hash-…`, from any form a page meets,
 * also `entity-account-…` / `contract-package-…` (what `Address.value` writes).
 */
export const keyOf = (address: string) =>
  address
    .trim()
    .replace(/^entity-account-/, "account-hash-")
    .replace(/^contract-package-/, "hash-");

/**
 * An address read from storage, as the rest of the page writes it: the reader returns
 * `Key::Account(<hex>)` / `Key::Hash(<hex>)`, this gives `account-hash-<hex>` / `hash-<hex>`
 * (what `keyOf()`, `addr()` and `addressUrl()` take). `null` for an empty `Option` (`None`) or
 * nothing stored.
 */
export function addressOf(value: string | null): string | null {
  if (value === null || value === "None") return null;
  const match = /^Key::(Account|Hash)\(([0-9a-f]{64})\)$/.exec(value);
  if (!match) return value;
  return `${match[1] === "Account" ? "account-hash-" : "hash-"}${match[2]}`;
}

/** Where the page reads from, for error messages. */
export function nodeName(): string {
  return NETWORK.rpcUrl ? new URL(NETWORK.rpcUrl).host : "CSPR.click's CSPR.cloud proxy";
}

/** One JSON-RPC call to the node; resolves with `result`, rejects with an `RpcError` or the HTTP error. */
export async function rpc(method: string, params: unknown): Promise<any> {
  const { url, headers } = await endpoint();
  let response: Response;
  try {
    response = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
  } catch (e) {
    throw new NodeError(0, `no answer from ${nodeName()} (${e})`);
  }
  const text = await response.text();
  if (!response.ok) {
    // 403 from the proxy: it is off for this app id, or the method is not on its list.
    throw new NodeError(response.status, `${nodeName()} answered ${response.status} to ${method}: ${text.slice(0, 200)}`);
  }
  const body = JSON.parse(text);
  if (body.error) throw new RpcError(body.error.code, `${method}: ${body.error.message} ${body.error.data ?? ""}`);
  return body.result;
}

// CSPR.click is loaded by casper.ts; its proxy exists once the script has started.
const csprClickLoaded = new Promise<void>((resolve) => {
  if ((window as any).csprclick) resolve();
  else window.addEventListener("csprclick:loaded", () => resolve(), { once: true });
});

async function endpoint(): Promise<{ url: string; headers: Record<string, string> }> {
  if (NETWORK.rpcUrl) return { url: `${NETWORK.rpcUrl}/rpc`, headers: {} };
  await csprClickLoaded;
  // Asked for every call rather than kept, so the page always sends the token CSPR.click holds now.
  const proxy = (window as any).csprclick.getCsprCloudProxy();
  return { url: proxy.RpcURL, headers: { Authorization: proxy.RpcDigestToken } };
}

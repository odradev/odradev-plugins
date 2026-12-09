#!/usr/bin/env node
// Check, without a browser, that the page can read the deployed contract: the same storage
// reader, schema file and contract address as src/reader.ts, against a node the CLI uses.
//
// Usage (from the Odra project root):
//   node check-reads.mjs <Contract> --fields [--network testnet|mainnet|nctl]
//   node check-reads.mjs <Contract> <path>[=<key>,<key>] [...] [--network testnet|mainnet|nctl]
//   e.g. node check-reads.mjs DailyAuction --fields
//        node check-reads.mjs DailyAuction current_round min_bid bids=account-hash-9918…
// `--fields` lists the paths that can be read and the keys each needs. Keys are written like the
// CLI's: `account-hash-…` / `hash-…` for an address, `a:b` for a pair.
// The node: ODRA_CASPER_LIVENET_NODE_ADDRESS (and CSPR_CLOUD_AUTH_TOKEN, if set) of
// testnet.env / mainnet.env, else the public node of the network; NCTL: http://localhost:11101.
// The page itself reads through CSPR.click's proxy instead, which only a browser can use
// (check-page.mjs). Exit code 0 if every read answered.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const args = process.argv.slice(2);
const networkFlag = args.indexOf("--network");
const network = networkFlag >= 0 ? args.splice(networkFlag, 2)[1] : "testnet";
const [contractName, ...reads] = args;
if (!contractName || reads.length === 0) {
  console.error("Usage: node check-reads.mjs <Contract> (--fields | <path>[=<key>,...] ...) [--network testnet|mainnet|nctl]");
  process.exit(1);
}
const NETWORKS = {
  testnet: { chainName: "casper-test", env: "testnet.env", node: "https://node.testnet.casper.network" },
  mainnet: { chainName: "casper", env: "mainnet.env", node: "https://node.mainnet.casper.network" },
  nctl: { chainName: "casper-net-1", node: "http://localhost:11101" },
};
const net = NETWORKS[network];
if (!net) {
  console.error(`Unknown network "${network}" (expected testnet, mainnet or nctl)`);
  process.exit(1);
}

// The node and the CSPR.cloud token, from the env file the CLI uses.
const env = {};
if (net.env && existsSync(net.env)) {
  for (const line of readFileSync(net.env, "utf8").split("\n")) {
    const match = /^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (match) env[match[1]] = match[2].replace(/^"(.*)"$/, "$1");
  }
}
const node = (env.ODRA_CASPER_LIVENET_NODE_ADDRESS ?? net.node).replace(/\/(rpc)?$/, "");
const headers = { "content-type": "application/json" };
if (env.CSPR_CLOUD_AUTH_TOKEN) headers.authorization = env.CSPR_CLOUD_AUTH_TOKEN;

async function rpc(method, params) {
  const response = await fetch(`${node}/rpc`, {
    method: "POST",
    headers,
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`${node} answered ${response.status}: ${text.slice(0, 200)}`);
  const body = JSON.parse(text);
  if (body.error) {
    const error = new Error(`${method}: ${body.error.message} ${body.error.data ?? ""}`);
    error.code = body.error.code;
    throw error;
  }
  return body.result;
}

// The reader package: <project>_reader/pkg-web, built by build-client.sh.
const readerDir = readdirSync(".").find((d) => d.endsWith("_reader") && existsSync(join(d, "pkg-web")));
if (!readerDir) {
  console.error("No <project>_reader/pkg-web here. Run build-client.sh from the Odra project root first.");
  process.exit(1);
}
const pkg = resolve(readerDir, "pkg-web");
const js = readdirSync(pkg).find((f) => f.endsWith(".js") && !f.endsWith("_bg.js"));
const wasm = readdirSync(pkg).find((f) => f.endsWith("_bg.wasm"));
const reader = await import(pathToFileURL(join(pkg, js)).href);
await reader.default({ module_or_path: readFileSync(join(pkg, wasm)) });

// The schema: the build writes it to resources/casper_contract_schemas.
const schemaDir = "resources/casper_contract_schemas";
const schemaFile = existsSync(schemaDir)
  ? readdirSync(schemaDir).find(
      (f) => f.endsWith("_schema.json") && JSON.parse(readFileSync(join(schemaDir, f), "utf8")).contract_name === contractName,
    )
  : undefined;
if (!schemaFile) {
  console.error(`No schema of ${contractName} in ${schemaDir}. Run build-client.sh (it writes the schemas).`);
  process.exit(1);
}
const storage = new reader.StorageReader(readFileSync(join(schemaDir, schemaFile), "utf8"));

if (reads[0] === "--fields") {
  console.log(`${contractName}: fields that can be read (path, then the keys it needs)`);
  for (const field of storage.readableFields()) {
    const keys = field.keys.length ? `=${field.keys.map((k) => `<${JSON.stringify(k)}>`).join(",")}` : "";
    console.log(`  ${field.path}${keys}   ${JSON.stringify(field.type)}`);
  }
  process.exit(0);
}

const contractsFile = `resources/${net.chainName}-contracts.toml`;
const toml = existsSync(contractsFile) ? readFileSync(contractsFile, "utf8") : "";
const entry = toml.split("[[contracts]]").find((block) => new RegExp(`name\\s*=\\s*"${contractName}"`).test(block));
const packageHash = entry && /package_hash\s*=\s*"([^"]+)"/.exec(entry)?.[1];
if (!packageHash) {
  console.error(`${contractName} is not in ${contractsFile}. Deploy it first.`);
  process.exit(1);
}

console.log(`${contractName} ${packageHash} on ${net.chainName}, through ${node}`);
let contractHash;
try {
  const pkgValue = await rpc("query_global_state", { state_identifier: null, key: packageHash, path: [] });
  contractHash = storage.currentContractHash(pkgValue.stored_value);
} catch (e) {
  console.log(`  FAILED to read the contract package: ${e?.message ?? e}`);
  process.exit(1);
}

let failed = 0;
for (const read of reads) {
  const [path, keyList] = read.split("=");
  const keys = keyList ? keyList.split(",") : [];
  try {
    const location = storage.locate(path, keys);
    let result;
    try {
      result =
        location.kind === "named_key"
          ? await rpc("query_global_state", { state_identifier: null, key: contractHash, path: [location.name] })
          : await rpc("state_get_dictionary_item", {
              state_root_hash: (await rpc("chain_get_state_root_hash", [])).state_root_hash,
              dictionary_identifier: {
                ContractNamedKey: {
                  key: contractHash,
                  dictionary_name: location.dictionaryName,
                  dictionary_item_key: location.dictionaryItemKey,
                },
              },
            });
    } catch (e) {
      if (e.code === -32003) {
        console.log(`  ${read}: null (never written)`);
        continue;
      }
      throw e;
    }
    console.log(`  ${read}: ${storage.decode(result.stored_value.CLValue, location)}`);
  } catch (e) {
    console.log(`  ${read}: FAILED - ${e?.message ?? e}`);
    failed++;
  }
}
process.exit(failed ? 1 : 0);

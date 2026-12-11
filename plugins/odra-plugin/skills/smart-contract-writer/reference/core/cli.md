# Odra CLI

The `odra-cli` crate lets you build command-line clients for deployed contracts.
Instead of crafting raw `casper-client` calls, you invoke contract methods by
name with typed arguments. Every generated project has one in `bin/cli.rs` (`cli/cli.rs` in a
workspace), built as the `<project>_cli` binary.

## Setup

A generated project already has this. By hand, add to `Cargo.toml` (outside wasm — `odra-cli`
brings the livenet backend with it, no `livenet` feature is needed):

```toml
[target.'cfg(not(target_arch = "wasm32"))'.dependencies]
odra-cli = { version = "2.12.0", default-features = false }

[[bin]]
name = "my_project_cli"
path = "bin/cli.rs"
test = false
```

Run it with `cargo run --bin my_project_cli -- <command>`. The examples below write `odra_cli`
for the binary name.

## `OdraCli` Builder

```rust
OdraCli::new()
    .about("My project CLI")
    .deploy(ContractsDeployScript)                  // deploy script
    .contract::<MyToken>()                          // expose contract entry points as commands
    .named_contract::<MyToken>("token".to_string()) // expose with custom name
    .scenario(CheckBalance)                         // register a scenario
    .build()
    .run();
```

## DeployScript

Every app needs exactly one deploy script that implements the `DeployScript` trait. It defines how
contracts are deployed and initialized.

```rust
use odra_cli::{deploy::DeployScript, DeployedContractsContainer};
use odra::host::HostEnv;

pub struct ContractsDeployScript;

impl DeployScript for ContractsDeployScript {
    fn deploy(
        &self,
        env: &HostEnv,
        container: &mut DeployedContractsContainer,
    ) -> Result<(), odra_cli::deploy::Error> {
        todo!()
    }
}
```

### Constructor arguments from the environment

Values that differ between a test deployment and the real one (durations, prices) are read from
environment variables with the production value as the default. Variables of the shell that runs
the CLI are visible (`ROUND_DURATION_MS=300000 cargo run --bin my_project_cli -- deploy`):

```rust
fn env_or<T: std::str::FromStr>(name: &str, default: T) -> T {
    std::env::var(name).ok().and_then(|v| v.parse().ok()).unwrap_or(default)
}

// in `deploy`:
let round_duration = env_or("ROUND_DURATION_MS", 24 * 60 * 60 * 1000u64);
```

Log the values the script used (`odra_cli::log(format!(..))`): nothing else records them.

## cspr! Macro

`cspr!(amount)` converts CSPR to motes. With a literal it is a constant expression
(`cspr!(350)` is `350_000_000_000`, `cspr!(2.5)` is `2_500_000_000`), so it can initialise a
`const`:

```rust
use odra_cli::cspr;

const DEPLOY_GAS: u64 = cspr!(350);
env.set_gas(cspr!(1.5));
```

## `load_or_deploy` Pattern

In your deploy script, use `ContractType::load_or_deploy(env, args, container, gas)`.
On first run it deploys and saves the address. On subsequent runs it loads the existing
contract from `resources/<chain>-contracts.toml`:

```rust
use odra_cli::DeployerExt;

fn deploy(&self, env: &HostEnv, container: &mut DeployedContractsContainer)
    -> Result<(), Error>
{
    let _token = MyToken::load_or_deploy(
        env,
        MyTokenInitArgs {
            name: "My Token".to_string(),
            symbol: "MTK".to_string(),
            decimals: 18,
            initial_supply: Some(1_000_000.into()),
        },
        container,
        cspr!(350),   // gas budget in motes; cspr!(350) = 350 CSPR
    )?;
    Ok(())
}
```

### Deploy upgradable — decide at the first deploy

`load_or_deploy` calls `try_deploy`, which installs a **locked** package: Casper refuses to upgrade it
for good (`A locked contract cannot be upgraded`), so the only way forward is a redeploy under a new
address. If the contract may ever need an upgrade — and most do — install it upgradable with
`load_or_deploy_with_cfg` (the second argument is an optional custom package name):

```rust
use odra::host::InstallConfig;
use odra_cli::DeployerExt;

let _token = MyToken::load_or_deploy_with_cfg(
    env,
    None,
    MyTokenInitArgs { /* .. */ },
    InstallConfig::upgradable::<MyToken>(),
    container,
    cspr!(350),
)?;
```

Prefer this form in generated deploy scripts unless the user explicitly wants an immutable contract.
Before promising an upgrade of an already deployed contract, read its deploy script: a plain
`load_or_deploy` or `try_deploy` means it is locked.

## Loading a deployed contract elsewhere

Outside a deploy script — a plain livenet binary, a scenario that needs a contract the container
does not hold — `ContractLoaderExt` (2.10) reads the same file, so no package hash is pasted around:

```rust
use odra_cli::ContractLoaderExt;

// resources/contracts.toml, or resources/<chain>-contracts.toml when ODRA_CASPER_LIVENET_CHAIN_NAME is set
let token = MyToken::load_from_default_file(&env)?;
// any file, relative to the project root
let token = MyToken::load_from_file(&env, "resources/casper-test-contracts.toml")?;
// a contract registered under a custom name
let token = MyToken::load_from_file_named(&env, "resources/contracts.toml", Some("token-2".into()))?;
```

A missing or malformed file is an error, as is a contract that is not in it.

## Writing a Scenario

A scenario is a named set of actions against deployed contracts. Implement both
`Scenario` and `ScenarioMetadata` traits:

```rust
use odra_cli::{
    scenario::{Args, Error, Scenario, ScenarioMetadata},
    CommandArg, ContractProvider, DeployedContractsContainer,
};
use odra::schema::casper_contract_schema::NamedCLType;

pub struct CheckBalanceScenario;

impl Scenario for CheckBalanceScenario {
    fn args(&self) -> Vec<CommandArg> {
        vec![
            CommandArg::new("account", "Account address to check", NamedCLType::Key)
                .required(),
        ]
    }

    fn run(
        &self,
        env: &HostEnv,
        container: &DeployedContractsContainer,
        args: Args,
    ) -> Result<(), Error> {
        let token = container.contract_ref::<MyToken>(env)?;
        let account: Address = args.get_single::<Address>("account")?;
        env.set_gas(50_000_000);
        let balance = token.try_balance_of(&account)?;
        odra_cli::log(format!("Balance: {}", balance));
        Ok(())
    }
}

impl ScenarioMetadata for CheckBalanceScenario {
    const NAME: &'static str = "check-balance";
    const DESCRIPTION: &'static str = "Check the token balance of an account";
}
```

Arguments support `CommandArg::new()`, `.list()` for multi-value, and `.required()` for mandatory
arguments. Prefer returning a `scenario::Error` over `assert!`: a returned error is reported as a
failed command, a panic tears the CLI down.

### Events in a scenario

A scenario does not capture events by default (on livenet that would cost node requests after
every call), so `last_call()` of a call made in a scenario has no events. Opt in per scenario:

```rust
impl Scenario for RenameScenario {
    fn captures_events(&self) -> bool { true }

    fn run(&self, env: &HostEnv, container: &DeployedContractsContainer, args: Args) -> Result<(), Error> {
        let mut dog = container.contract_ref::<DogContract>(env)?;
        dog.try_rename(args.get_single::<String>("name")?)?;
        if !dog.last_call().emitted("NameChanged") {
            return Err(Error::OdraError { message: "no NameChanged event".to_string() });
        }
        Ok(())
    }
}
```

## Commands

Besides `deploy`, `contract` and `scenario`, which you register yourself, every CLI gets these
built in. A contract from a dependency crate (`fqn = "odra_modules::dapp::OwnedDappRegistry"` in
`Odra.toml`) is registered like any other (`.contract::<OwnedDappRegistry>()`) and appears under
its struct name.

| Command | What it does |
|---|---|
| `deploy` | runs the deploy script; writes `resources/<chain>-contracts.toml` |
| `contract <Name> <method> [--arg v..] [--gas ..]` | calls an entry point (also `new_contract` / `upgrade_child_contract` of a factory); `#[odra(offchain)]` functions are listed too and take no `--gas` |
| `scenario <name> [--arg v..]` | runs a registered scenario |
| `upgrade <Name> --gas .. [--<arg> <value>..]` | upgrades the contract from the contracts file with `wasm/<Name>.wasm`, calling its `upgrade` entry point; the arguments of `upgrade` are flat flags named after its parameters (2.10) |
| `upgrade-children <Factory> --gas .. [--upgrade args] [--batch-size N]` | upgrades every child of a factory with the factory's current code, one transaction per batch (2.10) |
| `status` | lists deployed contracts and their registration status |
| `inspect <Name>` | prints the entry points, arguments and types of a contract |
| `storage <Name> [<dotted.path>] [--key k..]` | reads the storage of a contract without calling it; without a path prints the storage layout (2.10) |
| `print-events <Name> [-n N]` | the most recent events of a contract |
| `transfer --to <addr> --amount <motes or 'X.Y cspr'>` | native CSPR transfer from the caller; `--amount 5` is 5 motes, write `5cspr` for 5 CSPR |
| `whoami` | the caller's account address and public key |
| `config` | the resolved livenet configuration; never prompts, shows what is missing |
| `completions <shell>` | shell completion script |
| `repl` | interactive session that keeps the host environment warm |

Global options:

| Option | Description |
|---|---|
| `-c, --contracts-toml <PATH>` | alternative contracts file, relative to the project root |
| `--json` | machine-readable output for read commands; errors and progress stay plain text, so parse the last JSON object in stdout |
| `--state-root-hash <HEX>` | answer every read from the chain state at that root; `deploy`, `transfer` and mutating calls fail while it is set (2.10) |

`contract` call options: `--gas <motes or 'X.Y cspr'>` (also `400cspr`), `--attached_value <motes
or 'X.Y cspr'>` for payable entry points, `-p, --print-events`.

Since Odra 2.12 every amount takes the same notation (odra#926): a plain whole number is taken as
it is, and `X.Y cspr` (`20cspr`, `2.5 cspr`, any case) is CSPR converted to motes. That holds for the
two options above, `transfer --amount`, and entry point and init arguments of every unsigned type from `U32` up
(`--amount 20cspr` for a `U512`), also struct fields, list elements and `some:<value>`; the help
shows such a type as `DECIMAL|<X.Y>cspr`. A decimal without the suffix (`--gas 2.5`, `--amount 2.5`)
is refused with a hint to add `cspr`; on 2.11 it was read as CSPR. A whole number of motes in
`--attached_value` may exceed `u64`.
A `U256`/`U128` token amount without the suffix is a plain integer in the token's smallest unit
(with 18 decimals, 1 token is `1000000000000000000`). On Odra 2.11 only `--gas` and
`--attached_value` take the suffix, and a `U512` argument is raw motes.

Examples:

```sh
cargo run --bin odra_cli -- contract DogContract rename --new_name "Doggy" --gas 2500000000
cargo run --bin odra_cli -- upgrade DogContract --gas 400cspr
cargo run --bin odra_cli -- upgrade Flipper --registry hash-0878bb…9300f21 --gas 400cspr   # `upgrade(&mut self, registry: Address)`
cargo run --bin odra_cli -- upgrade-children CounterFactory --new_value 42 --gas 900cspr --batch-size 10
cargo run --bin odra_cli -- storage DogContract name
cargo run --bin odra_cli -- --state-root-hash <hex> contract DogContract name
```

`--help` (of any subcommand), `--version`, `completions` and `config` work without a livenet
configuration; the network commands ask for a missing `ODRA_CASPER_LIVENET_*` value and retry.

### `upgrade` prerequisites and options

The contract must have been installed upgradable (`InstallConfig::upgradable`, see above); a locked
package fails with `A locked contract cannot be upgraded`. Run it as the account that installed the
contract (it holds the upgrade rights). `upgrade <Name> --help` lists the flags, named after the
parameters of the contract's `upgrade` entry point. An `Address` argument takes a `hash-…` package
hash or an `account-hash-…`; the hash of another deployed contract is in `status` or in the contracts
file — there is no automatic handoff, the user copies it.

The remaining options map to the fields of `UpgradeConfig`: `--force-create-upgrade-group` (contracts deployed with
Odra 2.2 or earlier, or not with Odra at all), `--allow-key-override [BOOL]` (default true),
`--package-named-key <NAME>` (default: the contract's name, or the `named_contract` name). The
package hash does not change, so the contracts file stays as it is. `upgrade` is no longer listed
among the entry points of the `contract` command.

## Deployment strategies

| Method | Behavior |
|---|---|
| `Contract::try_deploy()` | Deploy every time |
| `Contract::try_deploy_with_cfg()` | Deploy with custom `InstallConfig` |
| `Contract::try_upgrade(env, address, args)` | Upgrade a deployed, upgradable contract |
| `Contract::try_upgrade_with_runtime_args(..)` | Same, with upgrade arguments composed at runtime (2.10) |
| `DeployerExt::load_or_deploy()` | Deploy once (**locked**, cannot be upgraded), then load from the contracts file on subsequent runs |
| `DeployerExt::load_or_deploy_with_cfg(env, None, args, InstallConfig::upgradable::<T>(), container, gas)` | Same, installed upgradable |

Only `InstallConfig::upgradable::<ContractType>()` makes a contract upgradable. Since 2.10,
`#[odra::module(name = "..")]` also names the key the package hash is stored under
(`<name>_package_hash`).

## Contract file format

Default location: `resources/contracts.toml`, or `resources/<chain>-contracts.toml` when
`ODRA_CASPER_LIVENET_CHAIN_NAME` is set, so networks never overwrite each other.

```toml
last_updated = "2025-07-03T10:33:55Z"

[[contracts]]
name = "DogContract"
package_hash = "hash-..."
```

## Environment Variables

The livenet backend reads them from the process environment, from `<name>.env` when
`ODRA_CASPER_LIVENET_ENV=<name>` is set, and from `.env` for anything still missing. A generated
project ships `.env.sample` preset for a local NCTL node; `.gitignore` covers `.env`, `*.env` and
`secret_key*.pem`.

```env
# required
ODRA_CASPER_LIVENET_SECRET_KEY_PATH=secret_key.pem
ODRA_CASPER_LIVENET_NODE_ADDRESS=http://localhost:11101
ODRA_CASPER_LIVENET_EVENTS_URL=http://localhost:18101/events
ODRA_CASPER_LIVENET_CHAIN_NAME=casper-net-1
# optional
# ODRA_CASPER_LIVENET_KEY_1=secret_key_1.pem      # env.get_account(1), _2 for (2), ...
# CSPR_CLOUD_AUTH_TOKEN=
# ODRA_LOG_LEVEL=info                              # none, error, warn, info, debug
# ODRA_CASPER_LIVENET_STATE_ROOT_HASH=             # pin every read to a past state; refuses transactions
# ODRA_MAX_THREADS=8                               # worker threads of HostEnv::concurrently
```

| Variable | Description |
|---|---|
| `SECRET_KEY_PATH` | Required. Path to PEM file for signing transactions (account 0) |
| `NODE_ADDRESS` | Required. RPC endpoint of the Casper node |
| `EVENTS_URL` | Required. The node's SSE event stream; every transaction waits there for its result |
| `CHAIN_NAME` | Required. `casper-net-1` (nctl), `casper-test` (testnet), `casper` (mainnet) |

`env()` panics without one of the four (`env_safe()` returns `EnvVariableNotSet`). There is no
livenet without an event stream: with a wrong or dead `EVENTS_URL`, Odra 2.11 sends the transaction
and then fails (a stream error, or a timeout after 120 s); with odra#776 fixed (2.12) the call fails
before the transaction is sent.

## Network Differences

| Network | `CHAIN_NAME` | `NODE_ADDRESS` | `EVENTS_URL` |
|---|---|---|---|
| nctl (local, `/odra-plugin:setup-nctl`) | `casper-net-1` | `http://localhost:11101` | `http://localhost:18101/events` |
| Testnet, public node | `casper-test` | `https://node.testnet.casper.network` | `https://node.testnet.casper.network/events` |
| Testnet, CSPR.cloud | `casper-test` | `https://node.testnet.cspr.cloud` | `https://node-sse.testnet.cspr.cloud/events` |
| Mainnet, public node | `casper` | `https://node.mainnet.casper.network` | `https://node.mainnet.casper.network/events` |
| Mainnet, CSPR.cloud | `casper` | `https://node.cspr.cloud` | `https://node-sse.cspr.cloud/events` |
| A peer (`deploy-to-livenet/scripts/discover-node.sh`) | as above | `http://<node-ip>:7777` | `http://<node-ip>:9999/events` |

The public nodes are run by the Casper Association and need no registration. CSPR.cloud needs a
token (`CSPR_CLOUD_AUTH_TOKEN`, free at <https://console.cspr.build>) and answers
`401 authorization is not provided` without it. Odra 2.12 sends the token to the node and the event
stream (odra#904); **Odra 2.11 does not** (odra#903), so with 2.11 use the public node or a peer.

The plugin's `setup-nctl` skill extracts the NCTL keys to `.node-keys/secret_key.pem` (user-1) and
`.node-keys/secret_key_1.pem` (user-2) and writes `nctl.env`.

## Livenet behaviour worth knowing (2.10)

- A deploy or upgrade whose `init`/`upgrade` reverts returns the contract's own error, as in tests;
  out of gas is `OutOfGas`. `ContractDeploymentError` is left for a deployment that never ran
  (wasm not found, gas not set, node unreachable).
- Errors are named from the schemas in `resources/casper_contract_schemas/` (the called contract's
  schema first) — keep them current with `cargo odra schema`.
- Getters and `#[odra(offchain)]` functions run **your local code** against the chain state; a
  revert comes back from `try_*` as `Err`. Consequence: they do not prove which version is on chain.
  After a failed upgrade, a getter that only exists in the new code still answers locally (e.g.
  `DappRegistryNotSet` instead of `No such method`). A mutating call is executed by the node and
  fails with `No such method` on old code; the upgrade's own transaction result is the proof.
- `env.gas_report()` and `env.last_call_gas_cost()` work; reads are cached per state root hash and
  retried with backoff on HTTP 429.

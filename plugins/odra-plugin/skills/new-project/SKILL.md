---
name: new-project
description: >
  Scaffold a new Odra project with `cargo odra new`, or add Odra to an existing
  empty directory with `cargo odra init`. Use when the user says "new odra
  project", "create a project", "start a project", "scaffold", "set up odra",
  "init odra", or asks for a contract when no Odra project exists yet.
allowed-tools: Bash(cargo odra *), Bash(${CLAUDE_SKILL_DIR}/../test-contracts/scripts/*), Bash(ls *), Bash(cat *), Bash(grep *), Read, Edit, AskUserQuestion, WebFetch
---

# Create a new Odra project

**Never hand-write an Odra project.** Always scaffold with `cargo odra new`. A project has
interlocking pieces — `Odra.toml`, `build.rs`, three `[[bin]]` targets, a pinned
`rust-toolchain.toml`, a `cfg(not(target_arch = "wasm32"))` dependency section — and hand-rolling
them produces a project that looks right and fails in non-obvious ways. The template is the source
of truth.

---

## Step 1 — Check there is no project already

```bash
ls Odra.toml
```

If `Odra.toml` exists, this is already an Odra project: stop, and use `smart-contract-writer` to add
a contract instead.

---

## Step 2 — Choose a template

```bash
cargo odra list-templates
```

Use the output, not memory — the set changes between releases. As of Odra 2.12 it is:

| Template    | Use when |
| ---         | --- |
| `full`      | Default. One crate, a sample `Flipper` contract, tests, and a CLI binary. |
| `blank`     | You want the wiring but none of the sample code. |
| `workspace` | Several contract crates plus a shared `cli` crate. |
| `cep18`     | Starting from a fungible token (CEP-18). |
| `cep95`     | Starting from an NFT (CEP-95). |

If the user has not said which they want, ask with `AskUserQuestion` — but pick `full` without asking
when they just said "a new project" and are clearly getting started.

---

## Step 3 — Scaffold

Pass a name that is already a valid Rust package name — lowercase, underscores, no hyphens:

```bash
cargo odra new --name my_project --template full
```

:::note
The directory is named **verbatim** from `--name`, while the Cargo package name is normalized.
`--name my-project` therefore creates `my-project/` containing a package called `my_project`, and
every `cd my_project` afterwards fails. Passing an underscore name keeps the two identical.
:::

To scaffold into the current directory instead, use `cargo odra init` with the same flags. It
refuses a directory with anything in it, hidden entries included: a `.claude/` folder (Claude Code's
project settings, e.g. from installing this plugin for the project) is enough to get
`Current directory is not empty`. Then scaffold with `cargo odra new` and work inside the new
directory: `cd` into it and run every later command there. Do not move its files up: the scaffold
has its own `.git`, which Claude Code treats as a sensitive path (moving it needs the user's
approval, and without it the project is left half-moved).

Other flags worth knowing:
- `-s, --source` — pin the Odra version: a crates.io version, a git branch, a commit, or a local path
  (`-s ../odra`). Without it, `cargo odra` takes the version of the **latest GitHub release** of
  `odradev/odra` (cargo-odra 0.2.x reads the `releases/latest` redirect, so it no longer hits the
  rate-limited GitHub API).
- `-r, --repo-uri` — a different template repository.

### Check the Odra version it picked

```bash
grep -m1 '^odra = ' my_project/Cargo.toml
```

The plugin's bundled reference targets **Odra 2.12**. The GitHub release can lag the crates.io
release by a few days, and then the default scaffold pins the previous version. If the generated
`odra` dependency is older than `2.12.0`, delete the directory and regenerate with the version
pinned:

```bash
cargo odra new --name my_project --template full -s 2.12.0
```

It matters: the `cep95` template of 2.10 ships `mint` and `burn` entry points anyone can call, and
the web client generated for a 2.10 project hangs on reads of a mapping nobody has written to yet
(`web-app` refuses to build it).

---

## Step 4 — Verify it works before writing any code

```bash
cargo odra test
```

The first run is slow: the project pins a **nightly** toolchain via `rust-toolchain.toml`, and
rustup downloads it on demand. Later runs are seconds.

If this fails, it is an environment problem, not a code problem — run `/odra-plugin:check-env` and
install whatever it names. Do not start editing the generated code to make a failing build pass.

---

## Step 5 — Add scenario tests

By default a project made with this plugin tests its contracts with scenarios people can read
(BDD: `When Alice bids 10 CSPR` / `Then Bob owns NFT 0`). The templates do not ship them, so add
them now:

```bash
${CLAUDE_SKILL_DIR}/../test-contracts/scripts/add-bdd.sh              # single crate, from the project root
${CLAUDE_SKILL_DIR}/../test-contracts/scripts/add-bdd.sh <crate-dir>  # workspace: each contract crate
cargo odra test                                                       # the sample feature passes
```

Skip it only if the user asked for plain Rust tests. How scenarios are written:
[`bdd.md`](../smart-contract-writer/reference/bdd.md).

The sample `tests/features/example.feature` only proves the setup works: it moves CSPR between
Alice and Bob and calls no contract, so its green run tests nothing of the project. When the user
asked for the template's contract itself (a token from `cep18`, an NFT from `cep95`), write its
scenarios now, before reporting the project as tested: the contract in `TestWorld` and a `Given`
that deploys it, `tests/features/<contract>.feature` with its main rules (for a CEP-18 token: the
initial supply, a transfer, a transfer over the balance fails, `approve` + `transfer_from`, a
`transfer_from` over the allowance fails) and their steps, then delete `example.feature`. With
`full` or `blank` the sample stays until the user's first contract has a feature.

---

## Step 6 — Orient the user

Point out what was generated and what each piece is for (the `full` template; `blank`, `cep18` and
`cep95` have the same layout):

- `src/` — your contracts. Every new module needs `pub mod <name>;` in `src/lib.rs`.
- `tests/features/` — the scenarios: what the contracts must do, in plain sentences. `tests/steps/`
  and `tests/common/` turn the sentences into calls. The template's sample contract still has a
  Rust `#[test]` in `src/`; new rules go into scenarios.
- `Odra.toml` — the list of contracts to build to wasm. Each entry's `fqn` is the Rust path to the
  struct (`<module>::<Struct>`, or `<crate>::<module>::<Struct>` in a workspace; since 2.10 the
  first segment may also be a dependency crate, e.g. `odra_modules::erc20::Erc20`). A contract
  missing from here still passes OdraVM tests but never produces a wasm file.
- `bin/build_contract.rs`, `bin/build_schema.rs` — generated tooling; do not edit. Their
  `odra::link_contract_crates!();` line links the dependency crates `Odra.toml` lists contracts of.
- `bin/cli.rs` — your deploy script and scenarios; this one *is* meant to be edited. It builds the
  `<project>_cli` binary: `cargo run --bin my_project_cli -- deploy`. **The template deploys with
  `load_or_deploy`, which installs a locked package that can never be upgraded.** If the contracts
  may ever need an upgrade, switch it to
  `load_or_deploy_with_cfg(env, None, args, InstallConfig::upgradable::<Contract>(), container, gas)`
  before the first deployment that matters (`smart-contract-writer` does this when it edits the
  script).
- `.env.sample` — livenet configuration for the CLI, preset for a local NCTL node. Copy it to
  `.env` (or `<name>.env`, selected with `ODRA_CASPER_LIVENET_ENV=<name>`) and fill in the key path.
  `.gitignore` already ignores `.env`, `*.env` and `secret_key*.pem`.
- `AGENTS.md` and `CLAUDE.md` — instructions for AI agents working in the project. `CLAUDE.md` just
  imports `AGENTS.md`, which asks for this plugin to be installed, so nothing to do here.
- `build.rs`, `rust-toolchain.toml` — leave alone.
- `README.md`, `CHANGELOG.md` — the project's own; keep them current.
- `wasm/` — appears only after `cargo odra build` or `cargo odra test -b casper`.

In the `workspace` template, contracts live in `<crate>/src/`, the CLI in `cli/cli.rs`, and the
shared `wasm/` directory is at the workspace root (Odra 2.10 looks for wasm files in the working
directory and every directory above it).

Then hand off: `smart-contract-writer` to write contracts, `/odra-plugin:test-contracts` to run
tests, `/odra-plugin:deploy-to-livenet` to deploy.

---

## Reference

- [`docs-map.md`](../../reference/docs-map.md) — index of the whole documentation set; read it when
  something here is missing or looks out of date
- [macOS setup](https://odra.dev/docs/getting-started/macos-setup) and
  [Ubuntu / WSL setup](https://odra.dev/docs/getting-started/ubuntu-wsl-setup) — if scaffolding or the
  first build fails on a fresh machine, both have a troubleshooting table keyed by error message.
  Pick the page for the user's platform (`uname -s`)
- [Directory structure](https://odra.dev/docs/basics/directory-structure) and
  [Odra.toml](https://odra.dev/docs/basics/odra-toml) — the generated layout in full
- [Cargo Odra](https://odra.dev/docs/basics/cargo-odra) — every `cargo odra` command and flag

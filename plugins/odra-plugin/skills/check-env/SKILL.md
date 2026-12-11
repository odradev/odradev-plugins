---
name: check-env
description: >
  Validate the development environment for Odra smart contract development.
  Use when the user says "check env", "check setup", "check prerequisites",
  "verify environment", or "check-env".
allowed-tools: Bash(rustc *),Bash(rustup *),Bash(cargo odra *),Bash(wasm-opt *),Bash(wasm-strip *),Bash(docker *),Bash(cc *),Bash(pkg-config *),Bash(command -v *),Bash(node *),Bash(wasm-pack *),Bash(cat *),Bash(uname *),Read,WebFetch
---

# Check Development Environment

Validates that all prerequisites for Odra development are installed.

**Run the checks from inside the project directory** when there is one. Before a project exists,
run everything once, and repeat only the Rust toolchain and wasm target checks from inside the
project after it is scaffolded. Two of them —
the Rust toolchain and the wasm target — resolve differently depending on the working
directory, and checking from the wrong place reports a healthy environment that cannot build.

Upstream reference: [Installation guide](https://odra.dev/docs/getting-started/installation), plus a
per-platform page of exact commands with a troubleshooting table keyed by error message —
[macOS setup](https://odra.dev/docs/getting-started/macos-setup) and
[Ubuntu / WSL setup](https://odra.dev/docs/getting-started/ubuntu-wsl-setup).
[`docs-map.md`](../../reference/docs-map.md) indexes the rest of the documentation.

**Detect the platform first** (`uname -s` → `Darwin` or `Linux`) and give only that platform's fix
commands. Offering `apt` commands to a macOS user is noise, and the binaryen advice genuinely
differs between the two — see the wasm-opt check below.

---

## Step 1 — Check Each Prerequisite

Run these checks and collect results.

### C toolchain (linker)

```bash
command -v cc
```

Rust shells out to `cc` to link. Without it *every* build fails at
`error: linker 'cc' not found` — including `cargo install cargo-odra`, so this blocks setup
before anything else.

If missing:
- Debian/Ubuntu: `sudo apt install build-essential`
- Fedora: `sudo dnf install gcc`
- macOS: `xcode-select --install`

### pkg-config and OpenSSL headers

```bash
pkg-config --modversion openssl
```

`cargo-odra` depends on `openssl-sys` and `libgit2-sys`, which find OpenSSL through `pkg-config` at
build time. Without it, installing `cargo-odra` fails with *"this requires the pkg-config utility to
find OpenSSL"*. Only needed to build `cargo-odra` itself — skip this check if `cargo odra --version`
already works.

If missing:
- Debian/Ubuntu: `sudo apt install pkg-config libssl-dev`
- Fedora: `sudo dnf install pkg-config openssl-devel`
- macOS: `brew install openssl@3` — and **skip the `pkg-config` check itself on macOS**. `openssl-sys`
  looks directly in `/opt/homebrew/opt/openssl@3` (Apple silicon) or `/usr/local/opt/openssl@3`
  (Intel) before trying anything else, then falls back to `brew --prefix openssl@3`; it never needs
  `pkg-config` to find Homebrew's OpenSSL. A missing `pkg-config` is not what is breaking a macOS
  build, so do not report it as a problem there. The symptom to look for instead is
  `Could not find directory of OpenSSL installation`.

### Rust toolchain

```bash
rustc --version
rustup show active-toolchain
cat rust-toolchain.toml 2>/dev/null || cat rust-toolchain 2>/dev/null
```

Odra projects pin a nightly. Projects generated from the current templates (Odra 2.10+) do it in
`rust-toolchain.toml` (`channel = "nightly-2026-01-01"`, plus the `rust-analyzer` component);
older projects have a bare `rust-toolchain` file with just the channel name. Either way, inside the
project `rustup show active-toolchain` should report that pinned version with "overridden by" —
rustup installs it automatically on first use, which is why the first build is slow.

If rustup itself is missing:
- `curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y`, then
  `. "$HOME/.cargo/env"`

Do not suggest a package-manager `rustc` — neither `apt install rustc` nor `brew install rust`. They
cannot switch to the pinned nightly.

`. "$HOME/.cargo/env"` is the **sh/bash/zsh** line. Check the user's shell before handing it over
(`echo $SHELL`) — rustup writes a separate file per shell, and sourcing the wrong one leaves
`cargo: command not found`:

| Shell | Line |
| --- | --- |
| sh, bash, zsh | `. "$HOME/.cargo/env"` |
| fish | `source "$HOME/.cargo/env.fish"` |
| tcsh | `source "$HOME/.cargo/env.tcsh"` |

The installer prints lines for nushell, pwsh and xonsh too, but a standard `rustup.rs` install only
writes those three files — `ls ~/.cargo/env*` is the reliable check.

### wasm32-unknown-unknown target

Check it against the **pinned** toolchain, not the default one. Run this **from inside the
project directory** — there, the active toolchain is the pinned one, whether it is pinned by
`rust-toolchain.toml` or by `rust-toolchain`:

```bash
rustup target list --installed
```

Outside a project (no `Odra.toml` around), the command reports the default toolchain, which is not
what the project builds with; say so in the report instead of calling it a pass.

If missing, the fix must be run **from inside the project directory**:

```bash
rustup target add wasm32-unknown-unknown
```

This is the single most common false positive. `rustup target add` applies to whichever toolchain
is active in the current directory, so running it from the home directory installs the target for
`stable` while the project keeps building with its pinned nightly. The user then sees
`wasm32-unknown-unknown target is not present` *after* running exactly the command the error told
them to run. If they report that, check which toolchain actually has the target.

### cargo-odra

```bash
cargo odra --version
```

If missing:
- Install: `cargo install cargo-odra --locked`

Requires the C toolchain and `pkg-config`/OpenSSL above — check those first, since this is where
their absence shows up.

Version: **0.2.2 or newer** goes with Odra 2.12 and is the one to install;
`cargo install cargo-odra --locked` also upgrades an older one. 0.2.1 builds and tests the same
projects; 0.2.2 adds `cargo odra account` and `cargo odra tx` (multisig account keys), so 0.2.1 is
OLD, not a failure. 0.2.0 still builds and tests an
Odra 2.11 project, but `cargo odra test -- --nocapture` fails with "unexpected argument", every
contract build recompiles `odra-modules`, and a dependency contract whose crate was not linked is
saved as a wasm without entry points instead of failing the build. 0.1.8 also cannot build
contracts from dependency crates (`fqn = "odra_modules::erc20::Erc20"` in `Odra.toml`) and copies
the wasm into every workspace member, where a stale copy can shadow a fresh build. Report the
version: below 0.1.8 is a failure, 0.1.8, 0.2.0 and 0.2.1 are OLD.

Note the pairing with the Odra version: cargo-odra 0.2.x writes the wasm of a workspace only to the
root `wasm/`, where Odra 2.10+ looks and Odra 2.9 does not. A workspace project still on Odra 2.9
needs either the bump to 2.11 or cargo-odra 0.1.8. Single-crate projects are unaffected.

### wasm-opt (binaryen) — version matters

```bash
wasm-opt --version
```

**Binaryen must be version 121 or newer.** `cargo-odra` passes `--llvm-memory-copy-fill-lowering`
for any modern Rust toolchain, and older binaryen rejects the flag. The failure is misleading — it
reports `There was an error while running wasm-opt - is it installed?` when it *is* installed:

```
Unknown option '--llvm-memory-copy-fill-lowering'
🤦  ERROR : There was an error while running wasm-opt - is it installed?
```

Treat an installed-but-older-than-121 binaryen as a failure, not a pass.

**Linux** distribution packages are usually too old — Ubuntu 24.04 ships 108, Ubuntu 26.04 ships 120.
Do not recommend `apt install binaryen`.

**Homebrew is not affected** — it currently ships binaryen 131. On macOS `brew install binaryen` is
simply the right answer, and there is no version trap to warn the user about. If a Mac *does* report
a `wasm-opt` older than 121, the cause is a second `wasm-opt` earlier on `PATH`, not Homebrew — check
`which -a wasm-opt`.

If missing or too old:
- Linux: download a release from https://github.com/WebAssembly/binaryen/releases and install it,
  e.g.
  ```bash
  curl -sL https://github.com/WebAssembly/binaryen/releases/download/version_131/binaryen-version_131-x86_64-linux.tar.gz -o /tmp/binaryen.tar.gz
  sudo tar xzf /tmp/binaryen.tar.gz -C /usr/local --strip-components=1
  ```
  (use the `aarch64-linux` asset on ARM)
- macOS: `brew install binaryen` — Homebrew tracks upstream closely, so this is current

### wasm-strip (wabt)

```bash
wasm-strip --version
```

Any recent version works; distribution packages are fine here.

If missing:
- Debian/Ubuntu: `sudo apt install wabt`
- Fedora: `sudo dnf install wabt`
- macOS: `brew install wabt`

### Node.js and wasm-pack (optional — the web app)

```bash
node --version
wasm-pack --version
```

Needed only for a web front end (`/odra-plugin:web-app`, `cargo odra generate-client`): Node.js
20.19 or newer, and any `wasm-pack`. If missing: Node from <https://nodejs.org> or the system
package manager; `cargo install wasm-pack`.

### Docker (optional)

```bash
docker --version
```

If missing, note it is optional — only needed for local NCTL node testing.
- Install from https://docs.docker.com/get-docker/
- On WSL, install Docker Desktop on Windows and enable WSL integration for the distribution

---

## Step 2 — Report Results

Present a summary table:

```
| Prerequisite              | Status     | Action needed      |
|---------------------------|------------|--------------------|
| C toolchain (cc)          | OK/MISSING | install command    |
| pkg-config + OpenSSL      | OK/MISSING | install command    |
| Rust toolchain (pinned)   | OK/MISSING | install command    |
| wasm32-unknown-unknown    | OK/MISSING | install command    |
| cargo-odra (>= 0.2.2)     | OK/OLD/MISSING | install command |
| wasm-opt (binaryen >= 121)| OK/OLD/MISSING | install command |
| wasm-strip (wabt)         | OK/MISSING | install command    |
| Docker (optional)         | OK/MISSING | install link       |
```

Report the binaryen version explicitly when it is present but older than 121 — "wasm-opt 120,
needs >= 121" tells the user something that "OK" would hide.

If everything is OK, report: "Environment is ready for Odra development."

If items are missing, list the install commands and explain what each tool is for:
- **C toolchain**: the linker every Rust build needs
- **pkg-config + OpenSSL**: build-time dependency of `cargo-odra` (on macOS, OpenSSL only)
- **Rust toolchain**: the pinned nightly the project compiles with (`rust-toolchain.toml`)
- **wasm32-unknown-unknown**: WebAssembly compilation target for smart contracts
- **cargo-odra**: Odra's build/test tool — wraps cargo with WASM compilation steps (0.2.2 goes with Odra 2.12)
- **wasm-opt**: optimizes WASM binaries for smaller contract size
- **wasm-strip**: strips debug info from WASM binaries
- **Docker**: runs a local Casper blockchain node for testing deployments

Then offer the page for the user's platform — each ends with the same list as a single
copy-pasteable block:

- macOS → [macOS setup](https://odra.dev/docs/getting-started/macos-setup)
- Ubuntu or WSL → [Ubuntu / WSL setup](https://odra.dev/docs/getting-started/ubuntu-wsl-setup)

---

## Note on `cargo odra test`

A missing wasm target or wasm tooling does **not** block `cargo odra test` on OdraVM — only
`cargo odra build`/`test -b casper` need them. If the user just wants to run tests and is blocked
on binaryen, tell them they can proceed on OdraVM meanwhile.

## Note on the project's Odra version

While in the project, also read the `odra` version from `Cargo.toml`. The plugin's bundled
reference targets Odra 2.12. A project on 2.11 or older still works with the contract, test and
deploy skills, but `web-app` needs 2.12 (its storage reader is published from 2.12). Point the user
at the [migration guide to 2.12.0](https://odra.dev/docs/migrations/to-2.12.0) (and, from 2.10 or
older, [to 2.11.0](https://odra.dev/docs/migrations/to-2.11.0) first) — for most projects it is a
version bump — and prefer the matching versioned docs URL (see
[`docs-map.md`](../../reference/docs-map.md)) when looking things up for it.

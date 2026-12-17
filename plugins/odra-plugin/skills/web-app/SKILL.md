---
name: web-app
description: >
  Build the web front end of an Odra project: a page that reads the deployed contracts and sends
  transactions through the user's wallet (CSPR.click, Casper Wallet). Generates the TypeScript
  client with `cargo odra generate-client` and scaffolds a Vite app around it. Use when the user
  says "web app", "frontend", "UI", "website for the contract", "connect a wallet", "CSPR.click",
  "generate client", "dapp page", or "web-app".
allowed-tools: Bash(${CLAUDE_SKILL_DIR}/scripts/*),Bash(${CLAUDE_SKILL_DIR}/../deploy-to-livenet/scripts/*),Bash(cargo odra *),Bash(npm *),Bash(npx *),Bash(node *),Bash(curl *),Bash(ls *),Bash(cat *),Bash(grep *),Read,Write,Edit,AskUserQuestion,WebFetch
---

# Web app for an Odra project

The result is a static site in `web/`: no server of your own, no API key in the page. It talks to
the chain in two ways, and both are already wired in the template:

| | How | Needs a wallet |
| --- | --- | --- |
| **Reading** contract state | `src/reader.ts` reads the contract's stored fields from a node and decodes them with the contract's schema file (`odra-storage-reader`); on testnet and mainnet through [CSPR.click](https://docs.cspr.click)'s proxy to CSPR.cloud | no |
| **Writing** (transactions) | the generated client builds the transaction, CSPR.click asks the user's wallet to sign and sends it | yes |

The wallet side is CSPR.click's own **top bar** across the top of the page: *Sign in* (Casper
Wallet, Ledger, MetaMask), the account menu once signed in, a light/dark switch and, on a published
site with both networks, a Testnet/Mainnet switch. The page does not draw its own wallet controls.

**Prerequisites:** the contracts are deployed to testnet (`resources/casper-test-contracts.toml`
exists — `/odra-plugin:deploy-to-livenet`), Node.js 20.19+, `wasm-pack`
(`cargo install wasm-pack`) and a project on **Odra 2.12 or newer** (`odra = "2.12.0"`, every
`odra*` crate): the storage reader is published from 2.12, and `build-client.sh` refuses an older
crates.io version. A project on 2.11 bumps every `odra*` crate to `2.12.0` first.

**Without testnet (local NCTL only).** When the user does not want testnet yet, build the same
page against a local NCTL node. Wallets do not send transactions to a local network, so on NCTL
the page **reads**, and the writes are proved with the CLI. In this order:

1. `/odra-plugin:setup-nctl` (starts the node, writes `nctl.env`), then its `enable-cors.sh`: a
   plain NCTL node refuses cross-origin requests, and the page reads it directly, without
   CSPR.click's proxy or an app id.
2. Deploy with `${CLAUDE_SKILL_DIR}/../deploy-to-livenet/scripts/deploy.sh nctl`
   (`/odra-plugin:deploy-to-livenet` explains it).
3. Steps 1–3 below as written, then Step 4 with `--network nctl` for `check-reads.mjs`,
   `contracts.casper-net-1.json` for the `curl` check, and `npm run dev`. `sync-contracts.sh`
   writes `VITE_NETWORK=nctl` to `web/.env.local` when NCTL is the only network with contracts and
   the file does not exist yet (Vite reads it; a variable in front of `npm run dev` is a command
   the permissions cannot match); with testnet contracts too, write that line yourself. NCTL has
   no block explorer: the template leaves the explorer links out there.
4. Each action of the page, once, **from the CLI**:
   `${CLAUDE_SKILL_DIR}/../deploy-to-livenet/scripts/deploy.sh nctl contract <Contract> <entry point> --<arg> ...`
   (`--attached_value 5cspr` for a payable entry point).
   A buyer's or bidder's action signs with the second NCTL key, not the owner's:
   `deploy.sh nctl --as .node-keys/secret_key_1.pem contract ...`.
5. `check-page.mjs` again, with `--expect` set to a value the action changed (the new balance, the
   new count): the page drawing the new state proves its reads and its rendering of that action.
6. Tell the user plainly that the buttons need a wallet and are tried on testnet, and write it in
   `GUIDE.md`.

**Do not make the buttons work on NCTL by other means.** No signer in the page, the dev server or
a server of your own, and no mock of `window.csprclick` (in a test or anywhere else) that signs
with an NCTL key. It is code the user did not ask for, it signs with keys outside the wallet, it
copies CSPR.click's internals, which change, and it is not what the published site does. The
template's `transact()` and the generated client are the write path; they are proved on testnet
with a real wallet.

Run the scripts below by their full path, one per command (`${CLAUDE_SKILL_DIR}/scripts/…`), not
through a shell variable or chained with `&&`: the skill's permissions match the command as
written, and a variable or a chain cannot be checked. `node ${CLAUDE_SKILL_DIR}/scripts/….mjs` runs
the checks from wherever you are; listing the scripts directory is not needed.

## Step 0 — The CSPR.click app id (the user does this, once)

On testnet and mainnet the page reads through **CSPR.click's proxy** to CSPR.cloud: the page never
holds an API key, CSPR.click gives it a token for its app id. The proxy is off by default and
the public development id `csprclick-template` has none, so **every read fails with 403 until the
user has their own app id with the proxy on**. Ask the user to do this in their browser (you
cannot) and to give you the app id:

1. Sign in at <https://console.cspr.build> (free) and create a CSPR.cloud key if there is none.
2. Create a CSPR.click app: network **Casper Test** (and later Casper for mainnet), the site's
   domain (`localhost` works for development without being listed), and connect the CSPR.cloud key.
3. Turn on **RPC node** and allow these methods: `query_global_state`, `state_get_dictionary_item`,
   `chain_get_state_root_hash`. Leave the Streaming and REST APIs off: the page does not use them.

Put the id in `web/.env.local` (git-ignored) once `web/` exists (Step 2):
`VITE_CSPR_CLICK_APP_ID=<app id>`. It is not a secret: it ends up in the page anyway. A visitor
does not need to sign in to read; the token exists before sign-in.

---

## Step 1 — Build the contract client and the reader

From the project root:

```bash
${CLAUDE_SKILL_DIR}/scripts/build-client.sh
```

It builds two packages next to the project, both imported by the page:

- `<project>_client/pkg-web` (`cargo odra generate-client`): one `<Contract>WasmClient` class per
  contract in `Odra.toml`, with a method per entry point, plus the events, the error enums
  (`<Contract>Errors`) and the number types (`U256`, `U512`, `Address`). The page uses it to
  **send** transactions. **Read `<project>_client/pkg-web/<project>_wasm_client.d.ts` before
  writing any page code** — it is the exact API, and it is generated, so never guess a method name.
- `<project>_reader/pkg-web`: `odra-storage-reader` of the project's Odra version, which decodes
  the stored fields for the page's **reads** (`src/reader.ts`).

The client is built without a key, so cargo prints `WASM_CLIENT_SK is not set`; that is expected.
Run the script again after every change to an entry point, event, error or stored field. It
regenerates the contract schemas itself (no separate `cargo odra schema`): the reader needs them
for the field paths. Commit `<project>_client/` and `<project>_reader/` without their `pkg-web/`
and `target/`: build output, git-ignored by the script.

**Do not call the client's getter methods** (`contract.totalSupply()`): they run the getter by
speculative execution on a node, which CSPR.click's proxy does not offer and the template does not
set up, so they fail. Read the stored fields instead (Step 3); a value only a getter computes is
computed in `main.ts` from the fields it uses.

## Step 2 — Scaffold `web/`

```bash
${CLAUDE_SKILL_DIR}/scripts/new-web-app.sh <MainContract> "Page title"
${CLAUDE_SKILL_DIR}/scripts/sync-contracts.sh
cd web && npm install
```

`sync-contracts.sh` copies the deployed addresses from `resources/<chain>-contracts.toml` to
`web/public/contracts.<chain>.json`, and each contract's schema file to
`web/public/schemas/<Contract>.json`; run it after every deploy. Then write the app id of Step 0
into `web/.env.local` (`VITE_CSPR_CLICK_APP_ID=<app id>`). What you get:

| File | Role | Edit? |
| --- | --- | --- |
| `src/network.ts` | the networks (NCTL read directly, testnet/mainnet through the proxy), explorer links, CSPR.click app id | only to add a network setting |
| `src/reader.ts` | the reads: `openStorage`, `storage.read`, `keyOf`, `addressOf` | no |
| `src/casper.ts` | starts the client and CSPR.click with its top bar, account tracking, `send`, `readOr`, `describeReadError`, `addr`, `parseCspr`, `formatMotes`, `formatCspr` | only the account menu (below) |
| `src/main.ts` | the page logic — a working skeleton for `<MainContract>` | **yes, this is the app** |
| `index.html`, `src/style.css` | the page | **yes** |

## Step 3 — Write the page

Design the page from what a visitor wants to do, not from the list of entry points: the state they
care about at the top, the one or two actions as buttons or forms, technical detail (hashes,
explorer links) at the bottom. Use the words of the user's request, not contract vocabulary.

In `main.ts`:

- **Reads** go in `refresh()`: `await storage.read("<field path>", ...keys)`, one stored field
  each. The page reads what the contract **stores**, not what its getters return: find the paths
  with `node ${CLAUDE_SKILL_DIR}/scripts/check-reads.mjs <Contract> --fields` (from the project
  root, after `build-client.sh`), e.g. `total_supply`, `balances=<Key>`, `token.name` for a field
  of a submodule. A mapping takes one key per level after the path.
- **Values are text**, as the Odra CLI prints them: numbers in decimal (`U256`, `u64`; CSPR in
  motes, shown with `formatMotes()`), `true`/`false`, strings as they are, an address as
  `Key::Account(<hex>)` / `Key::Hash(<hex>)` (turn it into `account-hash-…` / `hash-…` with
  `addressOf()`), an empty `Option` as `None`. **`null` means never written**: a mapping entry
  nobody set, a field before its first write; show the contract's default (`?? "0"`), not an
  error. Convert numbers with `BigInt(text)`, never `Number()` for amounts.
- **Keys** are written like the CLI's too: an address as `account-hash-<hex>` / `hash-<hex>`. The
  connected account: `keyOf(currentAccount()!.address.value)` (`.value` writes
  `entity-account-…`, `keyOf()` converts it). A pair key is `a:b`.
- **A getter that computes something** (a price, "is it open", a sum over a list) has no stored
  field: read the fields it uses and compute it in `main.ts`, from the contract's code. Say so in
  a comment next to the computation.
- **Read each value on its own** (one `try`/`catch` per read, as the comment in `refresh()`
  shows) and report a failure with `describeReadError("<what>", e)` from `casper.ts`: one failing
  read then leaves the rest of the page drawn, and the status line says which value failed and
  why (the proxy refused, no answer, a path the schema does not know).
- Link an address with `addressUrl()` from `network.ts` (`undefined` on NCTL, which has no
  explorer: show the address without a link); compare it with
  `keyOf(currentAccount()?.address.value ?? "")` to mark "you".
- **A client call frees every `Address`, `U256` and `U512` passed to it.** The `.d.ts` does not
  say so (`balanceOf(address: Address)`), but the object is moved into the call. Use it again
  (`balanceOf(me)` and then `me.value`, or the same `Address` in a second call) and the page stops
  with `null pointer passed to rust`. Keep addresses as strings and amounts as `bigint`, and build
  a fresh object for each call with `addr()` from `casper.ts`: `contract.transfer(addr(to), amount)`.
- **Never `new Address(x.value)`** on Odra 2.11: `.value` writes `entity-account-…` /
  `contract-package-…`, and the 2.11 client cannot parse those back
  (`Could not create Address from string …: VmError(Deserialization)`; fixed in Odra 2.12).
  `addr()` accepts every form, so a string from `.value`, a form field or `contracts.<chain>.json`
  all work.
- Reads are slow (a network round trip or two each). Read what the page shows, not everything
  the contract has; refresh on a timer of tens of seconds, not every second.
- **Writes** go through `transact(() => send(<gas in CSPR>, () => contract.<entryPoint>(args)))`.
  It asks the user to connect if needed, shows progress in the status line and calls `refresh()`
  on success.
- A **payable** entry point takes the attached CSPR as an extra last argument:
  `contract.bid(amount)` with `amount: U512` in motes. Build it with `parseCspr(input.value)` —
  never multiply a float.
- **Gas** is a ceiling in CSPR, not the price; three quarters of the unused part is refunded. Take
  what the call consumed on testnet (`tx-cost.sh testnet <hash>` from `deploy-to-livenet`, or the
  `gas_costs` test) and use about twice that: calls of one entry point vary with the state they
  meet. Simple calls consume 3–7 CSPR. Too little fails with `Out of gas`.
- **Errors**: map `result.errorCode` against the generated `<Contract>Errors` enum in
  `describeError()` so the user reads a sentence, not a number.
- **Amounts**: 1 CSPR = 1,000,000,000 motes. Show CSPR (`formatMotes` for a value read from
  storage, `formatCspr` for a `U512`), send motes. Both already end in the unit (`"12.50 CSPR"`):
  do not add ` CSPR` after them.
- **Time**: block time is in milliseconds since the Unix epoch, comparable with `Date.now()`.
- More contracts on one page: `const other = casper.contracts.get("<Other>")`, then
  `openStorage("<Other>", other.package_hash)` to read and
  `new <Other>WasmClient(casper.client, other.address)` to send.

### The CSPR.click top bar

The template turns on CSPR.click's built-in bar (`showTopBar: true` in `casper.ts`). Keep it: do
not build a header with your own Connect/Disconnect buttons, account link or network badge. What
it does, and where to change it:

- **Sign in / account.** *Sign in* opens the wallet dialog. Signed in, the account menu holds the
  account card (name, public key, balance), *Copy account hash*, *View in the explorer* (the page's
  network) and, on mainnet only, *Buy CSPR*; CSPR.click adds *Switch account* and *Sign out*
  itself. More items go into `accountMenuItems()` in `casper.ts` as
  `{ label, icon: <image URL>, onClick }`. `main.ts` hears every change in `onAccount()`.
- **A button in the page** is optional: when an action needs a signed-in visitor, `transact()`
  already opens the same dialog. A separate "Connect wallet" in the page body calls
  `casper.client.signIn()`.
- **Theme.** The bar's sun/moon switch sets `data-theme="light|dark"` on `<html>` and remembers it;
  `index.html` sets it before the first paint from that choice or the system setting. Style the
  page through the variables in `style.css` (`:root` and `:root[data-theme="dark"]`), never with a
  `prefers-color-scheme` query of its own, or the switch stops working.
- **Network.** Every network is a separate build (`VITE_NETWORK`, its own contracts and app id),
  so the switch goes to the other network's published page instead of changing the network in
  place. `publish-pages.sh` builds the address in (`VITE_MAINNET_URL` / `VITE_TESTNET_URL`) once
  that page exists. On `npm run dev` and on a site with one network there is no switch — expected.
- **Layout.** The bar has no side margins of its own. `index.html` puts `#csprclick-ui` inside
  `#csprclick-ui-wrapper`, and `style.css` gives the wrapper the bar's colour (light and dark) and
  `#csprclick-ui` a centred width with a 16px gutter. Keep both; for a wider page raise the
  `max-width` of `#csprclick-ui` to the page's. Without them the bar's items touch the window edges.
- The bar always carries CSPR.click's "CSPR products" menu; it cannot be hidden. With the
  development app id it also shows a "Go to CSPR.click docs" badge.
- `showTopBar: false` hides the bar. Only when the user asks for their own header: the page then
  needs its own sign-in (`casper.client.signIn()`), sign-out (`signOut()`) and account display.

Things that break the wallet connection — the template gets them right, keep them that way:

- `startCasper()` runs the client's `init()` **before** it adds the CSPR.click script. The client
  listens for `csprclick:loaded`; loaded the other way round, sign-in events never arrive.
- `<div id="csprclick-ui">` (in its wrapper) stays in `index.html`, above `#root` and outside it:
  the bar and the wallet dialogs are drawn there.
- `window.clickUIOptions` and `window.clickSDKOptions` are set before the CSPR.click script is
  added, and the script is added once (`id="csprclick-client"`).
- The page must be served over `http://localhost` or `https://`. Opening `index.html` from disk
  does not work.

## Step 4 — Run and check it

```bash
${CLAUDE_SKILL_DIR}/scripts/sync-contracts.sh   # from the project root: the addresses of the last deploy
cd web && npm run build      # type-checks against the generated client, then bundles
npm run dev                  # http://localhost:5173
```

Run them in this order before every check below, and again after every deploy or upgrade: a page
built with old addresses reads the old contract (or none) and every check after it is wasted.

`npm run build` must pass before you say the app works. `npm install` may warn that esbuild's
install script is not approved; the build works regardless.

Then prove the reads without a browser — the same reader, schema file and address the page uses,
through the node the CLI uses (`testnet.env`; the public node without one):

```bash
node ${CLAUDE_SKILL_DIR}/scripts/check-reads.mjs <MainContract> <path> [<path>=<key>,...] ...
# DailyAuction hash-8526… on casper-test, through https://node.testnet.casper.network
#   current_round: 2
#   min_bid: 1000000000
#   bids=account-hash-9918…: null (never written)
```

Run it from the project root (`--network nctl` for the local node). It does not go through
CSPR.click's proxy, which only a browser can use: the page check below covers that.

Running the dev server from an agent: it does not return, so start `npm run dev` (from `web/`)
with your shell tool's own background mode, which keeps its output and lets you stop it, rather
than `&` and a redirect into `/tmp` (a command the permissions cannot match). Without such a mode:
`npm run dev > web-dev.log 2>&1 & echo $!` from `web/`, then `kill <PID>` — a `pkill -f` pattern
also matches the shell running it. The port is fixed at 5173; if it is taken,
`npm run dev -- --port 5180` (CSPR.click ids work on any localhost port). When
checking with `curl`, look at content, not the status code: fetch `contracts.casper-test.json` and
see your contract's name — another project's server answers 200 as well.

Then **open the page in a headless browser before you say it works**. A build that passes and
reads that answer do not mean the page starts: a runtime error in `main.ts` leaves a blank or
half-drawn page, and only a browser shows it. With the dev server running:

```bash
cd web && npm install --no-save playwright@1.49.1 && npx playwright install chromium   # once
node ${CLAUDE_SKILL_DIR}/scripts/check-page.mjs http://localhost:5173 --expect "Sign in" --expect "<text the page shows once state has loaded>"
```

It fails on an uncaught error, an error in the console, a failed request or a missing expected
text, and saves a screenshot (`/tmp/check-page.png`; look at it). Use one `--expect` per piece of
state the page shows without a wallet: a heading, a balance label, a form title. `Sign in` is the
CSPR.click bar: present, it proves the script came from `cdn.cspr.click` and started. Fix every
problem it reports and run it again. If Chromium cannot run here (`npx playwright install
--with-deps chromium` needs root for its system libraries), say that the page is **unchecked in a
browser** and ask the user to open it and tell you what they see. Do not call it working.

Then check in a browser, in this order, and report each honestly:

1. The page loads and shows contract state **without a wallet** (`check-page.mjs` above) — this
   proves the addresses, the schemas, the app id's proxy and the reads.
2. The CSPR.click bar is at the top; its **Sign in** opens the wallet dialog (Casper Wallet,
   Ledger, MetaMask); the sun/moon switch turns the page dark and back. The user needs the Casper
   Wallet extension, switched to **Testnet**, with an account that holds test CSPR
   (`/odra-plugin:setup-account`); signed in, the account menu shows their key and balance.
3. One transaction per action, approved in the wallet; the status line links to the explorer and
   the state on the page changes.

Steps 2 and 3 need the user's wallet: you cannot approve a transaction for them.

When a read fails, open the browser console; the usual causes:

| Message | Cause |
| --- | --- |
| `null pointer passed to rust` | an `Address`/`U256`/`U512` was used again after a client call freed it: build a fresh one per call (Step 3) |
| `Could not create Address from string entity-account-…: VmError(Deserialization)` (or `contract-package-…`) | `new Address()` got a string from `.value` on Odra 2.11: build it with `addr()` from `casper.ts` (Step 3) |
| `Could not read …: the CSPR.click proxy refused (the development app id has no proxy …)` | `VITE_CSPR_CLICK_APP_ID` is not set: Step 0, then `web/.env.local`, then restart `npm run dev` |
| `Could not read …: the CSPR.click proxy refused (turn on RPC node …)` | the app id's proxy is off, or a method is missing from its list (Step 0), or the app is set up for another network |
| `Could not read …: no answer from …`, every read at once | the network or the proxy is down; `check-reads.mjs` tells whether the node itself answers |
| `Cannot resolve …: Unknown field …` / `… keys …` | a field path or a key count the schema does not have: `check-reads.mjs <Contract> --fields` |
| `No schema file for <Contract>` | `sync-contracts.sh` not run, or `build-client.sh` not run since the contract changed |
| a field reads `null` although it was set | the page reads an older deploy: `sync-contracts.sh`; or the schema is older than the contract: `build-client.sh`, then sync |
| `Decode` error, "bytes left after the value" | the schema does not match the deployed contract: rebuild (`build-client.sh`), redeploy or sync |
| `RuntimeError: unreachable`, and the page waits forever | the client was built with odra-wasm-client 2.10: bump the project to Odra 2.12, delete `<project>_client/Cargo.lock`, run `build-client.sh` |
| `missing field` when loading `contracts.<chain>.json` | the file was written by hand; use `sync-contracts.sh` |
| the `.wasm` request fails in `npm run dev` | `server.fs.allow` was removed from `vite.config.ts` (the packages live outside `web/`) |
| `Failed to fetch` / 404 for `contracts.<chain>.json` | `sync-contracts.sh` not run after the deploy |

## Step 5 — Explain what the user is looking at

Tell the user how to open it, what a visitor needs (Casper Wallet on Testnet + test CSPR), and
that the site is plain static files: `npm run build` writes `web/dist/`, which any static host
serves.

**To put it online use `/odra-plugin:publish-web`** — it publishes the testnet and the mainnet
version to GitHub Pages. Two things it takes care of, and that a hand-made publish must not skip
(the site would load and then fail to connect):

- The site is built with the user's app id (`VITE_CSPR_CLICK_APP_ID`, Step 0), and the site's
  domain is added to the app in <https://console.cspr.build>.
- The mainnet site is built with `VITE_NETWORK=mainnet`, after `/odra-plugin:go-mainnet` deployed
  the contracts, with an app id whose RPC node proxy is on for **Casper** (mainnet).

---

## Reference

- [Wasm-Client](https://odra.dev/docs/advanced/wasm-client) — the generated client
- [odra-storage-reader](https://github.com/odradev/odra/tree/2.12.0/odra-storage-reader) — the reader behind `src/reader.ts`
- [CSPR.cloud proxies](https://docs.cspr.click/cspr.click-sdk/reference/cloud-proxies) — the RPC proxy the reads go through
- [CSPR.click documentation](https://docs.cspr.click) ([index for agents](https://docs.cspr.click/llms.txt))
  — providers, UI options, the events behind `casper.ts`;
  [customizing the top bar](https://docs.cspr.click/cspr.click-sdk/integration/customizing-the-top-bar.md)
  (account menu, theme and network selectors)
- [`docs-map.md`](../../reference/docs-map.md) — index of the Odra documentation

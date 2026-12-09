#!/usr/bin/env bash
# Build the two packages the web app imports:
#   - <project>_client/pkg-web: the TypeScript client of the project's contracts (wraps
#     `cargo odra generate-client`), which builds the transactions the wallet signs;
#   - <project>_reader/pkg-web: odra-storage-reader, which decodes the contracts' stored fields
#     for the page's reads (src/reader.ts), from the same Odra version as the project.
# Usage: build-client.sh
# Run from the Odra project root, again after every change of an entry point, event, error or
# stored field, and after changing the Odra version.
set -euo pipefail

[ -f Odra.toml ] || { echo "Error: run this from the Odra project root (no Odra.toml here)." >&2; exit 1; }
command -v wasm-pack >/dev/null || { echo "Error: wasm-pack is not installed. Install it with: cargo install wasm-pack" >&2; exit 1; }

# Where the project's odra crate comes from: crates.io, git or a local checkout. `cargo pkgid`
# needs a Cargo.lock, which a project that was never built does not have yet.
ODRA_ID="$(cargo pkgid odra 2>/dev/null || { cargo generate-lockfile >/dev/null 2>&1 && cargo pkgid odra 2>/dev/null; } || true)"

[ $# -eq 0 ] || { echo "Usage: build-client.sh" >&2; exit 1; }

# The crates `cargo odra generate-client` and this script create are named after the project.
PROJECT=$(cargo metadata --no-deps --format-version 1 2>/dev/null \
  | sed -n 's/.*"name":"\([^"]*\)_cli".*/\1/p' | head -1)
[ -n "$PROJECT" ] || { echo "Error: cannot find the <project>_cli binary in Cargo.toml." >&2; exit 1; }

# odra-storage-reader from where the project's odra comes from: crates.io from 2.12.0 (the first
# release that publishes it), or the same git branch, tag or revision, or the same checkout.
case "$ODRA_ID" in
  registry+*)
    ODRA_VERSION="${ODRA_ID##*[#@]}"
    if [ "$(printf '%s\n' 2.12.0 "$ODRA_VERSION" | sort -V | head -n1)" != "2.12.0" ]; then
      echo "Error: odra-storage-reader is published from Odra 2.12.0; this project uses $ODRA_VERSION." >&2
      echo "Set the odra crates in Cargo.toml to 2.12.0 or newer, or to the Odra git release branch, e.g." >&2
      echo '  odra = { git = "https://github.com/odradev/odra", branch = "release/2.12.0" }' >&2
      exit 1
    fi
    READER_DEP="\"=$ODRA_VERSION\"" ;;
  git+*)
    # The commit the project's Cargo.lock holds, so a branch that moved on does not split the two.
    SOURCE="${ODRA_ID#git+}"; SOURCE="${SOURCE%%#*}"; URL="${SOURCE%%\?*}"
    LOCK="$(dirname "$(cargo locate-project --workspace --message-format plain)")/Cargo.lock"
    REV=$(awk '/^\[\[package\]\]/ { odra = 0 } /^name = "odra"$/ { odra = 1 } odra && /^source = "git\+/ { print; exit }' "$LOCK" \
      | sed -n 's/.*#\([0-9a-f]\{7,\}\)"$/\1/p')
    if [ -n "$REV" ]; then
      READER_DEP="{ git = \"$URL\", rev = \"$REV\" }"
    elif [ "$SOURCE" != "$URL" ]; then
      QUERY="${SOURCE#*\?}"; KIND="${QUERY%%=*}"; VALUE="${QUERY#*=}"; VALUE="${VALUE//%2F//}"
      READER_DEP="{ git = \"$URL\", $KIND = \"$VALUE\" }"
    else
      READER_DEP="{ git = \"$URL\" }"
    fi ;;
  path+file://*)
    ODRA_DIR="${ODRA_ID#path+file://}"; ODRA_DIR="${ODRA_DIR%%#*}"
    READER_DEP="{ path = \"$(cd "$ODRA_DIR/../odra-storage-reader" && pwd)\" }" ;;
  *) echo "Error: cannot tell where the project's odra crate comes from ($ODRA_ID)." >&2; exit 1 ;;
esac

# Both crates are built on their own; keep their build output out of git.
if [ -f .gitignore ] && ! grep -q "_client/target" .gitignore; then
  printf '\n# generated contract client: build output\n/*_client/target\n/*_client/pkg-web\n' >> .gitignore
fi
if [ -f .gitignore ] && ! grep -q "_reader/target" .gitignore; then
  printf '\n# storage reader for the web app: build output\n/*_reader/target\n/*_reader/pkg-web\n' >> .gitignore
fi

# The client only builds transactions; its getter methods are not used (they need a node with
# speculative execution and a key compiled into the page), so it is built without that key.
echo "The warning 'WASM_CLIENT_SK is not set' is expected: the page does not use the client's getters." >&2
cargo odra generate-client

# The reader: a crate that only re-exports odra-storage-reader, so wasm-pack builds it for the web.
READER_DIR="${PROJECT}_reader"
mkdir -p "$READER_DIR/src"
cat > "$READER_DIR/Cargo.toml" <<TOML
# Written by build-client.sh: odra-storage-reader of the project's Odra version, for the web app.
[package]
name = "${PROJECT}_reader"
version = "0.1.0"
edition = "2021"
publish = false

[lib]
crate-type = ["cdylib"]

[dependencies]
odra-storage-reader = $READER_DEP

# Not part of the project's workspace.
[workspace]
TOML
printf 'pub use odra_storage_reader::*;\n' > "$READER_DIR/src/lib.rs"
(cd "$READER_DIR" && wasm-pack build --target web --release --out-dir pkg-web .)
echo "Built ${PROJECT}_client/pkg-web and $READER_DIR/pkg-web." >&2

#!/usr/bin/env bash
# Copy the addresses of the deployed contracts, and their schema files, to the web app.
# Usage: sync-contracts.sh [web-dir]        (default: web)
# Run from the Odra project root after every deploy. For each resources/<chain>-contracts.toml
# the Odra CLI wrote, writes <web-dir>/public/contracts.<chain>.json in the format the generated
# client loads with `Contracts.fromPath`. For each contract named there, copies its schema
# (resources/casper_contract_schemas/*_schema.json, written by the build) to
# <web-dir>/public/schemas/<Contract>.json, which the page's reader decodes stored fields with.
# When NCTL (casper-net-1) is the only network with contracts and <web-dir>/.env.local does not
# exist, writes it with VITE_NETWORK=nctl, so `npm run dev` serves the NCTL page.
set -euo pipefail

WEB_DIR="${1:-web}"
[ -f Odra.toml ] || { echo "Error: run this from the Odra project root (no Odra.toml here)." >&2; exit 1; }
[ -d "$WEB_DIR" ] || { echo "Error: $WEB_DIR does not exist." >&2; exit 1; }
mkdir -p "$WEB_DIR/public"

FOUND=0
for TOML in resources/*-contracts.toml; do
  [ -f "$TOML" ] || continue
  FOUND=1
  CHAIN=$(basename "$TOML" -contracts.toml)
  OUT="$WEB_DIR/public/contracts.$CHAIN.json"
  awk '
    function flush() { if (name != "") { printf "%s    {\"name\": \"%s\", \"package_hash\": \"%s\"}", sep, name, hash; sep = ",\n" } name = ""; hash = "" }
    function value(line) { sub(/^[^=]*=[ \t]*"/, "", line); sub(/"[ \t]*$/, "", line); return line }
    BEGIN { updated = "1970-01-01T00:00:00Z" }
    /^last_updated[ \t]*=/ { updated = value($0) }
    /^\[\[contracts\]\]/ { if (!started) { printf "{\n  \"last_updated\": \"%s\",\n  \"contracts\": [\n", updated; started = 1 } flush() }
    /^name[ \t]*=/ { name = value($0) }
    /^package_hash[ \t]*=/ { hash = value($0) }
    END { if (!started) { printf "{\n  \"last_updated\": \"%s\",\n  \"contracts\": [\n", updated } flush(); print "\n  ]\n}" }
  ' "$TOML" > "$OUT"
  echo "$OUT: $(grep -c '"name"' "$OUT") contract(s)" >&2
done
if [ "$FOUND" -eq 0 ]; then
  echo "Error: no resources/<chain>-contracts.toml found. Deploy the contracts first." >&2
  exit 1
fi

# Only NCTL has contracts: the page has to start on it. An existing .env.local is the user's.
CHAINS=$(for TOML in resources/*-contracts.toml; do basename "$TOML" -contracts.toml; done)
if [ "$CHAINS" = "casper-net-1" ]; then
  if [ -e "$WEB_DIR/.env.local" ]; then
    grep -q '^VITE_NETWORK=nctl$' "$WEB_DIR/.env.local" \
      || echo "Note: only NCTL has contracts, but $WEB_DIR/.env.local exists and does not set VITE_NETWORK=nctl; left as it is." >&2
  else
    echo "VITE_NETWORK=nctl" > "$WEB_DIR/.env.local"
    echo "$WEB_DIR/.env.local: VITE_NETWORK=nctl (only NCTL has contracts)" >&2
  fi
fi

mkdir -p "$WEB_DIR/public/schemas"
for NAME in $(sed -n 's/^name[ \t]*=[ \t]*"\([^"]*\)".*/\1/p' resources/*-contracts.toml | sort -u); do
  SCHEMA=$(grep -l "\"contract_name\": *\"$NAME\"" resources/casper_contract_schemas/*_schema.json 2>/dev/null | head -1)
  if [ -z "$SCHEMA" ]; then
    echo "Warning: no schema file for $NAME in resources/casper_contract_schemas; run build-client.sh (it writes them). The page cannot read $NAME until then." >&2
    continue
  fi
  if ! grep -q '"storage"' "$SCHEMA"; then
    echo "Warning: $SCHEMA has no storage layout (built with an Odra older than 2.11?); the page cannot read $NAME." >&2
  fi
  cp "$SCHEMA" "$WEB_DIR/public/schemas/$NAME.json"
  echo "$WEB_DIR/public/schemas/$NAME.json" >&2
done

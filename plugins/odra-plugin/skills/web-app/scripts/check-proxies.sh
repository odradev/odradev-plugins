#!/usr/bin/env bash
# Are the two endpoints the page reads through answering? Run it before building the page, and
# when every read fails at once.
# Usage: check-proxies.sh [testnet|mainnet|nctl]        (default: testnet)
# The URLs are the ones in the template's src/network.ts. Sends two harmless requests: the node's
# status, and a speculative_exec with no transaction (a server that serves it answers with a
# JSON-RPC error about the parameters). Nothing is signed or sent to the chain.
# Exit code 0 if both answer, 1 otherwise.
set -uo pipefail

case "${1:-testnet}" in
  testnet) RPC=https://testnet-rpc.odra.dev; SPEC=https://testnet-speculative-rpc.odra.dev ;;
  mainnet) RPC=https://mainnet-rpc.odra.dev; SPEC=https://mainnet-speculative-rpc.odra.dev ;;
  nctl) RPC=http://localhost:11101; SPEC=http://localhost:25101 ;;
  *) echo "Usage: check-proxies.sh [testnet|mainnet|nctl]" >&2; exit 1 ;;
esac

# POSTs a JSON-RPC request to <url>/rpc; prints "<HTTP code> <body>" (code 000: no answer).
call() {
  curl -sS -m 30 -o - -w '\n%{http_code}' -H 'content-type: application/json' \
    -d "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"$2\",\"params\":$3}" "$1/rpc" 2>/dev/null \
    | { body="$(cat)"; printf '%s %s' "${body##*$'\n'}" "${body%$'\n'*}"; }
}

OK=1
ANSWER="$(call "$RPC" info_get_status '[]')"
case "$ANSWER" in
  200\ *'"api_version"'*) echo "ok    $RPC (node RPC: balances)" ;;
  *) echo "DOWN  $RPC: ${ANSWER:0:200}" >&2; OK=0 ;;
esac

ANSWER="$(call "$SPEC" speculative_exec '{}')"
case "$ANSWER" in
  *'"code":-32601'*) echo "DOWN  $SPEC: the node there does not serve speculative_exec (Method not found)" >&2; OK=0 ;;
  *'"jsonrpc"'*) echo "ok    $SPEC (speculative_exec: every read of a getter)" ;;
  *) echo "DOWN  $SPEC: ${ANSWER:0:200}" >&2; OK=0 ;;
esac

if [ "$OK" -eq 0 ]; then
  echo "The page cannot read the contracts while an endpoint is down; its reads would fail with" >&2
  echo "'no answer from …'. This is not the project's fault: tell the user, and the Odra team" >&2
  echo "(https://github.com/odradev/odra/issues) if it lasts." >&2
  exit 1
fi

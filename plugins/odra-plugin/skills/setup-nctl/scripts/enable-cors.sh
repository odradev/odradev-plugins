#!/bin/bash
# Let a web page call the local NCTL node: allow cross-origin requests on node 1's RPC, which a
# plain NCTL node refuses, so a page served from another port (the web-app skill's dev server)
# can read contracts from it.
# Changes the configuration of node 1 inside the `mynctl` container and restarts that node.
# Run it once after the container starts; a new container starts with the defaults again.
set -euo pipefail

docker exec mynctl /bin/bash -c '
set -e
D=$(ls -d /home/casper/casper-nctl/assets/net-1/nodes/node-1/config/*/ | tail -1)
S=/home/casper/casper-nctl/assets/net-1/daemon/config/supervisord.conf
if ! grep -q "^cors_origin = \"\"" "$D/sidecar.toml"; then
  echo "Cross-origin requests are already allowed (or sidecar.toml has no empty cors_origin)." >&2
  exit 0
fi
sed -i "s/^cors_origin = \"\"/cors_origin = \"*\"/" "$D/sidecar.toml"
supervisorctl -c "$S" restart validators-1:casper-net-1-node-1 validators-1:casper-net-1-sidecar-1 >/dev/null
'

for _ in $(seq 1 40); do
  if curl -s -m 2 -D - http://localhost:11101/rpc -H 'content-type: application/json' \
      -H 'Origin: http://localhost:5173' \
      --data-raw '{"jsonrpc":"2.0","id":1,"method":"info_get_status"}' 2>/dev/null \
      | tr -d '\r' | grep -qi '^access-control-allow-origin:'; then
    echo "The RPC at http://localhost:11101/rpc accepts cross-origin requests." >&2
    exit 0
  fi
  sleep 3
done
echo "Error: the RPC does not answer cross-origin requests. Check: docker exec mynctl tail /home/casper/casper-nctl/assets/net-1/nodes/node-1/logs/sidecar-stderr.log" >&2
exit 1

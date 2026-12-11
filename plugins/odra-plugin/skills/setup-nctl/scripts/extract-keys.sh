#!/bin/bash
# Extract Casper user keys from the Docker NCTL container.
# Exits 1 if extracted keys are empty.

set -euo pipefail

# The keys go into the project: the nearest directory with Odra.toml (a project without a git
# repository yet works too).
project_root="$PWD"
while [ ! -f "$project_root/Odra.toml" ]; do
  if [ "$project_root" = "/" ]; then
    echo "Error: no Odra.toml found in $PWD or any parent directory. Run this from the project." >&2
    exit 1
  fi
  project_root="$(dirname "$project_root")"
done
cd "$project_root"

mkdir -p .node-keys

docker exec mynctl /bin/bash -c \
  "cat /home/casper/casper-nctl/assets/net-1/users/user-1/secret_key.pem" \
  > .node-keys/secret_key.pem

docker exec mynctl /bin/bash -c \
  "cat /home/casper/casper-nctl/assets/net-1/users/user-2/secret_key.pem" \
  > .node-keys/secret_key_1.pem

for key in .node-keys/secret_key.pem .node-keys/secret_key_1.pem; do
  if [ ! -s "$key" ]; then
    echo "Error: $key is empty or missing." >&2
    exit 1
  fi
done

echo "Keys extracted successfully." >&2

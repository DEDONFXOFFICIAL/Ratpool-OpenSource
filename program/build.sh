#!/usr/bin/env bash
# Build the escrow program.
#
# Run inside WSL2. Two things are deliberate:
#
#   --arch v3      Use the same SBPF version for Devnet and LiteSVM. Rebuild
#                  with this flag when verifying the deployed program hash.
#
#   CARGO_TARGET_DIR on the Linux side. The repo lives on the Windows drive,
#                  and cargo's thousands of small writes over 9p turn a
#                  one-minute build into an hour. Everything Anchor produces
#                  — .so, keypair, idl/, types/ — lands there.
set -euo pipefail
export CARGO_TARGET_DIR="${CARGO_TARGET_DIR:-$HOME/.cache/ratpool-public-target}"
export CARGO_BUILD_JOBS="${CARGO_BUILD_JOBS:-2}"
cd "$(dirname "$0")"
cargo build-sbf --arch v3 --tools-version v1.57 "$@" -- --locked
echo "built: $CARGO_TARGET_DIR/deploy/ratpool_escrow.so"
sha256sum "$CARGO_TARGET_DIR/deploy/ratpool_escrow.so"

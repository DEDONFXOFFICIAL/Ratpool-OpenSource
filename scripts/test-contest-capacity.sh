#!/usr/bin/env bash
# Run the compiled contest in LiteSVM using the escrow suite's locked dependencies.
# No network, funds or keypair required once Rust dependencies are cached.
set -euo pipefail
cd "$(dirname "$0")/.."
export RATPOOL_CONTEST_SO="$(realpath "${RATPOOL_CONTEST_SO:-magicblock/target/deploy/ratpool_contest.so}")"
test -s "$RATPOOL_CONTEST_SO"
export CARGO_TARGET_DIR="${CARGO_TARGET_DIR:-$HOME/.cache/ratpool-target}"
export CARGO_PROFILE_TEST_DEBUG="${CARGO_PROFILE_TEST_DEBUG:-0}"
export CARGO_BUILD_JOBS="${CARGO_BUILD_JOBS:-2}"
stage="$(mktemp -d)"
trap 'rm -rf -- "$stage"' EXIT
crate=programs/ratpool-escrow
mkdir -p "$stage/$crate/tests"
cp program/Cargo.toml program/Cargo.lock "$stage/"
cp -R "program/$crate/src" "program/$crate/Cargo.toml" "$stage/$crate/"
cp magicblock/capacity.rs "$stage/$crate/tests/capacity.rs"
if [[ -z "${RATPOOL_ROOM_TRACE:-}" ]]; then
  export RATPOOL_ROOM_TRACE="$stage/room.trace"
  node --experimental-strip-types scripts/test-contest-room.mjs "$RATPOOL_ROOM_TRACE"
fi
test -s "$RATPOOL_ROOM_TRACE"
sha256sum "$RATPOOL_CONTEST_SO"
cargo test --offline --locked --manifest-path "$stage/Cargo.toml" -p ratpool-escrow --test capacity -- --nocapture

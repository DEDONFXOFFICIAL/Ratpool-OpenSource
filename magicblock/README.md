# RatPool on MagicBlock

## Collected roster comparison · 19 December 2026

This local M3 candidate reads the v7 config, collected match and funded token vault. The escrow authority and a separate delivery signer approve a versioned collection account. It binds the ordered wallets, escrow bytes, mint, map, initial zone, validator and engine version. The rollup starts its clock inside the refund window. The existing scripted accounts remain separate. Neither path has permission to transfer tokens.

Use `readActiveCollection` in `collected-roster.mjs` with a trusted Devnet base connection and a pinned rollup adapter. The adapter supplies `getIdentity()` returning the validator address and `getAccountInfo(key, commitment)` for the same endpoint. The reader checks the finalized delegation, the running account and the clock, then returns the session identity. Use the original frozen room order on restart. The configured addresses and validator require independent deployment review.

`collectionSession` accepts ordered batches of server observations. It journals the source and encoded instructions atomically. Drain the queue separately. A transport must verify the original signature and the relevant account state before returning `true`. A gap, conflicting input or full backlog stops the comparison. Preserve the journal for recovery. A ready finish sequence only means delivery has been acknowledged. A finalized return and escrow authorization are separate requirements.

Run these checks from the repository root using Node 24, Rust 1.98.1, Anchor 1.2.0 and Agave 4.1.2. Cache the locked dependencies for both Rust workspaces before running offline.

```sh
(cd magicblock && cargo test --locked --offline --workspace --features competitive-preview)
(cd magicblock && cargo build-sbf --manifest-path programs/ratpool-contest/Cargo.toml --tools-version v1.57 --arch v3 --sbf-out-dir "$PWD/target/deploy" -- --locked)
node magicblock/test-collected-roster.mjs
node magicblock/test-collection-reference.mjs
node magicblock/test-contest-outbox.mjs
node magicblock/test-collection-session.mjs
node scripts/test-contest-room.mjs
bash scripts/test-contest-capacity.sh
```

For the full compiled comparison set `RATPOOL_DELEGATION_SO` to the absolute path of the `DELeGG...` program in `@magicblock-labs/ephemeral-validator@2.2.0/bin/local-dumps` before running the capacity script. The tested SHA-256 is `8ec3eb6ada13b8796710f30c180bc732bbfc6283454469b8e16c7422155fb467`. The script reports skipped tests if the variable is absent. With the program present it executes the actual delegation CPI in LiteSVM. A second VM simulates the rollup owner and executable account for start and input tests. It never invokes the Magic commit program. The active reader checks the resulting binary fixtures. The loopback load test uses virtual time. The [separate paired run](../docs/MAGICBLOCK-CONTEST.md#collected-roster-comparison) measures real local validators using synthetic inputs. The published example escrow address differs from the deployment address. Results cannot be transferred between binaries.

`readFinalCollection` checks the returned owner, exact registration data, engine, mint, validator, frozen seat mapping, clock, acknowledged sequence, vector lengths, ranking permutation, scoreless status, prizes and fee. It requires the original active identity and the journal's finish sequence. Only phases 3 and 4 can yield a comparison. The reader preserves the program's tie order. It cannot verify the origin of player actions or authorize any payment.

The [contest evidence and build steps](../docs/MAGICBLOCK-CONTEST.md) cover three isolated Devnet matches. From the repository root, install the project dependencies and run `node magicblock/verify-contests.mjs`. No wallet is needed. The public workspace includes the programs, shared rules, fixtures and read-only verifier. Deployment and signer tooling stay private. Live matches continue to use the room server and Solana escrow.

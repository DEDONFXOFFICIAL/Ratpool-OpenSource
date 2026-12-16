# RatPool • Competitive scoring on MagicBlock

16 December 2026 · Solana Blitz v11 · isolated Devnet experiment

## What changed

In the first browser experiment the rollup tracked seven health updates. This second program calculates a match result from ordered, scripted events. The signer submits gameplay facts and never supplies a winner, score, ranking, fee or prize amount. The program uses the Solana clock to establish the start, bound incoming times and prevent an early result.

The contest uses a fixed two-zone test map, test identities and synthetic entry amounts. It has no token instructions, no paid-match authorization and no connection to player wallets. Live pools continue to run on Cloudflare with separate Solana escrow. The public game and Free Play do not run this experiment.

## How to read a result

The versioned contest account derives from the program, the initiating signer, a fresh nonce and the seed `ratpool-blitz-contest-v1`. The account fixes the validator, roster, entry and clock. Registration seals when it reaches the declared size. On each batch the program restores the checkpoint, checks the next sequence and applies ordered facts. It rejects the entire batch if an event fails. A completed three-minute contest must have all 179 zone ticks before the deadline and the declared final sequence. A missing tick cannot turn an incomplete game into a draw.

The game encodes HP in thousandths and proposed amounts in millionths. The final record keeps the scores, health, ranked indices, proposed amounts and Skulls. Phase 3 means ranked. Phase 4 means a full refund proposal. Phase 5 means interrupted with no result. A result is complete for this demonstration only after the contest account has returned to its original program on Solana.

| Fixture | Inputs | Expected outcome |
| --- | --- | --- |
| Tie | Seat 1 scores first. Seat 0 respawns, reconnects and equalizes. | 10–10. Seat 1 wins the tie. |
| Zone | Same eliminations, then seat 0 holds the new zone for one tick. | 15–10. Seat 0 moves into first place. |
| Refund | Every tick arrives and neither player scores. | No prizes, fee or Skulls. Both entries would be returned. |

In each ranked fixture, two synthetic entries of 1 yield a proposal of 1.80 for the winner and 0.20 for the platform. No tokens move during these tests.

## Finalized Devnet evidence

[Contest program](https://explorer.solana.com/address/8SbhbCEviiR2BSTVP8fPKxLmtb93gVKapTRYPWTR2zqB?cluster=devnet) and [deployment](https://explorer.solana.com/tx/3ntnfK1GFtRT3EPvxtUM6UJaozZF2imANBFSQiacYjKKKwVRWGFzfBnYNo7AH51qucsagSxdimamjcq4nLQigxm8?cluster=devnet). The three concurrent contests processed 548 scripted events. Each account returned to the contest program on Solana Devnet. The deployed binary SHA-256 was `1dd2e930f56c083b94fcb39f80b46203b7278348e4b342070ea6ae70b937a88e`.

| Scenario | Events | Delegation | Return | Final account |
| --- | ---: | --- | --- | --- |
| zone | 185 | [Delegate](https://explorer.solana.com/tx/X6bL9wL4zht7oPtQ8fJKLLCHwHWQNgmqcpS8gaKi8oFUd3oEiqoa3t7ta2EAb2Nwpyk2jHHsXpoHGoC7sZXuXi6?cluster=devnet) | [Return](https://explorer.solana.com/tx/2kmVWvNp6mggCFVZzgfb7yLdd2H51MfAR4fbSBWqEwnL6fytw1P33G3jMtG1SjN9KTzgC9qaH8V1yuTNyParHVFy?cluster=devnet) | [Result](https://explorer.solana.com/address/GD3p8bbUnkdNDXFiWMrwgU7czm3wnxDibS83qfVLoqiM?cluster=devnet) |
| tie | 184 | [Delegate](https://explorer.solana.com/tx/5jAVvFdrpqM1EWx764S1kkzgrSSennvbix6LZCC7wkcgAHwHM8c9kJTjQHGZDDJAnutCu5LpK7WjeLjXeNmivMK8?cluster=devnet) | [Return](https://explorer.solana.com/tx/27wkd92czX3NB9aPbXKfVtKwNCiuPK4RTQPeG1EFUo5sGMfkpj2Ed3CXuMhFPLY4nrKpZXHprh6KKG5x8vsnTnSn?cluster=devnet) | [Result](https://explorer.solana.com/address/B4bqHgbvs3edh9ghAXuTsw4iRoD5Tu8eqxmqyJv7ybRa?cluster=devnet) |
| refund | 179 | [Delegate](https://explorer.solana.com/tx/5icmXappeimdpCP2WftPk19U5jMU4ibvPcMLwo9jjwPYyGhZzXvvk4Gto18emDv1a7VimFnLyeqngszNxaGCAcNe?cluster=devnet) | [Return](https://explorer.solana.com/tx/27E5MqbSfh8qWgoCvBU7zEijJvv9yt18AhudD8tdU9eK4ARAxHFXxxmP6UosSffpiLqCkmokuUdpcKTaFfd6gcy9?cluster=devnet) | [Result](https://explorer.solana.com/address/9Rt5YDv6bHH7YxBbdZau2A7RKrdR9m1MVPCFVDeMC1rA?cluster=devnet) |

From the project root after installing dependencies, run `node magicblock/verify-contests.mjs`. This reads finalized Devnet data without a wallet. It checks the program, account history and returned results against the [receipts](../magicblock/fixtures/contests.json). Public RPC history availability may change.

## Local checks

Run from `magicblock/` with Rust and the checked-in lockfile.

```sh
cargo test --locked --workspace --features competitive-preview
cargo build-sbf --manifest-path programs/ratpool-contest/Cargo.toml --tools-version v1.57 --arch v3 --sbf-out-dir "$PWD/target/deploy"
anchor idl build -p ratpool_contest -o "$PWD/target/idl/ratpool_contest.json"
```

The native suite passed 16 tests, including every roster from two through 40 at four entry prices, serialized restarts, stale inputs, missing events and ranking. The existing room reference suite passed six traces and 156 policy combinations.

Three overlapping three-minute runs on local Solana and MagicBlock validators returned the expected final results. The harness also tested early closure, wrong signer, sequence gaps and replay. Earlier runs exposed delayed subscription confirmations and ranked results that stayed delegated past the timeout. Polling the original signature and clearing the unused snapshot bytes before commit resolved these symptoms on the repeat run. Further load tests are needed.

## Remaining limits

The signer selects the accepted event stream. The proof does not establish that every real-world player action was valid or delivered. The new program does not authenticate a collected escrow roster or enforce where every instruction ran. The demonstration uses a dedicated runner to delegate and submit to the rollup endpoint. A public receipt verifies the final state and account history, not all intermediate inputs.

Before live rollout, bind the paid roster and trusted authority, profile full matches under realistic traffic and outages, test event recovery, enforce the returned result inside a versioned escrow path, integrate the clients and reconcile receipts. Keep the original room authority for existing pools until that transition passes review.

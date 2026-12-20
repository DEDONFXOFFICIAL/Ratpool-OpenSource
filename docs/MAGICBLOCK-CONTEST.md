# RatPool • Competitive scoring on MagicBlock

**Hosted v8 evidence** · [520–145 duel and finalized payout](HOSTED-RECEIPT.md). Earlier scripted runs below have separate receipts.

16–20 December 2026 · Solana Blitz v11 · Devnet experiments and isolated validator tests

[Where MagicBlock fits in a match](../magicblock/README.md) · [Latest signed match measurements](#signed-multiplayer-tests-on-isolated-validators)

## What changed

In the first browser experiment the rollup tracked seven health updates. This second program calculates a match result from ordered, scripted events. The signer submits gameplay facts and never supplies a winner, score, ranking, fee or prize amount. The program uses the Solana clock to establish the start, bound incoming times and prevent an early result.

The contest uses a fixed two-zone test map, test identities and synthetic entry amounts. It has no token instructions, no paid-match authorization and no connection to player wallets. The hosted game uses a separate integration for competitive pools. Free Play runs locally.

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

The December 17 native suite passed 19 tests, including every roster from two through 40 at four entry prices, serialized restarts, stale inputs, missing events, receipt integrity and ranking. The existing room reference suite passed six traces and 156 policy combinations.

Three overlapping three-minute runs on local Solana and MagicBlock validators returned the expected final results. The harness also tested early closure, wrong signer, sequence gaps and replay. Earlier runs exposed delayed subscription confirmations and ranked results that stayed delegated past the timeout. Polling the original signature and clearing the unused snapshot bytes before commit resolved these symptoms on the repeat run. Further load tests are needed.

## December 17 capacity and recovery tests

These results cover a newer local build. The December 16 public receipts still refer to the deployed binary above. To reproduce the older source, use public revision `4a7045f`.

The December 16 program handled the position tests but exhausted its heap on a burst of 20 health changes with 40 players. The candidate saves only the affected player's prior health state and rolls it back if scoring fails. It also accepts up to 40 distinct position samples followed by a zone tick in one transaction. Ordinary batches remain limited to 20 events.

| Compiled program in LiteSVM | Events before burst | Position and timer transactions | First player's zone score | Peak record compute units, including burst |
| --- | ---: | ---: | ---: | ---: |
| Two seats, three simulated minutes | 537 | 179 | 475 | 20,483 |
| Forty seats, ten simulated minutes | 24,559 | 599 | 1,525 | 125,857 |

The 40-seat test previously needed 1,797 transactions for the same positions and ticks. Both runs accepted the final damage burst on the new build. LiteSVM advances the clock locally. This measures execution and storage, not network latency, a live match or escrow settlement. The tested candidate SHA-256 is `150c8f3cbac9c4ef7796372507b3c17e20726e3f98bd83d2dce2d4cbbcd0f578`.

On December 16, the Devnet runner recorded 38 batch submissions. The median time from transaction preparation to observed confirmation was 1,188 ms, the 95th percentile was 2,200 ms and the slowest was 2,958 ms. These numbers include RPC polling. A room waiting on each confirmation would fall behind the one-second zone clock. A full-room network test and an ordered delivery path independent of rendering are still required.

The local SQLite outbox stores each encoded instruction and the original transaction signature. A test interrupted the first send and reopened the database. The runner checked the saved signature and skipped a duplicate. It also rejected a conflicting input, a sequence gap, a confirmation for another room and an overflowing backlog. The 599-frame test used simulated acknowledgements. A separate test recorded 30 frames while the first confirmation stalled. The consumer reopened the journal and confirmed all 1,230 events in order without sending a duplicate. The production room does not use this outbox.

### Paid arena and roster checks

The next local build adds the Sewer arena alongside the two-zone fixture. Its SHA-256 is `7ea2736c0643aa76d00f279e4bef9608fba9fb231d9a023b36aba3b136186ead`. The program stores the opening zone and accepts a new zone only at the rotation boundary. It rejects the previous zone and out-of-range indices. All 17 rectangles match the web and Android source. The full-room LiteSVM check passed with an 8,384-byte account, 599 position and timer batches and a 134,404 compute unit peak. Players on the exact border scored zero.

The [read-only roster comparison](../magicblock/collected-roster.mjs) reads the escrow configuration, match, token vault and clock at the same finalized slot. It checks the collection instance and maps room slots to collected wallets in escrow order. An offline test encoded the Anchor layouts for all 39 room sizes and rejected 15 invalid snapshots. This reader cannot authorize payouts. A future escrow version must verify the binding on-chain.

### Local room comparison and compact returns

The first ten-minute, 40-seat run reached the end on the local Ephemeral Rollup. The base validator rejected its return as too large. All 600 submissions had been accepted. This is why the runner waits for finalized ownership on Solana and checks the returned data before reporting success.

The second attempt replaced the roster with a digest at the end. The rollup sent a difference against the account before delegation. Removing 40 wallets increased the amount of data that had to change. This attempt also failed. Its SHA-256 was `f52590a286c2a1110a8b09247ec402864f1e71e72e5f438176385eb9b2dea388`. Do not deploy it.

In LiteSVM the 40-seat Sewer run peaked at 132,904 compute units for a record. A separate three-minute replay used RatPool's Room class, a simulated clock and two synthetic seats mapped into reverse order. The room accepted damage, respawn and healing. The fixture supplied movements, a disconnect and reconnect, stale positions and four zone rotations. The [adapter](../magicblock/room-contest.mjs) wrote 534 facts in 185 batches and replayed the same inputs without duplicating them. LiteSVM executed the journal against the compiled program. Both players' scores and health matched the room at all 179 ticks. This checks a controlled input stream. It excludes real network delivery, input validation before acceptance, settlement and device latency.

The next local binary, `f9fa9e22f7a67304e39006eeb9a74ff01bcd07d60a71f3f8ca1a7fd7b8831ae0`, preserves the original roster, ranked seat indices, fee and proposed amounts. It packs scores, health and any Skulls into a single contiguous series of nonzero bytes for terminal results with three or more seats. The [decoder](../magicblock/contest-stats.mjs) reads these version 2 statistics in that order. A refund has no Skulls. An interrupted match has no payable result. Active games and two-seat receipts retain their original format.

On the first run with packed statistics, the local rollup sent a 1,060-byte transaction. The finalized Solana account matched all 40 wallets, health values, scores, ranked indices, Skulls, seven proposed amounts and the fee. The local validator pruned the opening transaction before the final history check. This run establishes the returned game state only. The median observed batch confirmation was 172 ms, the 95th percentile was 1,274 ms and the maximum was 25,651 ms. The validators were sharing a resource-constrained development machine. These are not phone-to-phone latency measurements.

### Verified ten-minute return on local validators

On 17 December a fresh local ledger retained the entire session. Both the opening delegation and the later return were confirmed in finalized history. The same packed program returned a 1,059-byte transaction. The verifier checked all 40 ordered wallets and the full terminal state.

| Check | Observed result |
| --- | --- |
| Inputs | 599 batches of 40 positions and a tick, then 20 damage events. 24,579 events in total. |
| Highest score | 1,525 zone points and 33 elimination points for a total of 1,558. |
| Synthetic pool of 40 | Proposed awards of 8, 7.2, 6.4, 4.8, 4, 3.2 and 2.4, plus a fee of 4. No tokens transferred. |
| Batch confirmation | Median 153 ms, 95th percentile 972 ms, maximum 24,423 ms. Eleven of 600 exceeded five seconds. |
| Finalized readback | 15,069 ms from the finish request. This includes base-chain finality and RPC polling. |

The full-room run used the two-zone fixture. The separate Sewer tests on the same binary matched 179 room ticks and reached 131,404 compute units at peak for a 40-seat record in LiteSVM. Both tests used scripted inputs. The five-second target for user-visible confirmation remains unproven. The public Explorer links above cover the three Devnet duels only.

After building the contest, run these checks from the repository root. The capacity script uses the existing escrow workspace's pinned LiteSVM dependencies in a temporary directory and requires an offline Cargo cache. Use Node 24 with TypeScript support and the installed game dependencies. For split Windows and Linux environments, pass a fresh output filename to the room test and set `RATPOOL_ROOM_TRACE` to the resulting file in Linux.

```sh
bash scripts/test-contest-capacity.sh
node magicblock/test-contest-outbox.mjs
node magicblock/test-contest-stats.mjs
node --experimental-strip-types scripts/test-contest-room.mjs
node --experimental-strip-types scripts/test-contest-map.mjs
node --experimental-strip-types magicblock/test-collected-roster.mjs
```

## Signed multiplayer tests on isolated validators

**20 December 2026 update.** In a full room of 40 scripted clients, all clients received the verified standings within 15.04 seconds of the match deadline. The test payout was recorded after 28.90 seconds. A separate scoreless match returned both stakes. A restart during a ranked payout recovered the original payment without paying twice. These measurements come from isolated validators with test tokens. Hosted multiplayer verification remains pending.

**19 December 2026.** Two scripted wallets signed separate challenges, entered a three-minute match and each staked one synthetic token. They joined escrow in the opposite order from their room seats. The room rejected a mismatched admission and a duplicate hit. The contest on the MagicBlock Ephemeral Rollup processed all 179 gameplay ticks and returned a ranked result to Solana.

The settlement service checked the finalized result against the match, roster and clock. Solana escrow paid 1.8 test tokens to the winner and 0.2 to the fee wallet. The winner received four Skulls. After the match and vault closed, retrying settlement returned the original receipt. Balances and standings stayed unchanged. Both runs passed.

### Timing from the match deadline

| Milestone | First run | Second run |
| --- | ---: | ---: |
| MagicBlock confirmed the finish | 0.515 s | 0.512 s |
| Both web clients received the finish notice | Unmeasured | 0.513 s |
| Solana account returned at confirmed commitment | 0.899 s | 0.907 s |
| Finalized outcome passed validation | 15.032 s | 15.191 s |
| Ranking received | 16.534 s | 15.291 s |
| Finalized payout recorded | 29.036 s | 29.310 s |
| Web query read the completed record | Unmeasured | 29.328 s |

The first run timed the first ranking delivery. The second timed delivery to both clients. The room now sends the finalized board while payment is pending. The delay after ranking verification fell from 1.502 s to 0.100 s. The early finish message confirms only that MagicBlock accepted the finish. **The five-second target for final verification remains open.**

These are individual measurements on a local Solana and MagicBlock validator pair with scripted WebSocket clients, an in-process room and API, and a disposable database. The web query measures a read after recording. It excludes browser rendering and the normal polling interval. These runs did not involve production funds or public Devnet transactions.

Separate program tests covered a scoreless match with both stakes returned and a ten-minute, 40-seat match with seven winners and a platform fee. They used direct program calls. A full 40-client signed match remains to be tested.

## Remaining limits

The signer selects the accepted event stream. The proof does not establish that every real-world player action was valid or delivered. The original Devnet demonstration does not authenticate a collected escrow roster or enforce where every instruction ran. The demonstration uses a dedicated runner to delegate and submit to the rollup endpoint. A public receipt verifies the final state and account history, not all intermediate inputs.

Before live rollout, test signed full-capacity rooms, reconnects and interrupted payments on hosted infrastructure. Verify the experience on player devices and independently review the escrow transition. Existing pools must finish under the rules they started with.

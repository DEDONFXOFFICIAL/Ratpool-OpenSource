# Where RatPool uses MagicBlock

**Hosted v8 evidence** · [520–145 duel and finalized payout](../docs/HOSTED-RECEIPT.md). Earlier scripted runs below have separate receipts.

In the hosted game, Cloudflare validates and orders actions for new competitive pools. RatPool’s program on a MagicBlock Ephemeral Rollup computes the result. Solana Devnet escrow checks that result against the collected entries before distributing test tokens. This guide covers the separate public test programs and their receipts.

## Follow a match through the public source

| Match stage | What happens | Where to look |
| --- | --- | --- |
| Admission and roster | The room authenticates players. The roster comparison checks the collected wallets and maps seats to them, even when entry order differs from room order. | [Roster reader](collected-roster.mjs) and [seat mapping](room-contest.mjs) |
| Delegation and start | The contest program registers seats, delegates the contest account and starts its clock. | [Contest program](programs/ratpool-contest/src/lib.rs) · `register`, `delegate_contest`, `begin_sewer` |
| Input and recovery | The room checks actions and orders accepted events. The delivery queue retains original batches and reconciles confirmations before advancing. | [Event encoder](room-contest.mjs) and [delivery queue](contest-outbox.mjs) |
| Gameplay on MagicBlock | The rollup applies health changes, deaths, respawns, streaks and zone ticks. The match clock limits when events can count. | [Contest program](programs/ratpool-contest/src/lib.rs) · `record` and [rules](rules/src/lib.rs) |
| Finish and return | The contest computes standings, proposed awards and the draw decision. Compact statistics reduce the data changed when the account returns to Solana. | [Contest program](programs/ratpool-contest/src/lib.rs) · `finish` and [statistics decoder](contest-stats.mjs) |
| Verification and settlement | The public verifier reads the earlier Devnet contests. In the newer isolated tests the service also checks the finalized result against escrow and verifies the payment receipt before marking rewards complete. | [Read-only verifier](verify-contests.mjs) and [test results](../docs/MAGICBLOCK-CONTEST.md#signed-multiplayer-tests-on-isolated-validators) |

The room still decides which inputs are valid. A returned account tells us what the program computed from those inputs. It cannot establish that every action reached the room.

## What you can verify

After installing dependencies, run the following command from the repository root. It needs no wallet.

```sh
node magicblock/verify-contests.mjs
```

The command checks the [three public Devnet contests](../docs/MAGICBLOCK-CONTEST.md#finalized-devnet-evidence). Those contests proposed outcomes without moving tokens. The [capacity and recovery checks](../docs/MAGICBLOCK-CONTEST.md#december-17-capacity-and-recovery-tests) exercise local fixtures.

The signed payout runs used disposable local validators and a synthetic token. The linked timings are reported measurements from those runs. The public checkout provides the comparison tools and contest source. It excludes the signing service, deployment settings and end-to-end payment runner.

[Read the signed match measurements and remaining tests](../docs/MAGICBLOCK-CONTEST.md#signed-multiplayer-tests-on-isolated-validators).

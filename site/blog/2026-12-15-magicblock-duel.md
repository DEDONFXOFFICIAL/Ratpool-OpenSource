---
title: "What happened when we ran a RatPool duel on MagicBlock?"
description: We followed seven health changes through a three-minute test on Solana Devnet. Here is what matched, where we saw delays and who decides your live match.
date: 2026-12-15
author: RatPool
cover: /assets/hero/takedown.jpg
cover_alt: Two rats facing off in the arena
---

A player reconnects during a fight. Their health bar says 75. Does the match still agree?

We used that moment to test [MagicBlock’s Ephemeral Rollups](https://docs.magicblock.gg/pages/ephemeral-rollups-ers/how-to-guide/quickstart) in RatPool. We wanted to know whether a separate program could keep the same health record as the room, even when a player left and came back.

## The first attempt stopped early

We ran two scripted browser sessions in an isolated three-minute duel. Both seats were test characters. Nobody paid an entry fee. Our test started after the room accepted an action, so it could check changes to health without deciding whether the original shot was valid.

On our first attempt, one character respawned too far away for the next hit to count. The room rejected it. We stopped that run, corrected the position sent by the test client and started again.

## Seven changes, seven matches

For the second run, we gave the MagicBlock rollup temporary control of a test account that recorded both characters’ health. The room sent accepted changes in order. We read the account after each change and compared it with the room.

The first hit took one character from 100 health to 87.5. An elimination and respawn followed. After the reconnect, the other character dropped to 75. Both records agreed on that hit and on the three changes that followed. The final health values were 100 and 85.

The program returned the account to Solana Devnet. You can inspect the [delegation](https://explorer.solana.com/tx/4HVFfADRo24UtFZn854aqMX4T9DzPQaDfKems2msZAcE12xehBo1p39TmUiB5Y7sHgAJFJY8BdLXCSRvdxcwD5xU?cluster=devnet) and the [return transaction](https://explorer.solana.com/tx/49Ct3cUk7XHGirJmUzhed7azUUnjyEwBF6jddKnRRwDRYrRE7day5ft3ShLkg7X8jj54mKBx2Yqd2UyviHTFr3eS?cluster=devnet) on Solana Explorer.

## Why live matches still use the room server

On the final hit, it took 13.8 seconds for our test to read the confirmed change. That measures the full trip through our test setup. It includes network and confirmation delays. We measured neither frame rate nor the rollup’s execution time in isolation.

In a follow-up run, we listened for account updates. The median confirmation time was about two seconds across seven events. Two still took longer than four seconds. In RatPool, four seconds is the entire window for extending a streak.

Our next test will keep the match moving while confirmations arrive. We need to see what happens when several players act at once, a message arrives late or the connection drops.

## Update on December 16

We tested a second question. Can a rollup decide the result from the events of a match? We ran three scripted duels on MagicBlock. At 10 points each, the first player to score won the tiebreak. In the next scenario, a single zone tick changed the outcome to 15–10. When neither player scored, the program proposed a full refund and no fee.

All three accounts returned to Solana Devnet. The tests moved no tokens. You can [check the results and transaction records](https://github.com/DEDONFXOFFICIAL/Ratpool-OpenSource/blob/main/docs/MAGICBLOCK-CONTEST.md).

## What this means when you play

In current [live pools](/play/), the Cloudflare room server tracks health and points, ranks players and signs the result. Solana escrow checks that result and handles entries, payouts and refunds in test USDC. MagicBlock has no role in deciding your prize. Free Play also runs without the test rollup.

You can check [how the clock and prize places change](/blog/two-to-forty/) or read the [technical breakdown](/whitepaper/#magicblock).

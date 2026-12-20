# RatPool × MagicBlock | Hosted Devnet receipt 001

On 20 December 2026, two players entered hosted competitive match [1797800959253938](https://www.ratpool.xyz/receipts/?match=1797800959253938) with 1.00 test USDC each. The winner scored **520 to 145** and received **1.80 test USDC** and four Skulls. The runner-up received zero of each. The remaining 0.20 went to the fee account. No refund was due.

## How the match reached settlement

RatPool’s Cloudflare room checked and ordered player actions. RatPool’s v8 program on a MagicBlock Ephemeral Rollup computed scores and standings. The contest account returned to Solana. A separate escrow program checked the result and distributed the pool. The room remains trusted for event validity and ordering.

RatPool recorded opening at 21:09:22 UTC, settlement at 21:13:34 and the payout record at 21:13:35. These timestamps describe application history. They do not measure time from the final shot to confirmation.

- [Contest opening and delegation](https://explorer.solana.com/tx/4JtiP1dexZaxEYdvQ6DH4paYGHPdBDXSHs6LGzwDWmgkVs7cfggGLgaBng2Enm4wuyFK4F5vdmzD5NMA6g3BChok?cluster=devnet)
- [Returned MagicBlock result account](https://explorer.solana.com/address/9HXt2gGsyYCPf1BS9mXYbCV1fnZKeVQgFfMsgFRVfDEo?cluster=devnet)
- [Finalized escrow settlement](https://explorer.solana.com/tx/4Lep1ndxrYPkyFH1SR6B2p9EtRTGTghNrShBpRT36mhC2xHz1XH3xZ9cDJ34Xk3HJTTuC2EcaXZyahXuDDn3Eryp?cluster=devnet)

## Reproduce the check

From the [public repository](https://github.com/DEDONFXOFFICIAL/Ratpool-OpenSource) root with Node 24 and pnpm installed, run

```sh
pnpm install --frozen-lockfile
node magicblock/verify-receipt.mjs 1797800959253938
```

The script reads public finalized Devnet RPC data. It checks the delegation instructions, result address, program owner, validator, match duration and standings. The raw seats scored 145 and 520. Ranking indices [1, 0] put the second seat first. Compare the settlement token changes in six-decimal units. The vault lost 2,000,000, the winner gained 1,800,000 and the fee account gained 200,000. The match and vault accounts closed. The RatPool history rows agreed with the recorded signature, ranks, prizes and Skulls.

The script checks a two-seat duel with one atomic settlement. It cannot inspect private history or phone screens. Only published IDs are supported. RPC throttling, unavailable historical data or a Devnet reset may prevent a later check. An incomplete read is inconclusive. This match does not establish hosted refund behavior, reconnect reliability, full-room latency or mainnet readiness.

## Following new matches

[Match Receipts](https://www.ratpool.xyz/receipts/) lists hosted v8 competitive payouts after RatPool records the finalized transfer and player awards. Completed refunds link to escrow history because claims can span several transactions. Empty rooms and pending payments are excluded. The first page checks for updates every 30 seconds while visible. Use Refresh to return to the newest 100 or paste a full match ID or payout signature. Older pages use the last match ID as the cursor.

The feed uses recorded settlement history. For subsequent payouts, the browser can load the returned account from public Solana Devnet RPC. If that service is unavailable, use the transaction links. A missing score does not mean a missing payment. The standalone script and JSON in this repository preserve the independently checked first duel. They do not update with the feed or certify every new match.

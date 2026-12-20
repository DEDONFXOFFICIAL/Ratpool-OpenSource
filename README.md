# RatPool Open Source

[![Source checks](https://github.com/DEDONFXOFFICIAL/Ratpool-OpenSource/actions/workflows/checks.yml/badge.svg)](https://github.com/DEDONFXOFFICIAL/Ratpool-OpenSource/actions/workflows/checks.yml)
[![Licence AGPL-3.0-only](https://img.shields.io/badge/licence-AGPL--3.0--only-blue)](LICENSE)

RatPool is a real-time 2D arena game for **web and Android**. Fly between platforms, contest a moving zone and chain eliminations before the clock runs out. A pool can start with as few as two players and hold up to 40. The number of prizes depends on how many players actually enter.

<p align="center">
  <img src="site/public/assets/demo-cover.jpg" alt="RatPool game demo — Ready to hunt?" width="560">
</p>

**[Run locally](#run-locally) · [Gameplay](#gameplay) · [Pools and payouts](#pools-and-payouts) · [Architecture](#architecture) · [Audit guide](#audit-guide) · [Development](#development)**

This repository contains the shared game client, Android project, website, multiplayer services, database and Solana escrow. **A fresh clone uses a mock wallet and simulated balances.** The rules below describe the version 7 pool implementation in this source tree. A deployed game may run a different version.

## Run locally

Use Node.js 24 and pnpm 10.28.2. From a terminal, run

```sh
git clone https://github.com/DEDONFXOFFICIAL/Ratpool-OpenSource.git
cd Ratpool-OpenSource
pnpm install --frozen-lockfile
pnpm dev
```

Open the loopback URL printed by Vite and choose **Free Play**. You can try the arena without an account, credentials, an environment file or funds. Keep development servers on loopback.

| What you want to try | Where to start |
| --- | --- |
| Learn movement and scoring | The tutorial and Free Play run locally against computer-controlled opponents. |
| Explore the pool screens | The default demo simulates the economy locally. There are no token transfers. |
| Test a networked match | Configure your own test services, identity provider and program using the [setup guide](docs/CONFIGURATION.md). |
| Review the source | Start with [the code map](docs/CODEBASE-MAP.md) or follow [one match](#a-match-from-join-to-settlement) through the stack. |

## Gameplay

A player can score in two ways. Each credited elimination earns **10 points** before bonuses. Staying alive inside the active zone earns **5 points per second**. Holding the zone for two seconds is worth a base elimination, so leaving it to chase an opponent has a cost.

The zone moves every 42 seconds with an eight-second warning. The jetpack lets you reach it quickly, but you need to manage fuel. Choose two owned weapons for the match, switch between them in the arena and collect supplies as you move.

### Controls

| Action | Keyboard and mouse | Controller |
| --- | --- | --- |
| Move | A / D or left / right arrows | Left stick |
| Jump and use the jetpack | Hold W, up arrow or Space | A / Cross or left trigger |
| Aim | Mouse | Right stick |
| Attack | Left click | Right trigger |
| Swap weapons | Q | Y / Triangle |
| Reload | R or right click | X / Square |
| Show scores | Tab | View / Share |
| Open the controls guide | H | Press the right stick |

On a touchscreen, use the on-screen controls. The [layout editor](src/screens/HudLayoutEditor.tsx) lets players adjust the size, position and opacity of their controls. The [controller setup](src/input/gamepads.ts) supports custom mappings.

### Streaks and the announcer

Each credited elimination restarts a **four-second window**. The first is silent. The second earns 11 points and triggers *Double Kill*. The third earns 12 and triggers *Triple Kill*. The fourth earns 13 and triggers *Epic Kill*.

From the fifth onward, each elimination earns **14 points**. The counter keeps climbing through *Monstrous*, *Supreme*, *Rampage*, *Unstoppable* and *Legendary*. Starting with the tenth elimination, each credit plays *Oh my God!* once.

Only the scorer hears their callout. Death or expiry resets the streak and preserves points already earned. The [shared scoring rules](src/arena/shared.ts) feed both [Free Play](src/arena/ArenaScene.ts) and [networked rooms](server/src/room.ts). The [audio code](src/audio/sfx.ts) selects the local recording.

### How ties are decided

The room sorts players by score, then by credited eliminations. If both are equal, the earlier first elimination wins. Remaining ties use the later first death, the earlier first point and finally the lower seat number, in that order.

For example, if two players each finish with 10 points and one elimination, the player who scored the first elimination ranks higher. A match where **everyone has zero points and zero eliminations** follows the [refund path](#refunds-and-recovery). A player can win on zone points alone.

## Pools and payouts

### Entry tiers

The client unlocks the next tier after two entries in the previous tier. An entry counts when the stake is collected. Players can progress without winning.

| Pool | Entry in test USDC | Unlock condition |
| --- | ---: | --- |
| The Drain | 1 | Available immediately |
| Sewer Works | 10 | Play The Drain twice |
| The Furnace | 20 | Play Sewer Works twice |
| The Vault | 50 | Play The Furnace twice |

See [tier definitions](src/state/types.ts) and [progression](src/state/progression.ts).

### Match length

The confirmed roster sets the combat clock. The lobby wait and five-second countdown are separate.

| Confirmed players | Match length in all four pools |
| ---: | ---: |
| 2–3 | 3 min |
| 4–6 | 4 min |
| 7–9 | 5 min |
| 10–14 | 6 min |
| 15–19 | 7 min |
| 20–24 | 8 min |
| 25–40 | 10 min |

The Drain, Sewer Works, The Furnace and The Vault share the same [match clock](src/state/poolClock.ts). A 24-player round lasts eight minutes. The 25th player takes it to ten minutes.

### Prize distribution

The gross pot equals the entry amount multiplied by the number of collected entries. In a settled match, the platform receives **10%** and the winners share **90%**. Each percentage below applies to the **whole pot**, so the fee is already accounted for.

| Players | Paid places | 1st | 2nd | 3rd | 4th | 5th | 6th | 7th |
| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 2–3 | 1 | 90% | — | — | — | — | — | — |
| 4–6 | 2 | 52% | 38% | — | — | — | — | — |
| 7–9 | 3 | 40% | 28% | 22% | — | — | — | — |
| 10–13 | 4 | 32% | 24% | 19% | 15% | — | — | — |
| 14–18 | 5 | 27% | 21% | 17% | 14% | 11% | — | — |
| 19–24 | 6 | 23% | 19% | 16% | 13% | 11% | 8% | — |
| 25–40 | 7 | 20% | 18% | 16% | 12% | 10% | 8% | 6% |

The [client calculates the preview](src/state/payout.ts). At match start, the [escrow program](program/programs/ratpool-escrow/src/instructions/lifecycle.rs) counts collected entries and stores the corresponding [prize weights](program/programs/ratpool-escrow/src/constants.rs). A player who only visited the lobby adds nothing to the pot.

### Worked examples

All amounts are in test USDC. The payout column lists gross amounts received in finishing order. Subtract a player's entry once to find their net change.

| Players | Entry | Pot | Platform fee | Payouts from first to last paid place |
| ---: | ---: | ---: | ---: | --- |
| 2 | 1 | 2 | 0.20 | 1.80 |
| 5 | 1 | 5 | 0.50 | 2.60, 1.90 |
| 7 | 10 | 70 | 7 | 28, 19.60, 15.40 |
| 10 | 10 | 100 | 10 | 32, 24, 19, 15 |
| 40 | 50 | 2,000 | 200 | 400, 360, 320, 240, 200, 160, 120 |

In the five-player example, first place gains **1.60** after the entry, second gains **0.90**, and the other three players each lose their **1** entry. The two payouts and the fee sum to the original 5.

### Leaderboards and referrals

Match score decides finishing order. **Skulls** track progression across matches. **Referral points** track qualifying finishes by directly invited players. Neither changes the USDC split.

- Prize places start at 100, 90, 80, 60, 50, 40 and 30 Skulls. The four tiers multiply those awards by 1, 2, 3 and 4 respectively. Other places start at 10 without a tier multiplier.
- The [paid leaderboard](src/state/skulls.ts) scales each award by the number of opponents faced, up to 24, and rounds down. A two-player Drain win earns 4 Skulls. A loss earns 0. At 25 players the winner earns the full 100.
- [Free Play](src/state/freePlay.ts) has a separate leaderboard. Its top seven base awards are 50, 45, 40, 30, 25, 20 and 15 Skulls.
- For qualifying direct referrals, a paid top-seven finish in a version 7 room of 25 or more earns the inviter 20 points. An eligible Free Play top-seven finish earns 5. [Settlement](api/match/settle.ts) and the [database credit function](supabase/migrations/20261130182044_referral_credit_requires_profiles.sql) record these awards.

## Where RatPool uses MagicBlock

**Live pools still use the Cloudflare room server for scoring and Solana escrow for settlement.** Free Play runs locally. RatPool is testing a competitive mode in which a program on a MagicBlock Ephemeral Rollup processes accepted gameplay events and computes the result.

| Stage | What RatPool tests | Public material |
| --- | --- | --- |
| Before play | Check the collected roster, map room seats to wallets and delegate the contest account | [Integration guide](magicblock/README.md) |
| During play | Apply hits, health changes, respawns, streaks, zone control and the match clock | [Contest program](magicblock/programs/ratpool-contest/src/lib.rs) |
| At the whistle | Compute scores, ranking, prize shares and Skulls, or identify a scoreless draw | [Competition rules](magicblock/rules/src/lib.rs) |
| After play | Return the result to Solana and verify it. In the settlement test, separate escrow pays the winners or returns stakes. | [Evidence and limits](docs/MAGICBLOCK-CONTEST.md) |

**20 December 2026 · Isolated multiplayer results.** Two scripted clients played through the room server with test tokens on disposable Solana and MagicBlock validators. Both received finalized standings within 0.839 seconds of the ranked match deadline. The payout was recorded at 1.064 seconds. In a draw, one player reconnected to the same seat. Both saw the result within 0.914 seconds and the refunds were recorded at 1.343 seconds.

Separate tests drove the room directly. A restart recovered a payout without paying twice, and all 40 clients in a full room received finalized standings in 2.552 seconds. These measurements apply to the isolated test run. Hosted match timing remains unverified. Live scoring and payouts are unchanged.

**19 December 2026.** Two signed, three-minute matches passed on isolated validators using test tokens. In that run both scripted web clients received the finish notice in **0.513 s**. The result finalized in **15.191 s** and the web reader saw the completed payout in **29.328 s**. That run missed the five-second verification target. [See the timing breakdown](docs/MAGICBLOCK-CONTEST.md#signed-multiplayer-tests-on-isolated-validators).

The public [health duel](site/blog/2026-12-15-magicblock-duel.md) and [three Devnet contests](docs/MAGICBLOCK-CONTEST.md#finalized-devnet-evidence) have separate receipts. Run `node magicblock/verify-contests.mjs` to inspect the Devnet contests without a wallet. The newer local payout tests used disposable accounts and have no public Devnet transactions.

## Architecture

### Live pools and the MagicBlock Devnet tests

The solid arrows show the current game. The dashed arrows trace the separate MagicBlock tests. No live player data or tokens enter the test program.

```mermaid
flowchart TD
    Web["Desktop browser"] --> Client["React and Phaser"]
    Android["Android app"] --> Client
    Client <-->|WebSocket| Room["Cloudflare rooms - movement, validation and standings"]
    Client <-->|HTTPS| API["Vercel API"]
    Room -->|Signed live result| API
    Client -->|Entry approval| Escrow["Solana escrow - test USDC"]
    API -->|Collect, settle or refund| Escrow
    API <-->|Profiles, history and stats| DB["Supabase"]
    subgraph Proof["Isolated Devnet tests"]
        Fixture["Scripted match events"] -.-> ER["MagicBlock Ephemeral Rollup"]
        ER -.->|Commit and return| Results["Solana Devnet contest account"]
        Results -.-> Verify["Read-only result verifier"]
    end
```

### Competitive match flow under test

In the isolated tests, the room validates and orders player actions. A RatPool program on MagicBlock computes the competitive outcome. The escrow program checks the returned result against the collected roster before paying anyone. **The live game has not switched to this flow.**

```mermaid
flowchart TD
    Player["Scripted web clients"] <-->|Controls and movement| Room["Cloudflare - networking, NPCs and input checks"]
    Room -->|Ordered actions| ER["MagicBlock - health, respawns, streaks, zones and timer"]
    ER -->|Confirmed state| Room
    ER --> Rank["MagicBlock - scores, ranks, prizes and Skulls"]
    Rank -->|Return result| Result["Solana - final match record"]
    Result -->|Check match, roster and amounts| Vault["Solana escrow - payout or refund"]
    Vault -->|Confirmed receipts| API["RatPool API"]
    Result -->|Final standings| API
    API --> DB["Supabase - history and stats"]
```

The [contest source](magicblock/programs/ratpool-contest/src/lib.rs), [rules](magicblock/rules/src/lib.rs) and [public verifier](magicblock/verify-contests.mjs) cover the scripted tests. The [local capacity and recovery tests](docs/MAGICBLOCK-CONTEST.md#december-17-capacity-and-recovery-tests) exercise 40 simulated seats and interrupted delivery. Hosted load, recovery under real network interruptions and release review remain open. Free Play stays local.

| Component | Responsibilities | Where to read |
| --- | --- | --- |
| Game client | React screens, TypeScript game state, Phaser simulation, input and audio | [App](src/App.tsx) · [State](src/state/store.tsx) · [Arena](src/arena/ArenaScene.ts) |
| Wallet and economy | Mock balances, embedded Solana wallet integration, entry approvals and transaction validation | [Wallets](src/wallet) · [Economy](src/economy) · [Chain](src/chain) |
| Multiplayer | Matchmaking, room state, live scores, reconnects and signed results in Cloudflare Durable Objects | [Lobby](server/src/lobby.ts) · [Room](server/src/room.ts) · [Protocol](src/net/protocol.ts) |
| MagicBlock experiments | [Integration guide](magicblock/README.md), isolated gameplay and reward calculations | [Programs](magicblock/programs) and [receipts](docs/MAGICBLOCK-CONTEST.md) |
| Serverless API | Account access, sponsored transactions, purchases, match processing and recovery | [API](api) · [Match routes](api/match) |
| Database | Profiles, purchases, match history, leaderboards, referral credits and access policies | [Schema](supabase/schema.sql) · [Migrations](supabase/migrations) |
| Escrow | Solana accounts, stake collection, prize distribution, receipts and refund claims | [Rust source](program/programs/ratpool-escrow/src) · [Client bindings](src/chain/escrow.ts) |
| Android | Capacitor shell, app links, sign-in return and update prompts | [Native project](android) · [Client integration](src/native) |
| Website | Separate Vite app with the landing page, interactive explanations and articles | [Site](site) · [Blog](site/blog) |
| Art and sound | Runtime assets, artwork pipeline, music and the arena announcer | [Assets](public/assets) · [Art](art) · [Audio](src/audio) |

### A match from join to settlement

Consider five players who each choose The Drain. The distinction between **approval**, **collection** and **settlement** explains when their balances change.

1. **Join.** The [client](src/economy/ChainEconomy.ts) asks each wallet to approve one entry at the displayed price. [Joining](program/programs/ratpool-escrow/src/instructions/join.rs) authorizes collection. The tokens remain in the players' accounts at this stage.
2. **Lock.** The room normally gathers approvals for 60 seconds. All 40 approvals can close the window early. With fewer than two approvals it can keep waiting. Once the room locks, it stops accepting changes to the roster.
3. **Collect.** The [collection route](api/match/collect.ts) moves approved entries into escrow. The room reconciles its seats against the on-chain record. If all five entries are collected, the pot is 5 test USDC. If only three are collected, the prize count falls from two to one.
4. **Play.** With five confirmed players, the room starts a five-second countdown followed by four minutes of combat. It validates scoring events, keeps the clock and orders the final standings.
5. **Settle.** The [room signs the result](server/src/api.ts). The [settlement route](api/match/settle.ts) submits it to the [program](program/programs/ratpool-escrow/src/instructions/settle_signed.rs). For a scored five-player match, the program pays 2.60 and 1.90 to the two winners and allocates 0.50 to the platform.
6. **Record.** The API records the receipt, results and eligible leaderboard credits. If a response is lost after payment, recovery looks up the existing on-chain receipt before reporting the result.

## Refunds and recovery

| Match outcome | What happens to collected entries |
| --- | --- |
| Too few entries collected to start | The match can be cancelled. Any collected entries become refundable. |
| Everyone finishes with zero points and zero eliminations | The room signs a separate scoreless result. The API starts refund processing instead of selecting winners. |
| Settlement misses its deadline | The program closes the payout path and makes outstanding entries refundable. The expected policy sets the deadline 30 minutes after the first collection. |
| Settlement succeeds but the client loses connection | The API can recover the existing receipt and reconcile the recorded outcome. |

A refund returns the full entry without a platform deduction. A claim can be submitted on a player's behalf, but the [refund instruction](program/programs/ratpool-escrow/src/instructions/claim_refund.rs) fixes the destination to that player's token account. A pending claim still needs confirmation.

### If RatPool's servers are down

The [standalone refund utility](scripts/refund-expired.mjs) can inspect eligible claims independently of the game website. Follow the [refund instructions](program/README.md#refund-inspection) for a read-only dry run. Verify the original match's network and program address first. The example address in this checkout is a placeholder.

## Audit guide

For a reproducible review, record the commit SHA with `git rev-parse HEAD` and identify the component and environment under review. A source review can establish what this revision implements. Verifying a running service also requires evidence of the deployed versions and settings.

### Security model

| Review question | What the code checks | Source |
| --- | --- | --- |
| Who decides the result? | The room signs the ranking. The program verifies the signature, eligible recipients and payout policy. It relies on the room for the accuracy of gameplay events. | [Room](server/src/room.ts) · [Settlement](program/programs/ratpool-escrow/src/instructions/settle_signed.rs) |
| What does a player authorize? | The wallet flow checks the proposed transaction and binds a join to the expected entry amount. | [Client checks](src/economy/txCheck.ts) · [Join instruction](program/programs/ratpool-escrow/src/instructions/join.rs) |
| How are server requests authenticated? | Signed room requests cover the route, time, one-time nonce and body. The API verifies them and records nonce use. | [Request signing](server/src/api.ts) · [Verification](api/_lib.ts) · [Database access](api/_db.ts) |
| When can a paid pool open? | Readiness checks include the configured room signer, program identity, reviewed binary digest and size, and expected escrow settings. | [Room readiness](server/src/readiness.ts) · [API readiness](api/_readiness.ts) |
| What happens if payment is interrupted? | The API tracks transaction sponsorship, recovery reserves, existing settlement receipts and outstanding refund claims. | [Sponsor budget](api/_sponsorBudget.ts) · [Refund handling](api/_refund.ts) |

### SQL and database review

Start with [database setup](supabase/README.md). Use an empty, isolated database and synthetic identities.

1. Read [the base schema](supabase/schema.sql), the [dated SQL files](supabase) and then the [migrations](supabase/migrations) in filename order. Later migrations change earlier permissions and functions.
2. Review the resulting grants, row-level security policies and function execution rights as anonymous, authenticated and service-role callers. Compare each with the access the [API](api) and [client](src/chain/db.ts) actually require.
3. Trace one result from [settlement](api/match/settle.ts) to the match and leaderboard records. Check that retries cannot award a second credit.
4. For a deployment review, compare the target's applied migrations and effective permissions with the reviewed schema. Keep player records and service credentials out of the report.

### Escrow and deployment review

Start with the [program guide](program/README.md), [instructions](program/programs/ratpool-escrow/src/instructions) and [LiteSVM tests](program/programs/ratpool-escrow/tests). Compare the client preview, the roster locked at start and the final receipt for the same match.

For a specific deployment, establish the network, program address, deployed binary, upgrade authority and active configuration separately. Changing a program ID changes the build. The example ID and local tests cannot establish which binary a live service runs.

Report sensitive findings through [private vulnerability reporting](SECURITY.md). Public issues should contain only sanitized examples.

## Development

### Follow the client

[`main.tsx`](src/main.tsx) mounts [`App.tsx`](src/App.tsx). The [game provider](src/state/store.tsx) owns navigation, the selected tier and match state. [`Arena.tsx`](src/screens/Arena.tsx) creates the Phaser scene. The [HUD](src/arena/HUD.tsx) displays the scene's state and accepts touch input. [Desktop and controller input](src/arena/desktopInput.ts) feeds the same controls.

The local mock game, web game and Android app share this code. [Chain configuration](src/chain/config.ts) selects the economy, and [network configuration](src/net/config.ts) determines whether a room service is available. The [mock](src/economy/MockEconomy.ts) and [chain](src/economy/ChainEconomy.ts) implementations share an [economy interface](src/economy/EconomyService.ts).

### Run the services

For local multiplayer development, follow [configuration](docs/CONFIGURATION.md), [database setup](supabase/README.md) and [escrow setup](program/README.md). Use disposable test identities. The configured sign-in flow uses Google through [Privy](src/wallet/PrivyShell.tsx) with an embedded Solana wallet.

After configuring your own services, start the API and the room worker in separate terminals from the repository root.

```sh
node scripts/local-api.mjs
```

```sh
pnpm exec wrangler dev --config server/wrangler.toml --local
```

The API listens on loopback port 4185 by default. The worker uses [its local configuration](server/wrangler.toml). Starting these processes alone does not enable paid play.

### Verify a checkout

Run the following checks from the root after installing dependencies.

```sh
pnpm check
pnpm check:rooms
pnpm test:offline
pnpm test:payment-safety
pnpm test:faucet
```

| Test area | What to run or review |
| --- | --- |
| Pool policy | [All 156 roster and tier combinations](scripts/test-pool-policy.mjs) and [room decisions](scripts/test-dynamic-pools.mjs) run in `pnpm test:offline`. |
| Public defaults | [Default settings](scripts/test-public-defaults.mjs) check disabled paid access and compare the room's signed test result with the Rust fixture. |
| Browser behavior | Install Chromium with `pnpm exec playwright install chromium`, then run `pnpm test:streaks` and `pnpm test:updates`. |
| Database | Read [the economy test](scripts/test-economy-v6-sql.mjs) and [sponsorship test](scripts/test-sponsor-budget.mjs) before using a disposable PostgreSQL instance. |
| Solana program | On Linux or WSL, follow the [toolchain instructions](program/README.md), then run `bash program/build.sh` followed by `bash program/test.sh`. |

### Build the client, website and Android app

Build the game with `pnpm build`. For the separate website, install its dependencies and start its development server.

```sh
pnpm --dir site install --frozen-lockfile
pnpm --dir site dev
```

| Target | Command | Output |
| --- | --- | --- |
| Website | `pnpm --dir site build` | Static pages and articles in `site/dist/` |
| Combined web project | `node scripts/build-all.mjs` | Website at the root, configurable game under `/play/` with old demo links redirected there |
| Android | `node scripts/build-app.mjs` | Builds `dist-app/` and syncs it into the Capacitor project. Open `android/` in Android Studio with JDK 21 for a debug build. |

The [public workflow](.github/workflows/checks.yml) runs tests and builds with read-only repository permissions. It has no deployment step.

### Before distributing a fork

- Use your own service endpoints, identity provider, escrow deployment and signing setup. Review the [example settings](.env.example) and [configuration guide](docs/CONFIGURATION.md). Treat every `VITE_` value as public.
- Replace example domains, request signing origins, Android application IDs, deep links, OAuth redirects, store destinations and update URLs. Review the website copy and content security policy together.
- Keep server credentials, signing materials, release binaries and player records outside the source tree. Review [media and trademark terms](ASSETS.md) before distributing assets.

## Contributing

See [the contribution guide](CONTRIBUTING.md) for the review process. Include the affected game modes and the checks you ran. For changes to payouts, compare the preview, room roster, escrow receipt and leaderboard record for the same example.

## Licence

RatPool's original source code in this release is licensed under [GNU AGPL version 3 only](LICENSE) (SPDX `AGPL-3.0-only`). If you modify it and let users interact with your modified version over a network, prominently offer those users access to the corresponding source at no charge as described in section 13. Keep that source matched to the version they use. Do not publish credentials with it.

Artwork, audio, fonts, third-party software and brand marks have [separate terms](ASSETS.md). Earlier review-only snapshots retain their historical notices.

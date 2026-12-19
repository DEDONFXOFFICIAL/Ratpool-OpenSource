# RatPool codebase map

Start here to locate a feature before editing it. Paths are relative to the
repository root. Search the named symbol inside the listed file; symbols stay
useful when line numbers move. The source SQL describes the database structure;
it does not establish which migrations have been applied to a hosted database.

## Application and data flow

`src/main.tsx` mounts `src/App.tsx`. `App` supplies the wallet and game providers,
the responsive `Stage`, and the screen router. `GameProvider` in
`src/state/store.tsx` owns navigation, player state, matchmaking and match results.

Menus -> game store -> `src/screens/Arena.tsx` -> Phaser `ArenaScene`.
The HUD and input adapters write `arenaInput`; the scene reads it, simulates the
local fighter and publishes `hudStore`. Networked matches also use `RoomClient`
over WebSocket. Pool lifecycle requests go through the serverless API to Solana;
Supabase records accounts, profiles, purchases and results.

## Feature lookup

Frequently used entry points, with line links checked on 23 November 2026:

- [Screen router](../src/App.tsx#L47): `Router`.
- [Game state](../src/state/store.tsx#L337): `GameProvider`.
- [Arena lifecycle](../src/screens/Arena.tsx#L146): `Arena`.
- [Desktop and controller input](../src/arena/desktopInput.ts#L44): `useArenaControls`.
- [HUD and touch widgets](../src/arena/HUD.tsx#L60): `HUD`.
- [Question mark controls guide](../src/arena/ControlsGuide.tsx#L19): `ControlsGuide`.
- [Gameplay input consumption](../src/arena/ArenaScene.ts#L3535): `controlPlayer`.
- [Controls tutorial](../src/arena/Coach.tsx#L273): `Coach`.
- [Base database tables](../supabase/schema.sql#L21): `profiles`, followed by matches, results and accounts.

Line links are a snapshot; use the symbol names to relocate code after edits.

| When changing | Start here | Related locations and useful symbols |
| --- | --- | --- |
| Screen navigation and application entry | `src/App.tsx` (`Router`, `App`) | `src/main.tsx`; `src/state/store.tsx` (`GameProvider`, `useGame`); `src/state/types.ts` (`Screen`) |
| Title screen entry and loading | `src/screens/Landing.tsx` (`Landing`, `enter`) | Ready gates mouse/touch, keyboard entry and sign-in return; any ordinary key enters without button focus, while Tab, modifiers, browser shortcuts and open controller dialogs keep their usual behavior |
| Desktop, controller and touch input | `src/arena/desktopInput.ts` (`useArenaControls`, `mouseAim`, `stick`); `src/arena/inputMode.ts` (`useInputMode`) | `src/arena/HUD.tsx` (`HUD`, `Joystick`, `ThrowPad`, `SlashPad`); desktop has no clickable combat buttons. G throws gas, R/right click reloads, Q swaps the selected pair, H opens help. Current weapon/ammo/gas are read-only; essential status, timer and map remain. Right click is owned only during active gameplay inside `Arena.tsx`'s `data-arena-game`; dialogs/text fields retain native behavior. `src/arena/shared.ts` (`ArenaInput`, `arenaInput`, `resetInput`); `ArenaScene.controlPlayer` and `melee` accept strikes only with the cutlass; gun melee UI, F and controller melee bindings are removed |
| Controller menus, connection status and custom layouts | `src/input/GamepadNavigation.tsx`; `src/input/gamepads.ts` | `ControllerSetup.tsx` supplies diagnostics and guided mapping; `ControllerKeyboard.tsx` supplies text entry; `App.tsx` mounts navigation before sign-in; `SettingsScreen.tsx` exposes setup |
| Arena setup, teardown and match modes | `src/screens/Arena.tsx` (`Arena`, `buildFighterSpecs`, `roomFighterSpecs`) | `src/arena/ArenaScene.ts` (`init`, `create`, `update`); `src/arena/roster.ts` |
| Walking, flying, ducking, weapons and hits | `src/arena/ArenaScene.ts` | `controlPlayer`, `controlBot`, `tryFire`, `melee`, `throwGrenade`, `damage`, `kill`, `respawn` |
| Weapon balance, ammunition and timing | `src/arena/shared.ts` (`WEAPONS`) | `src/economy/catalog.ts`; `src/economy/prices.ts`; server also imports shared gameplay definitions |
| Map geometry and platform collisions | `src/arena/arenas.ts` (`ARENA_YARDS`, arena definitions) | `ArenaScene.buildLevel`, `addPlatform`, `resolveRamps`; `scripts/check-level.mjs` |
| Arena scenery and material appearance | `src/arena/backdrop.ts`; `src/arena/platformArt.ts` | `ArenaScene.buildBackground`, `buildTextures`, `buildEmitters`; `src/arena/renderScale.ts` |
| Rat art and animation | `src/arena/bakedRat.ts`; `src/arena/ratFigure.ts`; `src/arena/frontRat.ts` | `src/art/appearance.ts`, `garments.ts`, `headTraits.ts`; `src/state/traits.ts`; `public/assets/rat2d/`; `art/blender/` |
| Weapon artwork | `src/art/weaponArt.ts`; `src/ui/ItemArt.tsx` | `public/assets/items/v2/`; `art/items/`; `ArenaScene.dressGun`, `muzzle`, `poseArm` |
| Jet fuel artwork | `src/ui/FieldIcon.tsx` and `public/assets/ui/field/jet-fuel.png` | The fuel readout in `HUD.tsx` and `ArenaScene.preload` use the same jerry can. A pickup fills the tank to the fighter's maximum. |
| Initial clock, pickups and automatic reload | `src/screens/Arena.tsx` (`openingSeconds`), `src/arena/ArenaScene.ts` (`onPickup`, `updateWeapon`, `tip`, `updateHud`), `src/arena/HUD.tsx` | Start with the room clock or roster duration and exclude countdown seconds. Ammo collection and loadout hints use temporary notices. Only eliminations enter the feed. An empty slot reloads from available reserves after the last shot. Test both touch and desktop layouts with `node scripts/test-streaks.mjs`. |
| HUD readouts, controls help and kill feedback | `src/arena/HUD.tsx`; `src/arena/ControlsGuide.tsx` | Question-mark button opens the native controls dialog; `hudStore` in `shared.ts`; `src/arena/matchPresentation.ts`; `ArenaScene.updateHud`, `pushFeed`; styles in `src/index.css` |
| Settings combat layout editor | `src/screens/HudLayoutEditor.tsx`; `src/state/settings.ts` (`HUD_CONTROLS`, `hudStyle`) | Renders the live `HUD` in editing mode. Touch weapon swap has its own position, size, opacity and visibility, separate from the timer, zone display and zoom buttons. |
| Tutorial and controls instructions | `src/arena/Coach.tsx` (`STEPS`, `Coach`) | `src/ui/TutorialOffer.tsx`; `src/screens/Guide.tsx`; tutorial mode in `Arena.tsx` |
| Kill streaks, scoring and personal announcer | `src/arena/shared.ts` (`creditKill`, `STREAK_WINDOW_MS`); `server/src/room.ts` (`Room.kill`); `src/arena/ArenaScene.ts` (`kill`) | 10 base points plus one per previous credited kill within the rolling 4-second window, capped at +4 from the fifth kill. Death clears the victim’s streak immediately, including self-eliminations. Points already earned stay on the board. Counts keep climbing, with one drawn-out “Oh my God!” per credited kill from ten onward. The room sends count and expiry only to the scorer via `src/net/protocol.ts` and `src/net/room.ts`. Free Play uses the same rule per fighter. `HUD.tsx` (`StreakMeter`), `src/audio/sfx.ts` (`announce`, `streakTitle`) and `public/assets/audio/announcer/` provide local feedback. Each tier uses one fixed recording with its own syllable timing and pitch contour. Only Double, Triple and Epic include “Kill”. The streak meter fits between the health panel and timer. A personal self-elimination plays `announceSelfKO` and briefly shows `.hud-self-ko`. Tutorial excluded. |
| Observation-only decoys | `src/arena/aimReview.ts`, `server/src/room.ts` (`presentDecoys`, `observeAim`), `src/arena/ArenaScene.ts` (`updateMap`, `tryFire`), `HUD.tsx` | One position per two fighters, refreshed every four seconds. Room state uses slots outside the roster. Local Free Play uses undrawn map entries. No collisions, credit or enforcement. Five distinct layouts targeted in a rolling minute generates `aim-review`. Worker logs use match + seat. Completed ranked Free Play sends a signed client summary via `src/state/freePlay.ts`, `src/chain/walletRequest.ts` and `api/_freeplay.ts`. Deduplicate by session ID. |
| Sound effects and recorded samples | `src/audio/sfx.ts` (`Sfx`, `event`, `loadSamples`) | `public/assets/audio/weapons/`; its `CREDITS.md`; `scripts/sfx-bake.mjs` |
| Music and background suspension (arena rhythm, menu stream, announcer ducking) | `src/audio/music.ts`; `src/audio/background.ts` | `public/assets/audio/ready-to-hunt.mp3`; `src/native/appShell.ts` |
| Main menu and 3D lobby | `src/screens/Hub.tsx`; `src/lobby/LobbyScene.tsx` | Start Game shows its label without a price subtitle; pool prices are shown in `LobbySelect.tsx`; `Warehouse.tsx`, `WetFloor.tsx`, `DrawnRat.tsx`, `LobbyPost.tsx`, `useLobbyText.ts`; `src/ui/RatPortrait.tsx` |
| Character creation | `src/screens/CharacterCreator.tsx` | `src/state/traits.ts`; `src/art/`; `src/ui/RatPortrait.tsx` |
| Store, collection and two-weapon combat loadout | `src/screens/Profile.tsx`; `src/ui/WeaponLoadout.tsx`; `src/economy/catalog.ts` (`selectedWeapons`, `normalizeLoadout`, `chooseWeapon`, `ownedArsenal`) | Arsenal slot cards open a slot-specific Collection showcase of owned weapons. Equip saves the selected slot and the backup can be cleared. The general Collection still shows the entire catalog. `Loadout.weapons` is migrated from legacy saves and syncs through `accountSync.ts`. Purchases preserve the chosen pair. `GameProvider.joinRoom` sends the pair for ownership verification; Free Play snapshots it in `Arena.tsx`. Tutorial lends a pistol and cutlass. |
| Profile, results and leaderboards | `src/screens/Profile.tsx`, `Results.tsx`, `Leaderboard.tsx` | `src/state/leaderboard.ts`, `payout.ts`, `skulls.ts`, `progression.ts`; `src/chain/db.ts` |
| Player consent and field UI | `src/screens/AgeGate.tsx`; `src/state/terms.ts`; `src/ui/FieldIcon.tsx` | Terms v4 explains dynamic prizes and scoreless refunds and records approval to collect an explicitly approved stake and process payouts or refunds. Field artwork in `public/assets/ui/field/` and scoped styles in `src/index.css` are shared by the hub, Profile, Settings, and the combat HUD. `ArenaScene.update` handles weapon switching through countdown and respawn. |
| Invite popup and history | `src/ui/InviteSheet.tsx`; `src/ui/Sheet.tsx` | Profile and the Referrals tab open the same dialog. `src/chain/db.ts` signs page requests for `api/_referral.ts`; old clients keep their original recent-invite response. |
| Free Play leaderboard and pool skull multipliers | `src/state/skulls.ts` (`skullsForRank`, `POOL_SKULL_MULTIPLIERS`); `src/state/freePlay.ts` | Leaderboard tabs: Matches / Free Play / Referrals. New Free Play sessions award 50 / 45 / 40 / 30 / 25 / 20 / 15 for ranks 1-7 and 10 for ranks 8-40 by overall placement, to the signed player only; bots never enter the persistent board. Full 10-minute, unflagged matches only; tutorial/early quit/practice earn none. At 25+ players paid ranks 1-7 use 100 / 90 / 80 / 60 / 50 / 40 / 30, multiplied by 1 / 2 / 3 / 4 for pools 1 / 10 / 20 / 50 USDC. Below 25, only paid places get rank multipliers. All other ranks start from 10. Scale all awards by min(24, opponents)/24 and round down. Versioned sessions preserve unfinished legacy awards. `Arena.tsx` waits for ranked session confirmation before starting the match clock. Ranking setup retries the same session automatically and never offers unranked practice; locally created profiles are registered if missing. `Arena.tsx` queues completion; `App.tsx` retries credits on all screens, and `Results.tsx` shows pending/credited/rejected Free Play skulls; `LobbySelect.tsx` shows multipliers. `api/profile.ts` dispatches signed sessions to `api/_freeplay.ts`, without an extra hosting function or Solana transaction. Paid results use insert-missing writes so retries preserve historical scores |
| Settings and editable HUD layout | `src/state/settings.ts` (`Settings`, `HUD_CONTROLS`, `hudStyle`, `normalizeSettings`) | `src/screens/SettingsScreen.tsx`, `HudLayoutEditor.tsx`; account sync stores settings across devices. Cloud and local settings use the same HUD migrations. `App.Router` waits for account restoration before opening signed-in screens; restore and save failures retry automatically without a restart |
| Shared widgets, typography and colors | `src/ui/widgets.tsx`; `src/index.css` | `README.md`; `src/ui/icons.tsx`, `Backdrop.tsx`, `useReducedMotion.ts` |
| Screen scaling, rotation and safe areas | `src/ui/Stage.tsx` (`Stage`, `stageSize`, `screenToDesignDelta`) | `src/arena/renderScale.ts`; `src/native/device.ts` |
| Graphics fallback and weak devices | `src/arena/graphicsLoss.ts`; `src/arena/renderScale.ts` | `Arena.tsx` canvas creation; `src/ui/Rat3D.tsx`; graphics quality setting |
| Sign-in and embedded wallet | `src/wallet/PrivyShell.tsx`, `privy.ts`, `SolanaProviders.tsx`, `WalletAdapter.ts` | `src/screens/WalletConnect.tsx`; `api/app-auth.ts`; `server/src/google.ts`, `auth.ts` |
| Account persistence and recovery | `src/state/accountSync.ts`, `profileScope.ts`, `activeMatch.ts` | `src/chain/db.ts`; `api/profile.ts`, `api/_account.ts`; `GameProvider`. Saves require a successful fresh account read, include edits made during that read, and retry failures. `Profile.tsx` retries transaction history reads on a timer and reconnect, with loading/error states |
| Pool selection, prices and waiting rooms | `src/state/types.ts` (`PRICE_TIERS`); `src/screens/LobbySelect.tsx` (`RoomMatchmaking`, `StakeCollection`); `src/net/room.ts` (`RoomClient`) | 1 / 10 / 20 / 50 USDC; 2–40 paid players in one queue per tier, repeating 60-second windows. A full 40 approved entries can lock early. See PoolPreview and src/state/payout.ts for estimates. The waiting screen counts connected players. The locked screen shows coin progress from confirmed vault transfers, supplied by `Room.judgeFill` via signed `/api/match/status` requests. Countdown starts after the confirmed paid roster is known. Tier unlocks remain in `progression.ts`. The room and settlement API use `matchSecondsFor(tier, stakers)` in `src/state/poolClock.ts`. All tiers run ten minutes at 25–40 collected seats. Only pre-v7 rooms retain their original tier clock. |
| Multiplayer messages and interpolation | `src/net/protocol.ts`; `src/net/room.ts` | `src/arena/puppetTrail.ts`; `ArenaScene.onNet`, `sendStates`, `applyPuppet`; `server/src/room.ts` |
| Worker routes and server authentication | `server/src/index.ts`; `server/src/auth.ts`; `server/src/api.ts` | `server/wrangler.toml`; `README.md`. `/health` reports protocol/capacity; `/health?api=1` checks the configured API through the worker and exposes only readiness/version/pause flags |
| Build 67 verified payouts and refund status | `src/state/poolClock.ts`, `boardTypes.ts`, `src/state/store.tsx`, `src/screens/Results.tsx`, `src/ui/ActiveMatchCard.tsx` | Confirmed leaderboard replaces saved totals. Only completed claims confirm a return. `api/_refund.ts` records v7 outcomes before close. `scripts/refund-expired.mjs` handles v6 and v7. |
| Dynamic paid rooms (economy 7) | `src/state/payout.ts`, `src/state/skulls.ts`, `src/arena/shared.ts`, `server/src/room.ts`, `api/match/settle.ts`, `site/src/interactive.ts` | `Room.judgeFill` locks actual stakers. On-chain `handle_start` pins 1–7 prizes by collected count. `comparePool` uses score, kills, earlier first credited kill, later first death, earlier first point, then slot. Scoreless matches use a separate signed refund, pending UI and normal claim retries. See [rules and rollout](../README.md) and `pnpm test:pools`. |
| Stakes, payouts and refunds | `src/economy/ChainEconomy.ts`; `src/chain/escrow.ts` | `api/match/*.ts`; `api/_lib.ts`, `_settle.ts`, `_refund.ts`; `program/programs/ratpool-escrow/src/`; `README.md`; `README.md` describes new config/match seeds, pinned seven-place policy, same guard/referral PDAs, and gated devnet cutover. `api/_maintenance.ts` blocks new paid exposure during the cutover; `GET /api/profile` reports the public pause flag. `Smart-Contracts/README.md` provides an owner guide and dated source ZIP (working source stays in `program/`) |
| Devnet test-USDC claims | `src/chain/faucetRules.ts`; `src/chain/faucet.ts`; `api/faucet.ts` | Shared claim size 10, refill eligibility below 50 test USDC to cover current pool tiers. Wallet-signed, nonce-protected request; real SPL `mintTo` on explicitly configured devnet only. Existing cooldowns and platform SOL checks remain. Profile refreshes the actual chain balance; no local credit is created. `GET /api/profile` reports faucet policy for release checks |
| Transaction validation | `src/economy/txCheck.ts`; `src/chain/walletRequest.ts` | `join(id, expected_entry)` binds approval to the displayed price in client, API and contract; `api/match/sponsor.ts`; `README.md`; `api/wallet/transfer.ts` |
| Referrals and invite handoff | `api/_referral.ts`; `src/chain/db.ts` | Website keeps the first invite and adds an encoded Play `referrer` in `site/src/main.ts`. `src/native/arrivalInvite.ts` checks Play Install Referrer via `android/app/src/main/java/xyz/ratpool/app/InstallInvitePlugin.java`, then preserves clipboard and `/invite/claim` fallbacks; invite routes in `server/src/index.ts`; direct-only attribution stays in the API/program. `referral_points_leaderboard` ranks network-scoped points: 20 per paid top-seven invitee in rooms of 25+, 5 per Free Play top-seven invitee. `supabase/migrations/20261126201639_economy_v6_points.sql` adds service-only, exactly-once ledgers and versioned session RPCs; cash history stays archived |
| Abuse limits and match integrity | `api/_ip.ts`; `src/state/integrity.ts`; `server/src/room.ts` | Paid zone points require a connected seat with a recent accepted position; the room preserves earned points through disconnect and waits for a fresh report after reconnect or respawn. `api/match/flag.ts`; `api/_db.ts` (`consumeNonce`) refuses signed requests on a database outage; `api_limits` SQL; `README.md` |
| Shared platform SOL budget and match recovery | `api/_sponsorBudget.ts` (`BudgetWallet`, `signSponsoredTransaction`, `fundMatchRecovery`) | The collect route reserves separate payout and refund allowances before moving stakes. Signed escrow transactions bind to their match PDA. Verified payout preparation and funded refunds use the match's reserve. The refund sweep reconciles closed holds at finality. No per-player game quota. See `README.md` |
| Android wrapper, sign-in return and updates | `src/native/`; `android/app/src/main/java/xyz/ratpool/app/MainActivity.java` | `capacitor.config.ts`; `scripts/build-app.mjs`, `build-android.sh`, `publish-apk.mjs`; `README.md` |
| Google Play update prompts and release activation | `src/native/updateCheck.ts`; `src/ui/UpdateBanner.tsx`; `scripts/activate-play-release.mjs` | New clients advertise only `channel: play` metadata and open RatPool's Play listing; Android prefers the Play app. Activation is prepared only after Play availability and preserves the current minimum. It adds legacy APK-update redirects while `source=website` retains explicit APK downloads. `publish-apk.mjs` writes separate `website-version.json` without activating Play updates. Building an APK/AAB does not publish a release |
| MagicBlock disclosures | `site/blog/2026-12-15-magicblock-duel.md`, `site/index.html`, `site/public/whitepaper/index.html`, `site/public/privacy/index.html`, `site/public/terms/index.html` | Health and scoring experiments with scripted seats. Keep live scoring, test data, escrow and future plans distinct. |
| Marketing website and blog | `site/src/main.ts`, `style.css`, `interactive.ts`, `interactive.css` | `site/index.html`; `site/blog/`; `site/scripts/blog.mjs`; separate from the game client |
| Pool calculator and player rules | `site/index.html`, `site/src/interactive.ts`, `site/scripts/review.mjs` | `src/state/{payout,poolClock,skulls}.ts` drive previews. Keep `site/public/whitepaper/`, `site/public/terms/`, and `site/blog/2026-12-14-two-to-forty.md` aligned. |
| Pool reporting definitions | `supabase/migrations/20261214180000_pool_rule_descriptions.sql` | Column descriptions only. Keep versioned historical rows intact. |
| Account deletion and personal-data requests | `site/public/delete-account/index.html`; `src/screens/SettingsScreen.tsx` (`openAccountPage`) | Canonical public URL is `https://www.ratpool.example/delete-account`; root and site `vercel.json` route both slash variants. Website footer, privacy policy and blog link to it. Android opens it with Capacitor Browser; demo/web share the Settings controls. Requests go by email to `support@ratpool.example` for manual ownership verification and fulfillment; see `README.md`. `public/delete-account/index.html` only redirects bundled game copies to the canonical page |
| Android download choices | `site/index.html` (`app-dialog`, `dl-play`, `dl-apk`); `site/src/main.ts` (`handOffInvite`) | Google Play listing with Google's original badge in `site/public/assets/brand/` plus versioned website APK; both preserve invite handoff. `style.css` aligns the website badge to the Play asset's visible bounds while preserving its built-in clear space; both choices use rounded frames. `src/screens/GetTheApp.tsx` opens this chooser; `site/scripts/review.mjs` checks links, visible badge alignment, clear space and payout examples. `scripts/publish-apk.mjs` refreshes APK download metadata |

## Database map

| Data | Schema source | Application access |
| --- | --- | --- |
| `profiles`: wallet, display name, character traits | `supabase/schema.sql` | `src/chain/db.ts`; `api/profile.ts`; `api/_db.ts` |
| `accounts`: settings, loadout and player state JSON | `supabase/schema.sql`; privacy changes in `supabase/2026-09-30-earnings-purchases-privacy.sql` | `src/state/accountSync.ts`; `src/chain/db.ts`; `api/_account.ts` |
| `matches`, `results`, `leaderboard` | `supabase/schema.sql` | `api/_db.ts`; `src/chain/db.ts`; results and leaderboard screens |
| Completed payout records and rent recovery | `supabase/migrations/20261130133341_payout_record_completion.sql`; `api/match/settle.ts` | `payout_recorded_at` is set after all accounting writes and required by the sweep before closing a paid vault. `Room.pay` retains an incomplete paid job and retries hourly after the first day |
| Referral credit and deleted profiles | `supabase/migrations/20261130182044_referral_credit_requires_profiles.sql` | A stale verified invite with a missing player profile is skipped so eligible credits and the payout-record marker can complete. |
| `free_play_sessions`, `free_play_totals`, `free_play_leaderboard`; start/finish RPCs | `supabase/2026-11-25-free-play-leaderboard.sql` (apply before deploying feature) | Sessions/RPCs private to service role; public totals joined to player profiles, separated by network. One active session per account; atomic, idempotent completion; server timer rejects early claims. Completed offline claims can retry for 2 days; no daily match quota. Match placement is client-reported: wallet authentication and timing do not establish server-verified gameplay, so this board alone is unsuitable for prize distribution |
| `api_limits`, `bump_limit`, `clear_old_limits` | `supabase/2026-09-29-limits-and-referrals.sql` | Server-side rate limiting |
| `sponsor_days`, `sponsor_transactions`, `sponsor_match_holds` and signing RPCs | `supabase/2026-11-24-sponsor-budget.sql`; `supabase/migrations/20261130174247_sponsor_match_reserves.sql` | Service-role-only ledger. The match migration requires the earlier shared tables and RPCs |
| `referral_codes`, `referrals`, `referral_board` | `supabase/2026-09-29-limits-and-referrals.sql` | `api/_referral.ts`; `src/chain/db.ts` |
| `referral_earnings`, `purchases`, revised referral board and account read grants | `supabase/2026-09-30-earnings-purchases-privacy.sql` | `api/_referral.ts`, `_account.ts`, `store/buy.ts`, `_db.ts` |
| Escrow configuration, match vaults and receipts | `program/programs/ratpool-escrow/src/state.rs` and `instructions/` | On-chain Solana accounts, separate from Supabase; `src/chain/escrow.ts` and serverless match functions |

Read all dated SQL migrations together with `schema.sql` before changing data
access. Later migrations alter earlier policies. Keep keys and credentials out
of this guide. A live database inspection needs its own purpose and authorized
connection; UI and input changes do not require reading player records.

## Browser routes and shared clients

- `scripts/build-all.mjs` publishes one game under `/play/`. Both Vercel configs redirect old `/demo` links there. `vite.config.ts` selects `src/webEntry.ts` for this base only. Phones and tablets go to the download dialog in `site/src/main.ts` before sign-in. Desktop loads the game. Run `node scripts/test-web-entry.mjs` after building the site, or pass a deployed origin to check legacy redirects.
- Local testing can run `VITE_CHAIN=off` with the mock economy. Free Play stays in the main game. The Android shell uses the original entry at the root.
- Damage cues run from `ArenaScene.hitFeedback` through `matchPresentation.hit` to the mounted HUD. Verify with `scripts/test-streaks.mjs`.
- Version 2 local terminal statistics use `pack_receipt` in the contest program and `magicblock/contest-stats.mjs` for decoding. Preserve the registration order.
- Entry confirmation uses `src/chain/entryConfirmation.ts` from `ChainEconomy.send`. Run `node --experimental-strip-types scripts/test-entry-confirmation.mjs`. For payout latency, follow `Room.end`, `Results.tsx`, `fetchMatchBoard` and `api/_refund.ts`. Exercise delayed responses and bounded refunds with `node scripts/test-dynamic-pools.mjs`.
- The v7 comparison account is in `magicblock/programs/ratpool-contest/src/collection.rs`. Follow `readActiveCollection` in `magicblock/collected-roster.mjs` to `magicblock/collection-session.mjs` for ordered input recovery. Run `magicblock/test-collection-session.mjs` for loopback delivery. The [compiled comparison](../magicblock/README.md) runs `magicblock/test-active-collection.mjs` with temporary fixtures. No live settlement changes.
- Run `node magicblock/test-collection-reference.mjs` for the frozen Room traces. Follow `readFinalCollection` in `magicblock/collected-roster.mjs` to `magicblock/collection-outcome.mjs` for the finalized v7 comparison. This read path has no payout authority.
- The isolated room comparison in `scripts/test-contest-room.mjs` uses the optional health observer and `magicblock/room-contest.mjs` to encode events. The `replay_room` test in `magicblock/capacity.rs` compares both seats after every tick.
- Map and seat checks use `scripts/test-contest-map.mjs` against `magicblock/programs/ratpool-contest/src/sewer.rs` and `magicblock/test-collected-roster.mjs` against `magicblock/collected-roster.mjs`. Both are offline. The v7 reader checks finalized escrow snapshots.
- The [capacity and recovery tests](MAGICBLOCK-CONTEST.md) use `magicblock/capacity.rs` with `scripts/test-contest-capacity.sh` and `magicblock/contest-outbox.mjs` with `magicblock/test-contest-outbox.mjs`. Keep the local build separate from the deployed binary.
- [MagicBlock scripted contests](MAGICBLOCK-CONTEST.md) use `magicblock/programs/ratpool-contest`. Read-only verification is in `magicblock/verify-contests.mjs`.

## Build and release lookup

See [program setup](../program/README.md) and [local configuration](CONFIGURATION.md).

| Task | Entry point |
| --- | --- |
| Local demo development | Set `VITE_CHAIN=off`, then `pnpm dev` |
| Client/API/level checks | `pnpm check` (`package.json`) |
| Account privacy page and Settings regression checks | `pnpm --dir site build`, then `pnpm test:privacy`; isolated local website/demo servers, request email recipients/subjects, both path variants, responsive layouts and Settings destinations; no email or account mutations |
| Signed entry and shared nonce regression checks | `pnpm test:payment-safety`; local isolated workers and disposable transactions, no live funds |
| Leaderboard scoring and Free Play regressions | `pnpm test:leaderboards`; `node scripts/test-economy-v6-sql.mjs` validates the v6 migration against the loopback-only disposable `ratpool_economy_v6_test`; `pnpm test:leaderboards --sql` adds real PostgreSQL checks against loopback-only disposable `ratpool_leaderboard_test` on port 55439 (override `FREE_PLAY_TEST_PG_BIN` / `FREE_PLAY_TEST_PORT`). Run base schema plus September migrations for a full fresh database, then the November Free Play migration; the test uses isolated fixture data and cannot target a remote database |
| Leaderboard tab and pool reward UI checks | `pnpm test:leaderboards:ui`; owns a local demo server on 4202 and an isolated headless browser; checks desktop/mobile tabs, empty and human-only Free Play rows, separate points, and pool-card reward labels; screenshots under ignored `.probes/leaderboards/` |
| Update prompt and Play handoff regression checks | `pnpm test:updates`; isolated fixtures plus a local browser on 4206; checks version/availability, foreground checks, optional/required behavior, Google Play navigation, legacy redirects and separate APK publishing |
| Referral release regression checks | Build the website with `pnpm --dir site build`, then `pnpm test:referrals`; isolated native/API fixtures and local website on 4207; no real claims, installs or transfers. Covers first-invite retention, encoded Play handoff, clipboard/network fallback, profile verification, immutable attribution and expected-referrer transaction signing |
| Shared SOL budget SQL and signing checks | `pnpm test:sponsor-budget`; requires an explicitly supplied disposable local PostgreSQL database; see `README.md` |
| Client production build | `pnpm build`; `vite.config.ts` controls base path, output and obfuscation |
| Website and game | `scripts/build-all.mjs` |
| Streak scoring and audio checks | `pnpm test:streaks` checks private room messages, bonus cap, expiry, Free Play HUD and audio in desktop and phone browser layouts on port 4216. |
| Browser smoke, combat and UI review | `scripts/smoke.mjs`, `combat.mjs`, `menus.mjs`, `perf.mjs`, `figures.mjs` |
| Desktop, controller and touch regression checks | `pnpm test:controls` (`scripts/test-arena-controls.mjs`); starts its own local demo server, or uses `CONTROLS_TEST_URL`; real G throws, R/right-click reloads, scoped context menus, gun-melee removal, cutlass, modal blocking and mobile controls |
| Combat loadout migration and account merge checks | `pnpm test:loadout` (`scripts/test-weapon-loadout.mjs`); two owned slots, legacy/fresh-device migration, duplicate/unowned protection, swapping, optional backup and purchase-preserving cross-device merges |
| Fresh-login and account recovery checks | `pnpm test:account-recovery`; isolated synthetic wallet and mocked APIs on loopback port 4209. Checks first-login HUD/history, signer readiness, save recovery, ranked session retries and matte mobile results in both modes |
| Controller menu and mapping regression checks | `pnpm test:controller-menus` (`scripts/test-controller-menus.mjs`); controller-only demo journey, sliders, custom button/axis/hat mapping and persistence |
| Title keyboard/mouse coexistence checks | `pnpm test:controller-menus --title-only`; letters, Enter, Space and arrows, with absent, idle, held and unmapped pads; set `CONTROLS_TEST_URL` for a local mock build |
| Server type check | `pnpm exec tsc -p server/tsconfig.json` |
| Vercel routing and hosting | `vercel.json`; `site/vercel.json`; `.vercelignore` limits deployment uploads to web/API build inputs and excludes local releases, keys and probe folders; local CLI link is ignored under `.vercel/` |
| Android release | `scripts/build-app.mjs`, `build-android.sh`, `publish-apk.mjs`; `README.md` |
| Offline verification | Run pnpm test:offline for policy, room, refund, readiness and example configuration checks. |

The public repository runs source checks only. Web, local tests and Android share client code. Android requires its own build.

## Desktop and controller bindings

`src/arena/desktopInput.ts` adapts these inputs to the same `arenaInput` used by
touch controls. `src/arena/inputMode.ts` tracks the last active input type; HUD
sticks are shown for touch and in the layout editor. `ArenaScene.controlPlayer`
converts mouse coordinates through the stage and canvas into camera world
coordinates, including low rendering resolution, resize, rotation and zoom.

| Action | Keyboard and mouse | Standard controller |
| --- | --- | --- |
| Walk and steer | A/D or left/right arrows | Left stick |
| Jump and jetpack | Hold W, up arrow or Space | A/Cross or LT/L2; left stick steers |
| Duck and crawl | S/down, plus sideways movement | Left stick down, plus sideways movement |
| Aim | Mouse over the arena | Right stick; retains last direction |
| Fire or strike with cutlass | Left mouse button; one click per cutlass strike | RT/R2; one press per cutlass strike |
| Reload | R or right mouse button | X/Square |
| Switch weapon | Q | Y/Triangle |
| Lob gas toward aim | G | LB/L1 |
| Zoom | Plus/minus, including numpad | D-pad up/down |
| Toggle scores | Tab | View/Share |
| Controls guide | H | Press the right stick |
| Open/close quit confirmation | Escape | Menu/Options |

The HUD question-mark button opens `src/arena/ControlsGuide.tsx`. Instructions
stay hidden until requested. The native dialog manages keyboard focus and
Escape; opening it releases gameplay input without pausing the match.
Desktop combat controls are keyboard/mouse driven, with no clickable weapon
switch, grenade, reload or zoom buttons. H opens the guide; Escape opens the
quit menu and Tab opens scores. There is no separate gun melee action; the
cutlass uses the primary attack control.
Touch retains drag-to-throw and its cutlass slash pad. Old saved melee-layout
entries are ignored when settings are loaded; other HUD customizations remain.

Menu navigation and gameplay share the adapter in `src/input/gamepads.ts`.
Browser-standard pads work directly, regardless of USB or Bluetooth transport.
Pads without a standard layout can use the guided mapping in Controller setup.
It records four stick axes and the action buttons, including analog triggers and
D-pad hat axes. Profiles are saved under `ratpool.controllerProfiles` in this
browser, keyed by the device ID the browser reports. A different reported ID may
need its own saved layout. No controller data is sent to a server.

The first pad input activates visible focus. D-pad/left stick navigates menus,
A/Cross selects, B/Circle uses the existing Back/Cancel action, and LB/RB cycles
focusable controls. Left/right adjusts a focused slider or select. Selecting a
text field opens a controller keyboard. Disabled and covered controls are skipped;
holding Confirm never activates the next screen automatically. External browser
or identity-provider interfaces retain their own controls.

On connection or after focus loss, let controls return to neutral before playing.
Blur, backgrounding, dialogs and disconnects release held gameplay inputs. The
quit dialog does not pause the simulation. Controller setup/test is available in
Settings, with an immediate setup prompt for detected unmapped devices. If a
controller is not listed, connect/pair it through the operating system, click the
game page and press/release a pad button so the browser can expose it.

`pnpm test:controls` runs browser checks with simulated controller reports and
native Chromium touch events. `CONTROLS_BROWSER_CHANNEL=chrome` selects installed
Chrome if needed. Physical controller/Android testing remains separate from
browser simulation. Test screenshots are ignored under `.probes/controls/`.
For a local mock smoke check, set `CONTROLS_TEST_URL` to the local URL and run
`pnpm test:controller-menus --public-menu-only`. This uses a disposable mock-wallet
profile and does not sign into Google or enter a funded match.

## Keeping this map useful

Update the relevant row when moving a feature or adding an input adapter, route,
schema migration or build task. Read that row's files first, then follow their
imports. Use a targeted symbol lookup such as
`rg -n 'controlPlayer|tryFire' src/arena/ArenaScene.ts` for current line numbers.
Do not use this map as a substitute for reading the current implementation.


## Public builds

See [the setup guide](../README.md) for local builds, escrow tests and database setup. The public workflow runs offline checks only.

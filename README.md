# RatPool Open Source

RatPool is a multiplayer arena game for web and Android. This repository includes the game, website, room server, API, database migrations and Solana escrow. Start with a local demo that uses a mock wallet. No account, credentials or funds are needed.

**[Code map](docs/CODEBASE-MAP.md) · [Escrow](program/README.md) · [Security](SECURITY.md) · [Contributing](CONTRIBUTING.md) · [Asset terms](ASSETS.md)**

## Run the game

Use Node.js 24 and pnpm 10.28.2. From the repository root run

```sh
pnpm install --frozen-lockfile
pnpm dev
```

Open the loopback URL printed by Vite. A fresh clone runs with chain integration off. Keep development servers on loopback. No environment file is required. For the separate website run

```sh
pnpm --dir site install --frozen-lockfile
pnpm --dir site dev
```

| Directory | Contents |
| --- | --- |
| [src](src) | Shared client, arenas, sound, input, wallets and economy |
| [public](public) and [art](art) | Runtime assets and artwork pipeline |
| [server](server) | Cloudflare Worker, lobby and match Durable Objects |
| [api](api) | Server-side authentication, accounts, payments, match settlement and refunds |
| [supabase](supabase) | Schema, functions, access policies and migrations |
| [program](program) | Anchor escrow, Rust sources and LiteSVM tests |
| [android](android) | Capacitor Android project |
| [site](site) | Landing page, articles and web content |
| [scripts](scripts) | Build scripts, refund utility and regression tests |

## Verify a checkout

```sh
pnpm check
pnpm check:rooms
pnpm test:offline
pnpm test:payment-safety
pnpm test:faucet
pnpm build
pnpm --dir site build
```

For browser tests install Chromium with `pnpm exec playwright install chromium`, then run `pnpm test:streaks` and `pnpm test:updates`. Database tests require a disposable local instance. See [database setup](supabase/README.md).

## Build your own instance

This public snapshot contains development defaults. It does not attest to the version or binary running on any network. The example escrow ID is a placeholder. The web and Android builds use reserved example domains. Distribution settings, identity providers, active release metadata, signing materials and database contents are excluded. Website copy and store links refer to the original game. Check all links before distributing a fork.

1. Start with the offline client. Copy [the example](.env.example) to an ignored local environment file only if you need overrides. Every `VITE_` value may become public in the browser.
2. For server work, provision an isolated test database. The API reads server configuration from its environment. `node scripts/local-api.mjs` serves local routes on port 4185. See [server settings](docs/CONFIGURATION.md).
3. Install the root dependencies and run `pnpm exec wrangler dev --config server/wrangler.toml --local` for the room service. Paid pools require authenticated identities, a configured signer, matching escrow policy and verified program bytes. Keep them disabled while developing.
4. Build the website with `pnpm --dir site build`. For the combined site, play and demo paths, run `node scripts/build-all.mjs`. Install dependencies first. Configure your own origins and content security policy before hosting.
5. For Android, install Android Studio and JDK 21. Run `node scripts/build-app.mjs` then open `android/` in Android Studio for a debug build. Change the application ID, deep links, provider redirects, update URL, signing identity and store destinations before distribution. Never bundle server credentials.

The public workflow only tests source. It cannot publish a RatPool release. Use disposable test environments for all development.

## If RatPool's servers are down

The [standalone refund reader](scripts/refund-expired.mjs) works independently of the website. Use the verified escrow program ID and RPC network for the match. The placeholder in this checkout does not point to a deployment. Read the [refund instructions](program/README.md) before using the utility.

## Licence

RatPool's original source code in this release is licensed under [GNU AGPL version 3 only](LICENSE) (SPDX `AGPL-3.0-only`). If you modify it and let users interact with your modified version over a network, prominently offer those users access to the corresponding source at no charge as described in section 13. Keep that source matched to the version they use. Do not publish credentials with it.

Artwork, audio, fonts, third-party software and brand marks have [separate terms](ASSETS.md). Earlier review-only snapshots retain their historical notices.

# Development configuration

A blank checkout supports the offline demo. These settings are for an isolated test environment you control. The example origins use the reserved `.example` suffix. Review the API, request signing domain, Android links, client, website and both Vercel configurations together before replacing them.

| Component | Settings and boundaries |
| --- | --- |
| Browser and Capacitor | See [the example](../.env.example). Values with the VITE_ prefix can appear in built JavaScript. Never use a service-role token or signing key here. |
| API database access | SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY belong only in the API process. Use the [schema setup](../supabase/README.md). |
| API chain access | SOLANA_CLUSTER, SOLANA_RPC, USDC_MINT and disposable ESCROW_AUTHORITY_KEYPAIR and SPONSOR_KEYPAIR settings. Keep test signers outside the checkout. |
| Room server | Use [wrangler.toml](../server/wrangler.toml) with your own API_URL, ESCROW_PROGRAM and PRIVY_APP_ID. Configure ROOM_SIGNING_KEY separately as a Worker secret. Keep it out of the API and all client builds. |
| API verification | ROOM_PUBLIC_KEY_HEX is the hex-encoded 32-byte public half of the room's Ed25519 signing key. REVIEWED_PROGRAM_SHA256 is the lowercase SHA-256 digest of the independently reviewed program binary. REVIEWED_PROGRAM_BYTES is its exact byte length. Missing verification settings disable paid readiness. |

Before enabling networked play, confirm the client, server, escrow IDL and deployed program all refer to your own test instance. Review [the readiness policy](../api/_readiness.ts) and [room checks](../server/src/readiness.ts). Do not disable authentication or verification to work around missing credentials.

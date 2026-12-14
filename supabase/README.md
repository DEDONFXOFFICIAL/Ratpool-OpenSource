# Database setup

Use an empty, isolated Supabase test project with the standard anon, authenticated and service_role roles. Keep the project disconnected from public clients until the complete migration sequence and access policies have been verified.

1. Apply [schema.sql](schema.sql).
2. Apply the dated SQL files in this directory in ascending filename order.
3. Apply every file under [migrations](migrations) in ascending filename order.
4. Verify grants, row-level security and function access with separate test identities. Keep privileged service credentials on the server.

These are source definitions and migration steps. No user records, backups or historical account repairs are included. Never replay the sequence against an existing deployment without reviewing its migration state.

The local tests use disposable PostgreSQL databases and may create roles or reset test data. Read the setup in [the economy test](../scripts/test-economy-v6-sql.mjs) and [the sponsor test](../scripts/test-sponsor-budget.mjs) before running them.

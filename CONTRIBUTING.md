# Contributing

Start with the [code map](docs/CODEBASE-MAP.md). Use a topic branch and describe the player-visible behavior, affected components and tests in your pull request. Include regression tests for fixes. Keep changes to shared client behavior consistent across web, demo and Android.

Run the checks in the [README](README.md) that apply to your change. Use generated test identities and disposable local data. Never add real tokens, keys, user data, private endpoints, compiled releases or machine-specific settings. Inspect the staged diff and scan it for secrets before pushing.

Submit original code under AGPL-3.0-only. Document the origin and redistribution terms for any new assets. Report security issues [privately](SECURITY.md).

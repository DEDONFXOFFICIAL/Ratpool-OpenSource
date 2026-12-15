# RatPool escrow

The [Anchor program](programs/ratpool-escrow/src) handles pool deposits, payouts and refunds. [Integration tests](programs/ratpool-escrow/tests) exercise the compiled program in LiteSVM. The TypeScript client uses [the IDL](../src/chain/idl) and [escrow bindings](../src/chain/escrow.ts).

## Local build and tests

Use Linux or WSL with Rust 1.98.1 for the host tests, Solana platform tools v1.57 for the program and Anchor 1.2.0. From the repository root run

```sh
bash program/build.sh
bash program/test.sh
```

Both scripts use the same Cargo target directory. The tests load the built program from its deploy subdirectory. The build targets SBPF v3. Run the build again after editing the program so the simulator loads the updated binary. Do not commit generated keypairs or build output.

The example program address has no associated deployment in this project. For your own test deployment use your own program ID in the Rust declaration and Anchor configuration, regenerate the IDL and bindings, and align the client, server and local test fixtures. Review the exact build before setting the API's byte length and SHA-256 pin. Replacing a program ID changes the binary.

## Refund inspection

From the project root, after installing dependencies, inspect the relevant network without a signing key.

```sh
node scripts/refund-expired.mjs --dry --rpc <network-rpc-url> --program <verified-program-id>
```

Replace both placeholders first. Confirm the network and address independently against the original match transaction. The dry run lists eligible entries without sending transactions. For actual refunds, review the script's payer and fee requirements. Keep any fee payer outside the repository. Never send a seed phrase or key file to another person. The [layout test](../scripts/test-refund-layout.mjs) uses synthetic accounts.

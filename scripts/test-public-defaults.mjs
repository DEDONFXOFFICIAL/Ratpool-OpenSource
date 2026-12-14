// Ensure a fresh clone cannot opt into paid play or trust unknown room messages.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdirSync, readFileSync } from "node:fs";
import { generateKeyPairSync, sign } from "node:crypto";

const require = createRequire(import.meta.url);
const { build } = createRequire(require.resolve("vite/package.json"))("esbuild");
mkdirSync(".probes", { recursive: true });
await build({
  stdin: {
    resolveDir: process.cwd(),
    contents: `
      export { ROOM_CONFIGURED, signedBytesByRoom } from "./api/_lib.ts";
      export { escrowReady, matchesProgram } from "./api/_readiness.ts";
      export { CHAIN_ENABLED } from "./src/chain/config.ts";
    `,
  },
  define: { "import.meta.env": "{}" },
  platform: "node", bundle: true, format: "cjs",
  outfile: ".probes/public-defaults.cjs",
  external: ["@solana/*", "@anchor-lang/*", "tweetnacl", "@noble/*"],
});
for (const name of ["REVIEWED_PROGRAM_SHA256", "REVIEWED_PROGRAM_BYTES", "ROOM_PUBLIC_KEY_HEX"]) delete process.env[name];
const { publicKey, privateKey } = generateKeyPairSync("ed25519");
const bytes = Buffer.from("synthetic test message");
const signature = sign(null, bytes, privateKey);
const publicHex = publicKey.export({ format: "der", type: "spki" }).subarray(-32).toString("hex");
const modulePath = require.resolve("../.probes/public-defaults.cjs");
for (const key of [undefined, "00".repeat(32), "zz".repeat(32), "abc", publicHex]) {
  if (key !== undefined) process.env.ROOM_PUBLIC_KEY_HEX = key;
  delete require.cache[modulePath];
  const api = require(modulePath);
  assert.equal(api.CHAIN_ENABLED, false);
  assert.equal(api.ROOM_CONFIGURED, key === publicHex);
  assert.equal(api.signedBytesByRoom(bytes, signature), key === publicHex);
  assert.equal(api.signedBytesByRoom(Buffer.from("changed"), signature), false);
  assert.equal(api.matchesProgram(Buffer.alloc(1024)), false);
  if (key !== publicHex) assert.equal(await api.escrowReady({}), false);
}
const read = path => readFileSync(path, "utf8");
const address = JSON.parse(read("src/chain/idl/ratpool_escrow.json")).address;
for (const file of ["program/Anchor.toml", "program/programs/ratpool-escrow/src/lib.rs", "server/wrangler.toml"]) {
  assert.ok(read(file).includes(address), file);
}
assert.doesNotMatch(read("server/wrangler.toml"), /^account_id|^PRIVY_APP_ID = ".+"/m);
console.log("PASS public demo defaults, disabled paid access, room verification and consistent example address");

// Cross-check the Rust settlement vector against the actual room serializer.
await build({
  entryPoints: ["server/src/api.ts"], platform: "node", bundle: true,
  format: "cjs", outfile: ".probes/fixture-room.cjs",
});
const { signSettlement } = require("../.probes/fixture-room.cjs");
const { Keypair } = require("@solana/web3.js");
const fixture = read("program/programs/ratpool-escrow/tests/escrow.rs");
const syntheticKey = Buffer.concat([Buffer.from("302e020100300506032b657004220420", "hex"), Buffer.alloc(32, 9)]);
const ranking = [2, 3, 3, 1].map(n => Keypair.fromSeed(Buffer.alloc(32, n)).publicKey.toBase58());
const signed = await signSettlement({
  ROOM_SIGNING_KEY: syntheticKey.toString("base64"), ESCROW_PROGRAM: address,
}, "90", 1791400000, ranking);
assert.ok(signed);
for (const [field, data] of [["MSG", signed.message], ["SIG", signed.signature]]) {
  const value = Buffer.from(data, "base64").toString("hex");
  assert.ok(fixture.includes('const ' + field + ': &str = "' + value + '"'), field);
}
console.log("PASS Rust fixture matches the room server's signed settlement");

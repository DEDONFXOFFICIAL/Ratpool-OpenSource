import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { ARENA_SEWER } from "../src/arena/arenas.ts";

const file = new URL("../magicblock/programs/ratpool-contest/src/sewer.rs", import.meta.url);
const rects = [...readFileSync(file, "utf8").matchAll(/\((\d+),\s*(\d+),\s*(\d+),\s*(\d+)\)/g)]
  .map(match => match.slice(1).map(Number));
assert.deepEqual(rects, ARENA_SEWER.zones.map(({ x, y, w, h }) => [x, y, w, h]));
console.log("PASS all", rects.length, "paid arena zone indices and bounds");

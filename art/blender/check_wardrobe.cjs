// Asset/trait contract smoke check; no Vite build or game server required.
const fs = require("fs");
const path = require("path");
const assert = require("node:assert/strict");
const ts = require("typescript");
const ROOT = path.resolve(__dirname, "../..");
const traits = {};
new Function("exports", ts.transpileModule(fs.readFileSync(path.join(ROOT, "src/state/traits.ts"), "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 }
}).outputText)(traits);
const read = name => JSON.parse(fs.readFileSync(path.join(ROOT, "public/assets", name)));
const side = read("rat2d/rig.json"), front = read("ratfront/front.json");
const sideKeys = new Set(Object.values(side.parts).flatMap(p => p.gear));
const faceSlots = ["hairstyle", "moustache", "glasses"];
const defaults = traits.defaultTraits();
for (const [slot, options] of Object.entries(traits.DRAWN)) {
  for (const option of options.filter(o => o !== "none")) {
    const key = `${slot}.${option}`;
    assert(sideKeys.has(key), `Missing side art: ${key}`);
    assert(front.gear.includes(key), `Missing front art: ${key}`);
  }
}
for (const slot of faceSlots) {
  assert.equal(defaults[slot], "none");
  // A slot whose drawings are held back has no category; one that is offered starts at "none".
  const category = traits.CATEGORIES.find(c => c.key === slot);
  if (category) assert.equal(category.options[0].value, "none");
}
// An old randomized save has latent face choices, but must look as it did before.
const oldSave = { ...defaults, hairstyle: "quiff", moustache: "walrus", glasses: "round" };
delete oldSave.faceArt;
assert(!traits.gearKeys(oldSave).some(k => faceSlots.includes(k.split(".")[0])));
const editing = traits.drawnTraits(oldSave);
for (const slot of faceSlots) assert.equal(editing[slot], "none");
assert.equal(editing.faceArt, 1);
const chosen = { ...editing, hairstyle: "spikes", moustache: "handlebar", glasses: "shades" };
for (const slot of faceSlots) {
  // Offered items are drawn; a held-back one (not in DRAWN) must not be.
  const shown = traits.gearKeys(chosen).includes(`${slot}.${chosen[slot]}`);
  assert.equal(shown, traits.DRAWN[slot].includes(chosen[slot]));
}
assert.equal(traits.SETS.length, 5);
for (let i = 0; i < 250; i++) {
  const t = traits.randomTraits();
  for (const [slot, options] of Object.entries(traits.DRAWN)) assert(options.includes(t[slot]));
  for (const key of traits.gearKeys(t)) assert(sideKeys.has(key) && front.gear.includes(key));
}
for (const [part, definition] of Object.entries(side.parts)) {
  for (const key of definition.gear) assert(fs.existsSync(path.join(ROOT, "public/assets/rat2d", `${part}--${key}.png`)));
}
for (const key of front.gear) assert(fs.existsSync(path.join(ROOT, "public/assets/ratfront", `base--${key}.png`)));
console.log("PASS: every offered item has both views; five crews; face defaults; old saves; new choices; randomization; referenced files.");

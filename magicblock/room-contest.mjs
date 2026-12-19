// Comparison harness only. Receives accepted room facts, never client messages,
// scores or payout instructions. Network delivery runs outside the room loop.
import { RECORD } from "./contest-outbox.mjs";
import { matchSecondsFor } from "../src/state/poolClock.ts";

function check(ok, message) {
  if (!ok) throw Error(message);
}

// Anchor record(first: u64, inputs: Vec<Input>). Keep the bytes portable to a
// Durable Object. The compiled program consumes these exact bytes in capacity.rs.
function encode(first, events, discriminator) {
  const bytes = new Uint8Array(20 + 18 * events.length);
  const view = new DataView(bytes.buffer);
  bytes.set(discriminator);
  view.setBigUint64(8, BigInt(first), true);
  view.setUint32(16, events.length, true);
  let i = 20;
  function word(n) {
    view.setUint32(i, n, true);
    i += 4;
  }
  for (const e of events) {
    word(e.ms);
    bytes[i++] = e.kind;
    if (e.kind === 0) bytes[i++] = e.attacker;
    if (e.kind <= 4) bytes[i++] = e.slot;
    if (e.kind <= 2 || e.kind === 4) word(e.life);
    if (e.kind === 0) {
      word(e.milli);
      bytes[i++] = Number(e.gas);
    } else if (e.kind === 3) {
      bytes[i++] = Number(e.online);
    } else if (e.kind === 4) {
      word(e.x);
      word(e.y);
    } else if (e.kind === 6) bytes[i++] = e.zone;
  }
  return bytes.slice(0, i);
}

// Use a fresh comparison journal. An interrupted room must replay its source
// events to rebuild the clock and lives before it can resume recording.
export function roomContest(queue, { toChain, start, deadline, initial }) {
  const slots = [...toChain];
  const n = slots.length;
  const validSlot = i => Number.isInteger(i) && i >= 0 && i < n;
  const validZone = i => Number.isInteger(i) && i >= 0 && i < 17;
  check(n >= 2 && n <= 40 && new Set(slots).size === n && slots.every(validSlot), "seat mapping");
  check(Number.isSafeInteger(start) && deadline === start + matchSecondsFor(null, n) * 1000, "clock");
  check(validZone(initial), "initial zone");
  const lives = Array(n).fill(0);
  const positions = new Map();
  let seq = 0, last = 0, ticks = 0, zone = initial, rotate = 42000, closed = false;
  function append(events) {
    queue.append(encode(seq + 1, events, queue.discriminator ?? RECORD));
    seq += events.length;
  }
  function flush(tick) {
    const samples = [...positions.values()].sort((a, b) => a.ms - b.ms);
    if (tick) append([...samples, tick]);
    else for (let i = 0; i < samples.length; i += 20) append(samples.slice(i, i + 20));
    positions.clear();
  }
  return function accept(e) {
    check(!closed, "comparison closed");
    // Never finalize an incomplete journal after invalid input or storage loss.
    closed = true;
    const ms = e.at - start;
    check(Number.isSafeInteger(e.at) && Number.isSafeInteger(ms) && ms >= last && e.at <= deadline, "event time");
    last = ms;
    if (e.type === "finish") {
      check(e.at === deadline && ticks === ms / 1000 - 1, "incomplete clock");
      flush();
      check(queue.progress().appended === seq, "unmatched journal tail");
      return seq;
    }
    check(e.at < deadline, "deadline");
    if (e.type === "tick") {
      check(Math.floor(ms / 1000) === ++ticks, "missing or duplicate tick");
      const due = ms >= rotate;
      check(validZone(e.zone) && (e.zone !== zone) === due, "zone rotation");
      if (due) rotate = ms + 42000;
      zone = e.zone;
      flush({ kind: due ? 6 : 5, ms, zone });
    } else {
      check(validSlot(e.slot), "seat");
      const slot = slots[e.slot];
      const common = { ms, slot, life: lives[slot] };
      if (e.type === "position") {
        check([e.x, e.y].every(v => Number.isInteger(v) && Math.abs(v) <= 2147483647), "coordinate");
        // Only the latest sample per seat affects a tick. Preserve its original
        // timestamp for expiry and flush before any intervening life change.
        positions.set(slot, { ...common, kind: 4, x: e.x, y: e.y });
      } else {
        let action;
        if (e.type === "damage") {
          check(validSlot(e.attacker) && typeof e.gas === "boolean" && Number.isInteger(e.milli)
            && e.milli > 0 && e.milli <= (e.gas ? 25000 : 130000), "damage");
          action = { kind: 0, attacker: slots[e.attacker], milli: e.milli, gas: e.gas };
        } else if (e.type === "heal") action = { kind: 1 };
        else if (e.type === "respawn") action = { kind: 2 };
        else if (e.type === "connection" && typeof e.online === "boolean")
          action = { kind: 3, online: e.online };
        else throw Error("unsupported room event");
        flush();
        append([{ ...common, ...action }]);
        if (e.type === "respawn") lives[slot]++;
      }
    }
    closed = false;
    return seq;
  };
}

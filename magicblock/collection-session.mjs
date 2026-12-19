// One authoritative source of accepted room facts per comparison session.
// Start only after checking the delegated account and frozen seat mapping.
// This module has no wallet, endpoint, scoring, refund or payout capabilities.
import { ContestOutbox, contestDelivery, RECORD_COLLECTION } from "./contest-outbox.mjs";
import { roomContest } from "./room-contest.mjs";

function check(ok, reason) {
  if (!ok) throw Error(reason);
}

// The room supplies monotonic batch IDs. A batch is a short list of accepted
// server events, in original order, never JSON received directly from a player.
export function collectionSession(storage, identity, transportFor, maxPending = 128) {
  const { address, context, start, deadline, initial, toChain } = identity;
  check([address, context].every(s => typeof s === "string" && /^[0-9a-f]{64}$/.test(s)
    && !/^0+$/.test(s)), "collection identity");
  const config = JSON.stringify({ context, start, deadline, initial, toChain });
  const sql = (query, ...args) => [...storage.sql.exec(query, ...args)];
  const queue = new ContestOutbox(storage, address, maxPending, RECORD_COLLECTION);
  // Inserts below run inside the same synchronous transaction as the source
  // batch. The asynchronous sender only sees committed rows.
  const writer = new ContestOutbox({ sql: storage.sql, transactionSync: fn => fn() },
    address, maxPending, RECORD_COLLECTION);
  sql(`CREATE TABLE IF NOT EXISTS collection_sessions (
    address TEXT PRIMARY KEY, config TEXT NOT NULL, stopped INTEGER NOT NULL DEFAULT 0,
    batch INTEGER NOT NULL DEFAULT 0, final_seq INTEGER)`);
  sql(`CREATE TABLE IF NOT EXISTS collection_facts (
    address TEXT NOT NULL, batch INTEGER NOT NULL, events TEXT NOT NULL,
    PRIMARY KEY(address,batch))`);
  const session = () => sql("SELECT * FROM collection_sessions WHERE address=?", address)[0];
  let batch = 0, final = null, closed = false, replay = true, seq = 0;
  const accept = roomContest({
    discriminator: RECORD_COLLECTION,
    progress: () => queue.progress(),
    append(bytes) {
      if (!replay) return writer.append(bytes);
      // Recovery must compare the original bytes, never invent a lost row.
      const n = Number(new DataView(bytes.buffer).getBigUint64(8, true));
      const saved = queue.lookup(n);
      check(saved && saved.payload.byteLength === bytes.length &&
        new Uint8Array(saved.payload).every((v,i) => v === bytes[i]), "journal mismatch");
    },
  }, identity);
  function apply(events) {
    for (const e of events) {
      seq = accept(e);
      if (e.type === "finish") final = seq;
    }
  }
  storage.transactionSync(() => {
    sql("INSERT OR IGNORE INTO collection_sessions(address,config) VALUES (?,?)", address, config);
    const saved = session();
    check(saved.config === config && !saved.stopped, "stopped or changed collection");
    for (const row of sql("SELECT batch,events FROM collection_facts WHERE address=? ORDER BY batch", address)) {
      check(row.batch === ++batch, "source gap");
      apply(JSON.parse(row.events));
    }
    check(saved.batch === batch && saved.final_seq === final && queue.progress().appended === seq,
      "journal tail mismatch");
    // Only the oldest in-flight transaction can explain a rollup that
    // advanced while a confirmation was lost. Still verify its signature.
    if (identity.observedSequence !== undefined) {
      const { acknowledged } = queue.progress(), head = queue.head();
      check(identity.observedSequence === acknowledged ||
        (head?.signature && identity.observedSequence === head.last_seq), "unreconciled rollup sequence");
    }
    replay = false;
  });

  function ingest(id, events) {
    check(!closed, "session closed");
    check(Number.isSafeInteger(id) && id > 0 && Array.isArray(events)
      && events.length > 0 && events.length <= 128, "source batch");
    const encoded = JSON.stringify(events);
    check(encoded.length <= 32768, "oversize batch");
    try {
      return storage.transactionSync(() => {
        const saved = session();
        check(!saved.stopped && saved.batch === batch, "stale writer");
        if (id <= batch) {
          check(sql("SELECT events FROM collection_facts WHERE address=? AND batch=?", address,id)[0]?.events
            === encoded, "conflicting source replay");
          return false;
        }
        check(final === null && id === batch + 1, "source gap or closed round");
        apply(JSON.parse(encoded));
        sql("INSERT INTO collection_facts(address,batch,events) VALUES (?,?,?)", address,id,encoded);
        sql("UPDATE collection_sessions SET batch=?,final_seq=? WHERE address=?",id,final,address);
        batch = id;
        return true;
      });
    } catch (error) {
      closed = true;
      // A missed tick, conflicting replay or overflow requires recovery. Never
      // fabricate positions/ticks, score elsewhere, or acknowledge a partial run.
      sql("UPDATE collection_sessions SET stopped=1 WHERE address=? AND batch=? AND final_seq IS NULL",address,batch);
      throw error;
    }
  }
  const drain = contestDelivery(queue, (...args) => {
    check(!closed && !session().stopped, "session stopped");
    return transportFor(...args);
  });
  return {
    ingest,
    drain,
    progress: () => ({ ...queue.progress(), batch, final }),
    // Ready to request on-chain finish only. This is never a result receipt.
    finishSequence() {
      const saved = session(), progress = queue.progress();
      check(!closed && !saved.stopped && final !== null && saved.final_seq === final &&
        progress.appended === final && progress.acknowledged === final, "collection incomplete");
      return final;
    },
  };
}

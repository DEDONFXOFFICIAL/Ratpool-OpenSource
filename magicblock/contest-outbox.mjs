// One durable journal per contest. The caller owns signing and RPC validation.
// Input is the exact Borsh-encoded record instruction, never a ranking.
export const RECORD = Object.freeze([222, 57, 201, 216, 199, 90, 247, 136]);
export const RECORD_COLLECTION = Object.freeze([135, 171, 37, 16, 147, 185, 54, 10]);
function requireState(ok, reason) {
  if (!ok) throw new Error(reason);
}
function same(a, b) {
  const x = new Uint8Array(a), y = new Uint8Array(b);
  return x.length === y.length && x.every((value, index) => value === y[index]);
}

export class ContestOutbox {
  // storage supplies SQL exec and synchronous transactions, as in a SQLite
  // Durable Object. Persist the room input and enqueue in the same transaction.
  constructor(storage, contest, maxPending = 128, discriminator = RECORD) {
    requireState(typeof contest === "string" && contest.length > 0 && contest.length <= 128, "contest");
    requireState(Number.isSafeInteger(maxPending) && maxPending > 0, "limit");
    requireState(discriminator === RECORD || discriminator === RECORD_COLLECTION, "record type");
    this.discriminator = discriminator;
    this.storage = storage;
    this.contest = contest;
    this.maxPending = maxPending;
    storage.sql.exec(`CREATE TABLE IF NOT EXISTS contest_outbox (
      contest TEXT NOT NULL, first_seq INTEGER NOT NULL, last_seq INTEGER NOT NULL,
      payload BLOB NOT NULL, signature TEXT, confirmed INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY(contest, first_seq), UNIQUE(contest, signature))`);
    storage.sql.exec(`CREATE INDEX IF NOT EXISTS contest_pending
      ON contest_outbox(contest,confirmed,first_seq)`);
  }
  rows(sql, ...args) {
    return [...this.storage.sql.exec(sql, this.contest, ...args)];
  }
  pending() {
    return this.rows("SELECT * FROM contest_outbox WHERE contest=? AND confirmed=0 ORDER BY first_seq");
  }
  head() {
    return this.rows("SELECT * FROM contest_outbox WHERE contest=? AND confirmed=0 ORDER BY first_seq LIMIT 1")[0];
  }
  lookup(first) {
    return this.rows("SELECT * FROM contest_outbox WHERE contest=? AND first_seq=?", first)[0];
  }
  progress() {
    const [s] = this.rows(`SELECT
      (SELECT MAX(last_seq) FROM contest_outbox WHERE contest=? AND confirmed=1) AS ack,
      (SELECT MAX(last_seq) FROM contest_outbox WHERE contest=?) AS tail`, this.contest);
    return { acknowledged: s.ack ?? 0, appended: s.tail ?? 0 };
  }
  append(input) {
    const data = new Uint8Array(input);
    requireState(data.length > 20 && data.length <= 1024 &&
      this.discriminator.every((value,i) => data[i] === value), "record instruction");
    const view = new DataView(data.buffer);
    const first = Number(view.getBigUint64(8, true));
    const count = view.getUint32(16, true);
    const last = first + count - 1;
    requireState(first > 0 && Number.isSafeInteger(last) && count >= 1 && count <= 41, "sequence range");
    return this.storage.transactionSync(() => {
      const [prior] = this.rows("SELECT payload FROM contest_outbox WHERE contest=? AND first_seq=?", first);
      if (prior) {
        requireState(same(prior.payload, data), "conflicting replay");
        return false;
      }
      const [tail] = this.rows("SELECT last_seq FROM contest_outbox WHERE contest=? ORDER BY first_seq DESC LIMIT 1");
      requireState(first === (tail?.last_seq ?? 0) + 1, "sequence gap or overlap");
      const [queue] = this.rows("SELECT COUNT(*) AS n FROM contest_outbox WHERE contest=? AND confirmed=0");
      requireState(queue.n < this.maxPending, "backlog full");
      this.rows("INSERT INTO contest_outbox(contest,first_seq,last_seq,payload) VALUES (?,?,?,?)", first, last, data.buffer);
      return true;
    });
  }
  // Save a locally signed transaction ID before broadcasting it. An ambiguous
  // timeout must be reconciled using that same signature, including on restart.
  signed(first, payload, signature) {
    requireState(typeof signature === "string" && signature.length > 0 && signature.length <= 128, "signature");
    this.storage.transactionSync(() => {
      const [row] = this.rows("SELECT * FROM contest_outbox WHERE contest=? AND first_seq=?", first);
      requireState(row && !row.confirmed && same(row.payload, payload), "unrecognized batch");
      requireState(!row.signature || row.signature === signature, "ambiguous submission");
      this.storage.sql.exec("UPDATE contest_outbox SET signature=? WHERE contest=? AND first_seq=?",
        signature, this.contest, first);
    });
  }
  // Call only after verifying account ownership, validator, authority and the
  // confirmed transaction. A sequence number on its own cannot identify a fork.
  acknowledge({ contest, first, last, payload, signature }) {
    requireState(contest === this.contest, "different contest");
    return this.storage.transactionSync(() => {
      const [row] = this.rows("SELECT * FROM contest_outbox WHERE contest=? AND first_seq=?", first);
      requireState(row && row.last_seq === last && row.signature && row.signature === signature &&
        same(row.payload, payload), "receipt mismatch");
      if (row.confirmed) return false;
      const [head] = this.rows("SELECT first_seq FROM contest_outbox WHERE contest=? AND confirmed=0 ORDER BY first_seq LIMIT 1");
      requireState(head.first_seq === first, "confirmation gap");
      this.rows("UPDATE contest_outbox SET confirmed=1 WHERE contest=? AND first_seq=?", first);
      return true;
    });
  }
}

// The transport must return the pinned signer's transaction ID before send.
// If another process already sent this batch, only poll the saved signature.
export async function deliverRecord(queue, payload, transport) {
  queue.append(payload);
  const next = queue.head();
  if (!next || !same(next.payload, payload)) {
    const bytes = new Uint8Array(payload);
    const first = Number(new DataView(bytes.buffer).getBigUint64(8, true));
    const prior = queue.lookup(first);
    requireState(prior?.confirmed && same(prior.payload, payload), "earlier batch pending");
    return prior.signature;
  }
  const { first_seq: first, last_seq: last } = next;
  let signature = next.signature;
  if (!signature) {
    const prepared = await transport.prepare();
    signature = prepared.signature;
    queue.signed(first, payload, signature);
    requireState(await prepared.send() === signature, "unexpected signature");
  }
  requireState(await transport.confirm(signature) === true, "confirmation pending");
  queue.acknowledge({ contest: queue.contest, first, last, payload, signature });
  return signature;
}

// A single consumer per durable room drains already committed instructions.
// The room may keep appending while this awaits RPC. Call from a worker or
// alarm, never await this on the movement path. On failure, wake the same
// consumer again with the same journal and transport identity.
export function contestDelivery(queue, transportFor) {
  let running;
  async function drain() {
    await Promise.resolve();
    try {
      for (;;) {
        const head = queue.head();
        if (!head) return queue.progress();
        const payload = new Uint8Array(head.payload);
        const transport = transportFor(queue.contest, head.first_seq, payload.slice());
        await deliverRecord(queue, payload, transport);
      }
    } finally {
      running = undefined;
    }
  }
  return () => running ??= drain();
}

// Local runner only. Cloudflare provides its own SQLite Durable Object storage.
import { DatabaseSync } from "node:sqlite";

export function openContestStorage(file) {
  const db = new DatabaseSync(file);
  db.exec("PRAGMA journal_mode=WAL");
  return {
    sql: {
      exec(sql, ...args) {
        const q = db.prepare(sql);
        const bindings = args.map((a) => a instanceof ArrayBuffer ? new Uint8Array(a) : a);
        if (/^SELECT/.test(sql)) return q.all(...bindings);
        q.run(...bindings);
        return [];
      },
    },
    transactionSync(fn) {
      db.exec("BEGIN IMMEDIATE");
      try {
        const result = fn();
        db.exec("COMMIT");
        return result;
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      }
    },
    close() { db.close(); },
  };
}

import { DatabaseSync } from "node:sqlite";
import {
  authorise, canonical, copy, fail, mutate, request, text, validateStateDocument, CapabilityService, snapshot, readSnapshot,
} from "./values.mjs";
export { CapabilityService } from "./values.mjs";

export function createTransactionalState({ path }) {
  text(path, 4096);
  let database;
  try {
    database = new DatabaseSync(path);
    database.exec("PRAGMA busy_timeout=10000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;");
    database.exec("CREATE TABLE IF NOT EXISTS capability_state (organisation TEXT NOT NULL, namespace TEXT NOT NULL, document TEXT NOT NULL, PRIMARY KEY (organisation, namespace))");
  } catch {
    database?.close();
    fail("unavailable", "Cannot open transactional state");
  }
  let closed = false;
  const check = () => { if (closed) fail("unavailable", "Store is closed"); };
  const read = (context, namespace) => {
    check(); authorise(context); text(namespace, 100);
    try {
      const row = database.prepare("SELECT document FROM capability_state WHERE organisation=? AND namespace=?")
        .get(context.organisationId, namespace);
      return row ? JSON.parse(row.document) : { state: null, requests: [] };
    } catch { fail("unavailable", "Cannot read transactional state"); }
  };
  const transact = (context, namespace, change) => {
    check(); authorise(context); text(namespace, 100);
    let active = false;
    try {
      database.exec("BEGIN IMMEDIATE");
      active = true;
      const current = read(context, namespace);
      const outcome = change(current);
      if (outcome.changed) {
        database.prepare("INSERT INTO capability_state VALUES (?, ?, ?) ON CONFLICT(organisation, namespace) DO UPDATE SET document=excluded.document")
          .run(context.organisationId, namespace, canonical(outcome.document));
      }
      database.exec("COMMIT");
      active = false;
      if (outcome.error) fail(outcome.error.code, outcome.error.message);
      return copy(outcome.result);
    } catch (error) {
      if (active) {
        try { database.exec("ROLLBACK"); } catch { /* The connection may already have rolled back. */ }
      }
      if (error?.name === "CapabilityError") throw error;
      fail("unavailable", "Transaction failed");
    }
  };
  return new CapabilityService({
    async read(context, namespace) { text(namespace, 100); authorise(context, namespace + ":read"); return copy(read(context, namespace).state); },
    async change(context, namespace, operation, requestKey, payload, reducer) {
      const identity = request(context, namespace, operation, requestKey, payload);
      authorise(context, namespace + ":write");
      return transact(context, namespace, document => mutate(document, identity, reducer));
    },
    async exportNamespace(context, namespace) {
      authorise(context, namespace + ":export");
      return copy(read(context, namespace));
    },
    async importNamespace(context, namespace, document) {
      authorise(context, namespace + ":import");
      validateStateDocument(document);
      return transact(context, namespace, current => {
        if (current.state !== null || current.requests.length) fail("conflict", "Import requires an empty namespace");
        return { document: copy(document), result: { imported: true }, changed: true };
      });
    },
    async exportAll(context, namespace) {
      return snapshot(namespace, context.organisationId, await this.exportNamespace(context, namespace));
    },
    async importAll(context, namespace, raw) {
      authorise(context, namespace + ":import");
      return this.importNamespace(context, namespace, readSnapshot(raw, namespace, context.organisationId, canonical));
    },
    async close() {
      if (!closed) { database.close(); closed = true; }
      return null;
    },
  });
}

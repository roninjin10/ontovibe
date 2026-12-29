import { DatabaseSync } from "node:sqlite";
import { isDeepStrictEqual } from "node:util";
import { Context, Effect, Layer } from "effect";

type Row = { id: string; status?: string };
type Cardinality = "oneToOne" | "oneToMany" | "manyToMany";
export interface Link<A extends Row, B extends Row> {
  name: string;
  source: string;
  target: string;
  cardinality: Cardinality;
  inverse: string;
  readonly _types?: [A, B];
}
export function relation<A extends Row, B extends Row>(
  def: Link<A, B>,
): Link<A, B> {
  return Object.freeze(def);
}
export class StoreError extends Error {
  readonly _tag = "StoreError";
}
export interface Entry {
  entity: string;
  id: string;
  name: string;
  payload: unknown;
}
type Edge = { name: string; source: string; target: string };
type Snapshot = { rows: Record<string, Row>; edges: Edge[]; events: Entry[] };
const fresh = (): Snapshot => ({ rows: {}, edges: [], events: [] });
const key = (name: string, id: string) => JSON.stringify([name, id]);
function edgesFor(s: Snapshot, link: Link<Row, Row>) {
  return s.edges.filter(
    (e) =>
      e.name === link.name &&
      JSON.parse(e.source)[0] === link.source &&
      JSON.parse(e.target)[0] === link.target,
  );
}
function requireRow(s: Snapshot, k: string) {
  const row = s.rows[k];
  if (!row) throw new StoreError("Missing record " + k);
  return row;
}
function encode(value: unknown) {
  const text = JSON.stringify(value);
  if (!isDeepStrictEqual(JSON.parse(text), value))
    throw new StoreError("Use JSON-safe plain records");
  return text;
}
export class Repository {
  private state = fresh();
  private db?: DatabaseSync;
  constructor(path?: string) {
    if (path !== undefined) {
      const db = new DatabaseSync(path);
      try {
        db.exec(
          "PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS ontology(id INTEGER PRIMARY KEY, snapshot TEXT NOT NULL); CREATE TABLE IF NOT EXISTS events(seq INTEGER PRIMARY KEY, entry TEXT NOT NULL)",
        );
        db.prepare("INSERT OR IGNORE INTO ontology VALUES (1,?)").run(
          encode(fresh()),
        );
        this.db = db;
      } catch (error) {
        // Layer finalization runs only after acquisition succeeded.
        db.close();
        throw error;
      }
    }
  }
  close() {
    this.db?.close();
  }
  private tx<T>(fn: (s: Snapshot) => T, write = true) {
    return Effect.try({
      try: () => {
        const db = this.db;
        db?.exec(write ? "BEGIN IMMEDIATE" : "BEGIN");
        try {
          const s: Snapshot = db
            ? JSON.parse(
                String(
                  db.prepare("SELECT snapshot FROM ontology WHERE id=1").get()!
                    .snapshot,
                ),
              )
            : structuredClone(this.state);
          const start = s.events.length;
          const result = structuredClone(fn(s));
          if (write) {
            const json = encode(s);
            if (db) {
              const update = db
                .prepare("UPDATE ontology SET snapshot=? WHERE id=1")
                .run(json);
              if (update.changes !== 1)
                throw new StoreError("Expected one snapshot update");
              for (const entry of s.events.slice(start)) {
                const insert = db
                  .prepare("INSERT INTO events(entry) VALUES (?)")
                  .run(encode(entry));
                if (insert.changes !== 1)
                  throw new StoreError("Expected one event insert");
              }
            } else this.state = JSON.parse(json);
          }
          db?.exec("COMMIT");
          return result;
        } catch (e) {
          // A trigger using RAISE(ROLLBACK) has already ended the transaction.
          if (db?.isTransaction) db.exec("ROLLBACK");
          throw e;
        }
      },
      catch: (e) => (e instanceof StoreError ? e : new StoreError(String(e))),
    });
  }
  insert<T extends Row>(entity: string, row: T) {
    return this.tx((s) => {
      const k = key(entity, row.id);
      if (s.rows[k]) throw new StoreError("Duplicate " + k);
      s.rows[k] = row;
      return row;
    });
  }
  get(entity: string, id: string) {
    return this.tx((s) => requireRow(s, key(entity, id)), false);
  }
  events() {
    return this.tx((s) => s.events, false);
  }
  connect<A extends Row, B extends Row>(
    link: Link<A, B>,
    a: NoInfer<A["id"]>,
    b: NoInfer<B["id"]>,
  ) {
    return this.tx((s) => {
      const source = key(link.source, a),
        target = key(link.target, b);
      requireRow(s, source);
      requireRow(s, target);
      for (const e of edgesFor(s, link)) {
        if (e.source === source && e.target === target) return;
        if (
          (link.cardinality !== "manyToMany" && e.target === target) ||
          (link.cardinality === "oneToOne" && e.source === source)
        )
          throw new StoreError("Cardinality violation: " + link.name);
      }
      s.edges.push({ name: link.name, source, target });
    });
  }
  disconnect<A extends Row, B extends Row>(
    link: Link<A, B>,
    a: NoInfer<A["id"]>,
    b: NoInfer<B["id"]>,
  ) {
    return this.tx((s) => {
      s.edges = s.edges.filter(
        (e) =>
          e.name !== link.name ||
          e.source !== key(link.source, a) ||
          e.target !== key(link.target, b),
      );
    });
  }
  related<A extends Row, B extends Row>(
    link: Link<A, B>,
    id: NoInfer<A["id"]>,
  ) {
    return this.tx(
      (s) =>
        edgesFor(s, link)
          .filter((e) => e.source === key(link.source, id))
          .map((e) => requireRow(s, e.target) as B),
      false,
    );
  }
  inverse<A extends Row, B extends Row>(
    link: Link<A, B>,
    id: NoInfer<B["id"]>,
  ) {
    return this.tx(
      (s) =>
        edgesFor(s, link)
          .filter((e) => e.target === key(link.target, id))
          .map((e) => requireRow(s, e.source) as A),
      false,
    );
  }
  commit<T extends Row>(
    entity: string,
    before: Row,
    next: T,
    from: string[],
    to: string,
    name: string,
    payload: unknown,
  ) {
    return this.tx((s) => {
      const k = key(entity, before.id),
        current = requireRow(s, k);
      if (
        !isDeepStrictEqual(current, before) ||
        !from.includes(current.status!)
      )
        throw new StoreError("Stale or illegal source: " + k);
      if (next.id !== before.id || next.status !== to)
        throw new StoreError("Invalid destination");
      s.rows[k] = next;
      s.events.push({ entity, id: next.id, name, payload });
      return next;
    });
  }
}
export class OntologyStore extends Context.Service<OntologyStore, Repository>()(
  "ontovibe/Store",
) {}
export const memoryLayer = () => Layer.succeed(OntologyStore, new Repository());
export const sqliteLayer = (path: string) =>
  Layer.effect(
    OntologyStore,
    Effect.acquireRelease(
      Effect.try({
        try: () => new Repository(path),
        catch: (e) => new StoreError(String(e)),
      }),
      (r) => Effect.sync(() => r.close()),
    ),
  );
export function transition<A extends Row, B extends Row, E, F = never>(
  entity: string,
  before: A,
  from: string[],
  to: string,
  name: string,
  body: (reject: (reason: F) => never) => B,
  event: (next: B) => E,
) {
  return Effect.gen(function* () {
    const store = yield* OntologyStore;
    const marker = Symbol();
    const change = yield* Effect.try({
      try: () => {
        const next = body((reason) => {
          throw { marker, reason };
        });
        return { next, payload: event(next) };
      },
      catch: (e: any): StoreError | F =>
        e?.marker === marker ? e.reason : new StoreError(String(e)),
    });
    return yield* store.commit(
      entity,
      before,
      change.next,
      from,
      to,
      name,
      change.payload,
    );
  });
}

// Seeded operation histories checked against an independent in-test model.
import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { inspect } from "node:util";
import { Effect } from "effect";
import { OntologyStore, memoryLayer, relation, sqliteLayer } from "ontovibe";
import * as shop from "../dist/examples/ecommerce.onto.js";

const replaySeed = process.env.HISTORY_SEED;
const seeds = replaySeed ? [Number(replaySeed)] : [1, 2, 3, 4, 5, 6];
// Customers and orders share ids, so a key that ignores the entity collides.
const ids = ["1", 'a"b', "x,y", "東", "5"];
const ends = { source: "Customer", target: "Order" };
const links = [
  shop.purchases,
  relation({ ...ends, name: "primary", cardinality: "oneToOne", inverse: "p" }),
  relation({ ...ends, name: "watch", cardinality: "manyToMany", inverse: "w" }),
];
const base = ({ id, customerId, items }) => ({ id, customerId, items });
const blank = (text, reason) => (text.trim() ? undefined : reason);
const actions = [
  {
    run: shop.payOrder,
    from: ["Draft"],
    field: "chargeId",
    reject: (o, text) =>
      o.items[0].units === 0 ? "EmptyOrder" : blank(text, "MissingCharge"),
    next: (o, chargeId) => ({ ...base(o), status: "Paid", chargeId }),
  },
  {
    run: shop.shipOrder,
    from: ["Paid"],
    field: "tracking",
    reject: (_, text) => blank(text, "MissingTracking"),
    next: (o, tracking) => ({
      ...base(o),
      status: "Shipped",
      chargeId: o.chargeId,
      tracking,
    }),
  },
  {
    run: shop.deliverOrder,
    from: ["Shipped"],
    field: "receivedBy",
    next: (o, receivedBy) => ({
      ...base(o),
      status: "Delivered",
      tracking: o.tracking,
      receivedBy,
    }),
  },
  {
    run: shop.cancelOrder,
    from: ["Draft", "Paid"],
    field: "reason",
    next: (o, reason) => ({ ...base(o), status: "Cancelled", reason }),
  },
];
const draft = (id, customerId, units) => ({
  id,
  customerId,
  items: [{ sku: "red", units, cents: 125 }],
  status: "Draft",
});

// mulberry32
function generator(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

// Picks one operation, predicts its outcome and advances the model.
function step(model, random) {
  const pick = (xs) => xs[Math.floor(random() * xs.length)];
  const { rows, edges, events, seen } = model;
  const id = pick(ids);
  const other = pick(ids);
  const kind = pick(["insert", "insert", "act", "act", "act", "link", "link", "unlink"]);
  if (kind === "insert") {
    const entity = pick(["Customer", "Order", "Order"]);
    const units = pick([0, 1, 2, 3, NaN]);
    const row =
      entity === "Order"
        ? draft(id, other, units)
        : { id, email: "buyer@example.org", tier: pick(["standard", "gold"]) };
    const run = (db) => db.insert(entity, row);
    const label = [kind, entity, row];
    if (rows[entity].has(id)) return { label, run, fail: "Duplicate" };
    if (entity === "Order" && Number.isNaN(units))
      return { label, run, fail: "Use JSON-safe plain records" };
    rows[entity].set(id, row);
    if (entity === "Order") seen.push(row);
    return { label, run, ok: row };
  }
  if (kind === "act") {
    // Superseded versions and a never-inserted order exercise stale writes.
    const order = (random() < 0.7 && rows.Order.get(id)) || pick(seen);
    const legal = actions.find((a) => a.from.includes(order.status));
    const action = (random() < 0.6 && legal) || pick(actions);
    const text = pick(["ref-1", "東京", 'q"', " "]);
    const run = () => action.run(order, text);
    const label = [action.run.name, order, text];
    const rejected = action.reject?.(order, text);
    if (rejected) return { label, run, fail: rejected };
    const current = rows.Order.get(order.id);
    if (!current) return { label, run, fail: "Missing record" };
    // The lifecycle is acyclic, so only the latest version can be current.
    if (current !== order || !action.from.includes(order.status))
      return { label, run, fail: "Stale or illegal source" };
    const next = action.next(order, text);
    rows.Order.set(order.id, next);
    seen.push(next);
    const payload = { id: order.id, [action.field]: text };
    events.push({ entity: "Order", id: order.id, payload });
    return { label, run, ok: next };
  }
  const link = pick(links);
  const pairs = edges.get(link);
  const at = pairs.findIndex(([a, b]) => a === id && b === other);
  const label = [kind, link.name, id, other];
  if (kind === "unlink") {
    if (at >= 0) pairs.splice(at, 1);
    return { label, run: (db) => db.disconnect(link, id, other), ok: undefined };
  }
  const run = (db) => db.connect(link, id, other);
  if (!rows.Customer.has(id) || !rows.Order.has(other))
    return { label, run, fail: "Missing record" };
  if (at >= 0) return { label, run, ok: undefined };
  const sourceTaken = pairs.some(([a]) => a === id);
  const targetTaken = pairs.some(([, b]) => b === other);
  if (
    (link !== links[2] && targetTaken) ||
    (link === links[1] && sourceTaken)
  )
    return { label, run, fail: "Cardinality violation" };
  pairs.push([id, other]);
  return { label, run, ok: undefined };
}

const outcome = (effect) =>
  Effect.match(effect, {
    onFailure: (e) => ({ fail: e?._tag === "StoreError" ? e.message : e }),
    onSuccess: (ok) => ({ ok }),
  });

// Compares every row, both link directions and the journal with the model.
const audit = ({ rows, edges, events }) =>
  Effect.gen(function* () {
    const db = yield* OntologyStore;
    for (const id of ids) {
      for (const entity of ["Customer", "Order"]) {
        const actual = yield* outcome(db.get(entity, id));
        const row = rows[entity].get(id);
        if (row) assert.deepEqual(actual, { ok: row });
        else assert.match(String(actual.fail), /^Missing record/);
      }
      for (const [link, pairs] of edges) {
        assert.deepEqual(
          yield* db.related(link, id),
          pairs.filter(([a]) => a === id).map(([, b]) => rows.Order.get(b)),
        );
        assert.deepEqual(
          yield* db.inverse(link, id),
          pairs.filter(([, b]) => b === id).map(([a]) => rows.Customer.get(a)),
        );
      }
    }
    const journal = yield* db.events();
    assert.deepEqual(
      journal.map(({ entity, id, payload }) => ({ entity, id, payload })),
      events,
    );
    return journal;
  });

function persistedEvents(file) {
  const db = new DatabaseSync(file);
  try {
    const entries = db.prepare("SELECT entry FROM events ORDER BY seq").all();
    return entries.map(({ entry }) => JSON.parse(entry));
  } finally {
    db.close();
  }
}

for (const adapter of ["memory", "sqlite"])
  test(adapter + " • seeded histories agree with the model", async (t) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "onto-history-"));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    const reached = new Set();
    for (const seed of seeds) {
      const file = path.join(root, seed + ".sqlite");
      const memory = memoryLayer();
      // Each SQLite call opens the file again; memory keeps one repository.
      const run = (effect) =>
        Effect.runPromise(
          effect.pipe(
            Effect.provide(adapter === "sqlite" ? sqliteLayer(file) : memory),
          ),
        );
      const random = generator(seed);
      const model = {
        rows: { Customer: new Map(), Order: new Map() },
        edges: new Map(links.map((link) => [link, []])),
        events: [],
        seen: [draft("ghost", "1", 1)],
      };
      const trace = [];
      const segment = Effect.gen(function* () {
        const db = yield* OntologyStore;
        for (let i = 0; i < 12; i++) {
          const op = step(model, random);
          trace.push(inspect(op.label, { depth: 5, breakLength: Infinity }));
          const actual = yield* outcome(op.run(db));
          if (op.fail)
            assert.equal(
              String(actual.fail).slice(0, op.fail.length),
              op.fail,
            );
          else assert.deepEqual(actual, { ok: op.ok });
          reached.add(op.fail ?? op.ok?.status);
        }
      });
      try {
        for (let i = 0; i < 24; i++) {
          await run(segment);
          const journal = await run(audit(model));
          if (adapter === "sqlite")
            assert.deepEqual(persistedEvents(file), journal);
        }
      } catch (cause) {
        const recent = trace.slice(-12).join("\n  ");
        throw new Error(
          `${adapter} diverged at or before operation ${trace.length}\n` +
            `Replay after npm run build: HISTORY_SEED=${seed} node --test test/history.test.mjs\n` +
            `Recent operations, newest last:\n  ${recent}\n${cause?.message ?? cause}`,
          { cause },
        );
      }
    }
    // A generator change must not silently stop reaching these outcomes.
    if (!replaySeed)
      assert.deepEqual(
        [
          ...["Draft", "Paid", "Shipped", "Delivered", "Cancelled"],
          ...["EmptyOrder", "MissingCharge", "MissingTracking"],
          ...["Duplicate", "Missing record", "Use JSON-safe plain records"],
          ...["Stale or illegal source", "Cardinality violation"],
        ].filter((name) => !reached.has(name)),
        [],
        `Outcomes never reached with seeds ${seeds}`,
      );
  });

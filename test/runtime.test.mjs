import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Effect } from "effect";
import { OntologyStore, memoryLayer, sqliteLayer, Repository } from "ontovibe";
import * as shop from "../dist/examples/ecommerce.onto.js";
import * as port from "../dist/examples/logistics.onto.js";
import * as clinic from "../dist/examples/clinical.onto.js";
const buyer = { id: "c1", email: "buyer@example.org", tier: "standard" };
const draft = {
  id: "o1",
  customerId: "c1",
  items: [{ sku: "red", units: 3, cents: 125 }],
  status: "Draft",
};
for (const adapter of ["memory", "sqlite"])
  test(
    adapter + " • atomic state and journal, links, guards, all three domains",
    async (t) => {
      const root = fs.mkdtempSync(path.join(os.tmpdir(), "onto-"));
      t.after(() => fs.rmSync(root, { recursive: true, force: true }));
      const file = path.join(root, "store.sqlite");
      const workflow = Effect.gen(function* () {
        const db = yield* OntologyStore;
        yield* db.insert("Customer", buyer);
        yield* db.insert("Customer", { ...buyer, id: "c2" });
        yield* db.insert("Order", draft);
        yield* db.connect(shop.purchases, buyer.id, draft.id);
        assert.equal(
          yield* Effect.isFailure(db.connect(shop.purchases, "c2", draft.id)),
          true,
        );
        assert.equal(
          yield* Effect.isFailure(db.connect(shop.purchases, "404", draft.id)),
          true,
        );
        assert.deepEqual(yield* db.inverse(shop.purchases, draft.id), [buyer]);
        assert.equal(shop.orderTotal(draft), 375);
        assert.equal(
          yield* Effect.flip(shop.payOrder(draft, " ")),
          "MissingCharge",
        );
        assert.deepEqual(yield* db.events(), []);
        if (adapter === "sqlite") {
          const second = new DatabaseSync(file);
          try {
            for (const [operation, failure] of [
              ["INSERT ON events", "ABORT, 'forced failure'"],
              ["INSERT ON events", "ROLLBACK, 'forced rollback'"],
              ["INSERT ON events", "IGNORE"],
              ["UPDATE ON ontology", "IGNORE"],
            ]) {
              second.exec(
                `CREATE TRIGGER fail_write BEFORE ${operation} BEGIN SELECT RAISE(${failure}); END`,
              );
              const error = yield* Effect.flip(shop.payOrder(draft, "ch"));
              assert.equal(error._tag, "StoreError");
              if (failure.startsWith("ROLLBACK"))
                assert.match(error.message, /forced rollback/);
              assert.deepEqual(yield* db.get("Order", "o1"), draft);
              assert.deepEqual(yield* db.events(), []);
              assert.deepEqual(
                second.prepare("SELECT entry FROM events").all(),
                [],
              );
              second.exec("DROP TRIGGER fail_write");
            }
          } finally {
            second.close();
          }
        }
        const paid = yield* shop.payOrder(draft, "ch");
        assert.equal(
          yield* Effect.isFailure(shop.cancelOrder(draft, "stale")),
          true,
        );
        assert.equal(
          shop.customerSpend(
            buyer,
            yield* db.related(shop.purchases, buyer.id),
          ),
          375,
        );
        const sent = yield* shop.shipOrder(paid, "ZX");
        const delivered = yield* shop.deliverOrder(sent, "Sam");
        assert.equal(delivered.status, "Delivered");
        assert.deepEqual(yield* db.get("Order", "o1"), delivered);
        assert.deepEqual(
          (yield* db.events()).map((x) => x.payload),
          [
            { id: "o1", chargeId: "ch" },
            { id: "o1", tracking: "ZX" },
            { id: "o1", receivedBy: "Sam" },
          ],
        );
        const vessel = { id: "v1", callsign: "PX", capacityTEU: 20 };
        const booked = yield* db.insert("Container", {
          id: "u1",
          seal: "seal",
          grossKg: 20000,
          status: "Booked",
        });
        const loaded = yield* port.load(booked, vessel);
        const atSea = yield* port.depart(loaded, "2030-03-30");
        const held = yield* port.inspect(atSea, "docs");
        const released = yield* port.clearCargo(held, "R");
        const done = yield* port.handOver(released, "sig");
        assert.equal(port.totalTonnes(vessel, [done]), 20);
        const visit = yield* db.insert("PatientEncounter", {
          id: "e1",
          status: "Arrived",
          chartRef: "A",
          arrivedAt: 0,
        });
        const queued = yield* clinic.triage(visit, "east", 180000);
        assert.equal(clinic.waitMinutes(queued), 3);
        const bed = yield* db.insert("WardBed", {
          id: "b",
          location: { ward: "east", room: "2" },
          available: true,
        });
        const admitted = yield* clinic.admit(queued, bed, 200000);
        yield* db.connect(clinic.placement, visit.id, bed.id);
        assert.deepEqual(yield* db.related(clinic.placement, visit.id), [bed]);
        assert.equal(
          (yield* clinic.discharge(admitted, 500000)).status,
          "Discharged",
        );
        assert.equal((yield* db.events()).length, 11);
      });
      await Effect.runPromise(
        workflow.pipe(
          Effect.provide(
            adapter === "sqlite" ? sqliteLayer(file) : memoryLayer(),
          ),
        ),
      );
      if (adapter === "sqlite") {
        const reopened = new Repository(file);
        assert.equal(
          Effect.runSync(reopened.get("Order", "o1")).status,
          "Delivered",
        );
        assert.equal(Effect.runSync(reopened.events()).length, 11);
        reopened.close();
        const audit = new DatabaseSync(file);
        assert.equal(
          audit.prepare("SELECT COUNT(*) AS n FROM events").get().n,
          11,
        );
        audit.close();
      }
    },
  );

test("sqlite • an unopenable path fails with a StoreError", async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "onto-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = path.join(root, "missing", "store.sqlite");
  const events = Effect.gen(function* () {
    const db = yield* OntologyStore;
    return yield* db.events();
  });
  const error = await Effect.runPromise(
    Effect.flip(events.pipe(Effect.provide(sqliteLayer(file)))),
  );
  assert.equal(error._tag, "StoreError");
  const invalid = path.join(root, "invalid.sqlite");
  fs.writeFileSync(invalid, "not a database");
  const schemaError = await Effect.runPromise(
    Effect.flip(events.pipe(Effect.provide(sqliteLayer(invalid)))),
  );
  assert.equal(schemaError._tag, "StoreError");
});

test("memory • commit with a lossy payload leaves row and journal untouched", () => {
  const db = new Repository();
  Effect.runSync(db.insert("Order", draft));
  const paid = { ...draft, status: "Paid" };
  const commit = (payload) =>
    db.commit("Order", draft, paid, ["Draft"], "Paid", "pay", payload);
  for (const payload of [
    { chargeId: undefined },
    { cents: NaN },
    { at: new Date(0) },
  ]) {
    const error = Effect.runSync(Effect.flip(commit(payload)));
    assert.equal(error._tag, "StoreError");
    assert.equal(error.message, "Use JSON-safe plain records");
    assert.deepEqual(Effect.runSync(db.get("Order", draft.id)), draft);
    assert.deepEqual(Effect.runSync(db.events()), []);
  }
  assert.deepEqual(Effect.runSync(commit({ chargeId: "ch" })), paid);
  assert.deepEqual(Effect.runSync(db.get("Order", draft.id)), paid);
  assert.deepEqual(Effect.runSync(db.events()), [
    { entity: "Order", id: draft.id, name: "pay", payload: { chargeId: "ch" } },
  ]);
});

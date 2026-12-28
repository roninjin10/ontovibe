import { test } from "node:test";
import assert from "node:assert/strict";
import { Effect } from "effect";
import { Repository, relation } from "ontovibe";
import { placement, requests } from "../dist/examples/clinical.onto.js";

for (const path of [undefined, ":memory:"])
  test(
    (path ? "sqlite" : "memory") +
      " • same-name links have independent traversal and cardinality",
    () => {
      const r = new Repository(path);
      try {
        const run = Effect.runSync;
        const owns = (source, target) =>
          relation({
            name: "owns",
            source,
            target,
            cardinality: "oneToOne",
            inverse: "owner",
          });
        const orders = owns("Customer", "Order"),
          invoices = owns("Customer", "Invoice"),
          companyOrders = owns("Company", "Order");
        for (const entity of ["Customer", "Company", "Order", "Invoice"])
          run(r.insert(entity, { id: "1", entity }));
        run(r.connect(orders, "1", "1"));
        assert.deepEqual(run(r.related(invoices, "1")), []);
        assert.deepEqual(run(r.inverse(companyOrders, "1")), []);
        run(r.connect(invoices, "1", "1"));
        run(r.connect(companyOrders, "1", "1"));
        for (const link of [orders, invoices, companyOrders]) {
          assert.deepEqual(run(r.related(link, "1")), [
            { id: "1", entity: link.target },
          ]);
          assert.deepEqual(run(r.inverse(link, "1")), [
            { id: "1", entity: link.source },
          ]);
        }
        run(r.insert("Order", { id: "2" }));
        assert.equal(run(Effect.isFailure(r.connect(orders, "1", "2"))), true);
        run(r.disconnect(orders, "1", "1"));
        assert.deepEqual(run(r.related(orders, "1")), []);
        assert.equal(run(r.related(invoices, "1")).length, 1);
        assert.equal(run(r.inverse(companyOrders, "1")).length, 1);
      } finally {
        r.close();
      }
    },
  );
for (const path of [undefined, ":memory:"])
  test(
    (path ? "sqlite" : "memory") +
      " • one-to-one reassignment and many-to-many traversal",
    () => {
      const r = new Repository(path);
      try {
        const run = Effect.runSync;
        for (const id of ["a", "b"]) {
          run(
            r.insert("PatientEncounter", {
              id,
              status: "Arrived",
              chartRef: id,
              arrivedAt: 0,
            }),
          );
          run(
            r.insert("WardBed", {
              id,
              location: { ward: "East", room: id },
              available: true,
            }),
          );
          run(r.insert("OrderSet", { id, title: id, revision: 1 }));
        }
        run(r.connect(placement, "a", "a"));
        run(r.connect(placement, "a", "a"));
        assert.equal(run(r.related(placement, "a")).length, 1);
        for (const [x, y] of [
          ["a", "b"],
          ["b", "a"],
        ])
          assert.equal(run(Effect.isFailure(r.connect(placement, x, y))), true);
        run(r.disconnect(placement, "a", "a"));
        run(r.connect(placement, "b", "a"));
        assert.deepEqual(run(r.related(placement, "a")), []);
        assert.equal(run(r.inverse(placement, "a"))[0].id, "b");
        for (const x of ["a", "b"])
          for (const y of ["a", "b"]) run(r.connect(requests, x, y));
        assert.equal(run(r.related(requests, "a")).length, 2);
        assert.equal(run(r.inverse(requests, "b")).length, 2);
      } finally {
        r.close();
      }
    },
  );

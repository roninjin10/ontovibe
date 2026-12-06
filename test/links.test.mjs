import { test } from "node:test";
import assert from "node:assert/strict";
import { Effect } from "effect";
import { Repository } from "ontovibe";
import { placement, requests } from "../dist/examples/clinical.onto.js";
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

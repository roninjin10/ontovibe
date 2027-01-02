import assert from "node:assert/strict";
import test from "node:test";
import { analyze, route } from "ontovibe/lower";

function* subsets(values) {
  for (let mask = 0; mask < 2 ** values.length; mask++)
    yield values.filter((_, i) => mask & (1 << i));
}

function checkAnalysis(source, expected) {
  const result = analyze({ fileName: "case.onto", source });
  assert.deepEqual(result.diagnostics, expected, source);
  if (expected.length) {
    assert.equal(result.code, "", source);
    assert.deepEqual(result.segments, [], source);
  } else {
    assert.ok(result.code.trim(), source);
  }
  return result.graph;
}

// Floyd–Warshall computes distances independently of route's traversal order.
function distances(states, edges) {
  const d = {};
  for (const a of states) {
    d[a] = {};
    for (const b of states) d[a][b] = a === b ? 0 : Infinity;
  }
  for (const [a, b] of edges) d[a][b] = 1;
  for (const via of states)
    for (const a of states)
      for (const b of states)
        d[a][b] = Math.min(d[a][b], d[a][via] + d[via][b]);
  return d;
}

function checkRoute(machine, from, to, distance, source) {
  const path = route(machine, from, to);
  const context = `${from} -> ${to} in ${source}`;
  if (distance === Infinity) {
    assert.equal(path, null, context);
    return;
  }
  // Allow any shortest path, but require a declared edge for every hop.
  assert.ok(Array.isArray(path), context);
  assert.equal(path[0], from, context);
  assert.equal(path.at(-1), to, context);
  assert.equal(path.length - 1, distance, context);
  for (let i = 1; i < path.length; i++)
    assert.ok(
      machine.edges.some(([a, b]) => a === path[i - 1] && b === path[i]),
      context,
    );
}

test("shortest routes and unreachable states on every loop-free four-state graph", () => {
  const states = ["A", "B", "C", "D"];
  const possible = states.flatMap((a) =>
    states.filter((b) => b !== a).map((b) => [a, b]),
  );
  // 2^12 graphs, each with 16 ordered queries. C is deliberately not first.
  for (const edges of subsets(possible)) {
    const d = distances(states, edges);
    const transitions = [];
    for (const a of states) {
      const targets = edges.filter(([s]) => s === a).map(([, b]) => b);
      if (targets.length) transitions.push(`${a} -> ${targets.join(" | ")}`);
    }
    const source = `lifecycle Phase {
  initial C
  states [A, B, C, D]
  transitions { ${transitions.join("; ")} }
}`;
    const unreachable = states.filter((s) => d.C[s] === Infinity);
    const graph = checkAnalysis(
      source,
      unreachable.map((s) => ({
        line: 1,
        code: "ON1002",
        message: `Unreachable Phase.${s}`,
      })),
    );

    // Exercise the parsed branches on valid modules. Query the input graph
    // directly when the compiler rejects an unreachable state.
    const machine = unreachable.length ? { states, edges } : graph[0];
    for (const from of states)
      for (const to of states)
        checkRoute(machine, from, to, d[from][to], source);
  }
});

test("a two-hop route beats a disjoint three-hop route in either branch order", () => {
  // Five states allow both branches to reach the goal without sharing any
  // intermediate state. A stack instead of a queue can now pick the long way.
  for (const branches of ["Auto | Review", "Review | Auto"]) {
    const source = `lifecycle ClaimStatus {
  initial Filed
  states [Filed, Auto, Review, Approved, Closed]
  transitions {
    Filed -> ${branches}
    Review -> Approved
    Approved -> Closed
    Auto -> Closed
  }
}`;
    const [machine] = checkAnalysis(source, []);
    assert.deepEqual(
      route(machine, "Filed", "Closed"),
      ["Filed", "Auto", "Closed"],
      source,
    );
  }
});

test("only declared states can have a zero-step route, even with a self-loop", () => {
  const machine = { states: ["Open"], edges: [["Open", "Open"]] };
  assert.deepEqual(route(machine, "Open", "Open"), ["Open"]);
  assert.equal(route(machine, "Missing", "Missing"), null);
});

test("each action source needs its own direct edge on the same object", () => {
  const states = ["Open", "Held", "Closed"];
  // The fixed edges keep every state reachable. Vary all 8 sets of edges
  // into Open, all 7 nonempty source unions, and both destination objects.
  for (const incoming of subsets(states)) {
    const transitions = [
      "Open -> Held",
      "Held -> Closed",
      "Closed -> Held",
      ...incoming.map((s) => `${s} -> Open`),
    ].join("; ");
    for (const from of subsets(states)) {
      if (!from.length) continue;
      for (const dest of ["Job", "Task"]) {
        const source = `object Job { id: JobId; status: Phase }
object Task { id: TaskId; status: Phase }
lifecycle Phase { initial Open; states [Open, Held, Closed]; transitions { ${transitions} } }
event Reopened { id: JobId }
action reopen(j: Job<${from.join(" | ")}>) -> ${dest}<Open> emits Reopened { return { ...j, status: "Open" } }`;
        const allowed = dest === "Job" ? incoming : [];
        const invalid = from.filter((s) => !allowed.includes(s));
        const graph = checkAnalysis(
          source,
          invalid.map((s) => ({
            line: 5,
            code: "ON1001",
            message: `Illegal transition Job: ${s} -> Open`,
          })),
        );
        if (!invalid.length) assert.deepEqual(graph.at(-1).from, from, source);
      }
    }
  }
});

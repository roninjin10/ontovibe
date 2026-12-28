import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { spawnSync } from "node:child_process";
import { analyze, lower } from "ontovibe/lower";
const read = (f) => fs.readFileSync(f, "utf8");
const cli = (...args) =>
  spawnSync(process.execPath, ["bin/ontovibe.mjs", ...args], {
    encoding: "utf8",
  });
for (const f of fs
  .readdirSync("test/fixtures")
  .filter((x) => x.startsWith("ON"))) {
  test(f, () => {
    const fileName = "test/fixtures/" + f,
      source = read(fileName);
    const r = lower({ fileName, source });
    assert.deepEqual(
      r.diagnostics.map((d) => d.code),
      [f.slice(0, 6)],
    );
    assert.ok(r.diagnostics[0].line > 0);
  });
}
test("exact line, not a graph diagnostic: shipOrder(draftOrder)", () => {
  const file = "test/fixtures/draft.onto";
  const line =
    read(file)
      .split("\n")
      .findIndex((s) => s.startsWith("shipOrder(")) + 1;
  const r = cli("check", file);
  assert.equal(r.status, 1);
  assert.ok(r.stderr.includes(file + "(" + line + ","));
  assert.match(r.stderr, /TS2345/);
  assert.ok(r.stderr.includes("Expected Order<Paid>, got Order<Draft>"));
  assert.match(r.stderr, /Draft/);
  assert.match(r.stderr, /Paid/);
  assert.ok(!fs.existsSync(file + ".vibe"));
});
test("VIP-84 line and column identity for every copied span", () => {
  for (const f of fs
    .readdirSync("examples")
    .filter((f) => f.endsWith(".onto"))) {
    const source = read("examples/" + f),
      r = lower({ source, fileName: f });
    const a = source.split("\n"),
      b = r.code.split("\n");
    assert.equal(a.length, b.length);
    const slice = (lines, x) =>
      lines[x.line - 1].slice(x.column - 1, x.column - 1 + x.length);
    assert.ok(r.segments.length > 20);
    for (const s of r.segments)
      assert.equal(slice(a, s.source), slice(b, s.lowered));
  }
});
test("contextual words inside expressions, blocks, templates and comments survive", () => {
  const source = [
    'const action = { event: 2, link: "shape" }',
    "/*",
    "object Hidden { }",
    "*/",
    "const regex = /[{}]/",
    "const text = `hi ${action.event}",
    "object Hidden { }",
    "`",
    "function f(){",
    "  const derive = action.event",
    "  return derive",
    "}",
  ].join("\n");
  assert.equal(lower({ source, fileName: "x.onto" }).code, source);
});
test("inline schemas and multiline action errors compile at their original source lines", () => {
  const fileName = "test/fixtures/inline.onto",
    source = read(fileName);
  const r = lower({ fileName, source });
  assert.deepEqual(r.diagnostics, []);
  const guard = (code) =>
    code.split("\n").findIndex((line) => line.includes("if (!tag"));
  assert.ok(guard(source) > 0);
  assert.equal(guard(r.code), guard(source));
  const result = cli("check", fileName);
  assert.equal(result.status, 0, result.stderr);
});
const boxes = [
  "object Box { id: BoxId; status: Phase }",
  "lifecycle Phase { initial A; states [A, B]; transitions { A -> B } }",
  "event Went { id: BoxId }",
  "",
].join("\n");
test("action state validation ignores comments and checks parameter types", () => {
  const check = (param) =>
    lower({
      fileName: "x.onto",
      source:
        boxes +
        `action go(box: Box<A>, ${param}) -> Box<B> emits Went { return { id: box.id, status: "B" } }`,
    });
  const comment = "/* previous: Box<Ghost> */ tag: string";
  const valid = check(comment);
  assert.deepEqual(valid.diagnostics, []);
  assert.ok(valid.code.includes(comment));
  for (const param of ["previous: Box<Ghost>", "previous: Box<A | Ghost>"]) {
    const invalid = check(param);
    assert.deepEqual(
      invalid.diagnostics.map((d) => d.code),
      ["ON1007"],
    );
    assert.match(invalid.diagnostics[0].message, /Box<Ghost>/);
    assert.equal(invalid.code, "");
  }
});
test("regular expressions after logical and equality operators stay inside the body", () => {
  for (const op of ["&&", "||", "??", "==", "===", "!=", "!=="])
    for (const regex of ["/[{]/", '/"/', "/=[{]/"]) {
      const guard =
        "if (tag " + op + " " + regex + ".test(tag)) return reject('Bad')";
      const r = lower({
        fileName: "x.onto",
        source:
          boxes +
          'action go(box: Box<A>, tag: string) -> Box<B> ! "Bad" emits Went {\n  ' +
          guard +
          '\n  return { ...box, status: "B" }\n}',
      });
      assert.deepEqual(r.diagnostics, [], op + " " + regex);
      assert.ok(r.code.includes(guard));
    }
});
test("inline object types in results and errors are not the body", () => {
  const summary = analyze({
    fileName: "x.onto",
    source:
      "derive summary(o: Order) -> { cents: number } { return { cents: 1 } }",
  });
  assert.deepEqual(summary.diagnostics, []);
  assert.equal(summary.graph[0].result, "{ cents: number }");
  assert.equal(
    summary.code,
    "export function summary(o: Order): { cents: number } { return { cents: 1 } }",
  );
  for (const type of [
    "Array<{ cents: number }>",
    "Map<string, { cents: number }>",
    "null | { cents: number }",
    "{ cents: number } & { units: number }",
    "() => { cents: number }",
  ]) {
    const r = analyze({
      fileName: "x.onto",
      source: "derive rows(o: Order) -> " + type + " { return rows(o) }",
    });
    assert.deepEqual(
      r.diagnostics.map((d) => d.code),
      ["ON1005"],
      type,
    );
    assert.equal(r.graph[0].result, type);
  }
  const action = analyze({
    fileName: "x.onto",
    source:
      boxes +
      'action go(box: Box<A>) -> Box<B> ! { code: string } emits Went { return { ...box, status: "B" } }',
  });
  assert.deepEqual(action.diagnostics, []);
  assert.equal(action.graph.at(-1).error, "{ code: string }");
  assert.match(action.code, /Went, \{ code: string \}>\(/);
});
test("a derive cannot call itself from a default parameter", () => {
  const result = analyze({
    source: "derive total(x: number = total()) -> number { return x }",
  });
  assert.deepEqual(result.graph[0].calls, ["total"]);
  assert.deepEqual(
    result.diagnostics.map((d) => d.code),
    ["ON1005"],
  );
});
test("parenthesized derive calls participate in cycle detection", () => {
  for (const callee of ["(total)", "((total))"]) {
    const r = analyze({
      source: `derive total(x: number) -> number { return ${callee}(x) }`,
    });
    assert.deepEqual(r.graph[0].calls, ["total"]);
    assert.deepEqual(
      r.diagnostics.map((d) => d.code),
      ["ON1005"],
    );
    assert.equal(r.code, "");
  }
});
test("derive calls respect local and parameter shadowing", () => {
  for (const source of [
    "derive total(x: number) -> number { const total = (n: number) => n + 1; return total(x) }",
    "derive total(total: () => number) -> number { return total() }",
    "derive total(total: () => number) -> number { return (total)() }",
    "derive total(x: number) -> number { const total = (n: number) => n; return ((total))(x) }",
    "derive total(x: number) -> number { return [() => x].map((total) => total())[0] }",
    "derive total(x: number) -> number { return total(x); function total(n: number) { return n } }",
  ]) {
    const r = analyze({ source });
    assert.deepEqual(r.diagnostics, [], source);
    assert.deepEqual(r.graph[0].calls, [], source);
  }
});
test("a block-local function only hides a derive inside its block", () => {
  const r = analyze({
    source: `derive first(x: number) -> number {
  if (x > 0) {
    const second = () => x
    return second()
  }
  return second(x)
}
derive second(x: number) -> number { return first(x) }`,
  });
  assert.deepEqual(r.graph[0].calls, ["second"]);
  assert.deepEqual(
    r.diagnostics.map((d) => d.code),
    ["ON1005"],
  );
});
test("a field named state is not a variant", () => {
  const source = "object Site { id: SiteId; state: { code: string } }";
  const r = analyze({ fileName: "x.onto", source });
  assert.deepEqual(r.diagnostics, []);
  assert.deepEqual(r.graph[0].variants, []);
  assert.deepEqual(r.graph[0].fields, [
    { name: "id", type: "SiteId" },
    { name: "state", type: "{ code: string }" },
  ]);
  assert.equal(
    r.code,
    "export schema SiteId = brand string; export schema Site { id: SiteId; state: { code: string } }",
  );
});
test("incomplete graph queries report the missing arguments", () => {
  const file = "examples/ecommerce.onto";
  for (const [args, usage] of [
    [["can", file, "Order", "Draft"], "can FILE.onto Entity From To"],
    [["explain", file], "explain FILE.onto Entity"],
  ]) {
    const result = cli(...args);
    assert.equal(result.status, 1);
    assert.equal(result.stdout, "");
    assert.equal(result.stderr.trim(), "ontovibe " + usage);
  }
});

test("a direct transition names the action and rejects unknown objects", () => {
  const file = "examples/ecommerce.onto";
  const direct = cli("can", file, "Order", "Paid", "Shipped");
  assert.equal(direct.status, 0, direct.stderr);
  assert.equal(
    direct.stdout.trim(),
    "Direct • Paid -> Shipped\nPaid -> Shipped via shipOrder",
  );
  const missing = cli("explain", file, "Receipt");
  assert.equal(missing.status, 1);
  assert.match(missing.stderr, /Unknown object Receipt/);
});

test("lower and prompt print the source projection and the bundled guide", () => {
  const fileName = "test/fixtures/inline.onto";
  const source = read(fileName);
  assert.equal(cli("lower", fileName).stdout, lower({ fileName, source }).code);
  assert.equal(cli("prompt").stdout.trimEnd(), read("SKILL.md").trimEnd());
});

test("graph, explain, and multistep reachability agree", () => {
  const f = "examples/ecommerce.onto";
  const r = JSON.parse(cli("graph", f).stdout);
  assert.match(r.mermaid, /purchases oneToMany/);
  assert.match(r.mermaid, /Paid.*Shipped/);
  assert.match(cli("explain", f, "Order").stdout, /OrderPaid/);
  assert.match(
    cli("can", f, "Order", "Draft", "Shipped").stdout,
    /via shipOrder/,
  );
  assert.equal(cli("can", f, "Order", "Shipped", "Draft").status, 1);
});
test("ambiguous links and malformed cardinalities fail before code generation", () => {
  const objects = "object A { id: AId }\nobject B { id: BId }\n";
  const link = 'link owns: A -> B (cardinality oneToMany; inverse "owner")';
  const errors = (source) =>
    lower({ fileName: "bad.onto", source: objects + source }).diagnostics.map(
      (d) => d.code,
    );
  assert.deepEqual(errors(link + "\n" + link.replace("owns", "keeps")), [
    "ON1006",
  ]);
  assert.deepEqual(errors(link.replace("oneToMany", "some")), ["ON1008"]);
});
test("status in comments does not change the generated schema", () => {
  const source =
    "object Box { id: BoxId; /* status: Wrong */ status: Phase }\nlifecycle Phase {initial A;states [A]; transitions {}}";
  const r = lower({ source, fileName: "x.onto" });
  assert.match(r.code, /Wrong \*\/ status: string/);
});
test("check never overwrites an existing sidecar", () => {
  const file = "test/fixtures/draft.onto",
    sidecar = file + ".vibe";
  fs.writeFileSync(sidecar, "user content", { flag: "wx" });
  try {
    assert.equal(cli("check", file).status, 1);
    assert.equal(read(sidecar), "user content");
  } finally {
    fs.unlinkSync(sidecar);
  }
});

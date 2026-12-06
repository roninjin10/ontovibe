import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { spawnSync } from "node:child_process";
import { lower } from "ontovibe/lower";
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
  console.log(r.stderr);
  assert.equal(r.status, 1);
  assert.ok(r.stderr.includes(file + "(" + line + ","));
  assert.match(r.stderr, /TS2345/);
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

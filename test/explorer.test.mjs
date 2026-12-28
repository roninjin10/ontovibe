import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { Script } from "node:vm";
import { explorer } from "../src/explorer.mjs";
import { analyze } from "../src/lower.mjs";

function embeddedInput(html) {
  assert.doesNotMatch(html, /<script\b[^>]*\bsrc\s*=|<link\b[^>]*\bhref\s*=/i);
  const script = html.match(/<script\b[^>]*>([\s\S]*?)<\/script>/i)?.[1];
  assert.ok(script, "expected an inline explorer script");
  new Script(script); // Check syntax without running the browser UI.
  const input = script.match(/\(\s*\.\.\.\s*(\[[\s\S]*\])\s*\)\s*;?\s*$/)?.[1];
  assert.ok(input, "expected embedded filename and graph");
  assert.ok(!input.includes("<"), "less-than signs must be escaped in HTML");
  return JSON.parse(input);
}

for (const name of ["clinical", "ecommerce", "logistics"]) {
  test("offline build embeds the complete graph for " + name, () => {
    const file = "examples/" + name + ".onto";
    const source = fs.readFileSync(file, "utf8");
    const { graph, diagnostics } = analyze({ source });
    assert.deepEqual(diagnostics, []);
    const html = fs.readFileSync("dist/" + file + ".html", "utf8");
    assert.deepEqual(embeddedInput(html), [
      file,
      JSON.parse(JSON.stringify(graph)),
    ]);
  });
}

test("explorer preserves special characters in filenames and field types", () => {
  const file = 'examples/Été & "orders" <draft>.onto';
  const graph = [
    {
      kind: "object",
      name: "Order",
      fields: [{ name: "items", type: "Array<Item>" }],
    },
  ];
  assert.deepEqual(embeddedInput(explorer(file, graph)), [file, graph]);
});

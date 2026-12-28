import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import test from "node:test";
import { lower } from "../src/lower.mjs";

test("the documented .onto examples lower to VibeLang without diagnostics", () => {
  const examples = readdirSync("examples").filter(name => name.endsWith(".onto"));
  const guide = readFileSync("README.md", "utf8");
  for (const file of ["clinical.onto", "ecommerce.onto", "logistics.onto"]) {
    assert.ok(guide.includes(file), "missing README example " + file);
    assert.ok(examples.includes(file), "missing example file " + file);
  }
  for (const name of examples) {
    const fileName = "examples/" + name;
    const source = readFileSync(fileName, "utf8");
    const result = lower({ fileName, source });
    assert.deepEqual(result.diagnostics, [], fileName);
    assert.ok(result.code.trim(), fileName);
    assert.notEqual(result.code, source, fileName);
  }
});

test("Docs: A job cannot move from Done to New without a declared transition. The compiler reports `ON1001`.", () => {
  const fileName = "test/fixtures/ON1001.onto";
  const source = readFileSync(fileName, "utf8");
  const { diagnostics } = lower({ fileName, source });
  assert.ok(diagnostics.some(d => d.code === "ON1001" && d.line === 4),
    JSON.stringify(diagnostics));
});

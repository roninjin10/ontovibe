import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { lower } from "ontovibe/lower";

const fileName = "shared.onto";
const lines = [
  'export const label = "東京 💬";',
  "export const n = label.length;",
];

test("shared lowering declarations match the pinned AgentVibe source", () => {
  const source = readFileSync(
    new URL("../src/lowering.d.mts", import.meta.url),
  );
  assert.equal(
    createHash("sha256").update(source).digest("hex"),
    "f355e10e579334cb81a810b11d52ce3bc04f50f8bf362698e023dfa45f8c4390",
  );
});

test("multiline text keeps its UTF-16 source and output spans", () => {
  const source = lines.join("\n");
  const output = lower({ fileName, source });
  assert.equal(output.code, source);
  assert.deepEqual(output.diagnostics, []);
  assert.deepEqual(
    output.segments,
    lines.map((line, index) => {
      const span = { line: index + 1, column: 1, length: line.length };
      return { source: span, lowered: span };
    }),
  );
});

test("malformed declarations report the source line without partial output", () => {
  for (const declaration of [
    "link Broken",
    "derive total -> number { return 0 }",
    "derive total() -> number",
    "action go(box: Box) -> Box<B> emits Went {}",
    "action go(box: Box<A | >) -> Box<B> emits Went {}",
    "action go(box: Box<A>) -> Box<B> {}",
    "object Item { id: ItemId",
    "object Box { id: BoxId; state Paid { chargeId: string } }",
    "lifecycle Phase { initial B; states [A]; transitions {} }",
    "lifecycle Phase { initial A; states [A]; transitions { A -> } }",
  ]) {
    const source = lines[0] + "\n" + declaration;
    const output = lower({ fileName, source });
    assert.deepEqual(
      output.diagnostics.map(({ code, line }) => [code, line]),
      [["ON1008", 2]],
      declaration,
    );
    assert.ok(output.diagnostics[0].message);
    assert.equal(output.code, "");
    assert.deepEqual(output.segments, []);
  }
});

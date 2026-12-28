import assert from "node:assert/strict";
import { hash } from "node:crypto";
import { readFileSync } from "node:fs";

const files = [
  "examples/clinical.onto",
  "examples/ecommerce.onto",
  "examples/logistics.onto",
];
const inputs = files.map((fileName) => ({
  fileName,
  source: readFileSync(fileName, "utf8").replaceAll("\r\n", "\n"),
}));

const cpu = process.cpuUsage();
const start = performance.now();
const { lower } = await import("ontovibe/lower");
const run = () => inputs.map((input) => lower(input));
const first = run();
const firstMs = performance.now() - start;
const { user, system } = process.cpuUsage(cpu);

for (const [i, { code, diagnostics }] of first.entries()) {
  assert.deepEqual(diagnostics, [], files[i]);
  assert.ok(code.trim() && code !== inputs[i].source, files[i]);
}
const digest = (results) => hash("sha256", JSON.stringify(results));
const outputSha256 = digest(first);
// Verify the generated code and source mappings against the reference output.
assert.equal(
  outputSha256,
  "72996e07e870421286e5204c0188c2317bfa887dcd8994d074a1762111c91e24",
);

const warmups = 15;
for (let i = 0; i < warmups; i++) assert.equal(digest(run()), outputSha256);
const samplesMs = Array.from({ length: 31 }, () => {
  const before = performance.now();
  const results = run();
  const elapsed = performance.now() - before;
  assert.equal(digest(results), outputSha256);
  return elapsed;
});
const sorted = samplesMs.toSorted((a, b) => a - b);
console.log(
  JSON.stringify({
    benchmark: "ontovibe/lower",
    node: process.version,
    platform: process.platform,
    arch: process.arch,
    files,
    inputSha256: digest(inputs),
    outputSha256,
    firstMs,
    firstCpuMs: (user + system) / 1000,
    warmups,
    medianMs: sorted[Math.floor(sorted.length / 2)],
    p95Ms: sorted[Math.ceil(sorted.length * 0.95) - 1],
    samplesMs,
  }),
);

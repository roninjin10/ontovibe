import type { Lower } from "../src/lowering.mjs";
import {
  lower,
  analyze,
  route,
  type Declaration,
  type LowerInput,
  type LowerDiagnostic,
  type LowerOutput,
  type Span,
} from "ontovibe/lower";

const check: Lower = lower;
const input: LowerInput = { fileName: "a.onto", source: "const n = 1" };
const output: LowerOutput = lower(input);
const diagnostics: readonly LowerDiagnostic[] = output.diagnostics;
// @ts-expect-error the host must supply a file name
check({ source: "" });
const spans: readonly Span[] = output.segments.map((s) => s.source);
const graph: Declaration[] = analyze(input).graph;
const path: string[] | null = route({ states: [], edges: [] }, "A", "B");

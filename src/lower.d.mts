import type { LowerInput, LowerOutput } from "./lowering.mjs";
export type {
  LowerInput,
  LowerDiagnostic,
  Span,
  Segment,
  LowerOutput,
} from "./lowering.mjs";
export function lower(input: LowerInput): LowerOutput;
export interface Declaration {
  kind:
    | "object"
    | "shape"
    | "link"
    | "lifecycle"
    | "action"
    | "derive"
    | "event";
  name: string;
  line: number;
  column: number;
  [key: string]: unknown;
}
export function analyze(
  input: LowerInput,
): LowerOutput & { graph: Declaration[] };
export function route(
  machine: { states: string[]; edges: [string, string][] },
  from: string,
  to: string,
): string[] | null;

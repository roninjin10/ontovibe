export interface LowerInput {
  readonly fileName: string;
  readonly source: string;
}
export interface LowerDiagnostic {
  readonly line: number;
  readonly column?: number;
  readonly endLine?: number;
  readonly endColumn?: number;
  readonly message: string;
  readonly code?: string;
}
export interface Span {
  readonly line: number;
  readonly column: number;
  readonly length: number;
}
export interface Segment {
  readonly lowered: Span;
  readonly source: Span;
}
export interface LowerOutput {
  readonly code: string;
  readonly diagnostics: ReadonlyArray<LowerDiagnostic>;
  readonly segments: ReadonlyArray<Segment>;
}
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

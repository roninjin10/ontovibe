import { ts } from "./typescript.cjs";
const K = ts.SyntaxKind;
const words = (s) => s.match(/[A-Za-z_$][\w$]*/g) ?? [];
const forms = /^(object|shape|link|lifecycle|action|derive|event)$/;

// A slash after } can start a statement or divide an object. After >
// it can follow a comparison or a type assertion. Ask the TypeScript
// parser once per source, and only if we encounter an ambiguous slash.
function regexOffsets(source) {
  const file = ts.createSourceFile("input.ts", source, ts.ScriptTarget.Latest);
  const offsets = new Set();
  const pending = [file];
  while (pending.length) {
    const node = pending.pop();
    if (ts.isRegularExpressionLiteral(node)) offsets.add(node.getStart(file));
    else ts.forEachChild(node, (child) => {
      pending.push(child);
    });
  }
  return offsets;
}

// Scan only declaration boundaries. Strings, template spans, comments and
// regular expressions must never introduce a form or close its body.
function tokens(source) {
  let regexes;
  const scan = ts.createScanner(
    ts.ScriptTarget.Latest,
    true,
    ts.LanguageVariant.Standard,
    source,
  );
  const out = [],
    stack = [],
    templates = [];
  // operand: the last token ends an expression, so a slash after it divides.
  // control: the last token is a keyword whose parens form a statement header.
  let previous = K.Unknown,
    operand = false,
    control = K.Unknown;
  for (let k = scan.scan(); k !== K.EndOfFileToken; k = scan.scan()) {
    if (k === K.SlashToken || k === K.SlashEqualsToken) {
      const ambiguous = previous === K.CloseBraceToken || previous === K.GreaterThanToken;
      const startsRegex = ambiguous
        ? (regexes ??= regexOffsets(source)).has(scan.getTokenPos())
        : !operand;
      if (startsRegex) k = scan.reScanSlashToken();
    }
    if (k === K.CloseBraceToken && templates.at(-1) === stack.length) {
      k = scan.reScanTemplateToken(false);
      if (k === K.TemplateTail) templates.pop();
    }
    if (k === K.TemplateHead) templates.push(stack.length);
    const t = {
      text: scan.getTokenText(),
      start: scan.getTokenPos(),
      end: scan.getTextPos(),
      depth: stack.length + templates.length,
    };
    let header = false;
    if ([K.OpenBraceToken, K.OpenParenToken, K.OpenBracketToken].includes(k)) {
      if (control && k === K.OpenParenToken) t.header = control;
      stack.push(t);
    }
    if (
      [K.CloseBraceToken, K.CloseParenToken, K.CloseBracketToken].includes(k)
    ) {
      const open = stack.pop();
      if (open) {
        open.close = t;
        header = open.header;
      }
    }
    // Keywords after a dot are plain names: `o.in / 2`, `o?.if(1) / 2`.
    const property = previous === K.DotToken || previous === K.QuestionDotToken;
    // Only the separator of a for-of loop starts its iterable expression.
    if (
      k === K.OfKeyword &&
      stack.at(-1)?.header === K.ForKeyword &&
      operand &&
      !property &&
      ![K.ConstKeyword, K.LetKeyword, K.VarKeyword].includes(previous)
    )
      operand = false;
    else if (k === K.ExclamationToken)
      // Postfix `a!` stays on its operand's line; after a block, `!` is prefix.
      operand =
        operand &&
        previous !== K.CloseBraceToken &&
        !scan.hasPrecedingLineBreak();
    else if (k >= K.FirstPunctuation && k <= K.LastPunctuation)
      // `if (x) /re/` starts a statement, but `f(x) / 2` divides.
      operand = !header && /^(?:[)\]}]|\+\+|--)$/.test(t.text);
    else
      operand =
        k !== K.TemplateHead &&
        k !== K.TemplateMiddle &&
        (property ||
          !/^(?:return|case|else|default|do|typeof|void|delete|in|instanceof|throw|await|yield)$/.test(
            t.text,
          ));
    // `for await (` is still a loop header.
    if (control !== K.ForKeyword || k !== K.AwaitKeyword)
      control =
        !property && /^(?:if|while|for|with)$/.test(t.text) ? k : K.Unknown;
    previous = k;
    out.push(t);
  }
  return out;
}
// A brace in type position belongs to a return or error type, not to the body.
function opensType(tt, n) {
  const before = tt[n - 1].text;
  return (
    /^(?:=>|extends|keyof|[!<,|&?:])$/.test(before) ||
    (before === ">" && tt[n - 2].text === "-")
  );
}
function fields(body) {
  const file = ts.createSourceFile(
    "fields.ts",
    "interface X {" + body + "}",
    ts.ScriptTarget.Latest,
    true,
  );
  return file.statements[0].members
    .filter((m) => m.name && m.type)
    .map((m) => ({ name: m.name.getText(file), type: m.type.getText(file) }));
}
function parameterStates(params) {
  const file = ts.createSourceFile(
    "params.ts",
    `function action(${params}) {}`,
    ts.ScriptTarget.Latest,
    true,
  );
  const refs = [];
  function visit(node) {
    if (ts.isTypeReferenceNode(node) && node.typeArguments?.length === 1) {
      const [arg] = node.typeArguments;
      const states = ts.isUnionTypeNode(arg) ? arg.types : [arg];
      for (const state of states) {
        const name = state.getText(file);
        if (/^\w+$/.test(name)) refs.push([node.typeName.getText(file), name]);
      }
    }
    ts.forEachChild(node, visit);
  }
  for (const p of file.statements[0].parameters) if (p.type) visit(p.type);
  return refs;
}
export function route(machine, from, to) {
  if (!machine?.states.includes(from) || !machine.states.includes(to))
    return null;
  const queue = [[from]],
    seen = new Set([from]);
  for (const path of queue) {
    const last = path.at(-1);
    if (last === to) return path;
    for (const [a, b] of machine.edges)
      if (a === last && !seen.has(b)) {
        seen.add(b);
        queue.push([...path, b]);
      }
  }
  return null;
}
// Bind the projections together so TypeScript resolves each bare call in
// its own lexical scope, including parameters and nested function bodies.
function collectCalls(derives) {
  if (!derives.length) return;
  const file = ts.createSourceFile(
    "derives.ts",
    derives
      .map((d) => `export function ${d.name}(${d.params}) {${d.body}}`)
      .join("\n"),
    ts.ScriptTarget.Latest,
    true,
  );
  const options = { noLib: true, noResolve: true, types: [] };
  const host = ts.createCompilerHost(options);
  host.getSourceFile = (name) => (name === file.fileName ? file : undefined);
  const checker = ts
    .createProgram([file.fileName], options, host)
    .getTypeChecker();
  const byName = new Map(derives.map((d) => [d.name, d]));
  for (const fn of file.statements) {
    if (!ts.isFunctionDeclaration(fn) || !fn.name || !fn.body) continue;
    const d = byName.get(fn.name.text);
    if (!d) continue;
    d.calls = [];
    function walk(node) {
      if (ts.isCallExpression(node)) {
        let callee = node.expression;
        while (ts.isParenthesizedExpression(callee)) callee = callee.expression;
        if (ts.isIdentifier(callee)) {
          const name = callee.text;
          const target = checker.getSymbolAtLocation(callee)?.valueDeclaration;
          if (!byName.has(name) || target?.parent === file) d.calls.push(name);
        }
      }
      ts.forEachChild(node, walk);
    }
    for (const parameter of fn.parameters) walk(parameter);
    walk(fn.body);
  }
}
export function analyze({ source }) {
  const index = ts.computeLineStarts(source);
  const loc = (pos) => {
    const { line, character } = ts.computeLineAndCharacterOfPosition(
      index,
      pos,
    );
    return { line: line + 1, column: character + 1 };
  };
  const diagnostics = [],
    decls = [],
    edits = [],
    names = new Map();
  const err = (d, n, message) =>
    diagnostics.push({ line: d.line, code: "ON" + n, message });
  const edit = (a, b, text) =>
    edits.push({
      a,
      b,
      // A multiline error type copied into a generated transition already
      // accounts for some of the original signature's line breaks.
      text:
        text +
        "\n".repeat(
          Math.max(
            0,
            source.slice(a, b).split("\n").length - text.split("\n").length,
          ),
        ),
    });
  const tt = tokens(source);
  for (let i = 0; i < tt.length; i++) {
    const t = tt[i],
      kind = t.text;
    if (
      t.depth ||
      !forms.test(kind) ||
      !/^[ \t]*$/.test(
        source.slice(source.lastIndexOf("\n", t.start - 1) + 1, t.start),
      )
    )
      continue;
    const name = tt[i + 1]?.text;
    if (
      !/^[A-Za-z_$][\w$]*$/.test(name ?? "") ||
      source.slice(t.end, tt[i + 1].start).includes("\n")
    )
      continue;
    const d = { kind, name, ...loc(t.start), start: t.start };
    if (names.has(name)) err(d, 1006, "Duplicate declaration " + name);
    names.set(name, d);
    decls.push(d);
    const invalid = () => err(d, 1008, "Malformed " + kind + " " + name);
    if (kind === "link") {
      const line = source.slice(t.start).split(/\r?\n/)[0];
      const m = line.match(
        /^link\s+\w+\s*:\s*(\w+)\s*->\s*(\w+)\s*\(\s*cardinality\s+(oneToOne|oneToMany|manyToMany)\s*;\s*inverse\s+"(\w+)"\s*\)\s*;?\s*(?:\/\/.*)?$/,
      );
      if (!m) {
        invalid();
        continue;
      }
      const [, src, target, cardinality, inverse] = m;
      Object.assign(d, { source: src, target, cardinality, inverse });
      edit(
        t.start,
        t.start + line.length,
        "export const " +
          name +
          " = __onto.relation<" +
          src +
          ", " +
          target +
          ">(" +
          JSON.stringify({ name, source: src, target, cardinality, inverse }) +
          ")",
      );
      continue;
    }
    let open = tt[i + 2];
    if (kind === "derive" || kind === "action") {
      if (open?.text !== "(" || !open.close) {
        invalid();
        continue;
      }
      d.params = source.slice(open.end, open.close.start);
      d.arg = words(d.params)[0];
      d.entity = words(d.params)[1];
      const close = open.close;
      open = tt.find(
        (x, n) =>
          x.start > close.start &&
          x.depth === 0 &&
          x.text === "{" &&
          !opensType(tt, n),
      );
      if (!open) {
        invalid();
        continue;
      }
      const tail = source.slice(close.end, open.start).trim();
      if (kind === "derive") {
        const m = tail.match(/^->\s*(.+)$/s);
        if (!m) {
          invalid();
          continue;
        }
        d.result = m[1];
        edit(t.start, tt[i + 2].start, "export function " + name);
        edit(close.end, close.end + tailOffset(source, close.end), ": ");
      } else {
        const input = d.params.match(
          /^\s*(\w+)\s*:\s*(\w+)\s*<\s*([\w\s|]+)>\s*(?:,|$)/,
        );
        const out = tail.match(
          /^->\s*(\w+)\s*<\s*(\w+)\s*>\s*(?:!\s*(.+?)\s*)?emits\s+(\w+)$/s,
        );
        if (!input || !out || !/^\s*\w+(?:\s*\|\s*\w+)*\s*$/.test(input[3])) {
          invalid();
          continue;
        }
        Object.assign(d, {
          from: words(input[3]),
          dest: out[1],
          to: out[2],
          error: out[3] ?? "never",
          event: out[4],
          close: close.end,
        });
        edit(t.start, tt[i + 2].start, "export function " + name);
      }
    }
    if (open?.text !== "{" || !open.close) {
      invalid();
      continue;
    }
    const end = open.close;
    Object.assign(d, {
      open: open.start,
      end: end.end,
      body: source.slice(open.end, end.start),
    });
    if (kind === "shape" || kind === "event") {
      d.fields = fields(d.body);
      edit(t.start, t.end, "export schema");
    }
    if (kind === "object") {
      d.variants = [];
      for (let j = i + 3; tt[j]?.start < end.start; j++) {
        const x = tt[j],
          block = tt[j + 2];
        if (
          x.depth === 1 &&
          x.text === "state" &&
          /^[A-Za-z_$][\w$]*$/.test(tt[j + 1].text) &&
          block?.text === "{" &&
          block.close
        ) {
          d.variants.push({
            name: tt[j + 1].text,
            start: x.start,
            body: source.slice(block.end, block.close.start),
          });
          edit(
            x.start,
            tt[j + 1].start,
            d.variants.length === 1
              ? "} export data " + name + "Variants { "
              : "; ",
          );
        }
      }
      const common = source.slice(open.end, d.variants[0]?.start ?? end.start);
      d.fields = fields(common);
      d.id = d.fields.find((f) => f.name === "id")?.type;
      d.lifecycle = d.fields.find((f) => f.name === "status")?.type;
      if (!d.id || !/^\w+Id$/.test(d.id))
        err(d, 1008, "Expected id: " + name + "Id");
    }
    if (kind === "lifecycle") {
      const body = d.body.replace(/\/\/[^\n]*|\/\*[\s\S]*?\*\//g, " ");
      d.initial = body.match(/\binitial\s+(\w+)/)?.[1];
      d.states = words(body.match(/\bstates\s*\[([^\]]*)\]/)?.[1] ?? "");
      d.edges = [];
      if (new Set(d.states).size !== d.states.length)
        err(d, 1006, "Duplicate state in " + name);
      const transitions = body.match(/\btransitions\s*\{([^}]*)\}/)?.[1];
      if (
        !/^\s*initial\s+\w+\s*;?\s*states\s*\[\s*\w+(?:\s*,\s*\w+)*\s*,?\s*\]\s*;?\s*transitions\s*\{[^}]*\}\s*;?\s*$/.test(
          body,
        ) ||
        !d.initial ||
        !d.states.includes(d.initial) ||
        transitions === undefined
      ) {
        invalid();
        continue;
      }
      for (const edge of transitions
        .split(/[;\n]/)
        .map((s) => s.trim())
        .filter(Boolean)) {
        const m = edge.match(/^(\w+)\s*->\s*(\w+(?:\s*\|\s*\w+)*)$/);
        if (!m) {
          invalid();
          continue;
        }
        for (const target of words(m[2])) {
          if (!d.states.includes(m[1]) || !d.states.includes(target))
            err(d, 1007, "Unknown state in " + edge);
          else d.edges.push([m[1], target]);
        }
      }
      for (const s of d.states)
        if (!route(d, d.initial, s))
          err(d, 1002, "Unreachable " + name + "." + s);
    }
  }
  const of = (k) => decls.filter((d) => d.kind === k);
  const machine = (n) => of("lifecycle").find((x) => x.name === n);
  const obj = (n) => of("object").find((x) => x.name === n);
  const aliases = new Set(),
    ids = new Set();
  for (const d of of("lifecycle").filter((x) => x.states)) {
    const defs = d.states
      .filter((s) => !aliases.has(s) && aliases.add(s))
      .map((s) => "export type " + s + ' = "' + s + '"; ')
      .join("");
    edit(
      d.start,
      d.end,
      defs +
        "export type " +
        d.name +
        " = " +
        (d.states.join(" | ") || "never"),
    );
  }
  for (const d of of("object").filter((x) => x.id)) {
    const { name, id, lifecycle, variants } = d;
    const brand = ids.has(id)
      ? ""
      : "export schema " + id + " = brand string; ";
    if (ids.has(id)) err(d, 1006, "Reused identity brand " + id);
    ids.add(id);
    const m = machine(lifecycle);
    if (lifecycle && !m) err(d, 1007, "Unknown lifecycle " + lifecycle);
    if (!lifecycle && variants.length)
      err(d, 1008, "State variants require a lifecycle on " + name);
    if (!m?.states) {
      edit(d.start, d.open, brand + "export schema " + name + " ");
      continue;
    }
    // Keep the status field in the common schema as a string. Narrow it
    // using the tagged data union at the public type boundary.
    const status = tt.findIndex(
      (x) =>
        x.start > d.open &&
        x.start < d.end &&
        x.depth === 1 &&
        x.text === "status",
    );
    if (status < 0) {
      err(d, 1008, "Invalid status");
      continue;
    }
    const pos = tt[status + 2].start;
    edit(pos, pos + lifecycle.length, "string");
    edit(d.start, d.open, brand + "export schema " + name + "Fields ");
    for (const v of variants)
      if (!m.states.includes(v.name)) err(d, 1007, "Unknown variant " + v.name);
    const rest = m.states.filter((s) => !variants.some((v) => v.name === s));
    const data = variants.length
      ? rest.length
        ? "; " + rest.join("; ")
        : ""
      : "} export data " + name + "Variants { " + rest.join("; ");
    edit(
      d.end - 1,
      d.end,
      data +
        " } export type " +
        name +
        "<S extends " +
        lifecycle +
        " = " +
        lifecycle +
        "> = S extends " +
        lifecycle +
        " ? " +
        name +
        "Fields & {readonly status:S} & Omit<Extract<" +
        name +
        "Variants, {_tag:S}>, '_tag'> : never",
    );
  }
  const inverseNames = new Set();
  for (const d of of("link").filter((d) => d.inverse)) {
    const key = d.target + "." + d.inverse;
    if (inverseNames.has(key)) err(d, 1006, "Duplicate inverse " + key);
    inverseNames.add(key);
  }
  for (const d of of("link"))
    for (const n of [d.source, d.target])
      if (n && !obj(n)) err(d, 1003, "Unknown link endpoint " + n);
  for (const d of of("action").filter((d) => d.from && d.end)) {
    const { entity, from, to, event, error } = d,
      m = machine(obj(entity)?.lifecycle);
    for (const [name, state] of parameterStates(d.params)) {
      const object = obj(name);
      if (object && !machine(object.lifecycle)?.states?.includes(state))
        err(d, 1007, "Unknown state " + name + "<" + state + ">");
    }
    if (!m?.states?.includes(to))
      err(d, 1007, "Unknown destination " + entity + "<" + to + ">");
    else
      for (const s of from)
        if (
          m.states.includes(s) &&
          (entity !== d.dest || !m.edges.some(([a, b]) => a === s && b === to))
        )
          err(d, 1001, "Illegal transition " + entity + ": " + s + " -> " + to);
    const ev = of("event").find((x) => x.name === event);
    if (!ev?.fields) {
      err(d, 1004, "Undeclared event " + event);
      continue;
    }
    const type = entity + "<" + to + ">";
    edit(
      d.close,
      d.open + 1,
      " { return __onto.transition<" +
        entity +
        "<" +
        from.join("|") +
        ">, " +
        type +
        ", " +
        event +
        ", " +
        error +
        ">(" +
        JSON.stringify(entity) +
        ", " +
        d.arg +
        ", " +
        JSON.stringify(from) +
        ", '" +
        to +
        "', '" +
        event +
        "', (reject): " +
        type +
        " => {",
    );
    edit(
      d.end - 1,
      d.end,
      "}, next => " +
        event +
        ".make({" +
        ev.fields.map((f) => f.name + ":next." + f.name).join(",") +
        "})) }",
    );
  }
  collectCalls(of("derive").filter((d) => d.end));
  const seen = new Set(),
    active = new Set();
  function visit(d) {
    if (active.has(d)) {
      err(
        d,
        1005,
        "Derive cycle: " + [...active, d].map((x) => x.name).join(" -> "),
      );
      return;
    }
    if (seen.has(d)) return;
    seen.add(d);
    active.add(d);
    for (const n of d.calls ?? []) {
      const dep = names.get(n);
      if (dep?.kind === "derive") visit(dep);
    }
    active.delete(d);
  }
  of("derive").forEach(visit);
  const graph = decls.map(
    ({ start, end, open, close, body, variants, ...d }) => ({
      ...d,
      ...(variants
        ? {
            variants: variants.map((v) => ({
              name: v.name,
              fields: fields(v.body),
            })),
          }
        : {}),
    }),
  );
  if (diagnostics.length) return { code: "", segments: [], diagnostics, graph };
  if (decls.some((d) => ["action", "link"].includes(d.kind)))
    edits.unshift({
      a: decls[0].start,
      b: decls[0].start,
      text: 'import * as __onto from "ontovibe"; ',
    });
  let code = "",
    cursor = 0,
    column = 1;
  const segments = [];
  function append(text) {
    code += text;
    column = text.includes("\n")
      ? text.length - text.lastIndexOf("\n")
      : column + text.length;
  }
  for (const { a, b, text } of [
    ...edits.sort((x, y) => x.a - y.a),
    { a: source.length, b: source.length, text: "" },
  ]) {
    const copy = source.slice(cursor, a);
    for (const part of copy.matchAll(/[^\n]+|\n/g)) {
      if (part[0] !== "\n") {
        const location = loc(cursor + part.index),
          length = part[0].length;
        segments.push({
          source: { ...location, length },
          lowered: { line: location.line, column, length },
        });
      }
      append(part[0]);
    }
    append(text);
    cursor = b;
  }
  return { code, segments, diagnostics, graph };
}
function tailOffset(source, start) {
  return source.slice(start).match(/^\s*->\s*/)[0].length;
}
export function lower(input) {
  const { code, segments, diagnostics } = analyze(input);
  return { code, segments, diagnostics };
}

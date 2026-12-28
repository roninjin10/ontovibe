#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { analyze, route } from "../src/lower.mjs";
import { explorer } from "../src/explorer.mjs";
const [cmd, ...args] = process.argv.slice(2);
const read = (f) => fs.readFileSync(f, "utf8");
const log = console.log;
function compile(modules) {
  const tmp = fs.mkdtempSync(".ontovibe-"),
    owned = [];
  try {
    for (const { file, code } of modules) {
      fs.writeFileSync(file + ".vibe", code, { flag: "wx" });
      owned.push(file + ".vibe");
    }
    const config = path.join(tmp, "tsconfig.json");
    fs.writeFileSync(
      config,
      JSON.stringify({
        compilerOptions: {
          module: "NodeNext",
          target: "ES2023",
          strict: true,
          skipLibCheck: true,
          declaration: true,
          noEmitOnError: true,
          rootDir: "..",
          outDir: "../dist",
        },
        vibe: { sidecarDir: "./sidecars" },
        files: owned.map((f) => "../" + f),
      }),
    );
    const pkg = fileURLToPath(import.meta.resolve("vibelang/package.json"));
    const bin = path.resolve(path.dirname(pkg), JSON.parse(read(pkg)).bin.vibe);
    const r = spawnSync(
      bin,
      [
        "-p",
        config,
        "--pretty",
        "false",
        ...(cmd === "check" ? ["--noEmit"] : []),
      ],
      { encoding: "utf8", maxBuffer: 16e6 },
    );
    if (r.error) throw r.error;
    const output = (r.stdout + r.stderr).replace(
      /^(.+?\.onto)\.vibe\((\d+),(\d+)\)/gm,
      (_, file, l, c) => {
        const m = modules.find(
          (m) => path.resolve(m.file) === path.resolve(file),
        );
        const s = m?.segments.find(
          ({ lowered: x }) =>
            x.line === +l && x.column <= +c && +c < x.column + x.length,
        );
        return (
          file +
          "(" +
          l +
          "," +
          (s ? +c + s.source.column - s.lowered.column : c) +
          ")"
        );
      },
    );
    if (output) console.error(output.trimEnd());
    // Preserve Vibe's full diagnostic, then summarize a proven mismatch at
    // the first argument of a direct action call.
    for (const match of output.matchAll(
      /^(.+?\.onto)\((\d+),(\d+)\): error TS2345: (.*)$/gm,
    )) {
      const [, file, line, column, message] = match;
      const m = modules.find(
        (m) => path.resolve(m.file) === path.resolve(file),
      );
      if (!m) continue;
      const prefix = read(m.file)
        .split("\n")
        [+line - 1]?.slice(0, +column - 1);
      const call = prefix?.match(/(\w+)\(\s*$/)?.[1];
      const action = m.graph.find(
        (d) => d.kind === "action" && d.name === call,
      );
      const got = message.match(/readonly status: "(\w+)"/)?.[1];
      if (
        action &&
        got &&
        !action.from.includes(got) &&
        message.includes('readonly status: "' + action.from[0] + '"')
      )
        console.error(
          file +
            "(" +
            line +
            "," +
            column +
            "): Expected " +
            action.entity +
            "<" +
            action.from.join(" | ") +
            ">, got " +
            action.entity +
            "<" +
            got +
            ">",
        );
    }
    if (r.status !== 0) throw Error("Vibe " + cmd + " failed");
    if (cmd === "build")
      for (const { file, graph } of modules) {
        const base = path.join("dist", file);
        fs.copyFileSync(
          path.join(tmp, "sidecars", file + ".d.vibe.ts"),
          base + ".d.vibe.ts",
        );
        fs.writeFileSync(base + ".html", explorer(file, graph));
        log(base + ".js");
      }
  } finally {
    for (const f of owned) fs.unlinkSync(f);
    fs.rmSync(tmp, { force: true, recursive: true });
  }
}
function main() {
  if (cmd === "prompt")
    return log(read(new URL("../SKILL.md", import.meta.url)));
  if (cmd === "can" && args.length < 4)
    throw Error("ontovibe can FILE.onto Entity From To");
  if (cmd === "explain" && args.length < 2)
    throw Error("ontovibe explain FILE.onto Entity");
  if (
    !["check", "build", "lower", "graph", "explain", "can"].includes(cmd) ||
    !args.length
  )
    throw Error(
      "ontovibe lower|check|build|graph|explain|can FILE.onto [Entity [From To]] | prompt",
    );
  const modules = (
    ["check", "build"].includes(cmd) ? args : args.slice(0, 1)
  ).map((f) => {
    const file = path.relative(".", f);
    if (!file.endsWith(".onto") || file.startsWith(".." + path.sep))
      throw Error("Expected .onto under working directory");
    return { file, ...analyze({ fileName: file, source: read(file) }) };
  });
  const errors = modules.flatMap((m) =>
    m.diagnostics.map(
      (d) => m.file + "(" + d.line + "): " + d.code + " " + d.message,
    ),
  );
  if (errors.length) throw Error(errors.join("\n"));
  if (["check", "build"].includes(cmd)) return compile(modules);
  const [{ code, graph }] = modules;
  if (cmd === "lower") return process.stdout.write(code);
  const of = (k) => graph.filter((x) => x.kind === k);
  const actions = (entity, a, b) =>
    of("action")
      .filter((x) => x.entity === entity && x.from.includes(a) && x.to === b)
      .map((x) => x.name);
  if (cmd === "graph") {
    const mermaid = [
      "flowchart LR",
      ...of("object").map((x) => "  obj_" + x.name + "[" + x.name + "]"),
      ...of("link").map(
        (x) =>
          "  obj_" +
          x.source +
          " -->|" +
          x.name +
          " " +
          x.cardinality +
          "| obj_" +
          x.target,
      ),
    ];
    for (const m of of("lifecycle")) {
      mermaid.push(
        "  subgraph " + m.name,
        "    start_" +
          m.name +
          "(( )) --> " +
          m.name +
          "_" +
          m.initial +
          "[" +
          m.initial +
          "]",
        ...m.edges.map(
          ([a, b]) =>
            "    " +
            m.name +
            "_" +
            a +
            "[" +
            a +
            "] --> " +
            m.name +
            "_" +
            b +
            "[" +
            b +
            "]",
        ),
        "  end",
      );
    }
    return log(
      JSON.stringify(
        { declarations: graph, mermaid: mermaid.join("\n") },
        null,
        2,
      ),
    );
  }
  const [, entity, from, to] = args,
    o = of("object").find((x) => x.name === entity);
  if (!o) throw Error("Unknown object " + entity);
  const m = of("lifecycle").find((x) => x.name === o.lifecycle);
  if (cmd === "can") {
    const path = route(m, from, to);
    if (!path) throw Error("Unreachable: " + from + " -> " + to);
    log(
      (m.edges.some(([a, b]) => a === from && b === to)
        ? "Direct"
        : "Reachable") +
        " • " +
        path.join(" -> "),
    );
    path
      .slice(1)
      .forEach((b, i) =>
        log(
          path[i] +
            " -> " +
            b +
            " via " +
            (actions(entity, path[i], b).join(" or ") || "(no action)"),
        ),
      );
    return;
  }
  const fields = (x) => x.fields.map((f) => f.name + ": " + f.type).join(", ");
  log(entity + " • " + fields(o));
  for (const v of o.variants) log(v.name + " • " + fields(v));
  for (const l of of("link").filter((x) =>
    [x.source, x.target].includes(entity),
  ))
    log(
      l.source +
        " -> " +
        l.target +
        " • " +
        l.name +
        " / " +
        l.inverse +
        " (" +
        l.cardinality +
        ")",
    );
  if (m) {
    log("Initial " + m.initial);
    for (const [a, b] of m.edges)
      log(a + " -> " + b + " • " + actions(entity, a, b).join(", "));
  }
  for (const x of of("action").filter((x) => x.entity === entity))
    log(
      x.name +
        "(" +
        x.params +
        ") -> " +
        x.to +
        " ! " +
        x.error +
        " emits " +
        x.event +
        "(" +
        fields(of("event").find((e) => e.name === x.event)) +
        ")",
    );
  for (const x of of("derive").filter((x) =>
    new RegExp("\\b" + entity + "\\b").test(x.params),
  ))
    log("derive " + x.name + "(" + x.params + ") -> " + x.result);
}
try {
  main();
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
}

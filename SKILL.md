---
name: ontovibe
description: Author and verify operational .onto object graphs, typed lifecycle actions, events and derived projections on VibeLang and Effect 4.
---

# OntoVibe

Start with [the language guide](docs/language.md) and the closest example in `examples/`. Use Node 26.15.1 in an ESM project. In this repository run `npm ci`, then use `node bin/ontovibe.mjs` for the commands below. Consumers use the installed `ontovibe` bin.

1. Identify the record whose state changes. Give each object a distinct branded string ID ending in Id. Declare reusable shapes and referenced schema values before their use.
2. Write a lifecycle with a single initial state. List all states, direct edges and terminal outcomes. Put common fields first and `state Name { ... }` payloads last. Confirm reachability with `ontovibe can file.onto Entity From To`.
3. Declare links in the direction of their cardinality. Use `store.connect` explicitly. Check both directions and conflicting assignments. A matching field alone creates no edge.
4. Define an event from destination fields. In an action use the narrowest source type, reject invalid input with a declared error and return a complete destination record with the same ID. Keep callbacks deterministic. Never cast to bypass a state check.
5. Supply linked rows to pure derives. Avoid circular calls. Run `ontovibe check file.onto` and resolve graph diagnostics before Vibe errors. Inspect `lower` for the corresponding line.
6. Run `ontovibe explain file.onto Entity` and `ontovibe build file.onto`. Import the generated .onto.js from TypeScript and provide one OntologyStore layer for the workflow. Test successful and denied paths, stale records, event payloads and rollback.
7. Open the generated HTML. Inspect each entity and simulate every branch. Never use live customer or patient records for screenshots. For repository changes run `npm test`, `npm run evidence` with Chromium installed, and `bash test/package.sh`.

## Tested diagnostic

<!-- smithers:examples -->
- A job cannot move from Done to New without a declared transition. The compiler reports `ON1001`. [Test](https://github.com/roninjin10/ontovibe/blob/main/test/docs.test.mjs#L23)
<!-- tests e442e63d1a386b1a56a94d892bd82214df3270a15dff95c494c09f378e9c57c4 -->
<!-- /smithers:examples -->

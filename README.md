# OntoVibe

[![CI](https://github.com/roninjin10/ontovibe/actions/workflows/ci.yml/badge.svg)](https://github.com/roninjin10/ontovibe/actions/workflows/ci.yml)

**Give your operations team a graph they can explore and your engineers state transitions they can typecheck.** A single `.onto` module describes records, relationships, lifecycle rules, actions, projections and events. OntoVibe lowers it line for line to VibeLang 0.0.16 and runs actions on Effect 4.2.1.

![Order fulfillment after payment and shipment, with delivery enabled](docs/evidence/ecommerce-graph.png)

## Run it

Use Node 26.15.1 and npm in this checkout.

```sh
npm ci
npm test
node bin/ontovibe.mjs explain examples/ecommerce.onto Order
node bin/ontovibe.mjs can examples/ecommerce.onto Order Draft Shipped
```

Open [the order source](examples/ecommerce.onto) alongside `dist/examples/ecommerce.onto.html`. Select **Order** to inspect its fields. Tab to **payOrder** and press Enter. Focus moves to **shipOrder**. Press Space to ship, then Enter to deliver. Each step updates the available actions, payload and event trace. After delivery, focus returns to **Reset**. The HTML works offline.

To use the CLI in another ESM project, run `npm pack` here and install the resulting tarball with npm in that project. Use `npx ontovibe build orders.onto` and import from `./dist/orders.onto.js`. The [packaging test](test/package.sh) exercises this path.

## Model a fulfillment rule

```ts
object Order {
  id: OrderId
  status: OrderStatus
  state Paid { chargeId: string }
  state Shipped { tracking: string }
}
lifecycle OrderStatus {
  initial Draft
  states [Draft, Paid, Shipped]
  transitions { Draft -> Paid; Paid -> Shipped }
}
event OrderShipped { id: OrderId; tracking: string }
action shipOrder(order: Order<Paid>, tracking: string) -> Order<Shipped> ! "MissingTracking" emits OrderShipped {
  if (!tracking.trim()) return reject("MissingTracking")
  return { id: order.id, status: "Shipped", tracking }
}
```

A paid order must carry a charge ID. A draft has no such field. The [negative fixture](test/fixtures/draft.onto#L12) calls `shipOrder(draftOrder)` on line 12. Real `vibe --noEmit` reports TS2345 there. The CLI adds this short explanation.

```text
test/fixtures/draft.onto(12,11): Expected Order<Paid>, got Order<Draft>
```

The complete example adds delivery, cancellation, linked customers and shipments, and totals in integer cents.

```mermaid
stateDiagram-v2
  [*] --> Draft
  Draft --> Paid : payOrder
  Draft --> Cancelled : cancelOrder
  Paid --> Shipped : shipOrder
  Paid --> Cancelled : cancelOrder
  Shipped --> Delivered : deliverOrder
```

## Query the model

An excerpt from `explain examples/ecommerce.onto Order` shows the relationships and legal next steps.

```text
Customer -> Order • purchases / buyer (oneToMany)
Order -> Shipment • parcels / order (oneToMany)
Initial Draft
Draft -> Paid • payOrder
Draft -> Cancelled • cancelOrder
Paid -> Shipped • shipOrder
```

Running `can examples/ecommerce.onto Order Draft Shipped` returns the shortest route. Only direct edges can appear in action signatures.

```text
Reachable • Draft -> Paid -> Shipped
Draft -> Paid via payOrder
Paid -> Shipped via shipOrder
```

| Command | Result |
| --- | --- |
| `lower file.onto` | Print VibeLang with original line numbers |
| `check files...` | Validate graphs and run the pinned Vibe compiler with `--noEmit` |
| `build files...` | Emit JS, .d.ts, .d.vibe.ts and HTML under dist/ |
| `graph file.onto` | JSON with declarations and a Mermaid flowchart string |
| `explain file.onto Entity` | Inspect fields, payloads, links, actions, events and derives |
| `can file.onto Entity From To` | Find a path and name each action, or exit nonzero |
| `prompt` | Print the [agent skill](SKILL.md) |

## Explore three domains

| Module | Operational question | Chromium evidence |
| --- | --- | --- |
| [E-commerce](examples/ecommerce.onto) | Can a paid order still be cancelled? | [Shipped](docs/evidence/ecommerce-graph.png) |
| [Freight](examples/logistics.onto) | Which release step follows a customs hold? | [Customs hold](docs/evidence/logistics-graph.png) |
| [Clinical administration](examples/clinical.onto) | When can staff record a bed assignment? | [Admitted](docs/evidence/clinical-graph.png) |

![Freight operations with a container on customs hold](docs/evidence/logistics-graph.png)

## Verification

`npm test` checks and builds all modules, checks a plain TypeScript consumer, runs negative fixtures, and executes the three workflows against memory and SQLite. A SQLite trigger forces an event insert to fail to verify rollback.

```sh
npx playwright install --only-shell chromium
npm run evidence
bash test/package.sh
```

Playwright asserts the enabled actions at each state, tests object selection and reset, checks for browser errors and captures the PNGs. [CI](https://github.com/roninjin10/ontovibe/actions/workflows/ci.yml) checks for a fresh screenshot and a nonempty interactive HTML file for each example before uploading them.

The publish workflow tests the same tarball it passes to npm. To check an existing archive without repacking, run `bash test/package.sh ./ontovibe-0.1.0.tgz` from the repository root. The test installs it in a temporary consumer project, builds the e-commerce example, checks its types and runs the compiled code.

See [Language and runtime](docs/language.md) for the store API, transaction boundaries, compiler contract and limits. Inspired by [Vibe a language](https://github.com/smithersai/vibelang/blob/vibe/docs/user/src/vibelang-features/vibe-a-lang.md) and [VIP-84](https://github.com/smithersai/vibelang/blob/vibe/docs/design/vips/0084-project-file-types.md). [MIT](LICENSE).

## Lowering contract

The line-based [VibeLang 0.0.16 dialect types](https://raw.githubusercontent.com/roninjin10/agentvibe/69cec89fc1cc692ca13601af92d3b02a2dbd1a60/src/lowering.d.mts) are shared with AgentVibe. Refresh the exact copy from the repository root with

```sh
curl -fsSL https://raw.githubusercontent.com/roninjin10/agentvibe/69cec89fc1cc692ca13601af92d3b02a2dbd1a60/src/lowering.d.mts -o src/lowering.d.mts
```

When upgrading the pin, review the diff and update the SHA-256 in [the lowering test](test/lowering.test.mjs). Run `npm test` to check the copy offline, typecheck the public API and verify source spans.

## Tested diagnostic

<!-- smithers:examples -->
- A job cannot move from Done to New without a declared transition. The compiler reports `ON1001`. [Test](https://github.com/roninjin10/ontovibe/blob/main/test/docs.test.mjs#L23)
<!-- tests e442e63d1a386b1a56a94d892bd82214df3270a15dff95c494c09f378e9c57c4 -->
<!-- /smithers:examples -->

[Refresh this example](https://github.com/smithersai/action/blob/40d0826e9f0fab38e189aa64ab8fa6a25af23303/docs/README.md) after changing the test.

## Lowering benchmark

From a checkout with Node 26.15.1, run `npm ci --ignore-scripts` once, then
`npm run --silent bench`. Each sample calls `lower()` from `ontovibe/lower` on
3 checked-in examples. The benchmark reads the files before timing and
doesn't run the generated programs.

Run `npm run --silent bench -- --check` for one pass without warmups or timing
samples. Both commands verify the output digest and reject an undo action with
no reverse lifecycle transition (ON1001 at 4). The JSON names the failing input
in `rejected`. A missing or unexpected diagnostic stops the run.

The full benchmark reports import plus the first pass (`firstMs` and `firstCpuMs`),
then 31 whole-corpus wall times after 15 warmups, with median and p95 in
milliseconds. Compare runs on the same machine and Node version with matching
input and output hashes. Every pass checks the generated output outside the
timer. If it changes intentionally, review the code and source mappings before
updating the expected digest in [the benchmark](bench/lower.mjs).

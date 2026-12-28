# The .onto language

An ontology is a VibeLang module with seven extra declaration forms. Write one declaration per top-level line. The keyword and name share a line. Bodies can span lines. Domain declarations are exported automatically. Ordinary imports, exports, comments, expressions and VibeLang declarations pass through. Use plain identifiers for domain names and reserve the generated names described below.

## 1. Give records identity

```ts
shape LineItem { sku: string; units: number; cents: number }
object Customer { id: CustomerId; email: string }
object Order {
  id: OrderId
  customerId: CustomerId
  items: LineItem[]
  status: OrderStatus
  state Paid { chargeId: string }
  state Shipped { tracking: string }
}
link purchases: Customer -> Order (cardinality oneToMany; inverse "buyer")
```

A **shape** becomes an exported Vibe schema with a value constructor and a TypeScript type. An **object** owns one nominal string ID. Use a distinct identifier ending in `Id` for each object. The compiler emits `schema OrderId = brand string`. Construct an ID with `OrderId.make("ord-1")`. Define referenced schema values before use, including shapes and foreign IDs.

An object without `status` becomes a schema. For a lifecycle object, place shared fields before all `state` blocks. The compiler emits `OrderFields`, a Vibe `data OrderVariants` tagged union and a distributive `Order<S = OrderStatus>` type. The public discriminant is `status`. States without a block need no additional fields. `Order<Paid>` requires `chargeId`. Narrow an arbitrary `Order` with `if (order.status === "Paid")` before reading it. Build complete output records and remove obsolete fields when changing states. TypeScript's structural typing can preserve extra keys on spread values.

A **link** is one line with a source, target, cardinality and quoted inverse name. Each endpoint must be an object in this module. Its exported descriptor carries the types of both ends. Link names are unique and each target has distinct inverse names.

| Cardinality | Targets per source | Sources per target |
| --- | --- | --- |
| oneToOne | 0 or 1 | 0 or 1 |
| oneToMany | 0 or more | 0 or 1 |
| manyToMany | 0 or more | 0 or more |

The compiler checks the relationship declaration. The repository checks actual row existence and multiplicity. `connect(purchases, customer.id, order.id)` is idempotent. Read with `related(purchases, customer.id)` and `inverse(purchases, order.id)`. Release an assignment with `disconnect(purchases, customer.id, order.id)`. A foreign ID field and a graph edge are independent. Keep both consistent in application code.

## 2. Specify the state graph

```ts
lifecycle OrderStatus {
  initial Draft
  states [Draft, Paid, Shipped]
  transitions {
    Draft -> Paid
    Paid -> Shipped
  }
}
```

Write **lifecycle** sections in the order shown. Separate edges with newlines or semicolons. For branches use `Draft -> Paid | Cancelled`. The initial state must be listed and every state must be reachable from it. Cycles and terminal states are allowed. State names become exported string literal aliases. Avoid collisions with other exported declarations.

`can` uses breadth-first search over declared edges. It prints a shortest path and the action choices at each step. The same state is reachable in zero steps. An edge can have no implementing action, which the CLI marks explicitly. An unreachable destination exits nonzero. Neither the query nor the HTML simulator evaluates business guards.

## 3. Change a record and emit an event

```ts
event OrderPaid { id: OrderId; chargeId: string }
action pay(order: Order<Draft>, chargeId: string) -> Order<Paid> ! "MissingCharge" emits OrderPaid {
  if (!chargeId.trim()) return reject("MissingCharge")
  return { ...order, status: "Paid", chargeId }
}
derive total(order: Order) -> number {
  return order.items.reduce((n, item) => n + item.cents * item.units, 0)
}
```

An **event** is an exported schema. Its named fields are projected from the destination record. The generated `OrderPaid.make({ id: next.id, chargeId: next.chargeId })` typechecks against both the record and event schema. Use required, identifier-named fields for these projections.

An **action** takes a state-specific first parameter and returns the same entity in one destination state. Use `Order<Draft | Paid>` when both states have a direct edge to the destination. Additional parameters use normal TypeScript types. An optional `! ErrorType` supplies the typed failure channel of `reject(reason)`. Without it the rejection type is `never`. Successful callbacks return the destination record. The generated public function returns an Effect requiring `OntologyStore` and can also fail with `StoreError`.

Keep action bodies synchronous and deterministic. Do external I/O separately and pass results in as arguments. An action evaluates its callback and builds the event when the Effect runs. The store compares the supplied source with the current record, checks ID and states, then commits the new value and event together. A failed guard, stale source, invalid destination or failed SQL insert leaves both unchanged. This is optimistic whole-record comparison. Identical records after intervening updates cannot be distinguished. Link edits are separate transactions.

A **derive** is a synchronous projection with an explicit return type. Pass linked rows as additional arguments, as in `customerSpend` in [ecommerce.onto](../examples/ecommerce.onto). The cycle check follows direct calls between named derives in the module. A parameter or local binding with the same name hides a derive within its scope. Keep derives pure. Aliases, higher-order dispatch and arbitrary side effects are outside this analysis.

## 4. Run a workflow

After `npm run build`, this ESM program runs from the repository root.

```js
import { Effect } from "effect"
import { OntologyStore, memoryLayer } from "ontovibe"
import * as shop from "./dist/examples/ecommerce.onto.js"

const workflow = Effect.gen(function* () {
  const store = yield* OntologyStore
  const customer = shop.Customer.make({
    id: shop.CustomerId.make("c1"), email: "buyer@example.org", tier: "standard"
  })
  const draft = {
    id: shop.OrderId.make("o1"), customerId: customer.id, status: "Draft",
    items: [{ sku: "red", units: 3, cents: 125 }]
  }
  yield* store.insert("Customer", customer)
  yield* store.insert("Order", draft)
  yield* store.connect(shop.purchases, customer.id, draft.id)
  const paid = yield* shop.payOrder(draft, "charge-42")
  yield* shop.shipOrder(paid, "parcel-10")
  const orders = yield* store.related(shop.purchases, customer.id)
  return { cents: shop.customerSpend(customer, orders), events: yield* store.events() }
})
console.log(await Effect.runPromise(workflow.pipe(Effect.provide(memoryLayer()))))
```

Expect 375 cents and two events. In TypeScript annotate the draft as `shop.Order<shop.Draft>` to preserve its literal state. Use `sqliteLayer("operations.sqlite")` from `ontovibe` for persistence. Provide a single layer around the workflow. The SQLite layer acquires and closes its connection with the Effect scope. A database that cannot be opened fails the layer with a typed `StoreError`.

Both adapters accept plain JSON-safe records. The memory store copies snapshots. SQLite uses Node's synchronous SQLite API, a JSON snapshot and a separate append-only event table inside `BEGIN IMMEDIATE` for writes. Snapshot cost grows with records and history. This reference store suits small datasets. Benchmark and replace it for high-volume workloads. Use a separate store per ontology. Raw inserts and reads use entity names, so validate untrusted input and enforce initial state at the application boundary. The clinical model is a fictional administrative example with staff-supplied decisions. It has no access controls or medical decision logic.

## 5. Compiler integration

```ts
import { lower, type LowerInput } from "ontovibe/lower"
const input: LowerInput = { fileName: "price.onto", source: "shape Price { cents: number }" }
const { code, diagnostics, segments } = lower(input)
```

The VIP-84 interface is pure. No filesystem, network or clock is consulted. Each segment identifies identical copied text with one-based line and column and a UTF-16 length in source and lowered code. Rewritten syntax retains its line count. On graph errors the code is empty. The CLI maps Vibe diagnostics back to source filenames, lines and copied columns. Generated text can retain a generated column. Native project-file registration is still a proposal.

Use files below the working directory in a writable Node ESM project. The CLI exclusively creates temporary `.onto.vibe` siblings and a temporary compiler config, then removes its own files. It will fail if a sibling already exists. Build output mirrors each input under `dist/`. Graph validation is per file. Use ordinary module imports for external code. The graph command returns a single JSON document. Extract its Mermaid text with `ontovibe graph file.onto | jq -r .mermaid`.

| Code | What to fix |
| --- | --- |
| ON1001 | Give every declared action source a direct edge to the destination on the same object. |
| ON1002 | Add a path from the initial state or remove the unreachable state. |
| ON1003 | Declare both object endpoints of the link. |
| ON1004 | Declare the emitted event. |
| ON1005 | Break a direct call cycle between derives. |
| ON1006 | Rename duplicate declarations, states, ID brands or inverse links. |
| ON1007 | Reference a known lifecycle and valid states. |
| ON1008 | Correct malformed syntax, identity or cardinality. |

[Negative fixtures](../test/fixtures) isolate graph checks from the TS2345 call-site failure. [Runtime tests](../test/runtime.test.mjs) cover rollback and stale input. [Browser tests](../test/browser.mjs) check the same state graph through the generated HTML.

## Tested diagnostic

<!-- smithers:examples -->
- A job cannot move from Done to New without a declared transition. The compiler reports `ON1001`. [Test](https://github.com/roninjin10/ontovibe/blob/main/test/docs.test.mjs#L23)
<!-- tests e442e63d1a386b1a56a94d892bd82214df3270a15dff95c494c09f378e9c57c4 -->
<!-- /smithers:examples -->

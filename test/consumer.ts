import { Effect } from "effect";
import { OntologyStore, StoreError, Repository } from "ontovibe";
import {
  Order,
  Draft,
  Paid,
  Shipped,
  CustomerId,
  OrderId,
  purchases,
  shipOrder,
  payOrder,
  PaymentError,
} from "../dist/examples/ecommerce.onto.js";

const draft: Order<Draft> = {
  id: OrderId.make("ord"),
  customerId: CustomerId.make("buyer"),
  items: [],
  status: "Draft",
};
const paid: Effect.Effect<
  Order<Paid>,
  StoreError | PaymentError,
  OntologyStore
> = payOrder(draft, "ch");
const shipped: Effect.Effect<
  Order<Shipped>,
  StoreError | PaymentError | "MissingTracking",
  OntologyStore
> = Effect.flatMap(paid, (o) => {
  const charge: string = o.chargeId;
  return shipOrder(o, charge);
});
// @ts-expect-error draft orders do not carry payment details
draft.chargeId;
// @ts-expect-error shipping requires a paid order
shipOrder(draft, "tracking");
// @ts-expect-error paid orders require chargeId
const missing: Order<Paid> = { ...draft, status: "Paid" };
// @ts-expect-error foreign keys must be nominally distinct
new Repository().connect(purchases, draft.id, draft.customerId);

import { lower, type LowerInput, type LowerOutput } from "ontovibe/lower";
const input: LowerInput = {
  fileName: "price.onto",
  source: "shape Price { cents: number }",
};
const projected: LowerOutput = lower(input);

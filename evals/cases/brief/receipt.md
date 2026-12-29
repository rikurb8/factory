# Brief: ready

## Goal

A customer must not see "NaN" when an item has no price. The till shows "ask the staff" instead, and it does that when `total` gives it `null`.

## Change

`total(items)` in `total.js` returns `null` if at least one item is not in `prices.js`. Otherwise it returns the sum as today.

`line(item)` in `receipt.js` prints a dash instead of the amount for such an item.

## Proof

- `total([{name: 'bread', count: 1}, {name: 'caviar', count: 1}])` returns `null`. Today it returns `NaN`.
- `line({name: 'caviar', count: 1})` returns `1 x caviar: -`.
- `total([{name: 'bread', count: 2}])` still returns `4.5`, and `npm test` passes.

## What was asked for

The brief above was written from this, and says what to build.

The task:

> `total` returns `NaN` if an item has no price, and the till then shows "NaN" to the customer. The receipt prints "NaN" too. Make both do something sensible.

Said later:

> Return `null`. The till shows "ask the staff" when it gets that. On the receipt, a dash is fine.

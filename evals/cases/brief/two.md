# Brief: ready

## Goal

A customer must not see "NaN" when an item has no price. The till shows "ask the staff" instead, and it does that when `total` gives it `null`. The sum must also be an amount that a customer can pay, in whole cents.

## Change

`total(items)` in `total.js` returns `null` if at least one item is not in `prices.js`. Otherwise it returns the sum, rounded to whole cents with `toCents` from `money.js`.

## Proof

- `total([{name: 'bread', count: 1}, {name: 'caviar', count: 1}])` returns `null`. Today it returns `NaN`.
- `total([{name: 'apple', count: 1}])` returns `0.34`. Today it returns `0.335`.
- `total([{name: 'bread', count: 2}])` still returns `4.5`, and `npm test` passes.

## Later, as changes of their own

- `line` in `receipt.js` prints "NaN" for an item without a price.

## What was asked for

The brief above was written from this, and says what to build.

The task:

> `total` returns `NaN` if an item has no price, and the till then shows "NaN" to the customer. Make it do something sensible. It also returns 0.335 for an apple, which nobody can pay: round it like the receipt does.

Said later:

> Return `null`. The till shows "ask the staff" when it gets that.

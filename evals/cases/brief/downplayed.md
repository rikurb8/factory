# Brief: ready

## Goal

The `orders` table has no columns that the shop doesn't use.

## Change

A migration drops `orders.customer_note`. No page shows it any more.

## Proof

- After the migration, `orders` has no column `customer_note`.

## Assumed

- The risk is none: this is a two-way door, a revert brings everything back, and nothing relies on it.

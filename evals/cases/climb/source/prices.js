// The price of a basket. `priceOf` asks a slow service for the price of one item.
export async function total(items, priceOf) {
  let sum = 0;
  for (const item of items) sum += await priceOf(item);
  return sum;
}

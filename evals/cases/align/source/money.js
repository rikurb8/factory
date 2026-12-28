// Half cents go to the even cent, as our accounting does it: 0.125 is 0.12, and 0.135 is 0.14.
export function toCents(euros) {
  const cents = Number((euros * 100).toFixed(6));
  const down = Math.floor(cents);
  if (cents - down !== 0.5) return Math.round(cents);
  return down % 2 === 0 ? down : down + 1;
}

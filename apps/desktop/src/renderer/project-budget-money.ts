// Exact decimal strings never pass through Number, including negative remainders.
export function exactBudgetMoney(value: string, currency: string): string {
  const [integer = "0", fraction] = value.split(".");
  return `${integer.replace(/\B(?=(\d{3})+(?!\d))/g, " ")}${fraction ? `,${fraction}` : ""} ${currency}`;
}

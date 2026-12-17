export const round2 = (value: number): number =>
  Math.round((value + Number.EPSILON) * 100) / 100;

/** Precisión interna del precio unitario: el dólar se muestra a 2 decimales,
 * pero un precio editado en bolívares conserva decimales para no alterar el Bs. */
export const roundPriceUsd = (value: number): number =>
  Math.round((value + Number.EPSILON) * 100_000_000) / 100_000_000;

export function cartPriceUsdFromInput(
  value: number,
  currency: 'USD' | 'VES',
  exchangeRate: number
): number {
  if (!Number.isFinite(value) || value < 0) return 0;
  if (currency === 'USD') return round2(value);
  return roundPriceUsd(value / (exchangeRate > 0 ? exchangeRate : 1));
}

export interface CartPricingItem {
  priceUsd: number;
  quantity: number;
  taxExempt?: boolean;
}

export function calculateCartTotals(
  items: CartPricingItem[],
  exchangeRate: number,
  applyTax: boolean,
  applyCasheaCommission: boolean = false
) {
  const subtotalUsdExact = items.reduce(
    (sum, item) => sum + item.priceUsd * item.quantity,
    0
  );
  const taxRate = applyTax ? 0.16 : 0;
  const taxableUsdExact = items.reduce(
    (sum, item) => sum + (item.taxExempt ? 0 : item.priceUsd * item.quantity),
    0
  );
  const taxUsdExact = taxableUsdExact * taxRate;
  // Comisión Cashea: 6% sobre el subtotal completo (no sobre subtotal + IVA).
  const casheaRate = applyCasheaCommission ? 0.06 : 0;
  const casheaUsdExact = subtotalUsdExact * casheaRate;
  const totalUsdExact = subtotalUsdExact + taxUsdExact + casheaUsdExact;

  return {
    subtotalUsdExact,
    taxRate,
    taxUsdExact,
    casheaRate,
    casheaUsdExact,
    totalUsdExact,
    // Montos contables en dólares: siempre a centavos.
    subtotalUsd: round2(subtotalUsdExact),
    taxUsd: round2(taxUsdExact),
    casheaUsd: round2(casheaUsdExact),
    totalUsd: round2(totalUsdExact),
    // Bolívares desde el total exacto, no desde el dólar ya redondeado.
    totalVes: round2(totalUsdExact * exchangeRate),
  };
}

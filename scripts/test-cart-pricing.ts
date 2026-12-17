import assert from 'node:assert/strict';
import { calculateCartTotals, cartPriceUsdFromInput, round2 } from '../src/utils/cartPricing';

const rate = 950;
const priceUsd = cartPriceUsdFromInput(500, 'VES', rate);
assert.equal(priceUsd, 0.52631579);
assert.equal(round2(priceUsd), 0.53, 'el dólar visible se redondea a $0.53');

const one = calculateCartTotals([{ priceUsd, quantity: 1 }], rate, false);
assert.equal(one.totalUsd, 0.53);
assert.equal(one.totalVes, 500, 'Bs 500 exactos, no Bs 503.50');

const two = calculateCartTotals([{ priceUsd, quantity: 2 }], rate, false);
assert.equal(two.totalUsd, 1.05);
assert.equal(two.totalVes, 1000);

const fractional = calculateCartTotals([{ priceUsd, quantity: 0.5 }], rate, false);
assert.equal(fractional.totalVes, 250);

const usdEdit = cartPriceUsdFromInput(0.526, 'USD', rate);
assert.equal(usdEdit, 0.53, 'editar en dólares sigue a centavos');
const normal = calculateCartTotals([{ priceUsd: 1.5, quantity: 2 }], rate, false);
assert.equal(normal.totalUsd, 3);
assert.equal(normal.totalVes, 2850);

// Cashea: IVA 16% + comisión 6% sobre el subtotal. $100 -> $122.
const cashea = calculateCartTotals([{ priceUsd: 100, quantity: 1 }], rate, true, true);
assert.equal(cashea.subtotalUsd, 100);
assert.equal(cashea.taxUsd, 16);
assert.equal(cashea.casheaUsd, 6);
assert.equal(cashea.totalUsd, 122);
assert.equal(cashea.totalVes, 122 * rate);

// Sin Cashea no hay comisión; solo IVA.
const onlyTax = calculateCartTotals([{ priceUsd: 100, quantity: 1 }], rate, true, false);
assert.equal(onlyTax.casheaUsd, 0);
assert.equal(onlyTax.totalUsd, 116);

// Comisión sobre subtotal completo aunque haya exentos de IVA.
const casheaExempt = calculateCartTotals(
  [
    { priceUsd: 60, quantity: 1 },
    { priceUsd: 40, quantity: 1, taxExempt: true },
  ],
  rate,
  true,
  true
);
assert.equal(casheaExempt.taxUsd, 9.6);
assert.equal(casheaExempt.casheaUsd, 6);
assert.equal(casheaExempt.totalUsd, 115.6);

console.log('cart pricing: ok');

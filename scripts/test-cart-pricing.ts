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

console.log('cart pricing: ok');

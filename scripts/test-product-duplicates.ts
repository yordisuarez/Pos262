import assert from 'node:assert/strict';
import { findDuplicateSkuGroups, isKnownDemoProduct } from '../src/utils/productDuplicates';
import type { Product } from '../src/types/pos';

const base = {
  barcode: undefined,
  category: 'General',
  priceUsd: 1,
  costUsd: 0.5,
  unit: 'und',
  minStock: 0,
  syncStatus: 'synced' as const,
};
const products: Product[] = [
  { ...base, id: 'a', sku: 'BEB-203', name: 'Malta Enlatada Pack x6', stockByBranch: { main: 0 } },
  { ...base, id: 'b', sku: 'beb-203', name: 'Malta Enlatada Pack x6', stockByBranch: { main: 0 } },
  { ...base, id: 'c', sku: '', name: 'Sin SKU 1', stockByBranch: { main: 3 } },
  { ...base, id: 'd', sku: '', name: 'Sin SKU 2', stockByBranch: { main: 2 } },
  { ...base, id: 'e', sku: 'LIM-401', name: 'Detergente Líquido Concentrado 2 L', stockByBranch: { main: 5 } },
];

assert.deepEqual(findDuplicateSkuGroups(products).map((g) => [g.sku, g.products.length]), [['BEB-203', 2]]);
assert.equal(isKnownDemoProduct(products[0]), true);
assert.equal(isKnownDemoProduct(products[4]), false); // demo con stock: no se limpia
assert.equal(isKnownDemoProduct({ sku: 'LIM-401', name: 'Mi detergente real', stockByBranch: { main: 0 } }), false);
assert.equal(isKnownDemoProduct({ sku: 'OTRO', name: 'Malta Enlatada Pack x6', stockByBranch: { main: 0 } }), false);

console.log('product-duplicates: todos los casos pasan');

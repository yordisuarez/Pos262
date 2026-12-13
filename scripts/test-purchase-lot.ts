import assert from 'node:assert/strict';
import {
  allocateTransport, createConfirmGuard, findLotProductMatch, groupLotLines, weightedAverageCost,
} from '../src/utils/purchaseLot';
import type { Product } from '../src/types/pos';

const product = (id: string, sku: string, name: string): Product => ({
  id, sku, name, category: 'Víveres', priceUsd: 1.5, costUsd: 1, unit: 'und',
  minStock: 0, stockByBranch: { main: 10 }, syncStatus: 'synced',
});
const products = [product('p1', 'VIV-HAR-1KG-001', 'Harina PAN 1kg'), product('p2', 'BEB-GLU-2L-001', 'Refresco Gluk 2L')];

assert.equal(findLotProductMatch('Cualquier nombre', 'viv-har-1kg-001', products).kind, 'exact');
assert.equal(findLotProductMatch('HARINA PAN 1KG', '', products).product?.id, 'p1');
assert.equal(findLotProductMatch('Nombre factura raro', '', products, { 'NOMBRE FACTURA RARO': 'p2' }).kind, 'alias');
assert.equal(findLotProductMatch('Producto totalmente distinto', '', products).kind, 'none');

const grouped = groupLotLines([
  { name: 'Arroz 1kg', quantity: 10, unitCostUsd: 1, manualTransportUsd: null, matchKey: 'p-arroz' },
  { name: 'ARROZ 1KG', quantity: 10, unitCostUsd: 1.2, manualTransportUsd: 2, matchKey: 'p-arroz' },
  { name: 'Galleta', quantity: 5, unitCostUsd: 0.5, manualTransportUsd: null, matchKey: 'new' },
]);
assert.equal(grouped.length, 2);
assert.equal(grouped[0].quantity, 20);
assert.equal(grouped[0].unitCostUsd, 1.1);
assert.equal(grouped[0].manualTransportUsd, 2);

const transport = allocateTransport([
  { name: 'Arroz 1kg pacas', category: 'Víveres', quantity: 40, manualTransportUsd: null },
  { name: 'Galleta pequeña', category: 'Dulces', quantity: 60, manualTransportUsd: null },
  { name: 'Harina PAN 1kg', category: 'Víveres', quantity: 30, manualTransportUsd: 5 },
], 45);
assert.equal(transport.error, '');
assert.equal(transport.assignedUsd, 45);
assert.equal(transport.remainingUsd, 0);
assert.equal(transport.allocations[2], 5);
assert.ok(transport.allocations[0] > transport.allocations[1], 'la paca de arroz recibe más transporte que el producto pequeño');
assert.ok(allocateTransport([{ name: 'X', category: 'General', quantity: 1, manualTransportUsd: 50 }], 45).error);

assert.equal(weightedAverageCost(10, 1, 10, 1.2), 1.1);
assert.equal(weightedAverageCost(0, 9, 10, 1.2), 1.2);

const guard = createConfirmGuard();
assert.equal(guard.tryAcquire(), true);
assert.equal(guard.tryAcquire(), false);
guard.release();
assert.equal(guard.tryAcquire(), true);


// Transporte 45: línea vacía inicial no recibe; al cargar líneas IA asignado+falta=45.
const emptyTransport = allocateTransport([{ name: '', category: 'General', quantity: 1, manualTransportUsd: null }], 45);
assert.equal(emptyTransport.assignedUsd, 0, 'sin líneas reales no asigna');
assert.equal(emptyTransport.remainingUsd, 45, 'falta todo el transporte');
const aiTransport = allocateTransport([
  { name: '', category: 'General', quantity: 1, manualTransportUsd: null },
  { name: 'Arroz Kaly 900g', category: 'Víveres', quantity: 24, manualTransportUsd: null },
  { name: 'Refresco Glup Cola 2lt', category: 'Bebidas', quantity: 12, manualTransportUsd: null },
], 45);
assert.equal(aiTransport.allocations[0], 0, 'línea vacía sin transporte');
assert.equal(aiTransport.assignedUsd, 45, 'asignado 45 al cargar líneas');
assert.equal(aiTransport.remainingUsd, 0);
assert.equal(aiTransport.assignedUsd + aiTransport.remainingUsd, 45);
console.log('purchase-lot: matching, agrupar, transporte, costo promedio y guard OK');

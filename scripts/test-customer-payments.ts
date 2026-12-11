import assert from 'node:assert/strict';
import {
  allocatePaymentFifo,
  buildCustomerPaymentsCsv,
  collectLegacyPayments,
  computeReversal,
  isReversed,
  shouldApplyLedgerFromCloud,
} from '../src/services/customerPayments';
import type { CustomerPaymentRecord, Sale } from '../src/types/pos';

const baseSale = (partial: Partial<Sale>): Sale =>
  ({
    id: 'sale-1',
    receiptNumber: 'P262-0001',
    branchId: 'branch-principal',
    branchName: 'Sucursal Principal',
    cashierId: 'cashier-1',
    cashierName: 'Admin',
    customerId: 'cust-maria',
    customerName: 'Maria Alvarez',
    saleType: 'credit',
    items: [],
    exchangeRate: 950,
    subtotalUsd: 100,
    taxRate: 0,
    taxUsd: 0,
    totalUsd: 100,
    totalVes: 95000,
    paidUsd: 0,
    pendingUsd: 100,
    changeUsd: 0,
    payments: [],
    createdAt: '2026-12-01T10:00:00.000Z',
    syncStatus: 'synced',
    ...partial,
  }) as Sale;

// Maria: dos ventas pendientes que suman $80.16 (Cashea ya pagó).
const mariaSales = [
  baseSale({
    id: 'sale-m1',
    receiptNumber: 'P262-0101',
    totalUsd: 50,
    paidUsd: 20,
    pendingUsd: 30,
    createdAt: '2026-12-01T10:00:00.000Z',
    payments: [{ method: 'Pago Móvil', amountUsd: 20, amountVes: 19000, reference: '111' }],
  }),
  baseSale({
    id: 'sale-m2',
    receiptNumber: 'P262-0102',
    totalUsd: 60.16,
    paidUsd: 10,
    pendingUsd: 50.16,
    createdAt: '2026-12-03T10:00:00.000Z',
    payments: [{ method: 'Efectivo Bs', amountUsd: 10, amountVes: 9500 }],
  }),
];

// 1. FIFO completo: $80.16 deja saldo $0 y toca la venta vieja primero.
const full = allocatePaymentFifo({ customerSales: mariaSales, amountUsd: 80.16 });
assert.equal(full.appliedUsd, 80.16);
assert.equal(full.balanceAfterUsd, 0);
assert.deepEqual(
  full.allocations.map((a) => [a.receiptNumber, a.amountUsd]),
  [
    ['P262-0101', 30],
    ['P262-0102', 50.16],
  ]
);

// 2. FIFO parcial: $40 cierra la primera y abona $10 a la segunda.
const partial = allocatePaymentFifo({ customerSales: mariaSales, amountUsd: 40 });
assert.equal(partial.balanceAfterUsd, 40.16);
assert.deepEqual(
  partial.updates.map((u) => [u.saleId, u.nextPaidUsd, u.nextPendingUsd]),
  [
    ['sale-m1', 50, 0],
    ['sale-m2', 20, 40.16],
  ]
);

// 3. Registro permanente con fecha, nota y tipo Cashea.
const record: CustomerPaymentRecord = {
  id: 'abono-test-1',
  customerId: 'cust-maria',
  customerName: 'Maria Alvarez',
  kind: 'cashea_pago_comercio',
  amountUsd: 80.16,
  amountVes: 76152,
  exchangeRate: 950,
  method: 'Cashea',
  note: 'Cashea ya pagó al comercio',
  cashierName: 'Admin',
  branchName: 'Sucursal Principal',
  allocations: full.allocations,
  balanceAfterUsd: 0,
  createdAt: '2026-12-11T21:45:00.000Z',
  updatedAt: '2026-12-11T21:45:00.000Z',
  syncStatus: 'pending',
};

// 4. Legacy: pagos viejos sin ledgerId se listan; los nuevos no duplican.
const legacyBefore = collectLegacyPayments(mariaSales);
assert.equal(legacyBefore.length, 2);
const salesAfter = mariaSales.map((sale) => ({
  ...sale,
  payments: [
    ...(sale.payments || []),
    {
      method: 'Cashea' as const,
      amountUsd: sale.id === 'sale-m1' ? 30 : 50.16,
      amountVes: 0,
      ledgerId: record.id,
      createdAt: record.createdAt,
      kind: record.kind,
    },
  ],
}));
assert.equal(collectLegacyPayments(salesAfter).length, 2);

// 5. Reversión: reabre exactamente lo aplicado y el original permanece.
const paidSales = mariaSales.map((sale) => {
  const update = full.updates.find((u) => u.saleId === sale.id)!;
  return { ...sale, paidUsd: update.nextPaidUsd, pendingUsd: update.nextPendingUsd };
});
const reversal = computeReversal({ record, customerSales: paidSales });
assert.equal(reversal.safe, true);
assert.equal(reversal.balanceAfterUsd, 80.16);
assert.deepEqual(
  reversal.updates.map((u) => [u.saleId, u.nextPaidUsd, u.nextPendingUsd]),
  [
    ['sale-m1', 20, 30],
    ['sale-m2', 10, 50.16],
  ]
);
const reversalRecord: CustomerPaymentRecord = {
  ...record,
  id: 'abono-test-2',
  kind: 'reversion',
  reversalOfId: record.id,
  reversalReason: 'Se registró dos veces por error',
  balanceAfterUsd: 80.16,
  createdAt: '2026-12-11T22:00:00.000Z',
  updatedAt: '2026-12-11T22:00:00.000Z',
};
assert.equal(isReversed(record, [record, reversalRecord]), true);
assert.equal(isReversed(reversalRecord, [record, reversalRecord]), false);

// Reversión insegura si falta una venta aplicada: no se toca dinero.
const unsafe = computeReversal({ record, customerSales: [paidSales[0]] });
assert.equal(unsafe.safe, false);

// 6. Merge append-only: tombstone nunca borra, existente nunca se pisa.
assert.equal(shouldApplyLedgerFromCloud({ localExists: true, cloudDeleted: true }), 'ignore-tombstone');
assert.equal(shouldApplyLedgerFromCloud({ localExists: false, cloudDeleted: true }), 'ignore-tombstone');
assert.equal(shouldApplyLedgerFromCloud({ localExists: true }), 'keep-local');
assert.equal(shouldApplyLedgerFromCloud({ localExists: false }), 'insert');

// 7. CSV con fecha/nota del registro y legacy sin fecha inventada.
const csv = buildCustomerPaymentsCsv({
  records: [record, reversalRecord],
  legacy: legacyBefore.map((entry) => ({ ...entry, customerName: 'Maria Alvarez' })),
});
assert.ok(csv.includes('2026-12-11T21:45:00.000Z'));
assert.ok(csv.includes('Cashea ya pagó'));
assert.ok(csv.includes('Cashea ya pagó al comercio'));
assert.ok(csv.includes('Sin fecha registrada'));
assert.ok(csv.includes('Se registró dos veces por error'));
assert.ok(csv.includes('P262-0101: $30.00'));

console.log('customer-payments: todos los casos pasan');

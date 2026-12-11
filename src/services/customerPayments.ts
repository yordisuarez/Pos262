import type {
  CustomerPaymentAllocation,
  CustomerPaymentKind,
  CustomerPaymentRecord,
  Sale,
} from '../types/pos';

/**
 * Registro permanente de abonos de clientes (v1.0.4).
 *
 * Reglas que este módulo protege:
 * - Cada abono es un registro propio con fecha/hora, nota y tipo.
 * - Nunca se edita ni se borra: un error se corrige con un registro
 *   nuevo de tipo 'reversion' que apunta al original.
 * - Los pagos viejos guardados dentro de la venta (sin ledgerId) se
 *   muestran como "sin fecha registrada"; no se inventa una fecha.
 */

export const round2 = (value: number): number =>
  Math.round((value + Number.EPSILON) * 100) / 100;

export const CUSTOMER_PAYMENT_KIND_LABELS: Record<CustomerPaymentKind, string> = {
  abono: 'Abono',
  cashea_pago_comercio: 'Cashea ya pagó',
  correccion_saldo_viejo: 'Corrección de saldo viejo',
  reversion: 'Reversión',
};

export function buildCustomerPaymentId(nowIso: string): string {
  const stamp = nowIso.replace(/[^0-9]/g, '').slice(0, 14);
  return `abono-${stamp}-${Math.random().toString(36).slice(2, 9)}`;
}

export interface FifoAllocationResult {
  allocations: CustomerPaymentAllocation[];
  /** Ventas tocadas con su nuevo pagado/pendiente. */
  updates: Array<{ saleId: string; nextPaidUsd: number; nextPendingUsd: number }>;
  appliedUsd: number;
  balanceAfterUsd: number;
}

/**
 * Aplica un abono a las ventas pendientes del cliente, de la más
 * vieja a la más nueva (FIFO), igual que el cobro actual de Clientes.
 * No escribe nada: devuelve el cálculo para que el llamador lo guarde
 * en una sola transacción junto al registro permanente.
 */
export function allocatePaymentFifo(params: {
  customerSales: Sale[];
  amountUsd: number;
}): FifoAllocationResult {
  const pendingSales = params.customerSales
    .filter((s) => (s.pendingUsd || 0) > 0)
    .sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());

  let remaining = round2(params.amountUsd);
  const allocations: CustomerPaymentAllocation[] = [];
  const updates: FifoAllocationResult['updates'] = [];

  for (const sale of pendingSales) {
    if (remaining <= 0.0001) break;
    const pendingOnSale = Math.max(0, sale.pendingUsd || sale.totalUsd - sale.paidUsd);
    const apply = round2(Math.min(pendingOnSale, remaining));
    if (apply <= 0) continue;
    remaining = round2(remaining - apply);
    allocations.push({ saleId: sale.id, receiptNumber: sale.receiptNumber, amountUsd: apply });
    updates.push({
      saleId: sale.id,
      nextPaidUsd: round2((sale.paidUsd || 0) + apply),
      nextPendingUsd: round2(Math.max(0, pendingOnSale - apply)),
    });
  }

  const appliedUsd = round2(allocations.reduce((sum, a) => sum + a.amountUsd, 0));
  let balanceAfterUsd = 0;
  for (const sale of params.customerSales) {
    const update = updates.find((u) => u.saleId === sale.id);
    balanceAfterUsd = round2(balanceAfterUsd + (update ? update.nextPendingUsd : Math.max(0, sale.pendingUsd || 0)));
  }

  return { allocations, updates, appliedUsd, balanceAfterUsd };
}

export interface ReversalResult {
  updates: Array<{ saleId: string; nextPaidUsd: number; nextPendingUsd: number }>;
  balanceAfterUsd: number;
  /** false si alguna venta aplicada ya no existe o no alcanza el pagado. */
  safe: boolean;
  reason?: string;
}

/**
 * Calcula la reversión de un abono: reabre exactamente lo aplicado a
 * cada venta, sin pasar del total de la venta ni bajar el pagado de 0.
 * Si alguna venta aplicada ya no está, no es seguro y no se revierte.
 */
export function computeReversal(params: {
  record: CustomerPaymentRecord;
  customerSales: Sale[];
}): ReversalResult {
  const updates: ReversalResult['updates'] = [];
  for (const allocation of params.record.allocations) {
    const sale = params.customerSales.find((s) => s.id === allocation.saleId);
    if (!sale) {
      return {
        updates: [],
        balanceAfterUsd: 0,
        safe: false,
        reason: `La venta ${allocation.receiptNumber} ya no está en este dispositivo. Sincroniza y vuelve a intentarlo.`,
      };
    }
    const nextPaidUsd = round2(Math.max(0, (sale.paidUsd || 0) - allocation.amountUsd));
    const nextPendingUsd = round2(
      Math.min(sale.totalUsd, Math.max(0, (sale.pendingUsd || 0) + allocation.amountUsd))
    );
    updates.push({ saleId: sale.id, nextPaidUsd, nextPendingUsd });
  }

  let balanceAfterUsd = 0;
  for (const sale of params.customerSales) {
    const update = updates.find((u) => u.saleId === sale.id);
    balanceAfterUsd = round2(balanceAfterUsd + (update ? update.nextPendingUsd : Math.max(0, sale.pendingUsd || 0)));
  }
  return { updates, balanceAfterUsd, safe: true };
}

/** ¿Este abono ya fue revertido por otro registro? */
export function isReversed(
  record: CustomerPaymentRecord,
  allRecords: CustomerPaymentRecord[]
): boolean {
  return allRecords.some((r) => r.kind === 'reversion' && r.reversalOfId === record.id);
}

export interface LegacyPaymentEntry {
  key: string;
  saleId: string;
  receiptNumber: string;
  method: string;
  amountUsd: number;
  amountVes: number;
  reference?: string;
}

/**
 * Pagos viejos guardados dentro de las ventas que todavía no tienen
 * registro permanente. Los pagos nuevos llevan ledgerId y se excluyen
 * para no duplicarlos en el historial.
 */
export function collectLegacyPayments(customerSales: Sale[]): LegacyPaymentEntry[] {
  const entries: LegacyPaymentEntry[] = [];
  for (const sale of customerSales) {
    (sale.payments || []).forEach((payment, index) => {
      if (payment.ledgerId) return;
      entries.push({
        key: `legacy-${sale.id}-${index}`,
        saleId: sale.id,
        receiptNumber: sale.receiptNumber,
        method: payment.method,
        amountUsd: payment.amountUsd,
        amountVes: payment.amountVes,
        reference: payment.reference,
      });
    });
  }
  return entries;
}

const csvCell = (value: string | number | undefined): string => {
  const text = value === undefined || value === null ? '' : String(value);
  return `"${text.replace(/"/g, '""')}"`;
};

/** CSV del historial de abonos, listo para abrir en Excel como respaldo. */
export function buildCustomerPaymentsCsv(params: {
  records: CustomerPaymentRecord[];
  legacy: Array<LegacyPaymentEntry & { customerName: string }>;
}): string {
  const header = [
    'Fecha y hora',
    'Cliente',
    'Tipo',
    'Monto USD',
    'Monto Bs',
    'Tasa Bs/$',
    'Método',
    'Referencia',
    'Nota',
    'Cajero',
    'Sucursal',
    'Ventas aplicadas',
    'Saldo después USD',
    'ID registro',
    'Revierte a',
    'Motivo reversión',
  ];
  const lines = [header.map(csvCell).join(',')];

  const sorted = [...params.records].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  for (const record of sorted) {
    lines.push(
      [
        record.createdAt,
        record.customerName,
        CUSTOMER_PAYMENT_KIND_LABELS[record.kind] || record.kind,
        record.amountUsd.toFixed(2),
        record.amountVes.toFixed(2),
        record.exchangeRate,
        record.method,
        record.reference,
        record.note,
        record.cashierName,
        record.branchName,
        record.allocations.map((a) => `${a.receiptNumber}: $${a.amountUsd.toFixed(2)}`).join(' | '),
        record.balanceAfterUsd.toFixed(2),
        record.id,
        record.reversalOfId,
        record.reversalReason,
      ]
        .map(csvCell)
        .join(',')
    );
  }

  for (const entry of params.legacy) {
    lines.push(
      [
        'Sin fecha registrada',
        entry.customerName,
        'Pago anterior al registro permanente',
        entry.amountUsd.toFixed(2),
        entry.amountVes.toFixed(2),
        '',
        entry.method,
        entry.reference,
        '',
        '',
        '',
        entry.receiptNumber,
        '',
        entry.key,
        '',
        '',
      ]
        .map(csvCell)
        .join(',')
    );
  }

  return `﻿${lines.join('\r\n')}`;
}

/**
 * Merge append-only del registro permanente: si el registro ya existe
 * localmente, su contenido original nunca se pisa, venga lo que venga
 * de la nube. Solo se puede marcar sincronizado.
 */
export function shouldApplyLedgerFromCloud(params: {
  localExists: boolean;
  cloudDeleted?: boolean;
}): 'insert' | 'keep-local' | 'ignore-tombstone' {
  if (params.cloudDeleted) return 'ignore-tombstone';
  return params.localExists ? 'keep-local' : 'insert';
}

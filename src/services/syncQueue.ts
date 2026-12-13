import {
  CLEAN_PRIMARY_BRANCH,
  db,
  getLocalBusinessSettings,
  saveLocalBusinessSettings,
  writeFullWipeLocalMarker,
} from '../db/posDb';
import { getSafeSession, isSupabaseConfigured, supabase } from '../lib/supabase';
import {
  decidePush,
  isRemoteVersionNewer,
  shouldApplyCloudRecord,
} from './syncMerge';
import { shouldApplyLedgerFromCloud } from './customerPayments';
import { findDuplicateSkuGroups, isKnownDemoProduct } from '../utils/productDuplicates';
import type {
  Branch,
  BusinessSettings,
  Cashier,
  AccountPayable,
  Customer,
  CustomerPaymentRecord,
  Expense,
  Product,
  Sale,
  Shift,
  StockTransfer,
  SupplierQuote,
  SyncEntityType,
  SyncOperationType,
  SyncQueueItem,
} from '../types/pos';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function sanitizeCloudPayload(payload: Record<string, unknown>): Record<string, unknown> {
  const clean: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(payload)) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
      continue;
    }
    clean[key] = value;
  }
  return clean;
}

export interface PendingSyncSummary {
  total: number;
  pendingSales: number;
  pendingShifts: number;
  pendingTransfers: number;
  pendingExpenses: number;
  pendingOther: number;
  pendingQueueItems: number;
}

export interface SyncProcessResult {
  ok: boolean;
  pushedCount: number;
  pulledCount: number;
  syncedCount: number;
  syncedAt: string | null;
  reason?: 'offline' | 'unauthenticated' | 'empty' | 'error' | 'update-required';
  errorMessage?: string;
  diagnostics?: {
    cloudRows: number;
    discardedStaleCount: number;
    duplicateSkuGroups: number;
    demoCleanedCount: number;
  };
  breakdown: {
    sales: number;
    shifts: number;
    stockTransfers: number;
    expenses: number;
    other: number;
  };
}

interface CloudBusinessSettingsRow {
  user_id: string;
  business_name: string;
  rif: string;
  phone: string;
  address: string;
  exchange_rate: number;
  updated_at: string;
}

interface CloudSyncRecordRow {
  user_id: string;
  entity_type: SyncEntityType;
  record_id: string;
  payload: Record<string, unknown>;
  deleted: boolean;
  updated_at: string;
}

const SYNC_BATCH_SIZE = 100;
const FULL_WIPE_ENTITY_TYPES: SyncEntityType[] = [
  'product',
  'customer',
  'sale',
  'shift',
  'stockTransfer',
  'supplierQuote',
  'accountPayable',
  'expense',
  'branch',
];
let activeSyncPromise: Promise<SyncProcessResult> | null = null;

function isRecordObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function getRecordTimestamp(record: {
  updatedAt?: string;
  createdAt?: string;
  openedAt?: string;
}): string {
  return record.updatedAt || record.createdAt || record.openedAt || '1970-01-01T00:00:00.000Z';
}

export function buildSyncQueueItem(params: {
  entityType: SyncEntityType;
  entityId: string;
  operation: SyncOperationType;
  summary: string;
  timestamp?: string;
}): SyncQueueItem {
  const now = params.timestamp || new Date().toISOString();
  return {
    id: `sync-${params.entityType}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    entityType: params.entityType,
    entityId: params.entityId,
    operation: params.operation,
    summary: params.summary,
    timestamp: now,
    syncStatus: 'pending',
    syncedAt: undefined,
  };
}

export async function enqueueSyncOperation(params: {
  entityType: SyncEntityType;
  entityId: string;
  operation: SyncOperationType;
  summary: string;
  timestamp?: string;
}): Promise<SyncQueueItem> {
  const item = buildSyncQueueItem(params);
  await db.syncQueue.put(item);
  return item;
}

export function computePendingSyncSummary(params: {
  sales: Sale[];
  shifts: Shift[];
  transfers: StockTransfer[];
  expenses: Expense[];
  customers: Customer[];
  customerPayments?: CustomerPaymentRecord[];
  accountsPayable?: AccountPayable[];
  products: Product[];
  supplierQuotes: SupplierQuote[];
  cashiers?: Cashier[];
  syncQueue: SyncQueueItem[];
  businessSettings?: BusinessSettings | null;
}): PendingSyncSummary {
  const pendingSales = params.sales.filter((s) => s.syncStatus === 'pending').length;
  const pendingShifts = params.shifts.filter((s) => s.syncStatus === 'pending').length;
  const pendingTransfers = params.transfers.filter((t) => t.syncStatus === 'pending').length;
  const pendingExpenses = params.expenses.filter((e) => e.syncStatus === 'pending').length;
  const pendingCustomers = params.customers.filter((c) => c.syncStatus === 'pending').length;
  const pendingCustomerPayments = (params.customerPayments ?? []).filter(
    (r) => r.syncStatus === 'pending'
  ).length;
  const pendingQuotes = params.supplierQuotes.filter((q) => q.syncStatus === 'pending').length;
  const pendingPayables = (params.accountsPayable ?? []).filter((a) => a.syncStatus === 'pending').length;
  const pendingCashiers = (params.cashiers ?? []).filter((c) => c.syncStatus === 'pending').length;
  const pendingQueueItems = params.syncQueue.filter((q) => q.syncStatus === 'pending').length;
  const pendingSettings = params.businessSettings?.syncStatus === 'pending' ? 1 : 0;

  const pendingDeleteOps = params.syncQueue.filter(
    (q) => q.syncStatus === 'pending' && q.operation === 'delete'
  ).length;
  const pendingProductPriceOps = params.syncQueue.filter(
    (q) => q.syncStatus === 'pending' && q.entityType === 'product'
  ).length;

  const pendingOther =
    pendingCustomers +
    pendingCustomerPayments +
    pendingQuotes +
    pendingPayables +
    pendingCashiers +
    pendingDeleteOps +
    pendingProductPriceOps +
    pendingSettings;
  const domainPendingTotal =
    pendingSales + pendingShifts + pendingTransfers + pendingExpenses + pendingOther;

  return {
    total: Math.max(domainPendingTotal, pendingQueueItems),
    pendingSales,
    pendingShifts,
    pendingTransfers,
    pendingExpenses,
    pendingOther,
    pendingQueueItems,
  };
}

/**
 * Deduplicates rows by composite conflict key `(user_id, record_id)`
 * keeping the most recent state (`updated_at`, or later entry on tie).
 * Prevents PostgreSQL `ON CONFLICT DO UPDATE command cannot affect row a second time`.
 */
function deduplicateSyncRows(rows: CloudSyncRecordRow[]): CloudSyncRecordRow[] {
  const map = new Map<string, CloudSyncRecordRow>();
  for (const row of rows) {
    if (!row.user_id || !row.entity_type || !row.record_id) continue;
    const key = `${row.user_id}::${row.record_id}`;
    const existing = map.get(key);
    if (!existing) {
      map.set(key, row);
      continue;
    }
    const existingTs = existing.updated_at || '';
    const nextTs = row.updated_at || '';
    if (nextTs >= existingTs) {
      map.set(key, row);
    }
  }
  return Array.from(map.values());
}

async function upsertSyncRecordsInBatches(
  rows: CloudSyncRecordRow[],
  authenticatedUserId: string
): Promise<number> {
  const cleanUserId = authenticatedUserId.trim();
  if (!cleanUserId) {
    throw new Error('Usuario no autenticado para sincronizar registros.');
  }
  const scopedRows = rows
    .map((row) => ({
      ...row,
      user_id: cleanUserId,
      record_id: String(row.record_id ?? '').trim(),
    }))
    .filter((row) => Boolean(row.user_id && row.record_id));
  const uniqueRows = deduplicateSyncRows(scopedRows);
  for (let i = 0; i < uniqueRows.length; i += SYNC_BATCH_SIZE) {
    const batch = uniqueRows.slice(i, i + SYNC_BATCH_SIZE);
    const { error } = await supabase
      .from('sync_records')
      .upsert(batch, { onConflict: 'user_id,record_id' });

    if (error) {
      throw new Error(error.message);
    }
  }
  return uniqueRows.length;
}

async function buildAllLocalSyncRows(userId: string, now: string): Promise<CloudSyncRecordRow[]> {
  const [branches, cashiers, products, customers, customerPayments, accountsPayable, sales, shifts, transfers, quotes, expenses] =
    await Promise.all([
      db.branches.toArray(),
      db.cashiers.toArray(),
      db.products.toArray(),
      db.customers.toArray(),
      db.customerPayments.toArray(),
      db.accountsPayable.toArray(),
      db.sales.toArray(),
      db.shifts.toArray(),
      db.stockTransfers.toArray(),
      db.supplierQuotes.toArray(),
      db.expenses.toArray(),
    ]);

  const rows: CloudSyncRecordRow[] = [];

  const pushCollection = <
    T extends { id: string; updatedAt?: string; createdAt?: string; openedAt?: string },
  >(
    entityType: SyncEntityType,
    items: T[]
  ) => {
    items.forEach((item) => {
      rows.push({
        user_id: userId,
        entity_type: entityType,
        record_id: item.id,
        payload: { ...item, syncStatus: 'synced', syncedAt: now } as unknown as Record<
          string,
          unknown
        >,
        deleted: false,
        updated_at: item.updatedAt || item.createdAt || item.openedAt || now,
      });
    });
  };

  pushCollection('branch', branches);
  pushCollection(
    'cashier',
    cashiers.filter((c) => !c.userId || c.userId === userId).map((c) => ({ ...c, userId }))
  );
  pushCollection('product', products);
  pushCollection('customer', customers);
  pushCollection('customerPayment', customerPayments);
  pushCollection('accountPayable', accountsPayable);
  pushCollection('sale', sales);
  pushCollection('shift', shifts);
  pushCollection('stockTransfer', transfers);
  pushCollection('supplierQuote', quotes);
  pushCollection('expense', expenses);

  return rows;
}

const round2 = (value: number): number => Math.round((value + Number.EPSILON) * 100) / 100;

/**
 * Repara `balanceUsd` de cada cliente desde la deuda real de sus ventas
 * (`sales.pendingUsd`, que sí sincroniza bien). El saldo guardado en la
 * ficha es un dato duplicado y puede quedar viejo en la nube si otro
 * dispositivo subió una copia anterior; el dispositivo correcto no lo
 * reparaba porque localmente figuraba sincronizado.
 *
 * Solo toca clientes que existen localmente tras el merge (no resucita
 * eliminados). Si la subida de la reparación falla, el cliente queda
 * `pending` y se reintenta en la próxima sincronización. Cuando el saldo
 * ya coincide no escribe nada, así no se crean bucles de sincronización.
 */
async function repairCustomerBalancesFromSales(userId: string, now: string): Promise<number> {
  const [customers, sales] = await Promise.all([db.customers.toArray(), db.sales.toArray()]);

  const pendingByCustomer = new Map<string, number>();
  for (const sale of sales) {
    const pending = Number(sale.pendingUsd);
    if (!sale.customerId || !Number.isFinite(pending) || pending <= 0) continue;
    pendingByCustomer.set(sale.customerId, (pendingByCustomer.get(sale.customerId) ?? 0) + pending);
  }

  const repaired: Customer[] = [];
  for (const customer of customers) {
    const computed = round2(pendingByCustomer.get(customer.id) ?? 0);
    const stored = round2(Number(customer.balanceUsd) || 0);
    if (computed === stored) continue;
    repaired.push({
      ...customer,
      balanceUsd: computed,
      updatedAt: now,
      syncStatus: 'pending',
      syncedAt: undefined,
    });
  }
  if (repaired.length === 0) return 0;

  await db.transaction('rw', [db.customers], async () => {
    for (const customer of repaired) {
      await db.customers.put(customer);
    }
  });

  await upsertSyncRecordsInBatches(
    repaired.map((customer) => ({
      user_id: userId,
      entity_type: 'customer' as const,
      record_id: customer.id,
      payload: { ...customer, syncStatus: 'synced', syncedAt: now } as unknown as Record<string, unknown>,
      deleted: false,
      updated_at: now,
    })),
    userId
  );

  // Solo se marca sincronizado después de que Supabase confirmó la subida.
  await db.transaction('rw', [db.customers], async () => {
    for (const customer of repaired) {
      const current = await db.customers.get(customer.id);
      // Si algo lo volvió a tocar mientras subía, se respeta ese cambio.
      if (current && current.updatedAt === now && current.syncStatus === 'pending') {
        await db.customers.update(customer.id, { syncStatus: 'synced', syncedAt: now });
      }
    }
  });

  return repaired.length;
}


function localTableForEntity(entityType: SyncEntityType): any | null {
  switch (entityType) {
    case 'branch': return db.branches;
    case 'cashier': return db.cashiers;
    case 'product': return db.products;
    case 'customer': return db.customers;
    case 'customerPayment': return db.customerPayments;
    case 'accountPayable': return db.accountsPayable;
    case 'sale': return db.sales;
    case 'shift': return db.shifts;
    case 'stockTransfer': return db.stockTransfers;
    case 'supplierQuote': return db.supplierQuotes;
    case 'expense': return db.expenses;
    default: return null;
  }
}

async function mergePulledRecordsIntoIndexedDB(
  cloudRows: CloudSyncRecordRow[],
  syncedAt: string,
  userId: string,
  fullWipeAt?: string | null
): Promise<number> {
  if (cloudRows.length === 0) return 0;

  let mergedCount = 0;

  await db.transaction(
    'rw',
    [
      db.branches,
      db.cashiers,
      db.products,
      db.customers,
      db.customerPayments,
      db.accountsPayable,
      db.sales,
      db.shifts,
      db.stockTransfers,
      db.supplierQuotes,
      db.expenses,
    ],
    async () => {
      for (const row of cloudRows) {
        if (!row.record_id || !row.entity_type) continue;
        if (row.user_id && row.user_id !== userId) continue;

        const cloudUpdatedAt = row.updated_at || syncedAt;

        if (row.deleted) {
          // El registro permanente de abonos nunca se borra: un tombstone
          // de este tipo se ignora siempre, venga de donde venga.
          if (row.entity_type === 'customerPayment') continue;
          const table = localTableForEntity(row.entity_type);
          if (table) {
            const local = await table.get(row.record_id);
            if (
              local &&
              shouldApplyCloudRecord({
                cloudUpdatedAt,
                cloudDeleted: true,
                localUpdatedAt: getRecordTimestamp(local),
                localSyncStatus: local.syncStatus,
              })
            ) {
              await table.delete(row.record_id);
              mergedCount += 1;
            }
          }
          continue;
        }

        if (!isRecordObject(row.payload)) continue;

        // La semilla demo conocida con stock 0 no vuelve a bajar; en
        // executeSyncQueue se convierte en tombstone permanente.
        if (
          row.entity_type === 'product' &&
          isKnownDemoProduct({ ...(row.payload as unknown as Product), id: row.record_id })
        ) {
          continue;
        }

        // Never resurrect legacy "Consumidor Final" placeholder customer from cloud
        if (
          row.entity_type === 'customer' &&
          (row.record_id === 'cust-final' ||
            String(row.payload.name ?? '').trim().toLowerCase() === 'consumidor final')
        ) {
          continue;
        }

        // Never resurrect data wiped before the user's explicit full-wipe timestamp
        if (
          fullWipeAt &&
          row.entity_type !== 'cashier' &&
          // El registro de abonos no se borra ni con el borrado total.
          row.entity_type !== 'customerPayment' &&
          cloudUpdatedAt < fullWipeAt
        ) {
          continue;
        }

        const incoming = {
          ...sanitizeCloudPayload(row.payload),
          id: row.record_id,
          updatedAt: cloudUpdatedAt,
          syncStatus: 'synced' as const,
          syncedAt,
        };

        const shouldApply = (
          local:
            | { syncStatus?: string; updatedAt?: string; createdAt?: string; openedAt?: string }
            | undefined
        ): boolean => {
          if (!local) return true;
          return shouldApplyCloudRecord({
            cloudUpdatedAt,
            localUpdatedAt: getRecordTimestamp(local),
            localSyncStatus: local.syncStatus,
            contentDiffers:
              stableStringify(local) !== stableStringify(incoming),
          });
        };

        switch (row.entity_type) {
          case 'branch': {
            const local = await db.branches.get(row.record_id);
            if (shouldApply(local)) {
              await db.branches.put(incoming as unknown as Branch);
              mergedCount += 1;
            }
            break;
          }
          case 'cashier': {
            const local = await db.cashiers.get(row.record_id);
            if (shouldApply(local)) {
              const incomingRole =
                row.payload.role === 'admin' ? ('admin' as const) : ('cashier' as const);
              await db.cashiers.put({
                ...(incoming as unknown as Cashier),
                userId,
                role: incomingRole,
              });
              mergedCount += 1;
            }
            break;
          }
          case 'product': {
            const local = await db.products.get(row.record_id);
            if (shouldApply(local)) {
              const incomingProduct = incoming as unknown as Product;
              const resolvedImageUrl =
                (typeof incomingProduct.imageUrl === 'string' && incomingProduct.imageUrl.trim()) ||
                (typeof incomingProduct.image_url === 'string' && incomingProduct.image_url.trim()) ||
                undefined;
              await db.products.put({
                ...incomingProduct,
                imageUrl: resolvedImageUrl,
                image_url: resolvedImageUrl,
              });
              mergedCount += 1;
            }
            break;
          }
          case 'customer': {
            const local = await db.customers.get(row.record_id);
            if (shouldApply(local)) {
              await db.customers.put(incoming as unknown as Customer);
              mergedCount += 1;
            }
            break;
          }
          case 'customerPayment': {
            // Append-only: si ya existe localmente, el contenido original
            // nunca se pisa; solo se marca sincronizado porque la nube
            // ya lo tiene. Si no existe, se inserta tal como bajó.
            const local = await db.customerPayments.get(row.record_id);
            const decision = shouldApplyLedgerFromCloud({ localExists: Boolean(local) });
            if (decision === 'insert') {
              await db.customerPayments.put(incoming as unknown as CustomerPaymentRecord);
              mergedCount += 1;
            } else if (local && local.syncStatus === 'pending') {
              await db.customerPayments.update(row.record_id, {
                syncStatus: 'synced',
                syncedAt,
              });
            }
            break;
          }
          case 'accountPayable': {
            const local = await db.accountsPayable.get(row.record_id);
            if (shouldApply(local)) { await db.accountsPayable.put(incoming as unknown as AccountPayable); mergedCount += 1; }
            break;
          }
          case 'sale': {
            const local = await db.sales.get(row.record_id);
            if (shouldApply(local)) {
              await db.sales.put(incoming as unknown as Sale);
              mergedCount += 1;
            }
            break;
          }
          case 'shift': {
            const local = await db.shifts.get(row.record_id);
            if (shouldApply(local)) {
              await db.shifts.put(incoming as unknown as Shift);
              mergedCount += 1;
            }
            break;
          }
          case 'stockTransfer': {
            const local = await db.stockTransfers.get(row.record_id);
            if (shouldApply(local)) {
              await db.stockTransfers.put(incoming as unknown as StockTransfer);
              mergedCount += 1;
            }
            break;
          }
          case 'supplierQuote': {
            const local = await db.supplierQuotes.get(row.record_id);
            if (shouldApply(local)) {
              await db.supplierQuotes.put(incoming as unknown as SupplierQuote);
              mergedCount += 1;
            }
            break;
          }
          case 'expense': {
            const local = await db.expenses.get(row.record_id);
            if (shouldApply(local)) {
              await db.expenses.put(incoming as unknown as Expense);
              mergedCount += 1;
            }
            break;
          }
          default:
            break;
        }
      }
    }
  );

  return mergedCount;
}

interface VersionGate {
  blocked: boolean;
  localVersion?: string;
  remoteVersion?: string;
}

/**
 * Una versión vieja no sube datos. La versión local es la guardada en
 * `pos_app_base_version` cuando el usuario aceptó la última actualización
 * (ver AppUpdateNotifier); la remota es la de `/version.json` publicado.
 * Primer arranque (sin versión guardada): se guarda la remota y no se
 * bloquea. Si no se puede leer version.json, no se bloquea: la protección
 * de bajar/comparar antes de subir sigue aplicando.
 */
async function checkVersionGate(): Promise<VersionGate> {
  try {
    if (typeof window === 'undefined' || typeof localStorage === 'undefined') {
      return { blocked: false };
    }
    const storedBase = localStorage.getItem('pos_app_base_version');
    const res = await fetch(`/version.json?t=${Date.now()}`, {
      cache: 'no-store',
      headers: { 'Cache-Control': 'no-cache, no-store, must-revalidate', Pragma: 'no-cache' },
    });
    if (!res.ok) return { blocked: false, localVersion: storedBase ?? undefined };
    const data = (await res.json()) as { version?: string };
    const remoteVersion = data?.version;
    if (!remoteVersion) return { blocked: false, localVersion: storedBase ?? undefined };
    if (!storedBase) {
      localStorage.setItem('pos_app_base_version', remoteVersion);
      return { blocked: false, localVersion: remoteVersion, remoteVersion };
    }
    return {
      blocked: isRemoteVersionNewer(storedBase, remoteVersion),
      localVersion: storedBase,
      remoteVersion,
    };
  } catch {
    return { blocked: false };
  }
}

async function fetchCloudRows(userId: string): Promise<CloudSyncRecordRow[]> {
  const pageSize = 1000;
  const rows: CloudSyncRecordRow[] = [];
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await supabase
      .from('sync_records')
      .select('user_id, entity_type, record_id, payload, deleted, updated_at')
      .eq('user_id', userId)
      .order('updated_at', { ascending: true })
      .order('record_id', { ascending: true })
      .range(from, from + pageSize - 1);
    if (error) throw new Error(error.message);
    const page = (data ?? []) as CloudSyncRecordRow[];
    rows.push(...page);
    if (page.length < pageSize) break;
  }
  return rows;
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([key]) => key !== 'syncStatus' && key !== 'syncedAt')
    .sort(([a], [b]) => a.localeCompare(b));
  return `{${entries.map(([key, val]) => `${JSON.stringify(key)}:${stableStringify(val)}`).join(',')}}`;
}

async function executeSyncQueue(options?: {
  userId?: string | null;
  pullFromCloud?: boolean;
  reconcileMissingLocal?: boolean;
}): Promise<SyncProcessResult> {
  const emptyBreakdown = { sales: 0, shifts: 0, stockTransfers: 0, expenses: 0, other: 0 };

  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return {
      ok: false,
      pushedCount: 0,
      pulledCount: 0,
      syncedCount: 0,
      syncedAt: null,
      reason: 'offline',
      breakdown: emptyBreakdown,
    };
  }

  const { user: sessionUser } = await getSafeSession();
  const userId = sessionUser?.id ?? options?.userId ?? null;
  if (!userId) {
    return {
      ok: false,
      pushedCount: 0,
      pulledCount: 0,
      syncedCount: 0,
      syncedAt: null,
      reason: 'unauthenticated',
      breakdown: emptyBreakdown,
    };
  }

  const now = new Date().toISOString();

  try {
    const [pendingFullWipeEntry, fullWipeAtEntry] = await Promise.all([
      db.settings.get('pendingFullCloudWipe'),
      db.settings.get('fullDataWipeAt'),
    ]);
    const fullWipeAt = fullWipeAtEntry?.value ?? null;

    // 0. Versión vieja: no sube nada. Solo baja lo nuevo de la nube para
    // ponerse al día; el trabajo local pendiente se conserva en IndexedDB
    // y se sincroniza después de actualizar la aplicación.
    const gate = await checkVersionGate();
    if (gate.blocked) {
      let pulledCount = 0;
      if (pendingFullWipeEntry?.value !== 'true') {
        const cloudRows = await fetchCloudRows(userId);
        pulledCount = await mergePulledRecordsIntoIndexedDB(cloudRows, now, userId, fullWipeAt);
      }
      return {
        ok: false,
        pushedCount: 0,
        pulledCount,
        syncedCount: pulledCount,
        syncedAt: null,
        reason: 'update-required',
        errorMessage: `Hay una versión nueva (${gate.remoteVersion}). Actualiza la aplicación antes de sincronizar; tu trabajo local queda guardado en este dispositivo.`,
        breakdown: emptyBreakdown,
      };
    }

    // Borrado total intencional pendiente: se aplica antes de bajar, como antes.
    if (pendingFullWipeEntry?.value === 'true') {
      const { error: remoteWipeError } = await supabase
        .from('sync_records')
        .delete()
        .eq('user_id', userId)
        .in('entity_type', FULL_WIPE_ENTITY_TYPES);
      if (remoteWipeError) throw new Error(remoteWipeError.message);
      await db.settings.delete('pendingFullCloudWipe');
    }

    // 1. Bajar y comparar ANTES de subir. Esto es lo que evita que una
    // copia vieja pise un pago, una desactivación o una eliminación nueva.
    // Los registros nuevos creados sin conexión no están en la nube, así
    // que el merge no los toca: se conservan y suben en el paso 2.
    const cloudRows = await fetchCloudRows(userId);
    const cloudByRecordId = new Map(cloudRows.map((row) => [row.record_id, row]));
    let pulledCount = 0;
    if (cloudRows.length > 0) {
      pulledCount += await mergePulledRecordsIntoIndexedDB(cloudRows, now, userId, fullWipeAt);
    }

    // Purga de la semilla demo confirmada (ID prod-01..08 o SKU + nombre
    // exactos, cualquier stock): se borra local y se sube tombstone
    // permanente por cada ID, incluidos duplicados. Mismo SKU con otro
    // nombre no entra en esta limpieza.
    const demoCloudIds = cloudRows
      .filter(
        (row) =>
          row.entity_type === 'product' &&
          !row.deleted &&
          isRecordObject(row.payload) &&
          isKnownDemoProduct({ ...(row.payload as unknown as Product), id: row.record_id })
      )
      .map((row) => row.record_id);
    const demoLocalProducts = (await db.products.toArray()).filter(isKnownDemoProduct);
    const demoIds = [...new Set([...demoCloudIds, ...demoLocalProducts.map((product) => product.id)])];
    if (demoLocalProducts.length > 0) {
      await db.transaction('rw', [db.products, db.syncQueue], async () => {
        for (const product of demoLocalProducts) {
          await db.products.delete(product.id);
          const existingDelete = await db.syncQueue
            .where('entityId')
            .equals(product.id)
            .filter((item) => item.operation === 'delete' && item.syncStatus === 'pending')
            .first();
          if (!existingDelete) {
            await db.syncQueue.put(
              buildSyncQueueItem({
                entityType: 'product',
                entityId: product.id,
                operation: 'delete',
                summary: `Eliminar producto demo: ${product.sku} — ${product.name}`,
                timestamp: now,
              })
            );
          }
        }
      });
    }

    // 2. Releer pendientes DESPUÉS del merge: los pendientes viejos que la
    // nube ya superó quedaron reemplazados por la copia nueva y ya no
    // figuran como pendientes, así que no se vuelven a subir.
    const [
      pendingSales,
      pendingShifts,
      pendingTransfers,
      pendingExpenses,
      pendingCustomers,
      pendingCustomerPayments,
      pendingAccountsPayable,
      pendingProducts,
      pendingBranches,
      pendingCashiers,
      pendingQuotes,
      pendingQueue,
      localSettings,
    ] = await Promise.all([
      db.sales.where('syncStatus').equals('pending').toArray(),
      db.shifts.where('syncStatus').equals('pending').toArray(),
      db.stockTransfers.where('syncStatus').equals('pending').toArray(),
      db.expenses.where('syncStatus').equals('pending').toArray(),
      db.customers.where('syncStatus').equals('pending').toArray(),
      db.customerPayments.where('syncStatus').equals('pending').toArray(),
      db.accountsPayable.where('syncStatus').equals('pending').toArray(),
      db.products.where('syncStatus').equals('pending').toArray(),
      db.branches.where('syncStatus').equals('pending').toArray(),
      db.cashiers.where('syncStatus').equals('pending').toArray(),
      db.supplierQuotes.where('syncStatus').equals('pending').toArray(),
      db.syncQueue.where('syncStatus').equals('pending').toArray(),
      getLocalBusinessSettings(),
    ]);

    type CandidateRow = CloudSyncRecordRow & { localSyncStatus?: string };
    const candidateRows: CandidateRow[] = [];
    const appendPending = <
      T extends { id: string; updatedAt?: string; createdAt?: string; openedAt?: string },
    >(
      entityType: SyncEntityType,
      items: T[]
    ) => {
      items.forEach((item) => {
        candidateRows.push({
          user_id: userId,
          entity_type: entityType,
          record_id: item.id,
          payload: { ...item, syncStatus: 'synced', syncedAt: now } as unknown as Record<
            string,
            unknown
          >,
          deleted: false,
          updated_at: item.updatedAt || item.createdAt || item.openedAt || now,
          localSyncStatus: 'pending',
        });
      });
    };

    appendPending('branch', pendingBranches);
    appendPending(
      'cashier',
      pendingCashiers.filter((c) => !c.userId || c.userId === userId).map((c) => ({ ...c, userId }))
    );
    appendPending('product', pendingProducts.filter((product) => !isKnownDemoProduct(product)));
    appendPending('customer', pendingCustomers);
    appendPending('customerPayment', pendingCustomerPayments);
    appendPending('accountPayable', pendingAccountsPayable);
    appendPending('sale', pendingSales);
    appendPending('shift', pendingShifts);
    appendPending('stockTransfer', pendingTransfers);
    appendPending('supplierQuote', pendingQuotes);
    appendPending('expense', pendingExpenses);

    // Tombstones de borrado: solo suben si el borrado es más nuevo que la nube.
    [...pendingQueue]
      .filter(
        (item) =>
          item.operation === 'delete' &&
          item.entityType !== 'businessSettings' &&
          // El registro de abonos no se borra: nunca sube un tombstone suyo.
          item.entityType !== 'customerPayment'
      )
      .sort((a, b) => (a.timestamp || '').localeCompare(b.timestamp || ''))
      .forEach((item) => {
        candidateRows.push({
          user_id: userId,
          entity_type: item.entityType,
          record_id: item.entityId,
          payload: { id: item.entityId, deleted: true },
          deleted: true,
          updated_at: item.timestamp || now,
          localSyncStatus: 'pending',
        });
      });

    for (const demoId of demoIds) {
      candidateRows.push({
        user_id: userId,
        entity_type: 'product',
        record_id: demoId,
        payload: { id: demoId, deleted: true },
        deleted: true,
        updated_at: now,
        localSyncStatus: 'pending',
      });
    }

    // Anti-entropía segura: una copia ya sincronizada nunca se re-sube por
    // faltar en la nube ni por tener fecha mayor. Eso resucitaba demo y
    // precios viejos desde otro dispositivo, sobre todo en sync manual.
    // Solo se siembra todo si la nube está vacía; el trabajo real pendiente
    // ya entró arriba como candidato. Excepción append-only: abonos.
    // nuevos que la nube y con contenido distinto se re-suben, para reparar
    // una nube que quedó vieja. En la primera sincronización (nube vacía)
    // se siembra todo lo local, como antes.
    const allLocalRows = deduplicateSyncRows(await buildAllLocalSyncRows(userId, now));
    for (const row of allLocalRows) {
      const cloud = cloudByRecordId.get(row.record_id);
      if (row.entity_type === 'customerPayment') {
        if (!cloud || cloud.deleted) {
          candidateRows.push({ ...row, localSyncStatus: 'synced' });
        }
        continue;
      }
      if (cloudRows.length === 0 && !demoIds.includes(row.record_id)) {
        candidateRows.push({ ...row, localSyncStatus: 'synced' });
      }
    }

    // Solo se sube lo nuevo o lo más nuevo que la nube. Lo demás se descarta
    // como copia vieja: gana la nube y no se pisa nada.
    const candidateStatusById = new Map<string, string | undefined>();
    for (const row of candidateRows) {
      const previous = candidateStatusById.get(row.record_id);
      if (previous !== 'pending') candidateStatusById.set(row.record_id, row.localSyncStatus);
    }
    const deduplicatedCandidates = deduplicateSyncRows(candidateRows).map((row) => ({
      ...row,
      localSyncStatus: candidateStatusById.get(row.record_id),
    }));
    const rowsToPush = deduplicatedCandidates.filter((row) => {
      const cloud = cloudByRecordId.get(row.record_id);
      if (row.entity_type === 'customerPayment') {
        // Solo sube si no está en la nube, o para restaurar el registro
        // si en la nube quedó un tombstone: el abono no se borra.
        return !cloud || Boolean(cloud.deleted);
      }
      if (row.deleted && demoIds.includes(row.record_id)) return true;
      const decision = decidePush(row.updated_at, cloud, row.localSyncStatus);
      return decision === 'push-new' || decision === 'push-newer';
    });
    const discardedStaleRows = deduplicatedCandidates.filter(
      (row) => !rowsToPush.includes(row)
    );

    let confirmedRowsPushed = 0;
    if (rowsToPush.length > 0) {
      confirmedRowsPushed = await upsertSyncRecordsInBatches(
        rowsToPush.map(({ localSyncStatus: _localSyncStatus, ...row }) => row),
        userId
      );
    }

    // 3. Configuración del negocio con la misma regla: solo sube si es más
    // nueva que la nube; si la nube es más nueva, baja.
    const { data: cloudSettingsData, error: cloudSettingsError } = await supabase
      .from('business_settings')
      .select('user_id, business_name, rif, phone, address, exchange_rate, updated_at')
      .eq('user_id', userId)
      .maybeSingle();
    if (cloudSettingsError) throw new Error(cloudSettingsError.message);

    const cloudSettings = cloudSettingsData as CloudBusinessSettingsRow | null;
    let settingsPushed = false;
    let settingsPulled = false;

    if (!cloudSettings || localSettings.updatedAt > cloudSettings.updated_at) {
      const { error: upsertSettingsError } = await supabase.from('business_settings').upsert(
        {
          user_id: userId,
          business_name: localSettings.businessName,
          rif: localSettings.rif,
          phone: localSettings.phone,
          address: localSettings.address,
          exchange_rate: localSettings.exchangeRate,
          updated_at: localSettings.syncStatus === 'pending' ? localSettings.updatedAt : now,
        },
        { onConflict: 'user_id' }
      );
      if (upsertSettingsError) throw new Error(upsertSettingsError.message);
      await saveLocalBusinessSettings({ ...localSettings, syncStatus: 'synced', syncedAt: now });
      settingsPushed = localSettings.syncStatus === 'pending' || !cloudSettings;
    } else if (cloudSettings.updated_at > localSettings.updatedAt) {
      const parsedCloudRate = Number(cloudSettings.exchange_rate);
      const validRate =
        Number.isFinite(parsedCloudRate) && parsedCloudRate > 0
          ? parsedCloudRate
          : localSettings.exchangeRate;
      await saveLocalBusinessSettings({
        businessName: cloudSettings.business_name || localSettings.businessName,
        rif: cloudSettings.rif ?? '',
        phone: cloudSettings.phone ?? '',
        address: cloudSettings.address ?? '',
        exchangeRate: validRate,
        updatedAt: cloudSettings.updated_at,
        syncStatus: 'synced',
        syncedAt: now,
      });
      settingsPulled = true;
      pulledCount += 1;
    } else if (localSettings.syncStatus === 'pending') {
      await saveLocalBusinessSettings({ ...localSettings, syncStatus: 'synced', syncedAt: now });
    }

    // 4. Marcar sincronizado solo lo subido o descartado por viejo, y solo
    // si nadie lo volvió a tocar mientras sincronizaba.
    const settledRows = [...rowsToPush, ...discardedStaleRows].filter((row) => !row.deleted);
    if (settledRows.length > 0 || pendingQueue.length > 0) {
      await db.transaction(
        'rw',
        [
          db.sales,
          db.shifts,
          db.stockTransfers,
          db.expenses,
          db.customers,
          db.customerPayments,
          db.accountsPayable,
          db.products,
          db.branches,
          db.cashiers,
          db.supplierQuotes,
          db.syncQueue,
          db.settings,
        ],
        async () => {
          for (const row of settledRows) {
            const table = localTableForEntity(row.entity_type);
            if (!table) continue;
            const current = await table.get(row.record_id);
            if (current && getRecordTimestamp(current) === row.updated_at) {
              await table.update(row.record_id, { syncStatus: 'synced', syncedAt: now });
            }
          }
          await Promise.all(
            pendingQueue.map((item) =>
              db.syncQueue.update(item.id, { syncStatus: 'synced', syncedAt: now })
            )
          );
          await db.settings.put({ key: 'lastSyncedAt', value: now });
        }
      );
    }

    // 5. Tras bajar y mergear, la deuda real está en las ventas locales:
    // se repara cualquier saldo de cliente que haya quedado viejo.
    const repairedCustomers = await repairCustomerBalancesFromSales(userId, now);

    await db.settings.put({ key: 'lastSyncedAt', value: now });

    const otherCount =
      pendingCustomers.length +
      pendingCustomerPayments.length +
      repairedCustomers +
      pendingQuotes.length +
      pendingBranches.length +
      pendingCashiers.length +
      (settingsPushed ? 1 : 0) +
      pendingQueue.filter((q) => q.operation === 'delete' || q.entityType === 'product').length;

    const pushedCount = confirmedRowsPushed + (settingsPushed ? 1 : 0) + repairedCustomers;
    const totalSynced = pushedCount + pulledCount;

    return {
      ok: true,
      pushedCount,
      pulledCount,
      syncedCount: totalSynced,
      syncedAt: now,
      reason: totalSynced === 0 ? 'empty' : undefined,
      diagnostics: {
        cloudRows: cloudRows.length,
        discardedStaleCount: discardedStaleRows.length,
        duplicateSkuGroups: findDuplicateSkuGroups(await db.products.toArray()).length,
        demoCleanedCount: demoIds.filter((id) => !cloudByRecordId.get(id)?.deleted).length,
      },
      breakdown: {
        sales: pendingSales.length,
        shifts: pendingShifts.length,
        stockTransfers: pendingTransfers.length,
        expenses: pendingExpenses.length,
        other: otherCount,
      },
    };
  } catch (err) {
    const errorMessage =
      err instanceof Error ? err.message : 'Error de red al sincronizar con Supabase.';
    return {
      ok: false,
      pushedCount: 0,
      pulledCount: 0,
      syncedCount: 0,
      syncedAt: null,
      reason: 'error',
      errorMessage,
      breakdown: emptyBreakdown,
    };
  }
}

export async function processSyncQueue(options?: {
  userId?: string | null;
  pullFromCloud?: boolean;
  reconcileMissingLocal?: boolean;
}): Promise<SyncProcessResult> {
  if (activeSyncPromise) {
    return activeSyncPromise;
  }

  activeSyncPromise = executeSyncQueue(options).finally(() => {
    activeSyncPromise = null;
  });

  return activeSyncPromise;
}

/**
 * Optional Supabase Realtime subscription so changes from another device
 * automatically trigger a local IndexedDB refresh when online.
 */
export function subscribeToCloudChanges(userId: string, onRemoteChange: () => void): () => void {
  if (!isSupabaseConfigured || !UUID_REGEX.test(userId)) {
    return () => {};
  }
  try {
    const channel = supabase
      .channel(`pos_262_sync_${userId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'sync_records',
          filter: `user_id=eq.${userId}`,
        },
        () => {
          onRemoteChange();
        }
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'business_settings',
          filter: `user_id=eq.${userId}`,
        },
        () => {
          onRemoteChange();
        }
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  } catch {
    return () => {};
  }
}

/**
 * Full blank-slate wipe for the authenticated account (`user_id`):
 * Permanently deletes all operational, catalog, and contact records
 * (products/stock, customers, sales, receivables, shifts/closings, stock transfers,
 * supplier quotes, fixed/variable expenses, old branches, and pending sync queue)
 * locally in IndexedDB/localStorage AND in Supabase `sync_records`,
 * while strictly preserving the user account (`auth.users`), `public.subscriptions`,
 * and internal users, leaving only 1 clean principal branch without demo data.
 */
export async function resetAllUserData(userId: string | null): Promise<{
  ok: boolean;
  cloudCleared: boolean;
  errorMessage?: string;
}> {
  const now = new Date().toISOString();
  const { user: sessionUser } = await getSafeSession();
  const effectiveUserId = sessionUser?.id ?? userId;

  const cleanBranch: Branch = {
    ...CLEAN_PRIMARY_BRANCH,
    updatedAt: now,
    syncStatus: effectiveUserId ? 'pending' : 'synced',
  };

  let cloudCleared = false;
  let errorMessage: string | undefined;

  if (effectiveUserId && typeof navigator !== 'undefined' && navigator.onLine) {
    try {
      const { error: deleteError } = await supabase
        .from('sync_records')
        .delete()
        .eq('user_id', effectiveUserId)
        .in('entity_type', FULL_WIPE_ENTITY_TYPES);

      if (deleteError) {
        errorMessage = deleteError.message;
      } else {
        // Persist ONLY the 1 clean principal branch in Supabase so future syncs know the cloud is intentionally blank
        const cleanBranchRow: CloudSyncRecordRow = {
          user_id: effectiveUserId,
          entity_type: 'branch',
          record_id: cleanBranch.id,
          payload: { ...cleanBranch, syncStatus: 'synced', syncedAt: now } as unknown as Record<
            string,
            unknown
          >,
          deleted: false,
          updated_at: now,
        };
        await upsertSyncRecordsInBatches([cleanBranchRow], effectiveUserId);
        cleanBranch.syncStatus = 'synced';
        cleanBranch.syncedAt = now;
        cloudCleared = true;
      }
    } catch (err) {
      errorMessage =
        err instanceof Error
          ? err.message
          : 'No se pudo limpiar la nube ahora. Los datos locales fueron borrados y la nube se limpiará al reconectar.';
    }
  }

  const existingCashiers = await db.cashiers.toArray();
  const updatedCashiers = existingCashiers.map((cashier) => ({
    ...cashier,
    branchId: cleanBranch.id,
    updatedAt: now,
    syncStatus: effectiveUserId ? ('pending' as const) : ('synced' as const),
  }));

  await db.transaction(
    'rw',
    [
      db.products,
      db.customers,
      db.sales,
      db.shifts,
      db.stockTransfers,
      db.supplierQuotes,
      db.accountsPayable,
      db.expenses,
      db.syncQueue,
      db.branches,
      db.cashiers,
      db.settings,
    ],
    async () => {
      await Promise.all([
        db.products.clear(),
        db.customers.clear(),
        db.sales.clear(),
        db.shifts.clear(),
        db.stockTransfers.clear(),
        db.supplierQuotes.clear(),
        db.accountsPayable.clear(),
        db.expenses.clear(),
        db.syncQueue.clear(),
        db.branches.clear(),
      ]);

      await db.branches.put(cleanBranch);

      if (updatedCashiers.length > 0) {
        await db.cashiers.bulkPut(updatedCashiers);
      }

      const settingEntries = [
        { key: 'fullDataWipeAt', value: now },
        { key: 'operationalResetCompleted', value: now },
        { key: 'activeBranchId', value: cleanBranch.id },
      ];
      if (effectiveUserId && !cloudCleared) {
        settingEntries.push({ key: 'pendingFullCloudWipe', value: 'true' });
      }
      await db.settings.bulkPut(settingEntries);

      if (!effectiveUserId || cloudCleared) {
        await db.settings.delete('pendingFullCloudWipe');
      }
      await db.settings.delete('lastSyncedAt');
    }
  );

  // Sync updated cashier branch pointers cleanly if online
  if (effectiveUserId && cloudCleared && updatedCashiers.length > 0) {
    try {
      const cashierRows: CloudSyncRecordRow[] = updatedCashiers.map((c) => ({
        user_id: effectiveUserId,
        entity_type: 'cashier',
        record_id: c.id,
        payload: { ...c, userId: effectiveUserId, syncStatus: 'synced', syncedAt: now } as unknown as Record<
          string,
          unknown
        >,
        deleted: false,
        updated_at: now,
      }));
      await upsertSyncRecordsInBatches(cashierRows, effectiveUserId);
      await db.transaction('rw', db.cashiers, async () => {
        await Promise.all(
          updatedCashiers.map((c) =>
            db.cashiers.update(c.id, { userId: effectiveUserId, syncStatus: 'synced', syncedAt: now })
          )
        );
      });
    } catch {
      // Cashiers stay pending until next sync
    }
  }

  writeFullWipeLocalMarker(effectiveUserId, now);

  return {
    ok: !errorMessage,
    cloudCleared,
    errorMessage,
  };
}

export const resetOperationalData = resetAllUserData;

export function formatSyncEntityLabel(entityType: SyncEntityType): string {
  switch (entityType) {
    case 'sale':
      return 'Venta';
    case 'shift':
      return 'Turno';
    case 'stockTransfer':
      return 'Stock / Traslado';
    case 'expense':
      return 'Gasto';
    case 'customer':
      return 'Cliente';
    case 'product':
      return 'Producto';
    case 'supplierQuote':
      return 'Proveedor';
    case 'branch':
      return 'Sucursal';
    case 'cashier':
      return 'Usuario interno';
    case 'customerPayment':
      return 'Abono de cliente';
    case 'accountPayable':
      return 'Cuenta por pagar';
    case 'businessSettings':
      return 'Configuración';
  }
}

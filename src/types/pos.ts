export type CurrencyMode = 'USD' | 'VES';

export type SaleType = 'cash' | 'credit';

export type SyncStatus = 'pending' | 'synced';

export type CloudSyncState =
  | 'synced'
  | 'syncing'
  | 'pending'
  | 'offline'
  | 'local'
  | 'error';

export type SyncEntityType =
  | 'sale'
  | 'shift'
  | 'stockTransfer'
  | 'expense'
  | 'customer'
  | 'product'
  | 'supplierQuote'
  | 'branch'
  | 'cashier'
  | 'customerPayment'
  | 'accountPayable'
  | 'businessSettings';

export interface ExtraChargeOption {
  id: string;
  name: string;
  ratePercent: number;
  enabled: boolean;
}

export interface BusinessSettings {
  businessName: string;
  rif: string;
  phone: string;
  address: string;
  exchangeRate: number;
  exchangeRateMode?: 'auto' | 'manual';
  exchangeRateUpdatedAt?: string;
  customHeader?: string;
  customFooter?: string;
  showCustomerInfo?: boolean;
  showItemLines?: boolean;
  showUsdReference?: boolean;
  showBsTotal?: boolean;
  showPaymentMethod?: boolean;
  showOrderNote?: boolean;
  showBranchName?: boolean;
  showExchangeRateLine?: boolean;
  extraCharges?: ExtraChargeOption[];
  enabledPaymentMethods?: Record<string, boolean>;
  updatedAt: string;
  syncStatus: SyncStatus;
  syncedAt?: string;
}

export interface SubscriptionRecord {
  userId: string;
  plan: string;
  status: string;
  expiresAt: string;
}

export type SubscriptionAccessStatus =
  | 'idle'
  | 'loading'
  | 'active'
  | 'expired';

export interface SubscriptionState {
  accessStatus: SubscriptionAccessStatus;
  record: SubscriptionRecord | null;
  daysRemaining: number | null;
  hoursRemaining: number | null;
  showRenewalBanner: boolean;
  planLabel: string;
  isTrial: boolean;
  fromCache: boolean;
  checkedAt: string | null;
  errorMessage?: string;
}

export type SyncOperationType =
  | 'create'
  | 'update'
  | 'delete'
  | 'open'
  | 'close'
  | 'load'
  | 'transfer';

export type StockMovementType = 'load' | 'transfer';

export type ExpenseType = 'fixed' | 'variable';

export type ReportPeriod = 'today' | 'week' | 'month' | 'all';

export type PaymentMethod =
  | 'Efectivo Bs'
  | 'Pago Móvil'
  | 'Biopago'
  | 'Punto de Venta'
  | 'Efectivo Divisa $'
  | 'Binance USDT'
  | 'Cashea'
  | 'casheaManual'
  | 'Cashea manual'
  | 'Cashea Manual';

export interface SyncQueueItem {
  id: string;
  entityType: SyncEntityType;
  entityId: string;
  operation: SyncOperationType;
  summary: string;
  timestamp: string;
  syncStatus: SyncStatus;
  syncedAt?: string;
}

export interface Branch {
  id: string;
  name: string;
  code: string;
  address: string;
  phone: string;
  isActive: boolean;
  updatedAt?: string;
  syncStatus: SyncStatus;
  syncedAt?: string;
}

export interface CashierPermissions {
  allowCreditSales: boolean;
  viewInventory: boolean;
  editInventory: boolean;
  viewReports: boolean;
  editOrDeleteSales: boolean;
  manageCosting: boolean;
  deleteShifts: boolean;
}

export interface Cashier {
  id: string;
  userId?: string;
  name: string;
  pin: string;
  role: 'admin' | 'cashier';
  branchId: string;
  permissions?: CashierPermissions;
  isActive: boolean;
  createdAt?: string;
  updatedAt?: string;
  syncStatus?: SyncStatus;
  syncedAt?: string;
}

export interface Product {
  id: string;
  sku: string;
  barcode?: string;
  name: string;
  category: string;
  priceUsd: number;
  costUsd: number;
  taxExempt?: boolean;
  unit: string;
  minStock: number;
  stockByBranch: Record<string, number>;
  imageUrl?: string;
  image_url?: string;
  updatedAt?: string;
  syncStatus: SyncStatus;
  syncedAt?: string;
}

export interface Customer {
  id: string;
  name: string;
  documentId: string;
  phone?: string;
  address?: string;
  notes?: string;
  creditLimitUsd: number;
  balanceUsd: number;
  createdAt: string;
  updatedAt?: string;
  syncStatus: SyncStatus;
  syncedAt?: string;
}

export interface CartItem {
  productId: string;
  sku: string;
  name: string;
  unit: string;
  priceUsd: number;
  costUsd: number;
  quantity: number;
  taxExempt?: boolean;
}

export interface Shift {
  id: string;
  branchId: string;
  branchName: string;
  cashierId: string;
  cashierName: string;
  cashierRole: 'admin' | 'manager' | 'cashier';
  openedAt: string;
  closedAt?: string;
  updatedAt?: string;
  openingFundUsd: number;
  openingFundVes: number;
  openingNote?: string;
  expectedCashUsd?: number;
  expectedCashVes?: number;
  digitalTotalUsd?: number;
  creditTotalUsd?: number;
  salesCount?: number;
  countedCashUsd?: number;
  countedCashVes?: number;
  diffUsd?: number;
  diffVes?: number;
  closingNote?: string;
  status: 'open' | 'closed';
  syncStatus: SyncStatus;
  syncedAt?: string;
}

export interface StockTransfer {
  id: string;
  type: StockMovementType;
  productId: string;
  productName: string;
  productSku: string;
  fromBranchId?: string;
  fromBranchName?: string;
  toBranchId: string;
  toBranchName: string;
  quantity: number;
  cashierId: string;
  cashierName: string;
  notes?: string;
  createdAt: string;
  updatedAt?: string;
  syncStatus: SyncStatus;
  syncedAt?: string;
}

export interface SupplierQuote {
  id: string;
  supplierName: string;
  supplierPhone?: string;
  productId: string;
  productName: string;
  productSku: string;
  bulkCostUsd: number;
  unitsPerBulk: number;
  unitCostUsd: number;
  notes?: string;
  updatedAt: string;
  syncStatus: SyncStatus;
  syncedAt?: string;
}

export interface Expense {
  id: string;
  branchId: string;
  branchName: string;
  type: ExpenseType;
  category: string;
  description: string;
  amountUsd: number;
  amountVes: number;
  exchangeRate: number;
  expenseDate: string;
  cashierId: string;
  cashierName: string;
  notes?: string;
  createdAt: string;
  updatedAt?: string;
  syncStatus: SyncStatus;
  syncedAt?: string;
}

export interface SalePayment {
  method: PaymentMethod;
  amountUsd: number;
  amountVes: number;
  reference?: string;
  /** Registro permanente de abono al que pertenece este pago (v1.0.4+). */
  ledgerId?: string;
  /** Fecha/hora del abono. Los pagos viejos no la tienen: no se inventa. */
  createdAt?: string;
  kind?: CustomerPaymentKind;
  note?: string;
}

export type CustomerPaymentKind =
  | 'abono'
  | 'cashea_pago_comercio'
  | 'correccion_saldo_viejo'
  | 'reversion';

export interface CustomerPaymentAllocation {
  saleId: string;
  receiptNumber: string;
  amountUsd: number;
}

/**
 * Registro permanente e inmutable de un abono/pago de cliente.
 * Nunca se edita ni se borra: un error se corrige con un registro
 * nuevo de tipo 'reversion' que apunta al original (reversalOfId).
 * updatedAt es igual a createdAt siempre; solo cambia syncStatus.
 */
export interface CustomerPaymentRecord {
  id: string;
  customerId: string;
  customerName: string;
  kind: CustomerPaymentKind;
  amountUsd: number;
  amountVes: number;
  exchangeRate: number;
  method: PaymentMethod;
  reference?: string;
  note?: string;
  cashierId?: string;
  cashierName?: string;
  branchId?: string;
  branchName?: string;
  allocations: CustomerPaymentAllocation[];
  balanceAfterUsd: number;
  reversalOfId?: string;
  reversalReason?: string;
  createdAt: string;
  updatedAt: string;
  syncStatus: SyncStatus;
  syncedAt?: string;
}

export interface AccountPayablePayment {
  id: string; amountUsd: number; createdAt: string; note?: string;
}
export interface AccountPayable {
  id: string; supplierName: string; reference?: string; lotId?: string;
  issueDate: string; dueDate?: string; totalUsd: number;
  payments: AccountPayablePayment[]; source: 'manual' | 'lot';
  createdAt: string; updatedAt: string; syncStatus: SyncStatus; syncedAt?: string;
}
export interface Sale {
  id: string;
  receiptNumber: string;
  branchId: string;
  branchName: string;
  cashierId: string;
  cashierName: string;
  shiftId?: string;
  customerId: string;
  customerName: string;
  customerPhone?: string;
  saleType: SaleType;
  items: CartItem[];
  exchangeRate: number;
  subtotalUsd: number;
  taxRate: number;
  taxUsd: number;
  totalUsd: number;
  totalVes: number;
  paidUsd: number;
  pendingUsd: number;
  changeUsd: number;
  payments: SalePayment[];
  extraCharges?: Array<{
    id: string;
    name: string;
    ratePercent: number;
    amountUsd: number;
  }>;
  notes?: string;
  dueDate?: string;
  createdAt: string;
  updatedAt?: string;
  syncStatus: SyncStatus;
  syncedAt?: string;
}

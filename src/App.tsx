import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  Banknote,
  BarChart3,
  Calculator,
  Check,
  CheckCircle2,
  ChevronDown,
  Clock,
  Cloud,
  CloudOff,
  Copy,
  CreditCard,
  Download,
  History,
  Lock,
  Menu,
  Moon,
  MessageCircle,
  Minus,
  Plus,
  Pencil,
  RefreshCw,
  ScanBarcode,
  Search,
  Settings,
  ShieldCheck,
  ShoppingCart,
  SlidersHorizontal,
  Smartphone,
  Store,
  Sun,
  TrendingUp,
  Trash2,
  UserCheck,
  UserPlus,
  Users,
  Volume2,
  VolumeX,
  Warehouse,
  Wallet,
  WifiOff,
  X,
  Truck,
} from 'lucide-react';
import type { User } from '@supabase/supabase-js';
import {
  CLEAN_PRIMARY_BRANCH,
  DEFAULT_BUSINESS_SETTINGS,
  DEFAULT_ENABLED_PAYMENT_METHODS,
  db,
  getLocalBusinessSettings,
  isolateLocalDatabaseForUser,
  saveLocalBusinessSettings,
} from './db/posDb';
import type { ExtraChargeOption } from './types/pos';
import { getSafeSession, supabase } from './lib/supabase';
import {
  buildSyncQueueItem,
  computePendingSyncSummary,
  formatSyncEntityLabel,
  processSyncQueue,
  resetAllUserData,
  subscribeToCloudChanges,
} from './services/syncQueue';
import { CashierLoginModal, ShiftManager } from './components/ShiftManager';
import { InternalUserOnboarding } from './components/InternalUserOnboarding';
import { InventoryManager } from './components/InventoryManager';
import { InventoryValuationPanel } from './components/InventoryValuationPanel';
import { ReportsManager } from './components/ReportsManager';
import { AnalyticsDashboard } from './components/AnalyticsDashboard';
import { CostingManager } from './components/CostingManager';
import { PurchasesManager } from './components/PurchasesManager';
import { ServicesManager } from './components/ServicesManager';
import { CloudAuthScreen } from './components/CloudAuthScreen';
import { SettingsManager } from './components/SettingsManager';
import { SubscriptionLockScreen } from './components/SubscriptionLockScreen';
import { SubscriptionsAdminManager } from './components/SubscriptionsAdminManager';
import {
  clearPasswordRecoveryUrl,
  hasPasswordRecoveryUrlParams,
  PasswordRecoveryModal,
} from './components/PasswordRecoveryModal';
import { CustomersModule } from './components/CustomersModule';
import { AccountsManager } from './components/AccountsManager';
import { PriceCheckerView } from './components/PriceCheckerView';
import { ProductImageBox } from './components/ProductImageBox';
import { AppUpdateNotifier } from './components/AppUpdateNotifier';
import { findKnownDemoProducts } from './utils/productDuplicates';
import { hasCatalogUrlParam, WebCatalogView } from './components/WebCatalogView';
import { CartDecimalQtyInput, WeightQuantityModal } from './components/WeightQuantityModal';
import { triggerFlyToCart } from './utils/flyToCart';
import { calculateCartTotals, cartPriceUsdFromInput, roundPriceUsd } from './utils/cartPricing';
import {
  getInitialSoundEnabled,
  persistSoundEnabled,
  playAddToCartSound,
  playCashRegisterSound,
  primePosAudio,
} from './utils/posSounds';
import {
  formatQuantity,
  getQuantityStep,
  isWeightOrVolumeUnit,
  roundQty,
} from './utils/quantityUnits';
import {
  buildSubscriptionRenewalWhatsAppUrl,
  createInitialSubscriptionState,
  evaluateSubscriptionRecord,
  fetchAndEvaluateSubscription,
  subscribeToSubscriptionChanges,
} from './services/subscription';
import { isSuperAdminEmail } from './services/subscriptionAdmin';
import {
  getEffectivePermissions,
  isAdminUser,
  normalizeCashierPermissions,
} from './services/permissions';
import type {
  AccountPayable,
  Branch,
  BusinessSettings,
  CartItem,
  Cashier,
  CashierPermissions,
  CloudSyncState,
  CurrencyMode,
  Customer,
  CustomerPaymentRecord,
  Expense,
  ExpenseType,
  PaymentMethod,
  Product,
  Sale,
  SalePayment,
  SaleType,
  Shift,
  StockTransfer,
  SubscriptionState,
  SupplierQuote,
  SyncQueueItem,
} from './types/pos';

type WorkspaceTab =
  | 'pos'
  | 'shifts'
  | 'valuation'
  | 'inventory'
  | 'customers'
  | 'priceChecker'
  | 'webCatalog'
  | 'reports'
  | 'analytics'
  | 'costing'
  | 'purchases'
  | 'accounts'
  | 'services'
  | 'settings'
  | 'subscriptions';

const RATE_STORAGE_KEY = 'pos_262_exchange_rate';
const LAST_PAYMENT_METHOD_STORAGE_KEY = 'pos_262_last_payment_method';

const PAYMENT_METHODS: Array<{
  method: PaymentMethod;
  currency: CurrencyMode;
  requiresRef: boolean;
}> = [
  { method: 'Efectivo Bs', currency: 'VES', requiresRef: false },
  { method: 'Pago Móvil', currency: 'VES', requiresRef: true },
  { method: 'Biopago', currency: 'VES', requiresRef: true },
  { method: 'Punto de Venta', currency: 'VES', requiresRef: true },
  { method: 'Efectivo Divisa $', currency: 'USD', requiresRef: false },
  { method: 'Binance USDT', currency: 'USD', requiresRef: true },
  { method: 'Cashea Manual', currency: 'USD', requiresRef: false },
];

const getInitialLastPaymentMethod = (): PaymentMethod => {
  try {
    const saved = localStorage.getItem(LAST_PAYMENT_METHOD_STORAGE_KEY);
    if (saved && PAYMENT_METHODS.some((pm) => pm.method === saved)) {
      return saved as PaymentMethod;
    }
  } catch {
    // Ignore storage errors
  }
  return 'Efectivo Bs';
};

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

const round2 = (value: number): number => Math.round((value + Number.EPSILON) * 100) / 100;

const formatUsd = (amount: number): string =>
  `$${amount.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

const formatVes = (amount: number): string =>
  `Bs ${amount.toLocaleString('es-VE', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

const formatCustomerName = (name?: string): string => {
  const trimmed = (name || '').trim();
  if (!trimmed || trimmed.toLowerCase() === 'consumidor final') return 'Cliente';
  return trimmed;
};

function buildWhatsAppReceiptText(sale: Sale, business?: BusinessSettings): string {
  const dateLabel = new Date(sale.createdAt).toLocaleString('es-VE', {
    dateStyle: 'short',
    timeStyle: 'short',
  });
  const businessTitle = business?.businessName || 'Pos 262';
  const lines: string[] = [];

  if (business?.customHeader) {
    lines.push(business.customHeader);
    lines.push('------------------------------');
  }

  const headerTitle = business?.showBranchName !== false
    ? `*${businessTitle} — ${sale.branchName}*`
    : `*${businessTitle}*`;
  lines.push(headerTitle);
  if (business?.rif) lines.push(`RIF: ${business.rif}`);
  if (business?.address) lines.push(`Dirección: ${business.address}`);
  if (business?.phone) lines.push(`Teléfono: ${business.phone}`);
  lines.push(`Recibo: ${sale.receiptNumber}`);
  lines.push(`Fecha: ${dateLabel}`);
  lines.push(`Cajero: ${sale.cashierName}`);
  if (business?.showCustomerInfo !== false) {
    lines.push(`Cliente: ${formatCustomerName(sale.customerName)}`);
  }
  lines.push(`Modalidad: ${sale.saleType === 'cash' ? 'Contado' : 'Crédito'}`);
  if (business?.showExchangeRateLine !== false) {
    lines.push(`Tasa aplicada: Bs ${sale.exchangeRate.toFixed(2)} / $`);
  }
  lines.push('------------------------------');

  if (business?.showItemLines !== false) {
    sale.items.forEach((item) => {
      const lineUsdExact = item.priceUsd * item.quantity;
      const lineUsd = round2(lineUsdExact);
      const lineVes = round2(lineUsdExact * sale.exchangeRate);
      const qtyText = isWeightOrVolumeUnit(item.unit)
        ? `${formatQuantity(item.quantity)} ${item.unit} x ${item.name}`
        : `${formatQuantity(item.quantity)}x ${item.name}`;
      lines.push(qtyText);
      const priceParts: string[] = [];
      if (business?.showUsdReference !== false) priceParts.push(formatUsd(lineUsd));
      if (business?.showBsTotal !== false) priceParts.push(formatVes(lineVes));
      lines.push(`   ${priceParts.join(' / ') || formatUsd(lineUsd)}`);
    });
    lines.push('------------------------------');
  }

  lines.push(`Subtotal: ${formatUsd(sale.subtotalUsd)}`);
  if (sale.taxUsd > 0) {
    lines.push(`IVA (${Math.round(sale.taxRate * 100)}%): ${formatUsd(sale.taxUsd)}`);
  }
  if (sale.extraCharges && sale.extraCharges.length > 0) {
    sale.extraCharges.forEach((ec) => {
      const ecVes = round2(ec.amountUsd * sale.exchangeRate);
      const ecParts: string[] = [];
      if (business?.showUsdReference !== false) ecParts.push(formatUsd(ec.amountUsd));
      if (business?.showBsTotal !== false) ecParts.push(formatVes(ecVes));
      lines.push(`${ec.name} (${ec.ratePercent}%): ${ecParts.join(' / ') || formatUsd(ec.amountUsd)}`);
    });
  }

  const totalParts: string[] = [];
  if (business?.showUsdReference !== false) totalParts.push(formatUsd(sale.totalUsd));
  if (business?.showBsTotal !== false) totalParts.push(formatVes(sale.totalVes));
  lines.push(`*TOTAL: ${totalParts.join(' / ') || formatUsd(sale.totalUsd)}*`);

  if (business?.showPaymentMethod !== false && sale.payments.length > 0) {
    lines.push('Pagos:');
    sale.payments.forEach((p) => {
      const refText = p.reference ? ` [Ref: ${p.reference}]` : '';
      const isVesMethod =
        p.method === 'Efectivo Bs' ||
        p.method === 'Pago Móvil' ||
        p.method === 'Biopago' ||
        p.method === 'Punto de Venta';
      const amountLabel = isVesMethod
        ? `${formatVes(p.amountVes)} (${formatUsd(p.amountUsd)})`
        : `${formatUsd(p.amountUsd)} (${formatVes(p.amountVes)})`;
      lines.push(`• ${p.method}: ${amountLabel}${refText}`);
    });
  }

  if (sale.changeUsd > 0) {
    lines.push(
      `Vuelto: ${formatUsd(sale.changeUsd)} (${formatVes(round2(sale.changeUsd * sale.exchangeRate))})`
    );
  }

  if (business?.showOrderNote !== false && sale.notes) {
    lines.push(`Nota: ${sale.notes}`);
  }

  if (business?.customFooter) {
    lines.push('------------------------------');
    lines.push(business.customFooter);
  }
  if (sale.pendingUsd > 0) {
    lines.push(
      `Saldo pendiente: ${formatUsd(sale.pendingUsd)} (${formatVes(
        round2(sale.pendingUsd * sale.exchangeRate)
      )})`
    );
    if (sale.dueDate) {
      lines.push(`Vencimiento: ${sale.dueDate}`);
    }
  }
  if (sale.notes) {
    lines.push(`Nota: ${sale.notes}`);
  }
  lines.push(`Gracias por su compra en ${businessTitle}.`);

  return lines.join('\n');
}

const SAFE_DATA_IMAGE_REGEX = /^data:image\/(png|jpe?g|webp|gif);base64,[a-z0-9+/=\s]+$/i;

function getSafeImageUrl(rawUrl?: string): string | null {
  if (!rawUrl) return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  if (SAFE_DATA_IMAGE_REGEX.test(trimmed)) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
  } catch {
    return null;
  }
  return null;
}

function buildWhatsAppUrl(sale: Sale, business?: BusinessSettings): string {
  const cleanPhone = (sale.customerPhone || '').replace(/\D/g, '');
  const validPhone = cleanPhone.length >= 7 && cleanPhone.length <= 15 ? cleanPhone : '';
  const encodedText = encodeURIComponent(buildWhatsAppReceiptText(sale, business));
  return validPhone
    ? `https://wa.me/${validPhone}?text=${encodedText}`
    : `https://wa.me/?text=${encodedText}`;
}

function CartItemPriceEditor({
  item,
  currency,
  exchangeRate,
  formatPrimary,
  onCommit,
}: {
  item: CartItem;
  currency: CurrencyMode;
  exchangeRate: number;
  formatPrimary: (usd: number) => string;
  onCommit: (priceUsd: number) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [val, setVal] = useState(
    currency === 'USD' ? item.priceUsd.toFixed(2) : (item.priceUsd * exchangeRate).toFixed(2)
  );
  const committedRef = useRef(false);

  useEffect(() => {
    if (!editing) {
      setVal(
        currency === 'USD' ? item.priceUsd.toFixed(2) : (item.priceUsd * exchangeRate).toFixed(2)
      );
    }
  }, [item.priceUsd, currency, exchangeRate, editing]);

  const handleCommit = () => {
    if (committedRef.current) return;
    committedRef.current = true;
    setEditing(false);
    const parsed = parseFloat(val.replace(',', '.'));
    if (Number.isFinite(parsed) && parsed >= 0) {
      onCommit(cartPriceUsdFromInput(parsed, currency, exchangeRate));
    }
    setTimeout(() => {
      committedRef.current = false;
    }, 150);
  };

  const lineProfitUsd = round2((item.priceUsd - item.costUsd) * item.quantity);

  if (editing) {
    return (
      <div className="inline-flex items-center gap-1 my-0.5">
        <input
          type="number"
          step="0.01"
          min="0"
          autoFocus
          value={val}
          onChange={(e) => setVal(e.target.value)}
          onBlur={handleCommit}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              handleCommit();
            }
            if (e.key === 'Escape') {
              setEditing(false);
            }
          }}
          className="w-20 rounded border border-[#76B900] bg-white px-1.5 py-0.5 font-mono text-xs font-bold text-slate-950 focus:outline-none shadow-2xs"
        />
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={handleCommit}
          title="Guardar precio"
          className="inline-flex h-5 w-5 items-center justify-center rounded bg-[#84CC16] text-slate-950 hover:bg-[#76B900] cursor-pointer"
        >
          <Check className="h-3 w-3" />
        </button>
        <span className="text-[10px] text-emerald-700 font-medium ml-1">
          Ganancia: {formatPrimary(lineProfitUsd)}
        </span>
      </div>
    );
  }

  return (
    <div className="inline-flex items-center gap-1.5">
      <button
        type="button"
        onClick={() => setEditing(true)}
        title="Clic para editar precio unitario"
        className="inline-flex items-center gap-1 rounded px-1 py-0.5 hover:bg-slate-100 font-mono text-xs font-semibold text-slate-700 cursor-pointer group"
      >
        <span>{formatPrimary(item.priceUsd)}/{item.unit || 'und'}</span>
        <Pencil className="h-2.5 w-2.5 text-slate-400 group-hover:text-[#76B900]" />
      </button>
      <span className="text-[10px] text-slate-500 font-medium tabular-nums">
        (Ganancia: {formatPrimary(lineProfitUsd)})
      </span>
    </div>
  );
}

export default function App() {
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    try {
      return localStorage.getItem('pos262_theme') === 'dark';
    } catch {
      return false;
    }
  });
  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
    try {
      localStorage.setItem('pos262_theme', darkMode ? 'dark' : 'light');
    } catch {
      // La preferencia es solo de este dispositivo.
    }
    document
      .querySelector('meta[name="theme-color"]')
      ?.setAttribute('content', darkMode ? '#10140e' : '#0f172a');
  }, [darkMode]);
  const [isReady, setIsReady] = useState(false);
  const [authChecked, setAuthChecked] = useState(false);
  const [cloudUser, setCloudUser] = useState<User | null>(null);
  const [isDirectWebCatalog] = useState<boolean>(() => hasCatalogUrlParam());
  const [passwordRecoveryOpen, setPasswordRecoveryOpen] = useState<boolean>(() =>
    hasPasswordRecoveryUrlParams()
  );
  const [lastSyncError, setLastSyncError] = useState<string | null>(null);
  const [subscription, setSubscription] = useState<SubscriptionState>(() =>
    createInitialSubscriptionState('idle')
  );
  const [businessSettings, setBusinessSettings] = useState<BusinessSettings>(
    DEFAULT_BUSINESS_SETTINGS
  );

  const cloudUserIdRef = useRef<string | null>(null);
  const subscriptionActiveRef = useRef<boolean>(false);
  const rateSyncTimerRef = useRef<number | null>(null);

  const [isOnline, setIsOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [isSyncing, setIsSyncing] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [syncNotice, setSyncNotice] = useState<string | null>(null);
  const [lastSyncDiagnostics, setLastSyncDiagnostics] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('pos');
  const [navMenuOpen, setNavMenuOpen] = useState<boolean>(false);
  const [navMenuPos, setNavMenuPos] = useState<{ top: number; left: number } | null>(null);
  const navMenuTriggerRef = useRef<HTMLButtonElement | null>(null);
  const navMenuPanelRef = useRef<HTMLDivElement | null>(null);

  // Persisted IndexedDB collections
  const [branches, setBranches] = useState<Branch[]>([]);
  const [cashiers, setCashiers] = useState<Cashier[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [customerPayments, setCustomerPayments] = useState<CustomerPaymentRecord[]>([]);
  const [accountsPayable, setAccountsPayable] = useState<AccountPayable[]>([]);
  const [sales, setSales] = useState<Sale[]>([]);
  const [shifts, setShifts] = useState<Shift[]>([]);
  const [transfers, setTransfers] = useState<StockTransfer[]>([]);
  const [supplierQuotes, setSupplierQuotes] = useState<SupplierQuote[]>([]);
  const [expenses, setExpenses] = useState<Expense[]>([]);
  const [syncQueue, setSyncQueue] = useState<SyncQueueItem[]>([]);

  // Active session state
  const [activeCashier, setActiveCashier] = useState<Cashier | null>(null);
  const [loginModalOpen, setLoginModalOpen] = useState<boolean>(false);
  const [accountHydrated, setAccountHydrated] = useState<boolean>(false);
  const [onboardingStep, setOnboardingStep] = useState<'admin' | 'cashiers' | null>(null);
  const [activeBranchId, setActiveBranchId] = useState<string>(CLEAN_PRIMARY_BRANCH.id);

  // Global currency & persisted offline USD->Bs rate
  const [currency, setCurrency] = useState<CurrencyMode>('USD');
  const [exchangeRateInput, setExchangeRateInput] = useState<string>(() => {
    try {
      return localStorage.getItem(RATE_STORAGE_KEY) || '64.50';
    } catch {
      return '64.50';
    }
  });
  const exchangeRate = useMemo(() => {
    const parsed = parseFloat(exchangeRateInput.replace(',', '.'));
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 1;
  }, [exchangeRateInput]);

  // POS Catalog & Cart state
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<string>('Todos');
  const [cart, setCart] = useState<CartItem[]>([]);
  const [selectedCustomerId, setSelectedCustomerId] = useState<string>('');
  const [applyTax, setApplyTax] = useState<boolean>(false);
  const [applyCashea, setApplyCashea] = useState<boolean>(false);
  const [taxBeforeCashea, setTaxBeforeCashea] = useState<boolean>(false);

  const handleToggleCashea = (checked: boolean) => {
    if (checked) {
      setTaxBeforeCashea(applyTax);
      setApplyCashea(true);
      setApplyTax(true);
    } else {
      setApplyCashea(false);
      setApplyTax(taxBeforeCashea);
    }
  };

  const handleToggleTax = (checked: boolean) => {
    setApplyTax(checked);
    // Cashea exige IVA: apagar IVA también apaga Cashea y su comisión.
    if (!checked && applyCashea) setApplyCashea(false);
  };

  const resetCasheaToggle = () => {
    if (applyCashea) {
      setApplyCashea(false);
      setApplyTax(taxBeforeCashea);
    }
  };
  const [orderNotes, setOrderNotes] = useState<string>('');
  const [mobileCartOpen, setMobileCartOpen] = useState<boolean>(false);
  const [weightPrompt, setWeightPrompt] = useState<{
    product: Product;
    sourceEl: HTMLElement | null;
  } | null>(null);
  const desktopCartTargetRef = useRef<HTMLDivElement | null>(null);
  const mobileCartTargetRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mql = window.matchMedia('(min-width: 768px)');
    const handleViewportChange = (event: MediaQueryListEvent | MediaQueryList) => {
      if (event.matches) {
        setMobileCartOpen(false);
      }
    };
    handleViewportChange(mql);
    mql.addEventListener('change', handleViewportChange);
    return () => {
      mql.removeEventListener('change', handleViewportChange);
    };
  }, []);

  // POS View Customization state
  const [showPhoto, setShowPhoto] = useState<boolean>(() => {
    try {
      return localStorage.getItem('pos_view_show_photo') === 'true';
    } catch {
      return false;
    }
  });
  const [showCategory, setShowCategory] = useState<boolean>(() => {
    try {
      const val = localStorage.getItem('pos_view_show_category');
      return val !== null ? val === 'true' : true;
    } catch {
      return true;
    }
  });
  const [showSku, setShowSku] = useState<boolean>(() => {
    try {
      const val = localStorage.getItem('pos_view_show_sku');
      return val !== null ? val === 'true' : true;
    } catch {
      return true;
    }
  });
  const [showDualCurrency, setShowDualCurrency] = useState<boolean>(() => {
    try {
      const val = localStorage.getItem('pos_view_show_dual_currency');
      return val !== null ? val === 'true' : true;
    } catch {
      return true;
    }
  });
  const [hideOutOfStock, setHideOutOfStock] = useState<boolean>(() => {
    try {
      return localStorage.getItem('pos_view_hide_out_of_stock') === 'true';
    } catch {
      return false;
    }
  });
  const [customizeViewOpen, setCustomizeViewOpen] = useState<boolean>(false);
  const [soundEnabled, setSoundEnabled] = useState<boolean>(() => getInitialSoundEnabled());

  useEffect(() => {
    try {
      localStorage.setItem('pos_view_show_photo', String(showPhoto));
      localStorage.setItem('pos_view_show_category', String(showCategory));
      localStorage.setItem('pos_view_show_sku', String(showSku));
      localStorage.setItem('pos_view_show_dual_currency', String(showDualCurrency));
      localStorage.setItem('pos_view_hide_out_of_stock', String(hideOutOfStock));
    } catch {
      // Ignore storage errors
    }
  }, [showPhoto, showCategory, showSku, showDualCurrency, hideOutOfStock]);

  useEffect(() => {
    persistSoundEnabled(soundEnabled);
  }, [soundEnabled]);

  const handleToggleSound = () => {
    const next = !soundEnabled;
    setSoundEnabled(next);
    if (next) {
      primePosAudio(true);
    }
  };

  const activeCustomizeCount = useMemo(() => {
    let count = 0;
    if (showPhoto) count++;
    if (!showCategory) count++;
    if (!showSku) count++;
    if (!showDualCurrency) count++;
    if (hideOutOfStock) count++;
    return count;
  }, [showPhoto, showCategory, showSku, showDualCurrency, hideOutOfStock]);

  const [showNewCustomerForm, setShowNewCustomerForm] = useState<boolean>(false);
  const [showCheckoutNewCustomer, setShowCheckoutNewCustomer] = useState<boolean>(false);
  const [newCustomerName, setNewCustomerName] = useState<string>('');
  const [newCustomerDoc, setNewCustomerDoc] = useState<string>('');
  const [newCustomerPhone, setNewCustomerPhone] = useState<string>('');

  // Checkout Modal state
  const [checkoutOpen, setCheckoutOpen] = useState<boolean>(false);
  const [saleType, setSaleType] = useState<SaleType>('cash');
  const [lastPaymentMethod, setLastPaymentMethod] = useState<PaymentMethod>(() =>
    getInitialLastPaymentMethod()
  );
  const [selectedMethod, setSelectedMethod] = useState<PaymentMethod>(() =>
    getInitialLastPaymentMethod()
  );
  const [paymentAmountInput, setPaymentAmountInput] = useState<string>('');
  const [paymentReference, setPaymentReference] = useState<string>('');
  const [payments, setPayments] = useState<SalePayment[]>([]);
  const [creditDueDate, setCreditDueDate] = useState<string>(() => {
    const d = new Date();
    d.setDate(d.getDate() + 15);
    return d.toISOString().slice(0, 10);
  });
  const [checkoutError, setCheckoutError] = useState<string>('');
  const [completedSale, setCompletedSale] = useState<Sale | null>(null);
  const [copiedReceiptId, setCopiedReceiptId] = useState<string | null>(null);
  const [isSubmittingSale, setIsSubmittingSale] = useState<boolean>(false);
  const isSubmittingSaleRef = useRef<boolean>(false);

  const [historyOpen, setHistoryOpen] = useState<boolean>(false);
  const [historyTab, setHistoryTab] = useState<'queue' | 'sales'>('queue');

  const searchInputRef = useRef<HTMLInputElement>(null);

  const [activeProductIndex, setActiveProductIndex] = useState<number>(0);
  useEffect(() => {
    setActiveProductIndex(0);
  }, [searchQuery, selectedCategory]);



  const [cartDragStartY, setCartDragStartY] = useState<number | null>(null);
  const [cartDragCurrentY, setCartDragCurrentY] = useState<number>(0);
  const [isCartDragging, setIsCartDragging] = useState<boolean>(false);

  const handleCartPointerDown = (e: React.PointerEvent) => {
    setCartDragStartY(e.clientY);
    setIsCartDragging(true);
    setCartDragCurrentY(0);
    try {
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    } catch {
      // Ignore
    }
  };

  const handleCartPointerMove = (e: React.PointerEvent) => {
    if (!isCartDragging || cartDragStartY === null) return;
    const deltaY = e.clientY - cartDragStartY;
    if (deltaY > 0) {
      setCartDragCurrentY(deltaY);
    } else {
      setCartDragCurrentY(0);
    }
  };

  const handleCartPointerUp = (e: React.PointerEvent) => {
    if (!isCartDragging) return;
    setIsCartDragging(false);
    setCartDragStartY(null);
    try {
      (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
    } catch {
      // Ignore
    }
    if (cartDragCurrentY > 90) {
      setMobileCartOpen(false);
    }
    setCartDragCurrentY(0);
  };

  // PWA Install Prompt state
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState<boolean>(false);
  const [isIOS, setIsIOS] = useState<boolean>(false);
  const [showIOSInstallGuide, setShowIOSInstallGuide] = useState<boolean>(false);

  const reloadAllData = useCallback(async () => {
    const [
      loadedBranches,
      loadedCashiers,
      loadedProducts,
      loadedCustomers,
      loadedCustomerPayments,
      loadedAccountsPayable,
      loadedSales,
      loadedShifts,
      loadedTransfers,
      loadedQuotes,
      loadedExpenses,
      loadedSyncQueue,
      loadedBusinessSettings,
    ] = await Promise.all([
      db.branches.toArray(),
      db.cashiers.toArray(),
      db.products.toArray(),
      db.customers.toArray(),
      db.customerPayments.orderBy('createdAt').reverse().toArray(),
      db.accountsPayable.orderBy('updatedAt').reverse().toArray(),
      db.sales.orderBy('createdAt').reverse().toArray(),
      db.shifts.orderBy('openedAt').reverse().toArray(),
      db.stockTransfers.orderBy('createdAt').reverse().toArray(),
      db.supplierQuotes.orderBy('updatedAt').reverse().toArray(),
      db.expenses.orderBy('createdAt').reverse().toArray(),
      db.syncQueue.orderBy('timestamp').reverse().toArray(),
      getLocalBusinessSettings(),
    ]);

    setBranches(loadedBranches);
    setCashiers(loadedCashiers);
    setActiveCashier((prev) => {
      if (!prev) return null;
      return loadedCashiers.find((c) => c.id === prev.id) ?? prev;
    });
    setProducts(loadedProducts);
    setCustomers(loadedCustomers);
    setCustomerPayments(loadedCustomerPayments);
    setAccountsPayable(loadedAccountsPayable);
    setSales(loadedSales);
    setShifts(loadedShifts);
    setTransfers(loadedTransfers);
    setSupplierQuotes(loadedQuotes);
    setExpenses(loadedExpenses);
    setSyncQueue(loadedSyncQueue);
    setBusinessSettings(loadedBusinessSettings);

    if (loadedBusinessSettings.exchangeRate > 0) {
      const normalized = loadedBusinessSettings.exchangeRate.toFixed(2);
      setExchangeRateInput(normalized);
      try {
        localStorage.setItem(RATE_STORAGE_KEY, normalized);
      } catch {
        // Ignore storage quota errors
      }
    }

    return { loadedBranches, loadedCashiers, loadedBusinessSettings };
  }, []);

  const showTemporarySyncNotice = useCallback((message: string) => {
    setSyncNotice(message);
    window.setTimeout(() => {
      setSyncNotice((prev) => (prev === message ? null : prev));
    }, 4000);
  }, []);

  const verifyUserSubscription = useCallback(
    async (userId: string, options?: { showLoading?: boolean }): Promise<SubscriptionState> => {
      if (options?.showLoading) {
        subscriptionActiveRef.current = false;
        setSubscription(createInitialSubscriptionState('loading'));
      }
      const nextState = await fetchAndEvaluateSubscription(userId);
      if (cloudUserIdRef.current === userId) {
        subscriptionActiveRef.current = nextState.accessStatus === 'active';
        setSubscription(nextState);
      }
      return nextState;
    },
    []
  );

  const triggerSyncQueue = useCallback(
    async (
      mode: 'auto' | 'manual' = 'auto',
      overrideUserId?: string | null,
      reconcileMissingLocal = false
    ) => {
      const targetUserId = overrideUserId !== undefined ? overrideUserId : cloudUserIdRef.current;

      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        if (mode === 'manual') {
          showTemporarySyncNotice(
            'Offline. Los cambios pendientes se sincronizarán automáticamente al reconectar.'
          );
        }
        return null;
      }

      if (!targetUserId) {
        if (mode === 'manual') {
          showTemporarySyncNotice('Vincula tu cuenta en Configuración para sincronizar en la nube.');
        }
        return null;
      }

      if (!subscriptionActiveRef.current) {
        if (mode === 'manual') {
          showTemporarySyncNotice('Suscripción vencida. Renueva tu plan para sincronizar con la nube.');
        }
        return null;
      }

      setIsSyncing(true);
      try {
        const result = await processSyncQueue({
          userId: targetUserId,
          pullFromCloud: true,
          reconcileMissingLocal: mode === 'manual' || reconcileMissingLocal,
        });

        if (result.ok) {
          setLastSyncError(null);
          if (result.diagnostics) {
            setLastSyncDiagnostics(
              `${result.pushedCount} subidos · ${result.pulledCount} bajados · ${result.diagnostics.cloudRows} en nube · ${result.diagnostics.discardedStaleCount} copias viejas descartadas · ${result.diagnostics.duplicateSkuGroups} SKU duplicados · ${result.diagnostics.demoCleanedCount} demo limpiados`
            );
          }
          await reloadAllData();
          if (result.syncedAt) {
            setLastSyncedAt(result.syncedAt);
          }

          if (result.pushedCount > 0 || result.pulledCount > 0) {
            showTemporarySyncNotice(
              `Nube sincronizada (${result.pushedCount} subidos · ${result.pulledCount} bajados${result.diagnostics ? ` · ${result.diagnostics.discardedStaleCount} viejos descartados · ${result.diagnostics.duplicateSkuGroups} SKU duplicados · ${result.diagnostics.demoCleanedCount} demo limpiados` : ''}).`
            );
          } else if (mode === 'manual') {
            showTemporarySyncNotice('Todo está sincronizado con Supabase.');
          }
        } else if (result.reason === 'error' || result.reason === 'update-required') {
          setLastSyncError(result.errorMessage || 'No se pudo conectar con Supabase.');
          if (mode === 'manual') {
            showTemporarySyncNotice(
              `No se pudo sincronizar ahora: ${result.errorMessage || 'revisa tu conexión'}.`
            );
          }
        }
        return result;
      } finally {
        setIsSyncing(false);
      }
    },
    [reloadAllData, showTemporarySyncNotice]
  );

  useEffect(() => {
    const isStandalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true;
    setIsInstalled(isStandalone);
    setIsIOS(/iphone|ipad|ipod/.test(window.navigator.userAgent.toLowerCase()));

    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };
    const onAppInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
    };

    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onAppInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onAppInstalled);
    };
  }, []);

  const handleInstallPWA = async () => {
    if (!deferredPrompt) return;
    await deferredPrompt.prompt();
    const { outcome } = await deferredPrompt.userChoice;
    if (outcome === 'accepted') {
      setIsInstalled(true);
      setDeferredPrompt(null);
    }
  };

  const hydrateAccountScope = useCallback(
    async (
      userId: string | null,
      options?: { registeredBusinessName?: string; syncFromCloud?: boolean }
    ) => {
      setAccountHydrated(false);
      await isolateLocalDatabaseForUser(userId);

      if (options?.registeredBusinessName && options.registeredBusinessName.trim()) {
        const current = await getLocalBusinessSettings();
        await saveLocalBusinessSettings({
          ...current,
          businessName: options.registeredBusinessName.trim(),
          updatedAt: new Date().toISOString(),
          syncStatus: 'pending',
        });
      }

      if (userId && options?.syncFromCloud && navigator.onLine && subscriptionActiveRef.current) {
        await triggerSyncQueue('auto', userId, true);
      }

      const { loadedBranches, loadedCashiers } = await reloadAllData();
      const [branchSetting, currSetting, cashierSetting, syncedSetting] = await Promise.all([
        db.settings.get('activeBranchId'),
        db.settings.get('currencyMode'),
        db.settings.get('activeCashierId'),
        db.settings.get('lastSyncedAt'),
      ]);

      if (branchSetting?.value && loadedBranches.some((b) => b.id === branchSetting.value)) {
        setActiveBranchId(branchSetting.value);
      } else if (loadedBranches[0]) {
        setActiveBranchId(loadedBranches[0].id);
      }

      if (currSetting?.value === 'USD' || currSetting?.value === 'VES') {
        setCurrency(currSetting.value);
      }
      setLastSyncedAt(syncedSetting?.value ?? null);

      if (loadedCashiers.length === 0) {
        setActiveCashier(null);
        setLoginModalOpen(false);
        setOnboardingStep('admin');
      } else {
        setOnboardingStep(null);
        const found = cashierSetting?.value
          ? loadedCashiers.find((c) => c.id === cashierSetting.value)
          : undefined;
        if (found) {
          setActiveCashier(found);
          setLoginModalOpen(false);
        } else {
          setActiveCashier(null);
          setLoginModalOpen(true);
        }
      }

      setAccountHydrated(true);
      setIsReady(true);
    },
    [reloadAllData, triggerSyncQueue]
  );

  useEffect(() => {
    let active = true;

    async function init() {
      const { user } = await getSafeSession();
      if (!active) return;

      if (hasPasswordRecoveryUrlParams()) {
        setPasswordRecoveryOpen(true);
        clearPasswordRecoveryUrl();
      }

      cloudUserIdRef.current = user?.id ?? null;
      setCloudUser(user);
      setAuthChecked(true);

      if (user) {
        const subState = await verifyUserSubscription(user.id, { showLoading: true });
        if (!active) return;
        if (subState.accessStatus === 'active') {
          await hydrateAccountScope(user.id, { syncFromCloud: true });
        } else {
          setIsReady(true);
        }
      } else {
        try {
          localStorage.removeItem('pos_262_offline_auth_bypass');
        } catch {
          // Ignore storage errors
        }
        subscriptionActiveRef.current = false;
        setSubscription(createInitialSubscriptionState('idle'));
        setAccountHydrated(false);
        setIsReady(true);
      }
    }

    void init();

    const { data: authListener } = supabase.auth.onAuthStateChange((event, session) => {
      if (!active) return;
      const nextUser = session?.user ?? null;
      const prevUserId = cloudUserIdRef.current;
      cloudUserIdRef.current = nextUser?.id ?? null;
      setCloudUser(nextUser);
      setAuthChecked(true);

      if (event === 'PASSWORD_RECOVERY') {
        setPasswordRecoveryOpen(true);
        clearPasswordRecoveryUrl();
      }

      if (!nextUser) {
        subscriptionActiveRef.current = false;
        setSubscription(createInitialSubscriptionState('idle'));
      } else if (nextUser.id !== prevUserId || event === 'TOKEN_REFRESHED') {
        void verifyUserSubscription(nextUser.id, { showLoading: nextUser.id !== prevUserId }).then(
          (subState) => {
            if (!active) return;
            if (nextUser.id !== prevUserId && subState.accessStatus === 'active') {
              void hydrateAccountScope(nextUser.id, { syncFromCloud: true });
            }
          }
        );
      }
    });

    return () => {
      active = false;
      authListener.subscription.unsubscribe();
      if (rateSyncTimerRef.current !== null) {
        window.clearTimeout(rateSyncTimerRef.current);
      }
    };
  }, [hydrateAccountScope, verifyUserSubscription]);

  useEffect(() => {
    const handleOnline = () => {
      setIsOnline(true);
      const currentUserId = cloudUserIdRef.current;
      if (currentUserId) {
        void verifyUserSubscription(currentUserId).then((sub) => {
          if (sub.accessStatus === 'active') {
            void triggerSyncQueue('auto');
          }
        });
      }
    };
    const handleOffline = () => {
      setIsOnline(false);
    };
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible' && navigator.onLine) {
        setIsOnline(true);
        const currentUserId = cloudUserIdRef.current;
        if (currentUserId) {
          void verifyUserSubscription(currentUserId).then((sub) => {
            if (sub.accessStatus === 'active') {
              void triggerSyncQueue('auto');
            }
          });
        }
      }
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    };
  }, [triggerSyncQueue, verifyUserSubscription]);

  useEffect(() => {
    if (!cloudUser || !isOnline || subscription.accessStatus !== 'active') return;

    let debounceTimer: number | null = null;
    const unsubscribe = subscribeToCloudChanges(cloudUser.id, () => {
      if (debounceTimer !== null) {
        window.clearTimeout(debounceTimer);
      }
      debounceTimer = window.setTimeout(() => {
        void triggerSyncQueue('auto');
      }, 800);
    });

    return () => {
      if (debounceTimer !== null) {
        window.clearTimeout(debounceTimer);
      }
      unsubscribe();
    };
  }, [cloudUser, isOnline, subscription.accessStatus, triggerSyncQueue]);

  useEffect(() => {
    if (!cloudUser) return;

    const unsubscribeSub = isOnline
      ? subscribeToSubscriptionChanges(cloudUser.id, () => {
          void verifyUserSubscription(cloudUser.id).then((next) => {
            if (next.accessStatus === 'active' && navigator.onLine) {
              if (!accountHydrated) {
                void hydrateAccountScope(cloudUser.id, { syncFromCloud: true });
              } else {
                void triggerSyncQueue('auto', cloudUser.id, true);
              }
            }
          });
        })
      : () => {};

    const expiryTicker = window.setInterval(() => {
      setSubscription((prev) => {
        if (!prev.record) return prev;
        const next = evaluateSubscriptionRecord(prev.record, {
          fromCache: prev.fromCache,
          checkedAt: prev.checkedAt,
          errorMessage: prev.errorMessage,
        });
        subscriptionActiveRef.current = next.accessStatus === 'active';
        return next;
      });
    }, 60_000);

    return () => {
      unsubscribeSub();
      window.clearInterval(expiryTicker);
    };
  }, [cloudUser, isOnline, accountHydrated, hydrateAccountScope, triggerSyncQueue, verifyUserSubscription]);

  const persistSetting = (key: string, value: string) => {
    void db.settings.put({ key, value });
  };

  const handleSaveExchangeRate = async (nextRate: number) => {
    if (!isAdminUser(activeCashier)) return;
    if (!Number.isFinite(nextRate) || nextRate <= 0) return;

    const rounded = round2(nextRate);
    const normalized = rounded.toFixed(2);
    const nowIso = new Date().toISOString();
    const updatedSettings: BusinessSettings = {
      ...businessSettings,
      exchangeRate: rounded,
      updatedAt: nowIso,
      syncStatus: 'pending',
    };

    const queueItem = buildSyncQueueItem({
      entityType: 'businessSettings',
      entityId: 'business_settings',
      operation: 'update',
      summary: `Tasa de cambio actualizada: Bs ${normalized}/$`,
      timestamp: nowIso,
    });

    setExchangeRateInput(normalized);
    setBusinessSettings(updatedSettings);
    await saveLocalBusinessSettings(updatedSettings);
    await db.syncQueue.put(queueItem);

    try {
      localStorage.setItem(RATE_STORAGE_KEY, normalized);
    } catch {
      // Ignore storage quota errors
    }

    await reloadAllData();
    if (cloudUserIdRef.current && navigator.onLine) {
      await triggerSyncQueue('auto');
    }
  };

  const fetchOfficialExchangeRate = useCallback(async (): Promise<{ rate: number; updatedAt?: string } | null> => {
    try {
      const res = await fetch('https://ve.dolarapi.com/v1/dolares/oficial', {
        headers: { Accept: 'application/json' },
      });
      if (!res.ok) return null;
      const data = await res.json();
      const rateVal = Number(data?.promedio ?? data?.rate ?? data?.price);
      if (Number.isFinite(rateVal) && rateVal > 0) {
        return {
          rate: Math.round((rateVal + Number.EPSILON) * 100) / 100,
          updatedAt: data?.fechaActualizacion || new Date().toISOString(),
        };
      }
    } catch {
      // Offline or network error
    }
    return null;
  }, []);

  const handleRefreshAutoRate = useCallback(async (): Promise<{ rate: number; updatedAt?: string } | null> => {
    const fetched = await fetchOfficialExchangeRate();
    if (fetched) {
      const nowIso = new Date().toISOString();
      const updated: BusinessSettings = {
        ...businessSettings,
        exchangeRate: fetched.rate,
        exchangeRateMode: 'auto',
        exchangeRateUpdatedAt: fetched.updatedAt || nowIso,
        updatedAt: nowIso,
        syncStatus: 'pending',
      };
      await saveLocalBusinessSettings(updated);
      await db.syncQueue.put(
        buildSyncQueueItem({
          entityType: 'businessSettings',
          entityId: 'business_settings',
          operation: 'update',
          summary: `Tasa automática actualizada: Bs ${fetched.rate.toFixed(2)}`,
          timestamp: nowIso,
        })
      );
      await reloadAllData();
      return fetched;
    }
    return null;
  }, [businessSettings, reloadAllData, fetchOfficialExchangeRate]);

  const handleSaveBusinessSettings = async (next: {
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
  }) => {
    if (!isAdminUser(activeCashier)) return;
    const cleanBusinessName = next.businessName.trim().slice(0, 120);
    if (!cleanBusinessName || !Number.isFinite(next.exchangeRate) || next.exchangeRate <= 0) {
      return;
    }
    const nowIso = new Date().toISOString();
    const updated: BusinessSettings = {
      businessName: cleanBusinessName,
      rif: next.rif.trim().slice(0, 40),
      phone: next.phone.trim().slice(0, 30),
      address: next.address.trim().slice(0, 240),
      exchangeRate: round2(next.exchangeRate),
      exchangeRateMode: next.exchangeRateMode || businessSettings.exchangeRateMode || 'auto',
      exchangeRateUpdatedAt: next.exchangeRateUpdatedAt || businessSettings.exchangeRateUpdatedAt || nowIso,
      customHeader: (next.customHeader || '').trim().slice(0, 300),
      customFooter: (next.customFooter || '').trim().slice(0, 300),
      showCustomerInfo: next.showCustomerInfo !== false,
      showItemLines: next.showItemLines !== false,
      showUsdReference: next.showUsdReference !== false,
      showBsTotal: next.showBsTotal !== false,
      showPaymentMethod: next.showPaymentMethod !== false,
      showOrderNote: next.showOrderNote !== false,
      showBranchName: next.showBranchName !== false,
      showExchangeRateLine: next.showExchangeRateLine !== false,
      extraCharges: next.extraCharges || businessSettings.extraCharges || [],
      enabledPaymentMethods: next.enabledPaymentMethods || businessSettings.enabledPaymentMethods || DEFAULT_ENABLED_PAYMENT_METHODS,
      updatedAt: nowIso,
      syncStatus: 'pending',
    };

    const queueItem = buildSyncQueueItem({
      entityType: 'businessSettings',
      entityId: 'business_settings',
      operation: 'update',
      summary: `Ajustes: ${updated.businessName} (Tasa Bs ${updated.exchangeRate.toFixed(2)})`,
      timestamp: nowIso,
    });

    await saveLocalBusinessSettings(updated);
    await db.syncQueue.put(queueItem);

    try {
      localStorage.setItem(RATE_STORAGE_KEY, updated.exchangeRate.toFixed(2));
    } catch {
      // Ignore storage quota errors
    }

    await reloadAllData();
    if (navigator.onLine && cloudUserIdRef.current) {
      await triggerSyncQueue('auto');
    }
  };

  const handleCloudAuthSuccess = async (user: User, registeredBusinessName?: string) => {
    cloudUserIdRef.current = user.id;
    setCloudUser(user);

    const subState = await verifyUserSubscription(user.id, { showLoading: true });
    if (subState.accessStatus === 'active') {
      await hydrateAccountScope(user.id, {
        registeredBusinessName,
        syncFromCloud: true,
      });
    }
  };

  const handleSignOutCloud = async () => {
    try {
      await supabase.auth.signOut();
    } catch {
      // Even if offline, clear local cloud session reference
    }
    cloudUserIdRef.current = null;
    subscriptionActiveRef.current = false;
    setCloudUser(null);
    setSubscription(createInitialSubscriptionState('idle'));
    setLastSyncError(null);
    setActiveCashier(null);
    setOnboardingStep(null);
    setLoginModalOpen(false);
    setCart([]);
    setPayments([]);
    setCheckoutOpen(false);
    setHistoryOpen(false);
    setActiveTab('pos');
    setAccountHydrated(false);

    try {
      await db.settings.delete('activeCashierId');
    } catch {
      // Ignore IndexedDB errors on session cleanup
    }
    try {
      localStorage.removeItem('pos_262_offline_auth_bypass');
    } catch {
      // Ignore storage errors
    }
  };

  const activeBranches = useMemo(() => {
    const enabled = branches.filter((b) => b.isActive);
    return enabled.length > 0 ? enabled : branches;
  }, [branches]);

  const isAdmin = isAdminUser(activeCashier);
  const isSuperAdmin = Boolean(isAdmin && isSuperAdminEmail(cloudUser?.email));
  const permissions = useMemo(() => getEffectivePermissions(activeCashier), [activeCashier]);
  const isBranchLocked = Boolean(activeCashier && !isAdmin);

  const lockedBranchId = useMemo(() => {
    if (!isBranchLocked || !activeCashier) return null;
    if (branches.some((b) => b.id === activeCashier.branchId)) {
      return activeCashier.branchId;
    }
    return activeBranches[0]?.id ?? branches[0]?.id ?? null;
  }, [isBranchLocked, activeCashier, branches, activeBranches]);

  const visibleBranches = useMemo(() => {
    if (isBranchLocked && lockedBranchId) {
      const assigned = branches.filter((b) => b.id === lockedBranchId);
      if (assigned.length > 0) return assigned;
    }
    return activeBranches;
  }, [isBranchLocked, lockedBranchId, branches, activeBranches]);

  const visibleSales = useMemo(() => {
    if (isBranchLocked && lockedBranchId) {
      return sales.filter((s) => s.branchId === lockedBranchId);
    }
    return sales;
  }, [isBranchLocked, lockedBranchId, sales]);

  const visibleExpenses = useMemo(() => {
    if (isBranchLocked && lockedBranchId) {
      return expenses.filter((e) => e.branchId === lockedBranchId);
    }
    return expenses;
  }, [isBranchLocked, lockedBranchId, expenses]);

  useEffect(() => {
    if (isBranchLocked && lockedBranchId) {
      if (activeBranchId !== lockedBranchId) {
        setActiveBranchId(lockedBranchId);
        persistSetting('activeBranchId', lockedBranchId);
        setCart([]);
      }
      return;
    }
    if (activeBranches.length > 0 && !activeBranches.some((b) => b.id === activeBranchId)) {
      const fallbackId = activeBranches[0].id;
      setActiveBranchId(fallbackId);
      persistSetting('activeBranchId', fallbackId);
    }
  }, [isBranchLocked, lockedBranchId, activeBranches, activeBranchId]);

  useEffect(() => {
    if (!activeCashier) return;
    if (
      (activeTab === 'settings' && !isAdmin) ||
      (activeTab === 'subscriptions' && !isSuperAdmin) ||
      (activeTab === 'inventory' && !isAdmin && !permissions.viewInventory) ||
      (activeTab === 'reports' && !isAdmin && !permissions.viewReports) ||
      (activeTab === 'costing' && !isAdmin && !permissions.manageCosting) ||
      (activeTab === 'accounts' && !isAdmin && !permissions.manageCosting && !permissions.viewReports) ||
      (activeTab === 'webCatalog' && !isAdmin)
    ) {
      setActiveTab('pos');
    }
  }, [activeCashier, activeTab, isAdmin, isSuperAdmin, permissions]);

  const updateNavMenuPosition = useCallback(() => {
    const trigger = navMenuTriggerRef.current;
    if (!trigger) return;
    const rect = trigger.getBoundingClientRect();
    const menuWidth = Math.min(224, window.innerWidth - 16);
    const margin = 8;
    const maxLeft = Math.max(margin, window.innerWidth - menuWidth - margin);
    const left = Math.min(Math.max(margin, rect.left), maxLeft);
    const top = Math.min(rect.bottom + 6, Math.max(margin, window.innerHeight - 375));
    setNavMenuPos({ top, left });
  }, []);

  useEffect(() => {
    if (!navMenuOpen) return;
    updateNavMenuPosition();

    const handlePointerDown = (event: MouseEvent | TouchEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (
        navMenuTriggerRef.current?.contains(target) ||
        navMenuPanelRef.current?.contains(target)
      ) {
        return;
      }
      setNavMenuOpen(false);
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setNavMenuOpen(false);
      }
    };

    const handleResize = () => {
      updateNavMenuPosition();
    };

    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('touchstart', handlePointerDown, { passive: true });
    document.addEventListener('keydown', handleKeyDown);
    window.addEventListener('resize', handleResize);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('touchstart', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('resize', handleResize);
    };
  }, [navMenuOpen, updateNavMenuPosition]);

  useEffect(() => {
    if (saleType === 'credit' && !permissions.allowCreditSales) {
      setSaleType('cash');
    }
  }, [saleType, permissions.allowCreditSales]);

  const valuationRefreshKey = useMemo(() => {
    const prodSig = products
      .map(
        (p) =>
          `${p.id}:${p.costUsd}:${p.priceUsd}:${p.minStock}:${p.category}:${Object.entries(
            p.stockByBranch
          )
            .map(([k, v]) => `${k}=${v}`)
            .join(',')}`
      )
      .join('|');
    return `${products.length}-${transfers.length}-${sales.length}-${branches.length}-${prodSig}`;
  }, [products, transfers.length, sales.length, branches.length]);

  const activeBranch = useMemo(() => {
    if (isBranchLocked && lockedBranchId) {
      return branches.find((b) => b.id === lockedBranchId) || activeBranches[0] || branches[0];
    }
    return activeBranches.find((b) => b.id === activeBranchId) || activeBranches[0] || branches[0];
  }, [isBranchLocked, lockedBranchId, activeBranches, branches, activeBranchId]);

  const recordConfirmedCasheaSale = async (pendingData: any) => {
    if (!activeBranch || !activeCashier) return;
    const now = new Date();
    const nowIso = now.toISOString();
    const receiptNumber = `P262-${String(sales.length + 1).padStart(4, '0')}`;
    const customer = customers.find((c) => c.id === pendingData.selectedCustomerId);

    const newSale: Sale = {
      id: `sale-${now.getTime()}`,
      receiptNumber,
      branchId: activeBranch.id,
      branchName: activeBranch.name,
      cashierId: activeCashier.id,
      cashierName: activeCashier.name,
      shiftId: activeShift?.id,
      customerId: customer?.id ?? 'generic-client',
      customerName: customer?.name ?? 'Cliente Cashea',
      customerPhone: customer?.phone,
      saleType: 'cash',
      items: pendingData.cart,
      exchangeRate: pendingData.exchangeRate,
      subtotalUsd: pendingData.subtotalUsd ?? pendingData.totalUsd,
      taxRate: pendingData.taxRate ?? 0.16,
      taxUsd:
        pendingData.taxUsd ?? round2((pendingData.totalUsd * 0.16) / 1.16),
      totalUsd: pendingData.totalUsd,
      totalVes: pendingData.totalVes,
      paidUsd: pendingData.totalUsd,
      pendingUsd: 0,
      changeUsd: 0,
      payments: [
        {
          method: 'Cashea',
          amountUsd: pendingData.totalUsd,
          amountVes: pendingData.totalVes,
        },
      ],
      extraCharges:
        pendingData.extraCharges && pendingData.extraCharges.length > 0
          ? pendingData.extraCharges
          : undefined,
      createdAt: nowIso,
      updatedAt: nowIso,
      syncStatus: 'pending',
    };

    const queueItem = buildSyncQueueItem({
      entityType: 'sale',
      entityId: newSale.id,
      operation: 'create',
      summary: `Venta Cashea ${receiptNumber} ${formatUsd(newSale.totalUsd)}`,
      timestamp: nowIso,
    });

    await db.transaction('rw', [db.sales, db.products, db.customers, db.syncQueue], async () => {
      await db.sales.put(newSale);
      for (const item of pendingData.cart) {
        const prod = await db.products.get(item.productId);
        if (prod) {
          const currentStock = prod.stockByBranch[activeBranch.id] ?? 0;
          await db.products.update(prod.id, {
            stockByBranch: {
              ...prod.stockByBranch,
              [activeBranch.id]: Math.max(0, roundQty(currentStock - item.quantity)),
            },
            updatedAt: nowIso,
            syncStatus: 'pending',
          });
        }
      }
      await db.syncQueue.put(queueItem);
    });

    setCart([]);
    resetCasheaToggle();
    setCheckoutOpen(false);
    await reloadAllData();
  };

  const handleInitiateCasheaCheckout = async () => {
    if (!selectedCustomer || !selectedCustomer.documentId?.trim()) {
      setCheckoutError('Selecciona un cliente válido con Cédula / RIF para procesar con Cashea.');
      return;
    }
    if (cart.length === 0 || !activeCashier) return;

    const customerDoc = selectedCustomer.documentId.trim();
    const casheaOrderPayload = {
      identificationNumber: customerDoc,
      externalClientId: selectedCustomer.id,
      deliveryMethod: 'IN_STORE',
      merchantName: businessSettings?.businessName || 'Pos 262',
      deliveryPrice: 0,
      redirectUrl: `${window.location.origin}${window.location.pathname}?cashea_checkout=return&idNumber=${encodeURIComponent(customerDoc)}`,
      orders: [
        {
          store: activeBranch?.name || 'Principal',
          products: cart.map((item) => ({
            id: item.productId,
            name: item.name,
            sku: item.sku,
            description: item.name,
            imageUrl: products.find((p) => p.id === item.productId)?.imageUrl || '',
            quantity: item.quantity,
            price: item.priceUsd,
            tax: 0,
            discount: 0,
          })),
        },
      ],
    };

    const pendingSaleObject = {
      cart: [...cart],
      saleType,
      selectedCustomerId: selectedCustomer.id,
      customerName: selectedCustomer.name,
      exchangeRate,
      subtotalUsd: cartTotals.subtotalUsd,
      taxRate: cartTotals.taxRate,
      taxUsd: cartTotals.taxUsd,
      extraCharges: cartTotals.appliedExtraCharges,
      totalUsd: cartTotals.totalUsd,
      totalVes: cartTotals.totalVes,
      branchId: activeBranch?.id || '',
      branchName: activeBranch?.name || '',
      cashierId: activeCashier.id,
      cashierName: activeCashier.name,
    };

    try {
      sessionStorage.setItem('pos_cashea_pending_sale', JSON.stringify(pendingSaleObject));
      const res = await fetch('/api/cashea/orders', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(casheaOrderPayload),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && (data.redirectUrl || data.url)) {
        window.location.href = data.redirectUrl || data.url;
      } else {
        window.location.href = `https://external.cashea.app/checkout?idNumber=${encodeURIComponent(customerDoc)}`;
      }
    } catch (e: any) {
      setCheckoutError('No se pudo conectar con el servicio de Cashea. Verifica la configuración o intenta con otro método de pago.');
    }
  };

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('cashea_checkout') === 'return' && params.get('idNumber')) {
      const idNumber = params.get('idNumber')!;
      const verifyCasheaOrder = async () => {
        try {
          showTemporarySyncNotice('Verificando pago de Cashea con el servidor...');
          const pendingSaleRaw = sessionStorage.getItem('pos_cashea_pending_sale');
          const pendingSaleData = pendingSaleRaw ? JSON.parse(pendingSaleRaw) : null;
          const amountVes = pendingSaleData?.totalVes || 1000;

          const response = await fetch(`/api/cashea/orders/${encodeURIComponent(idNumber)}/down-payment`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({ amount: amountVes }),
          });

          if (response.status === 201 || response.ok) {
            if (pendingSaleData && activeBranch && activeCashier) {
              await recordConfirmedCasheaSale(pendingSaleData);
              sessionStorage.removeItem('pos_cashea_pending_sale');
              showTemporarySyncNotice('¡Pago con Cashea confirmado exitosamente! Venta registrada.');
            } else {
              showTemporarySyncNotice('¡Pago con Cashea confirmado con éxito!');
            }
          } else {
            const errData = await response.json().catch(() => ({}));
            showTemporarySyncNotice(`No se pudo confirmar el pago de Cashea: ${errData.error || 'Error en servidor'}`);
          }
        } catch (err: any) {
          showTemporarySyncNotice(`Error al verificar Cashea: ${err.message || 'Error de red'}`);
        } finally {
          window.history.replaceState({}, '', window.location.pathname);
        }
      };
      verifyCasheaOrder();
    }
  }, [activeBranch, activeCashier]);

  const handleCreateInternalUser = async (params: {
    name: string;
    pin: string;
    role: 'admin' | 'cashier';
    branchId: string;
    permissions?: CashierPermissions;
  }): Promise<Cashier> => {
    const isInitialAdminSetup = cashiers.length === 0 && params.role === 'admin';
    if (!isInitialAdminSetup && !isAdmin) {
      throw new Error('Solo el administrador puede crear usuarios internos.');
    }
    const cleanName = params.name.trim().slice(0, 80);
    const cleanPin = params.pin.trim();
    if (!cleanName || !/^\d{4}$/.test(cleanPin)) {
      throw new Error('Ingresa un nombre válido y un PIN numérico de 4 dígitos.');
    }
    const nowIso = new Date().toISOString();
    const ownerId = cloudUserIdRef.current ?? 'local';
    const newUser: Cashier = {
      id: `user-${params.role}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      userId: ownerId,
      name: cleanName,
      pin: cleanPin,
      role: params.role,
      branchId: params.branchId || activeBranchId || branches[0]?.id || CLEAN_PRIMARY_BRANCH.id,
      permissions: normalizeCashierPermissions(params.permissions, params.role),
      isActive: true,
      createdAt: nowIso,
      updatedAt: nowIso,
      syncStatus: 'pending',
    };

    const queueItem = buildSyncQueueItem({
      entityType: 'cashier',
      entityId: newUser.id,
      operation: 'create',
      summary: `${params.role === 'admin' ? 'Administrador' : 'Cajero'}: ${newUser.name}`,
      timestamp: nowIso,
    });

    await db.transaction('rw', db.cashiers, db.syncQueue, async () => {
      await db.cashiers.put(newUser);
      await db.syncQueue.put(queueItem);
    });

    if (params.role === 'admin') {
      setActiveCashier(newUser);
      persistSetting('activeCashierId', newUser.id);
      setActiveBranchId(newUser.branchId);
      persistSetting('activeBranchId', newUser.branchId);
      setOnboardingStep('cashiers');
    }

    await reloadAllData();
    if (navigator.onLine && cloudUserIdRef.current && subscriptionActiveRef.current) {
      void triggerSyncQueue('auto');
    }

    return newUser;
  };

  const handleUpdateInternalUser = async (updatedCashier: Cashier) => {
    if (!isAdmin) return;
    const existing = cashiers.find((c) => c.id === updatedCashier.id);
    if (!existing) return;

    const nowIso = new Date().toISOString();
    const normalizedPermissions = normalizeCashierPermissions(
      updatedCashier.permissions,
      existing.role
    );
    const nextBranchId =
      updatedCashier.branchId || existing.branchId || branches[0]?.id || CLEAN_PRIMARY_BRANCH.id;

    const queueItem = buildSyncQueueItem({
      entityType: 'cashier',
      entityId: existing.id,
      operation: 'update',
      summary: `Permisos / sucursal de ${existing.name}`,
      timestamp: nowIso,
    });

    await db.transaction('rw', db.cashiers, db.syncQueue, async () => {
      await db.cashiers.update(existing.id, {
        branchId: nextBranchId,
        permissions: normalizedPermissions,
        updatedAt: nowIso,
        syncStatus: 'pending',
        syncedAt: undefined,
      });
      await db.syncQueue.put(queueItem);
    });

    await reloadAllData();
    if (navigator.onLine && cloudUserIdRef.current && subscriptionActiveRef.current) {
      void triggerSyncQueue('auto');
    }
  };

  const handleChangeAdminPin = async (params: {
    currentPin: string;
    newPin: string;
    confirmPin: string;
  }): Promise<{ ok: boolean; error?: string }> => {
    if (!isAdmin) {
      return { ok: false, error: 'Solo el administrador autenticado puede cambiar este PIN.' };
    }
    const adminUser =
      activeCashier?.role === 'admin'
        ? activeCashier
        : cashiers.find((c) => c.role === 'admin');
    if (!adminUser) {
      return { ok: false, error: 'No se encontró un perfil de Administrador en esta cuenta.' };
    }

    const currentPin = params.currentPin.trim();
    const newPin = params.newPin.trim();
    const confirmPin = params.confirmPin.trim();

    if (!currentPin || currentPin !== adminUser.pin) {
      return { ok: false, error: 'El PIN actual es incorrecto.' };
    }
    if (!/^\d{6,12}$/.test(newPin)) {
      return {
        ok: false,
        error: 'El nuevo PIN de Administrador debe tener entre 6 y 12 dígitos numéricos.',
      };
    }
    if (newPin !== confirmPin) {
      return { ok: false, error: 'La confirmación del nuevo PIN no coincide.' };
    }
    const isTrivialPin =
      newPin === '1234' ||
      /^(.)\1+$/.test(newPin) ||
      '01234567890123456789'.includes(newPin) ||
      '98765432109876543210'.includes(newPin);
    if (isTrivialPin) {
      return {
        ok: false,
        error: 'Elige un PIN más seguro (evita secuencias como 123456 o dígitos repetidos).',
      };
    }
    if (newPin === adminUser.pin) {
      return { ok: false, error: 'El nuevo PIN debe ser diferente al PIN actual.' };
    }

    const nowIso = new Date().toISOString();
    const queueItem = buildSyncQueueItem({
      entityType: 'cashier',
      entityId: adminUser.id,
      operation: 'update',
      summary: 'Actualización de PIN de Administrador',
      timestamp: nowIso,
    });

    await db.transaction('rw', db.cashiers, db.syncQueue, async () => {
      await db.cashiers.update(adminUser.id, {
        pin: newPin,
        updatedAt: nowIso,
        syncStatus: 'pending',
        syncedAt: undefined,
      });
      await db.syncQueue.put(queueItem);
    });

    if (activeCashier?.id === adminUser.id) {
      setActiveCashier({
        ...adminUser,
        pin: newPin,
        updatedAt: nowIso,
        syncStatus: 'pending',
        syncedAt: undefined,
      });
    }

    await reloadAllData();
    if (navigator.onLine && cloudUserIdRef.current && subscriptionActiveRef.current) {
      void triggerSyncQueue('auto');
    }

    return { ok: true };
  };

  const handleDeleteInternalUser = async (cashierId: string) => {
    if (!isAdmin) return;
    const target = cashiers.find((c) => c.id === cashierId);
    if (!target || target.role === 'admin' || target.id === activeCashier?.id) return;

    const nowIso = new Date().toISOString();
    const queueItem = buildSyncQueueItem({
      entityType: 'cashier',
      entityId: cashierId,
      operation: 'delete',
      summary: `Eliminar cajero: ${target.name}`,
      timestamp: nowIso,
    });

    await db.transaction('rw', db.cashiers, db.syncQueue, async () => {
      await db.cashiers.delete(cashierId);
      await db.syncQueue.put(queueItem);
    });

    await reloadAllData();
    if (navigator.onLine && cloudUserIdRef.current && subscriptionActiveRef.current) {
      void triggerSyncQueue('auto');
    }
  };

  const handleBranchChange = (branchId: string) => {
    if (isBranchLocked) return;
    setActiveBranchId(branchId);
    persistSetting('activeBranchId', branchId);
    setCart([]);
  };

  const handleCurrencyChange = (next: CurrencyMode) => {
    setCurrency(next);
    persistSetting('currencyMode', next);
  };

  const handleCashierLogin = (cashier: Cashier) => {
    setActiveCashier(cashier);
    persistSetting('activeCashierId', cashier.id);
    setActiveBranchId(cashier.branchId);
    persistSetting('activeBranchId', cashier.branchId);
    setCart([]);
    setLoginModalOpen(false);
  };

  const selectedCustomer = useMemo(
    () => (selectedCustomerId ? customers.find((c) => c.id === selectedCustomerId) || null : null),
    [customers, selectedCustomerId]
  );

  // Deuda del cliente en el carrito calculada desde sus ventas pendientes,
  // para que coincida con Clientes aunque balanceUsd esté viejo.
  const selectedCustomerDebtUsd = useMemo(() => {
    if (!selectedCustomerId) return 0;
    return round2(
      sales.reduce(
        (sum, s) =>
          s.customerId === selectedCustomerId ? sum + Math.max(0, Number(s.pendingUsd) || 0) : sum,
        0
      )
    );
  }, [sales, selectedCustomerId]);

  useEffect(() => {
    if (selectedCustomerId && !customers.some((c) => c.id === selectedCustomerId)) {
      setSelectedCustomerId('');
    }
  }, [customers, selectedCustomerId]);

  const activeShift = useMemo(
    () =>
      shifts.find(
        (s) =>
          s.status === 'open' &&
          s.branchId === activeBranchId &&
          (!activeCashier || s.cashierId === activeCashier.id)
      ) || null,
    [shifts, activeBranchId, activeCashier]
  );

  const demoProductCount = useMemo(() => findKnownDemoProducts(products).length, [products]);
  const pendingSyncSummary = useMemo(
    () =>
      computePendingSyncSummary({
        sales,
        shifts,
        transfers,
        expenses,
        customers,
        customerPayments,
        accountsPayable,
        products,
        supplierQuotes,
        cashiers,
        syncQueue,
        businessSettings,
      }),
    [
      sales,
      shifts,
      transfers,
      expenses,
      customers,
      customerPayments,
      accountsPayable,
      products,
      supplierQuotes,
      cashiers,
      syncQueue,
      businessSettings,
    ]
  );

  const cloudSyncState: CloudSyncState = useMemo(() => {
    if (!isOnline) return 'offline';
    if (isSyncing) return 'syncing';
    if (!cloudUser) return 'local';
    if (lastSyncError) return 'error';
    if (pendingSyncSummary.total > 0) return 'pending';
    return 'synced';
  }, [isOnline, isSyncing, cloudUser, lastSyncError, pendingSyncSummary.total]);

  // Shift Handlers
  const handleOpenShift = async (params: {
    openingFundUsd: number;
    openingFundVes: number;
    openingNote?: string;
  }) => {
    if (!activeCashier || !activeBranch) return;
    const now = new Date().toISOString();

    const newShift: Shift = {
      id: `shift-${Date.now()}`,
      branchId: activeBranch.id,
      branchName: activeBranch.name,
      cashierId: activeCashier.id,
      cashierName: activeCashier.name,
      cashierRole: activeCashier.role,
      openedAt: now,
      updatedAt: now,
      openingFundUsd: params.openingFundUsd,
      openingFundVes: params.openingFundVes,
      openingNote: params.openingNote,
      status: 'open',
      syncStatus: 'pending',
    };

    const queueItem = buildSyncQueueItem({
      entityType: 'shift',
      entityId: newShift.id,
      operation: 'open',
      summary: `Apertura turno ${activeBranch.name} (${activeCashier.name})`,
      timestamp: now,
    });

    await db.transaction('rw', [db.shifts, db.syncQueue], async () => {
      await db.shifts.put(newShift);
      await db.syncQueue.put(queueItem);
    });

    await reloadAllData();
    if (navigator.onLine) {
      await triggerSyncQueue('auto');
    }
  };

  const handleCloseShift = async (params: {
    shiftId: string;
    countedCashUsd: number;
    countedCashVes: number;
    expectedCashUsd: number;
    expectedCashVes: number;
    digitalTotalUsd: number;
    creditTotalUsd: number;
    salesCount: number;
    closingNote?: string;
  }) => {
    const now = new Date().toISOString();
    const targetShift = shifts.find((s) => s.id === params.shiftId);

    const queueItem = buildSyncQueueItem({
      entityType: 'shift',
      entityId: params.shiftId,
      operation: 'close',
      summary: `Cierre turno ${targetShift?.branchName ?? activeBranch?.name ?? ''} (${params.salesCount} ventas)`,
      timestamp: now,
    });

    await db.transaction('rw', [db.shifts, db.syncQueue], async () => {
      await db.shifts.update(params.shiftId, {
        closedAt: now,
        updatedAt: now,
        status: 'closed',
        countedCashUsd: params.countedCashUsd,
        countedCashVes: params.countedCashVes,
        expectedCashUsd: params.expectedCashUsd,
        expectedCashVes: params.expectedCashVes,
        diffUsd: round2(params.countedCashUsd - params.expectedCashUsd),
        diffVes: round2(params.countedCashVes - params.expectedCashVes),
        digitalTotalUsd: params.digitalTotalUsd,
        creditTotalUsd: params.creditTotalUsd,
        salesCount: params.salesCount,
        closingNote: params.closingNote,
        syncStatus: 'pending',
        syncedAt: undefined,
      });
      await db.syncQueue.put(queueItem);
    });

    await reloadAllData();
    if (navigator.onLine) {
      await triggerSyncQueue('auto');
    }
  };

  const handleDeleteShift = async (shiftId: string) => {
    if (!isAdmin && !permissions.deleteShifts) return;
    const targetShift = shifts.find((s) => s.id === shiftId);
    if (!targetShift) return;
    if (isBranchLocked && lockedBranchId && targetShift.branchId !== lockedBranchId) return;

    const now = new Date().toISOString();
    const queueItem = buildSyncQueueItem({
      entityType: 'shift',
      entityId: shiftId,
      operation: 'delete',
      summary: `Eliminar turno ${targetShift.branchName} (${targetShift.cashierName})`,
      timestamp: now,
    });

    await db.transaction('rw', [db.shifts, db.syncQueue], async () => {
      await db.shifts.delete(shiftId);
      await db.syncQueue.put(queueItem);
    });

    await reloadAllData();
    if (navigator.onLine) {
      await triggerSyncQueue('auto');
    }
  };

  // Multi-Branch Stock Load & Transfer Handlers
  const handleLoadStock = async (params: {
    branchId: string;
    productId: string;
    quantity: number;
    notes?: string;
  }) => {
    if (!activeCashier || (!isAdmin && !permissions.editInventory)) return;
    if (!Number.isFinite(params.quantity) || params.quantity <= 0) return;
    const effectiveBranchId =
      isBranchLocked && lockedBranchId ? lockedBranchId : params.branchId;
    const targetBranch = branches.find((b) => b.id === effectiveBranchId);
    const targetProduct = products.find((p) => p.id === params.productId);
    if (!targetBranch || !targetProduct) return;

    const now = new Date().toISOString();

    const movement: StockTransfer = {
      id: `mov-${Date.now()}`,
      type: 'load',
      productId: targetProduct.id,
      productName: targetProduct.name,
      productSku: targetProduct.sku,
      toBranchId: targetBranch.id,
      toBranchName: targetBranch.name,
      quantity: params.quantity,
      cashierId: activeCashier.id,
      cashierName: activeCashier.name,
      notes: params.notes,
      createdAt: now,
      updatedAt: now,
      syncStatus: 'pending',
    };

    const queueItem = buildSyncQueueItem({
      entityType: 'stockTransfer',
      entityId: movement.id,
      operation: 'load',
      summary: `Carga +${params.quantity} und ${targetProduct.sku} en ${targetBranch.name}`,
      timestamp: now,
    });

    await db.transaction('rw', [db.products, db.stockTransfers, db.syncQueue], async () => {
      const freshProd = await db.products.get(targetProduct.id);
      if (!freshProd) return;
      const currentQty = freshProd.stockByBranch[targetBranch.id] ?? 0;
      await db.products.update(freshProd.id, {
        stockByBranch: {
          ...freshProd.stockByBranch,
          [targetBranch.id]: Number((currentQty + params.quantity).toFixed(3)),
        },
        updatedAt: now,
        syncStatus: 'pending',
        syncedAt: undefined,
      });
      await db.stockTransfers.put(movement);
      await db.syncQueue.put(queueItem);
    });

    await reloadAllData();
    if (navigator.onLine) {
      await triggerSyncQueue('auto');
    }
  };

  const handleTransferStock = async (params: {
    fromBranchId: string;
    toBranchId: string;
    productId: string;
    quantity: number;
    notes?: string;
  }) => {
    if (!activeCashier || (!isAdmin && (!permissions.editInventory || isBranchLocked))) return;
    if (
      params.fromBranchId === params.toBranchId ||
      !Number.isFinite(params.quantity) ||
      params.quantity <= 0
    ) {
      return;
    }
    const fromBranch = branches.find((b) => b.id === params.fromBranchId);
    const toBranch = branches.find((b) => b.id === params.toBranchId);
    const targetProduct = products.find((p) => p.id === params.productId);
    if (!fromBranch || !toBranch || !targetProduct) return;

    const now = new Date().toISOString();

    const movement: StockTransfer = {
      id: `trf-${Date.now()}`,
      type: 'transfer',
      productId: targetProduct.id,
      productName: targetProduct.name,
      productSku: targetProduct.sku,
      fromBranchId: fromBranch.id,
      fromBranchName: fromBranch.name,
      toBranchId: toBranch.id,
      toBranchName: toBranch.name,
      quantity: params.quantity,
      cashierId: activeCashier.id,
      cashierName: activeCashier.name,
      notes: params.notes,
      createdAt: now,
      updatedAt: now,
      syncStatus: 'pending',
    };

    const queueItem = buildSyncQueueItem({
      entityType: 'stockTransfer',
      entityId: movement.id,
      operation: 'transfer',
      summary: `Traslado ${params.quantity} und ${targetProduct.sku} (${fromBranch.name} → ${toBranch.name})`,
      timestamp: now,
    });

    await db.transaction('rw', [db.products, db.stockTransfers, db.syncQueue], async () => {
      const freshProd = await db.products.get(targetProduct.id);
      if (!freshProd) return;
      const sourceQty = freshProd.stockByBranch[fromBranch.id] ?? 0;
      const destQty = freshProd.stockByBranch[toBranch.id] ?? 0;
      if (sourceQty < params.quantity) return;

      await db.products.update(freshProd.id, {
        stockByBranch: {
          ...freshProd.stockByBranch,
          [fromBranch.id]: Number(Math.max(0, sourceQty - params.quantity).toFixed(3)),
          [toBranch.id]: Number((destQty + params.quantity).toFixed(3)),
        },
        updatedAt: now,
        syncStatus: 'pending',
        syncedAt: undefined,
      });
      await db.stockTransfers.put(movement);
      await db.syncQueue.put(queueItem);
    });

    await reloadAllData();
    if (navigator.onLine) {
      await triggerSyncQueue('auto');
    }
  };

  // Receivable settlement handler
  const handleSettleReceivable = async (saleId: string, amountUsd: number) => {
    if (!activeCashier || (!isAdmin && !permissions.viewReports)) return;
    if (!Number.isFinite(amountUsd) || amountUsd <= 0) return;
    const sale = await db.sales.get(saleId);
    if (!sale || sale.pendingUsd <= 0) return;
    if (isBranchLocked && lockedBranchId && sale.branchId !== lockedBranchId) return;

    const now = new Date().toISOString();
    const appliedUsd = round2(Math.min(sale.pendingUsd, amountUsd));
    const nextPending = round2(Math.max(0, sale.pendingUsd - appliedUsd));
    const nextPaid = round2(sale.paidUsd + appliedUsd);

    const queueItem = buildSyncQueueItem({
      entityType: 'sale',
      entityId: sale.id,
      operation: 'update',
      summary: `Cobro crédito ${sale.receiptNumber} (${formatUsd(appliedUsd)})`,
      timestamp: now,
    });

    await db.transaction('rw', [db.sales, db.customers, db.syncQueue], async () => {
      await db.sales.update(sale.id, {
        paidUsd: nextPaid,
        pendingUsd: nextPending,
        updatedAt: now,
        payments: [
          ...sale.payments,
          {
            method: 'Efectivo Divisa $',
            amountUsd: appliedUsd,
            amountVes: round2(appliedUsd * exchangeRate),
            reference: 'Cobro de crédito',
          },
        ],
        syncStatus: 'pending',
        syncedAt: undefined,
      });

      const customer = await db.customers.get(sale.customerId);
      if (customer) {
        await db.customers.update(customer.id, {
          balanceUsd: round2(Math.max(0, customer.balanceUsd - appliedUsd)),
          updatedAt: now,
          syncStatus: 'pending',
          syncedAt: undefined,
        });
        await db.syncQueue.put(
          buildSyncQueueItem({
            entityType: 'customer',
            entityId: customer.id,
            operation: 'update',
            summary: `Saldo cliente ${customer.name} por cobro ${sale.receiptNumber}`,
            timestamp: now,
          })
        );
      }

      await db.syncQueue.put(queueItem);
    });

    await reloadAllData();
    if (navigator.onLine) {
      await triggerSyncQueue('auto');
    }
  };

  // Bulk Pricing, Suppliers & Expenses Handlers
  const handleUpdateProductPricing = async (
    productId: string,
    costUsd: number,
    priceUsd: number
  ) => {
    if (!activeCashier || (!isAdmin && !permissions.manageCosting && !permissions.editInventory)) return;
    if (!Number.isFinite(costUsd) || costUsd < 0 || !Number.isFinite(priceUsd) || priceUsd <= 0) {
      return;
    }
    const now = new Date().toISOString();
    const product = products.find((p) => p.id === productId);
    if (!product) return;

    const queueItem = buildSyncQueueItem({
      entityType: 'product',
      entityId: productId,
      operation: 'update',
      summary: `Precio ${product.sku}: ${formatUsd(priceUsd)}`,
      timestamp: now,
    });

    await db.transaction('rw', [db.products, db.syncQueue], async () => {
      await db.products.update(productId, {
        costUsd: round2(costUsd),
        priceUsd: round2(priceUsd),
        updatedAt: now,
        syncStatus: 'pending',
        syncedAt: undefined,
      });
      await db.syncQueue.put(queueItem);
    });

    await reloadAllData();
    if (navigator.onLine) {
      await triggerSyncQueue('auto');
    }
  };

  const handleAddSupplierQuote = async (params: {
    supplierName: string;
    supplierPhone?: string;
    productId: string;
    bulkCostUsd: number;
    unitsPerBulk: number;
    notes?: string;
  }) => {
    if (!activeCashier || (!isAdmin && !permissions.manageCosting)) return;
    const cleanSupplier = params.supplierName.trim().slice(0, 120);
    if (
      !cleanSupplier ||
      !Number.isFinite(params.bulkCostUsd) ||
      params.bulkCostUsd <= 0 ||
      !Number.isInteger(params.unitsPerBulk) ||
      params.unitsPerBulk <= 0
    ) {
      return;
    }
    const product = products.find((p) => p.id === params.productId);
    if (!product) return;

    const now = new Date().toISOString();
    const quote: SupplierQuote = {
      id: `quote-${Date.now()}`,
      supplierName: cleanSupplier,
      supplierPhone: params.supplierPhone?.trim().slice(0, 30),
      productId: product.id,
      productName: product.name,
      productSku: product.sku,
      bulkCostUsd: round2(params.bulkCostUsd),
      unitsPerBulk: params.unitsPerBulk,
      unitCostUsd: round2(params.bulkCostUsd / params.unitsPerBulk),
      notes: params.notes?.trim().slice(0, 500),
      updatedAt: now,
      syncStatus: 'pending',
    };

    const queueItem = buildSyncQueueItem({
      entityType: 'supplierQuote',
      entityId: quote.id,
      operation: 'create',
      summary: `Cotización ${quote.supplierName} (${product.sku})`,
      timestamp: now,
    });

    await db.transaction('rw', [db.supplierQuotes, db.syncQueue], async () => {
      await db.supplierQuotes.put(quote);
      await db.syncQueue.put(queueItem);
    });

    await reloadAllData();
    if (navigator.onLine) {
      await triggerSyncQueue('auto');
    }
  };

  const handleDeleteSupplierQuote = async (quoteId: string) => {
    if (!activeCashier || (!isAdmin && !permissions.manageCosting)) return;
    const existing = supplierQuotes.find((q) => q.id === quoteId);
    const now = new Date().toISOString();
    const queueItem = buildSyncQueueItem({
      entityType: 'supplierQuote',
      entityId: quoteId,
      operation: 'delete',
      summary: `Eliminar cotización ${existing?.supplierName ?? quoteId}`,
      timestamp: now,
    });

    await db.transaction('rw', [db.supplierQuotes, db.syncQueue], async () => {
      await db.supplierQuotes.delete(quoteId);
      await db.syncQueue.put(queueItem);
    });

    await reloadAllData();
    if (navigator.onLine) {
      await triggerSyncQueue('auto');
    }
  };

  const handleAddExpense = async (params: {
    branchId: string;
    type: ExpenseType;
    category: string;
    description: string;
    amountUsd: number;
    expenseDate: string;
    notes?: string;
  }) => {
    if (!activeCashier || (!isAdmin && !permissions.manageCosting)) return;
    const cleanDescription = params.description.trim().slice(0, 200);
    if (!cleanDescription || !Number.isFinite(params.amountUsd) || params.amountUsd <= 0) return;
    const effectiveBranchId =
      isBranchLocked && lockedBranchId ? lockedBranchId : params.branchId;
    const branch = branches.find((b) => b.id === effectiveBranchId) || activeBranch;
    if (!branch) return;

    const now = new Date().toISOString();
    const expense: Expense = {
      id: `exp-${Date.now()}`,
      branchId: branch.id,
      branchName: branch.name,
      type: params.type,
      category: params.category.trim().slice(0, 80) || 'General',
      description: cleanDescription,
      amountUsd: round2(params.amountUsd),
      amountVes: round2(params.amountUsd * exchangeRate),
      exchangeRate,
      expenseDate: params.expenseDate,
      cashierId: activeCashier.id,
      cashierName: activeCashier.name,
      notes: params.notes?.trim().slice(0, 500),
      createdAt: now,
      updatedAt: now,
      syncStatus: 'pending',
    };

    const queueItem = buildSyncQueueItem({
      entityType: 'expense',
      entityId: expense.id,
      operation: 'create',
      summary: `Gasto ${expense.type === 'fixed' ? 'fijo' : 'variable'}: ${expense.description} (${formatUsd(expense.amountUsd)})`,
      timestamp: now,
    });

    await db.transaction('rw', [db.expenses, db.syncQueue], async () => {
      await db.expenses.put(expense);
      await db.syncQueue.put(queueItem);
    });

    await reloadAllData();
    if (navigator.onLine) {
      await triggerSyncQueue('auto');
    }
  };

  const handleDeleteExpense = async (expenseId: string) => {
    if (!isAdmin && !permissions.manageCosting) return;
    const existing = expenses.find((e) => e.id === expenseId);
    if (isBranchLocked && lockedBranchId && existing && existing.branchId !== lockedBranchId) {
      return;
    }
    const now = new Date().toISOString();
    const queueItem = buildSyncQueueItem({
      entityType: 'expense',
      entityId: expenseId,
      operation: 'delete',
      summary: `Eliminar gasto: ${existing?.description ?? expenseId}`,
      timestamp: now,
    });

    await db.transaction('rw', [db.expenses, db.syncQueue], async () => {
      await db.expenses.delete(expenseId);
      await db.syncQueue.put(queueItem);
    });

    await reloadAllData();
    if (navigator.onLine) {
      await triggerSyncQueue('auto');
    }
  };

  const handleUpdateExpense = async (params: {
    id: string;
    branchId: string;
    type: ExpenseType;
    category: string;
    description: string;
    amountUsd: number;
    expenseDate: string;
  }) => {
    if (!isAdmin && !permissions.manageCosting) return;
    const cleanDescription = params.description.trim().slice(0, 200);
    if (!cleanDescription || !Number.isFinite(params.amountUsd) || params.amountUsd <= 0) return;
    const existing = expenses.find((e) => e.id === params.id);
    if (isBranchLocked && lockedBranchId && existing && existing.branchId !== lockedBranchId) {
      return;
    }
    const effectiveBranchId =
      isBranchLocked && lockedBranchId ? lockedBranchId : params.branchId;
    const branch = branches.find((b) => b.id === effectiveBranchId) || activeBranch;
    if (!branch) return;

    const now = new Date().toISOString();
    const roundedUsd = round2(params.amountUsd);
    const queueItem = buildSyncQueueItem({
      entityType: 'expense',
      entityId: params.id,
      operation: 'update',
      summary: `Editar gasto: ${cleanDescription} (${formatUsd(roundedUsd)})`,
      timestamp: now,
    });

    await db.transaction('rw', [db.expenses, db.syncQueue], async () => {
      await db.expenses.update(params.id, {
        branchId: branch.id,
        branchName: branch.name,
        type: params.type,
        category: params.category,
        description: params.description,
        amountUsd: roundedUsd,
        amountVes: round2(roundedUsd * exchangeRate),
        exchangeRate,
        expenseDate: params.expenseDate,
        updatedAt: now,
        syncStatus: 'pending',
        syncedAt: undefined,
      });
      await db.syncQueue.put(queueItem);
    });

    await reloadAllData();
    if (navigator.onLine) {
      await triggerSyncQueue('auto');
    }
  };

  // Branch CRUD Handlers (preserving branch ID on edit so stock/shifts/transfers remain intact)
  const handleCreateBranch = async (params: {
    name: string;
    code: string;
    address: string;
    phone: string;
  }): Promise<Branch> => {
    if (!isAdmin) {
      throw new Error('Solo el administrador puede crear sucursales.');
    }
    const cleanName = params.name.trim().slice(0, 100);
    const cleanCode = params.code.trim().toUpperCase().slice(0, 20);
    if (!cleanName || !cleanCode) {
      throw new Error('Nombre y código de sucursal son obligatorios.');
    }
    const now = new Date().toISOString();
    const newBranch: Branch = {
      id: `branch-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      name: cleanName,
      code: cleanCode,
      address: params.address.trim().slice(0, 240),
      phone: params.phone.trim().slice(0, 30),
      isActive: true,
      updatedAt: now,
      syncStatus: 'pending',
    };

    const queueItem = buildSyncQueueItem({
      entityType: 'branch',
      entityId: newBranch.id,
      operation: 'create',
      summary: `Nueva sucursal: ${newBranch.name} (${newBranch.code})`,
      timestamp: now,
    });

    await db.transaction('rw', [db.branches, db.syncQueue], async () => {
      await db.branches.put(newBranch);
      await db.syncQueue.put(queueItem);
    });

    await reloadAllData();
    if (navigator.onLine) {
      await triggerSyncQueue('auto');
    }
    return newBranch;
  };

  const handleUpdateBranch = async (updatedBranch: Branch) => {
    if (!isAdmin) return;
    const cleanName = updatedBranch.name.trim().slice(0, 100);
    const cleanCode = updatedBranch.code.trim().toUpperCase().slice(0, 20);
    if (!cleanName || !cleanCode) return;
    const now = new Date().toISOString();
    const queueItem = buildSyncQueueItem({
      entityType: 'branch',
      entityId: updatedBranch.id,
      operation: 'update',
      summary: `Editar sucursal: ${cleanName} (${cleanCode})`,
      timestamp: now,
    });

    await db.transaction('rw', [db.branches, db.syncQueue], async () => {
      await db.branches.update(updatedBranch.id, {
        name: cleanName,
        code: cleanCode,
        address: updatedBranch.address.trim().slice(0, 240),
        phone: updatedBranch.phone.trim().slice(0, 30),
        isActive: updatedBranch.isActive,
        updatedAt: now,
        syncStatus: 'pending',
        syncedAt: undefined,
      });
      await db.syncQueue.put(queueItem);
    });

    await reloadAllData();
    if (navigator.onLine) {
      await triggerSyncQueue('auto');
    }
  };

  const handleToggleBranchActive = async (
    branchId: string
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!isAdmin) {
      return { ok: false, error: 'Solo el administrador puede gestionar sucursales.' };
    }
    const target = branches.find((b) => b.id === branchId);
    if (!target) return { ok: false, error: 'Sucursal no encontrada.' };

    const activeCount = branches.filter((b) => b.isActive).length;
    if (target.isActive && activeCount <= 1) {
      return {
        ok: false,
        error: 'Debe permanecer al menos una sucursal activa para operar en caja.',
      };
    }

    const now = new Date().toISOString();
    const nextActive = !target.isActive;
    const queueItem = buildSyncQueueItem({
      entityType: 'branch',
      entityId: branchId,
      operation: 'update',
      summary: `${nextActive ? 'Activar' : 'Desactivar'} sucursal: ${target.name}`,
      timestamp: now,
    });

    await db.transaction('rw', [db.branches, db.syncQueue], async () => {
      await db.branches.update(branchId, {
        isActive: nextActive,
        updatedAt: now,
        syncStatus: 'pending',
        syncedAt: undefined,
      });
      await db.syncQueue.put(queueItem);
    });

    if (!nextActive && activeBranchId === branchId) {
      const replacement = branches.find((b) => b.id !== branchId && b.isActive);
      if (replacement) {
        setActiveBranchId(replacement.id);
        persistSetting('activeBranchId', replacement.id);
        setCart([]);
      }
    }

    await reloadAllData();
    if (navigator.onLine) {
      await triggerSyncQueue('auto');
    }
    return { ok: true };
  };

  const handleDeleteBranch = async (
    branchId: string
  ): Promise<{ ok: boolean; error?: string }> => {
    if (!isAdmin) {
      return { ok: false, error: 'Solo el administrador puede eliminar sucursales.' };
    }
    const target = branches.find((b) => b.id === branchId);
    if (!target) return { ok: false, error: 'Sucursal no encontrada.' };
    if (branches.length <= 1) {
      return {
        ok: false,
        error: 'No puedes eliminar la única sucursal registrada.',
      };
    }

    const otherActive = branches.find((b) => b.id !== branchId && b.isActive);
    const replacement = otherActive || branches.find((b) => b.id !== branchId);

    const now = new Date().toISOString();
    const queueItem = buildSyncQueueItem({
      entityType: 'branch',
      entityId: branchId,
      operation: 'delete',
      summary: `Eliminar sucursal: ${target.name} (${target.code})`,
      timestamp: now,
    });

    await db.transaction('rw', [db.branches, db.syncQueue], async () => {
      await db.branches.delete(branchId);
      if (!otherActive && replacement) {
        await db.branches.update(replacement.id, {
          isActive: true,
          updatedAt: now,
          syncStatus: 'pending',
          syncedAt: undefined,
        });
      }
      await db.syncQueue.put(queueItem);
    });

    if (activeBranchId === branchId && replacement) {
      setActiveBranchId(replacement.id);
      persistSetting('activeBranchId', replacement.id);
      setCart([]);
    }

    await reloadAllData();
    if (navigator.onLine) {
      await triggerSyncQueue('auto');
    }
    return { ok: true };
  };

  // Direct Product & Stock CRUD Handlers (no duplicate products on edit)
  const handleCreateProduct = async (params: {
    name: string;
    sku: string;
    barcode?: string;
    category: string;
    unit: string;
    minStock: number;
    costUsd: number;
    priceUsd: number;
    taxExempt: boolean;
    imageUrl?: string;
    stockByBranch: Record<string, number>;
  }) => {
    if (!isAdmin && !permissions.editInventory) return;
    const cleanName = params.name.trim().slice(0, 140);
    const cleanSku = params.sku.trim().toUpperCase().slice(0, 60);
    if (
      !cleanName ||
      !Number.isFinite(params.costUsd) ||
      params.costUsd < 0 ||
      !Number.isFinite(params.priceUsd) ||
      params.priceUsd <= 0
    ) {
      return;
    }
    const isFractionalUnit = isWeightOrVolumeUnit(params.unit);
    const sanitizedStockByBranch: Record<string, number> = {};
    for (const [bId, qty] of Object.entries(params.stockByBranch)) {
      sanitizedStockByBranch[bId] = Number.isFinite(qty)
        ? Math.max(0, isFractionalUnit ? roundQty(qty) : Math.floor(qty))
        : 0;
    }
    const safeImageUrl = getSafeImageUrl(params.imageUrl) ?? undefined;
    const now = new Date().toISOString();
    const newProduct: Product = {
      id: `prod-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      name: cleanName,
      sku: cleanSku,
      barcode: params.barcode?.trim().slice(0, 60) || undefined,
      category: params.category.trim().slice(0, 80) || 'General',
      unit: params.unit.trim().slice(0, 20) || 'und',
      minStock: Number.isFinite(params.minStock) ? Math.max(0, Math.floor(params.minStock)) : 0,
      costUsd: round2(params.costUsd),
      priceUsd: round2(params.priceUsd),
      taxExempt: params.taxExempt,
      imageUrl: safeImageUrl,
      image_url: safeImageUrl,
      stockByBranch: sanitizedStockByBranch,
      updatedAt: now,
      syncStatus: 'pending',
    };

    const queueItem = buildSyncQueueItem({
      entityType: 'product',
      entityId: newProduct.id,
      operation: 'create',
      summary: `Nuevo producto: ${newProduct.sku || 'sin SKU'} — ${newProduct.name}`,
      timestamp: now,
    });

    await db.transaction('rw', [db.products, db.syncQueue], async () => {
      await db.products.put(newProduct);
      await db.syncQueue.put(queueItem);
    });

    await reloadAllData();
    if (navigator.onLine) {
      await triggerSyncQueue('auto');
    }
    return newProduct;
  };

  const handleUpdateProduct = async (updatedProduct: Product) => {
    if (!isAdmin && !permissions.editInventory) return;
    const cleanName = updatedProduct.name.trim().slice(0, 140);
    const cleanSku = updatedProduct.sku.trim().toUpperCase().slice(0, 60);
    if (
      !cleanName ||
      !Number.isFinite(updatedProduct.costUsd) ||
      updatedProduct.costUsd < 0 ||
      !Number.isFinite(updatedProduct.priceUsd) ||
      updatedProduct.priceUsd <= 0
    ) {
      return;
    }
    const isFractionalUnit = isWeightOrVolumeUnit(updatedProduct.unit);
    const sanitizedStockByBranch: Record<string, number> = {};
    for (const [bId, qty] of Object.entries(updatedProduct.stockByBranch)) {
      sanitizedStockByBranch[bId] = Number.isFinite(qty)
        ? Math.max(0, isFractionalUnit ? roundQty(qty) : Math.floor(qty))
        : 0;
    }
    const safeImageUrl =
      getSafeImageUrl(updatedProduct.imageUrl ?? updatedProduct.image_url) ?? undefined;
    const safeProduct: Product = {
      ...updatedProduct,
      name: cleanName,
      sku: cleanSku,
      barcode: updatedProduct.barcode?.trim().slice(0, 60) || undefined,
      category: updatedProduct.category.trim().slice(0, 80) || 'General',
      unit: updatedProduct.unit.trim().slice(0, 20) || 'und',
      minStock: Number.isFinite(updatedProduct.minStock)
        ? Math.max(0, Math.floor(updatedProduct.minStock))
        : 0,
      costUsd: round2(updatedProduct.costUsd),
      priceUsd: round2(updatedProduct.priceUsd),
      imageUrl: safeImageUrl,
      image_url: safeImageUrl,
      stockByBranch: sanitizedStockByBranch,
    };
    const now = new Date().toISOString();
    const queueItem = buildSyncQueueItem({
      entityType: 'product',
      entityId: safeProduct.id,
      operation: 'update',
      summary: `Editar stock/producto: ${safeProduct.sku || 'sin SKU'} — ${safeProduct.name}`,
      timestamp: now,
    });

    await db.transaction('rw', [db.products, db.syncQueue], async () => {
      await db.products.put({
        ...safeProduct,
        updatedAt: now,
        syncStatus: 'pending',
        syncedAt: undefined,
      });
      await db.syncQueue.put(queueItem);
    });

    setCart((prev) =>
      prev.map((item) =>
        item.productId === updatedProduct.id
          ? {
              ...item,
              sku: updatedProduct.sku,
              name: updatedProduct.name,
              unit: updatedProduct.unit,
              priceUsd: updatedProduct.priceUsd,
              costUsd: updatedProduct.costUsd,
              taxExempt: updatedProduct.taxExempt,
            }
          : item
      )
    );

    await reloadAllData();
    if (navigator.onLine) {
      await triggerSyncQueue('auto');
    }
  };

  const handleDeleteProduct = async (productId: string) => {
    if (!isAdmin && !permissions.editInventory) return;
    const existing = products.find((p) => p.id === productId);
    const now = new Date().toISOString();
    const queueItem = buildSyncQueueItem({
      entityType: 'product',
      entityId: productId,
      operation: 'delete',
      summary: `Eliminar producto: ${existing?.sku ?? productId} — ${existing?.name ?? ''}`,
      timestamp: now,
    });

    await db.transaction('rw', [db.products, db.syncQueue], async () => {
      await db.products.delete(productId);
      await db.syncQueue.put(queueItem);
    });

    setCart((prev) => prev.filter((item) => item.productId !== productId));

    await reloadAllData();
    if (navigator.onLine) {
      await triggerSyncQueue('auto');
    }
  };

  // Sale Edit & Delete Handlers (with automatic stock & receivable recalculation)
  const handleUpdateSale = async (updatedSale: Sale) => {
    if (!isAdmin && !permissions.editOrDeleteSales) return;
    const now = new Date().toISOString();

    await db.transaction('rw', [db.sales, db.products, db.customers, db.syncQueue], async () => {
      const oldSale = await db.sales.get(updatedSale.id);
      if (!oldSale) return;
      if (isBranchLocked && lockedBranchId && oldSale.branchId !== lockedBranchId) return;

      // Adjust stock deltas in the sale's branch
      const oldQtyByProd = new Map<string, number>();
      oldSale.items.forEach((item) => {
        oldQtyByProd.set(item.productId, (oldQtyByProd.get(item.productId) ?? 0) + item.quantity);
      });
      const newQtyByProd = new Map<string, number>();
      updatedSale.items.forEach((item) => {
        newQtyByProd.set(item.productId, (newQtyByProd.get(item.productId) ?? 0) + item.quantity);
      });

      const allProductIds = new Set([...oldQtyByProd.keys(), ...newQtyByProd.keys()]);
      for (const productId of allProductIds) {
        const oldQty = oldQtyByProd.get(productId) ?? 0;
        const newQty = newQtyByProd.get(productId) ?? 0;
        const stockDelta = oldQty - newQty; // positive restores stock, negative deducts more
        if (stockDelta !== 0) {
          const prod = await db.products.get(productId);
          if (prod) {
            const currentStock = prod.stockByBranch[oldSale.branchId] ?? 0;
            await db.products.update(prod.id, {
              stockByBranch: {
                ...prod.stockByBranch,
                [oldSale.branchId]: Math.max(0, roundQty(currentStock + stockDelta)),
              },
              updatedAt: now,
              syncStatus: 'pending',
              syncedAt: undefined,
            });
            await db.syncQueue.put(
              buildSyncQueueItem({
                entityType: 'product',
                entityId: prod.id,
                operation: 'update',
                summary: `Ajuste stock por edición venta ${updatedSale.receiptNumber}`,
                timestamp: now,
              })
            );
          }
        }
      }

      // Adjust customer receivable balance delta
      const pendingDelta = round2(updatedSale.pendingUsd - oldSale.pendingUsd);
      if (Math.abs(pendingDelta) >= 0.01) {
        const customer = await db.customers.get(oldSale.customerId);
        if (customer) {
          await db.customers.update(customer.id, {
            balanceUsd: round2(Math.max(0, (customer.balanceUsd || 0) + pendingDelta)),
            updatedAt: now,
            syncStatus: 'pending',
            syncedAt: undefined,
          });
          await db.syncQueue.put(
            buildSyncQueueItem({
              entityType: 'customer',
              entityId: customer.id,
              operation: 'update',
              summary: `Ajuste saldo por edición venta ${updatedSale.receiptNumber}`,
              timestamp: now,
            })
          );
        }
      }

      await db.sales.put({
        ...updatedSale,
        updatedAt: now,
        syncStatus: 'pending',
        syncedAt: undefined,
      });

      await db.syncQueue.put(
        buildSyncQueueItem({
          entityType: 'sale',
          entityId: updatedSale.id,
          operation: 'update',
          summary: `Editar venta ${updatedSale.receiptNumber} (${formatUsd(updatedSale.totalUsd)})`,
          timestamp: now,
        })
      );
    });

    await reloadAllData();
    if (navigator.onLine) {
      await triggerSyncQueue('auto');
    }
  };

  const handleDeleteSale = async (saleId: string) => {
    if (!isAdmin && !permissions.editOrDeleteSales) return;
    const now = new Date().toISOString();

    await db.transaction('rw', [db.sales, db.products, db.customers, db.syncQueue], async () => {
      const oldSale = await db.sales.get(saleId);
      if (!oldSale) return;
      if (isBranchLocked && lockedBranchId && oldSale.branchId !== lockedBranchId) return;

      // Restore sold quantities back to the branch's stock
      for (const item of oldSale.items) {
        const prod = await db.products.get(item.productId);
        if (prod) {
          const currentStock = prod.stockByBranch[oldSale.branchId] ?? 0;
          await db.products.update(prod.id, {
            stockByBranch: {
              ...prod.stockByBranch,
              [oldSale.branchId]: Math.max(0, roundQty(currentStock + item.quantity)),
            },
            updatedAt: now,
            syncStatus: 'pending',
            syncedAt: undefined,
          });
          await db.syncQueue.put(
            buildSyncQueueItem({
              entityType: 'product',
              entityId: prod.id,
              operation: 'update',
              summary: `Devolución stock por eliminación venta ${oldSale.receiptNumber}`,
              timestamp: now,
            })
          );
        }
      }

      // Reduce customer receivable balance if the deleted sale had pending credit
      if (oldSale.pendingUsd > 0) {
        const customer = await db.customers.get(oldSale.customerId);
        if (customer) {
          await db.customers.update(customer.id, {
            balanceUsd: round2(Math.max(0, (customer.balanceUsd || 0) - oldSale.pendingUsd)),
            updatedAt: now,
            syncStatus: 'pending',
            syncedAt: undefined,
          });
          await db.syncQueue.put(
            buildSyncQueueItem({
              entityType: 'customer',
              entityId: customer.id,
              operation: 'update',
              summary: `Ajuste saldo por eliminación venta ${oldSale.receiptNumber}`,
              timestamp: now,
            })
          );
        }
      }

      await db.sales.delete(saleId);
      await db.syncQueue.put(
        buildSyncQueueItem({
          entityType: 'sale',
          entityId: saleId,
          operation: 'delete',
          summary: `Eliminar venta ${oldSale.receiptNumber}`,
          timestamp: now,
        })
      );
    });

    await reloadAllData();
    if (navigator.onLine) {
      await triggerSyncQueue('auto');
    }
  };

  // Full Blank-Slate Data Wipe (clears all catalog, contacts & operational data locally & in Supabase; preserves account, subscription & internal users)
  const handleResetOperationalData = async () => {
    if (!isAdmin) {
      return {
        ok: false,
        cloudCleared: false,
        errorMessage: 'Solo el administrador puede ejecutar el borrado total.',
      };
    }
    const result = await resetAllUserData(cloudUserIdRef.current);
    setProducts([]);
    setCustomers([]);
    setSales([]);
    setShifts([]);
    setTransfers([]);
    setSupplierQuotes([]);
    setExpenses([]);
    setSyncQueue([]);
    setCart([]);
    setPayments([]);
    setOrderNotes('');
    setCompletedSale(null);
    setSelectedCustomerId('');
    setSelectedCategory('Todos');
    setSearchQuery('');
    setLastSyncError(null);
    setLastSyncedAt(null);
    setActiveBranchId(CLEAN_PRIMARY_BRANCH.id);
    persistSetting('activeBranchId', CLEAN_PRIMARY_BRANCH.id);
    setActiveCashier((prev) => (prev ? { ...prev, branchId: CLEAN_PRIMARY_BRANCH.id } : prev));
    await reloadAllData();
    if (result.ok) {
      showTemporarySyncNotice(
        result.cloudCleared
          ? 'Borrado total completado en este dispositivo y en Supabase (contadores en 0).'
          : 'Borrado total aplicado localmente (contadores en 0). La nube se limpiará al reconectar.'
      );
    }
    return result;
  };

  // Catalog & Cart helpers
  const categories = useMemo(() => {
    const unique = Array.from(new Set(products.map((p) => p.category)));
    return ['Todos', ...unique];
  }, [products]);

  const topSellingProductIds = useMemo(() => {
    const map = new Map<string, number>();
    sales.forEach((sale) => {
      sale.items.forEach((item) => {
        const current = map.get(item.productId) || 0;
        map.set(item.productId, current + item.quantity);
      });
    });
    return Array.from(map.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([id]) => id);
  }, [sales]);

  const filteredProducts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    const list = products.filter((product) => {
      const stock = product.stockByBranch[activeBranchId] ?? 0;
      const nameNorm = product.name.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
      const skuNorm = product.sku.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
      const barcodeNorm = product.barcode ? product.barcode.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "") : '';

      const matchesSearch = q ? (nameNorm.includes(q) || skuNorm.includes(q) || barcodeNorm.includes(q)) : true;
      if (!matchesSearch) return false;

      // Ocultar Agotados se respeta también cuando se está buscando.
      if (hideOutOfStock && stock <= 0) return false;
      const matchesCategory =
        selectedCategory === 'Todos' || product.category === selectedCategory;
      if (!matchesCategory) return false;
      return true;
    });

    if (selectedCategory === 'Todos') {
      return list.sort((a, b) => {
        const indexA = topSellingProductIds.indexOf(a.id);
        const indexB = topSellingProductIds.indexOf(b.id);
        const rankA = indexA === -1 ? 999999 : indexA;
        const rankB = indexB === -1 ? 999999 : indexB;
        if (rankA !== rankB) {
          return rankA - rankB;
        }
        return 0;
      });
    }

    return list;
  }, [products, searchQuery, selectedCategory, activeBranchId, hideOutOfStock, topSellingProductIds]);

  const productRefs = useRef<(HTMLButtonElement | null)[]>([]);
  useEffect(() => {
    productRefs.current = productRefs.current.slice(0, filteredProducts.length);
  }, [filteredProducts]);

  useEffect(() => {
    if (activeTab === 'pos' && !checkoutOpen) {
      const el = productRefs.current[activeProductIndex];
      if (el) {
        el.scrollIntoView({ block: 'nearest', behavior: 'auto' });
      }
    }
  }, [activeProductIndex, activeTab, checkoutOpen]);

  const formatPrimary = (usd: number): string =>
    currency === 'USD' ? formatUsd(usd) : formatVes(round2(usd * exchangeRate));

  const formatSecondary = (usd: number): string =>
    currency === 'USD' ? formatVes(round2(usd * exchangeRate)) : formatUsd(usd);

  const getBranchStock = (product: Product): number =>
    product.stockByBranch[activeBranchId] ?? 0;

  const getCartQuantity = (productId: string): number =>
    cart.find((item) => item.productId === productId)?.quantity ?? 0;

  const addToCart = (product: Product, quantityToAdd = 1) => {
    const available = roundQty(getBranchStock(product));
    const safeAdd = roundQty(quantityToAdd);
    if (available <= 0 || safeAdd <= 0) return;

    const currentQty = getCartQuantity(product.id);
    if (currentQty >= available - 0.0001) return;

    setCart((prev) => {
      const existing = prev.find((item) => item.productId === product.id);
      if (existing) {
        if (existing.quantity >= available - 0.0001) return prev;
        const nextQty = Math.min(available, roundQty(existing.quantity + safeAdd));
        return prev.map((item) =>
          item.productId === product.id ? { ...item, quantity: nextQty } : item
        );
      }
      const initialQty = Math.min(available, safeAdd);
      return [
        ...prev,
        {
          productId: product.id,
          sku: product.sku,
          name: product.name,
          unit: product.unit,
          priceUsd: product.priceUsd,
          costUsd: product.costUsd,
          quantity: initialQty,
          taxExempt: product.taxExempt,
        },
      ];
    });

    playAddToCartSound(soundEnabled);
  };

  const firePosFlyToCart = (product: Product, sourceEl: HTMLElement | null) => {
    if (!sourceEl) return;
    const desktopTarget = desktopCartTargetRef.current;
    const mobileTarget = mobileCartTargetRef.current;
    const desktopRect = desktopTarget?.getBoundingClientRect();
    const targetEl =
      desktopTarget && desktopRect && desktopRect.width > 0 && desktopRect.height > 0
        ? desktopTarget
        : mobileTarget;

    triggerFlyToCart({
      sourceEl,
      targetEl,
      imageUrl: product.imageUrl || product.image_url,
      productName: product.name,
      showPhoto,
    });
  };

  const handleCatalogProductTap = (product: Product, sourceEl: HTMLElement | null) => {
    const available = roundQty(getBranchStock(product));
    if (available <= 0) return;
    const currentQty = getCartQuantity(product.id);
    if (currentQty >= available - 0.0001) return;

    if (isWeightOrVolumeUnit(product.unit)) {
      setWeightPrompt({ product, sourceEl });
      return;
    }

    addToCart(product, 1);
    firePosFlyToCart(product, sourceEl);
  };

  const handleConfirmWeightPrompt = (quantity: number) => {
    if (!weightPrompt) return;
    const { product, sourceEl } = weightPrompt;
    addToCart(product, quantity);
    setWeightPrompt(null);
    firePosFlyToCart(product, sourceEl);
  };

  const updateCartQuantity = (productId: string, delta: number) => {
    const product = products.find((p) => p.id === productId);
    const maxStock = product ? roundQty(getBranchStock(product)) : 9999;

    setCart((prev) =>
      prev
        .map((item) => {
          if (item.productId !== productId) return item;
          const nextQty = Math.min(maxStock, roundQty(item.quantity + delta));
          return { ...item, quantity: nextQty };
        })
        .filter((item) => item.quantity > 0.0001)
    );
  };

  const setCartItemQuantity = (productId: string, nextQuantity: number) => {
    const product = products.find((p) => p.id === productId);
    const maxStock = product ? roundQty(getBranchStock(product)) : 9999;
    const rounded = roundQty(nextQuantity);

    if (rounded <= 0.0001) {
      setCart((prev) => prev.filter((item) => item.productId !== productId));
      return;
    }

    setCart((prev) =>
      prev.map((item) =>
        item.productId === productId
          ? { ...item, quantity: Math.min(maxStock, rounded) }
          : item
      )
    );
  };

  const setCartItemPrice = (productId: string, priceUsd: number) => {
    setCart((prev) =>
      prev.map((item) =>
        item.productId === productId
          ? { ...item, priceUsd: Math.max(0, roundPriceUsd(priceUsd)) }
          : item
      )
    );
  };

  const removeFromCart = (productId: string) => {
    setCart((prev) => prev.filter((item) => item.productId !== productId));
  };

  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      const q = searchQuery.trim().toLowerCase();
      const exactMatch = q ? products.find(
        (p) =>
          p.sku.toLowerCase() === q ||
          (p.barcode && p.barcode.toLowerCase() === q)
      ) : null;
      if (exactMatch && getBranchStock(exactMatch) > 0) {
        if (isWeightOrVolumeUnit(exactMatch.unit)) {
          setWeightPrompt({ product: exactMatch, sourceEl: null });
        } else {
          addToCart(exactMatch, 1);
        }
        setSearchQuery('');
      }
      searchInputRef.current?.blur();
      setActiveProductIndex(0);
    }
  };

  const cartTotals = useMemo(() => {
    const totals = calculateCartTotals(cart, exchangeRate, applyTax, applyCashea);
    const itemCount = roundQty(cart.reduce((sum, item) => sum + item.quantity, 0));
    return {
      ...totals,
      appliedExtraCharges:
        applyCashea && totals.casheaUsd > 0
          ? [
              {
                id: 'cashea-commission',
                name: 'Comisión Cashea',
                ratePercent: 6,
                amountUsd: totals.casheaUsd,
              },
            ]
          : [],
      totalExtraChargesUsd: totals.casheaUsd,
      itemCount,
    };
  }, [cart, applyTax, applyCashea, exchangeRate]);

  const handleCreateCustomer = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = newCustomerName.trim();
    const trimmedDoc = newCustomerDoc.trim().toUpperCase();
    if (!trimmedName) return;

    const now = new Date().toISOString();
    const customer: Customer = {
      id: `cust-${Date.now()}`,
      name: trimmedName,
      documentId: trimmedDoc,
      phone: newCustomerPhone.trim(),
      creditLimitUsd: 200,
      balanceUsd: 0,
      createdAt: now,
      updatedAt: now,
      syncStatus: 'pending',
    };

    const queueItem = buildSyncQueueItem({
      entityType: 'customer',
      entityId: customer.id,
      operation: 'create',
      summary: `Nuevo cliente: ${customer.name}${trimmedDoc ? ` (${trimmedDoc})` : ''}`,
      timestamp: now,
    });

    await db.transaction('rw', [db.customers, db.syncQueue], async () => {
      await db.customers.put(customer);
      await db.syncQueue.put(queueItem);
    });

    await reloadAllData();
    if (navigator.onLine) {
      await triggerSyncQueue('auto');
    }
    setSelectedCustomerId(customer.id);
    setNewCustomerName('');
    setNewCustomerDoc('');
    setNewCustomerPhone('');
    setShowNewCustomerForm(false);
    setShowCheckoutNewCustomer(false);
    setCheckoutError('');
  };

  const handleRegisterCustomerFromModule = async (customer: Customer): Promise<void> => {
    const now = new Date().toISOString();
    const queueItem = buildSyncQueueItem({
      entityType: 'customer',
      entityId: customer.id,
      operation: 'create',
      summary: `Nuevo cliente: ${customer.name}${customer.documentId ? ` (${customer.documentId})` : ''}`,
      timestamp: now,
    });

    await db.transaction('rw', [db.customers, db.syncQueue], async () => {
      await db.customers.put({
        ...customer,
        updatedAt: now,
        syncStatus: 'pending',
      });
      await db.syncQueue.put(queueItem);
    });

    await reloadAllData();
    if (navigator.onLine) {
      await triggerSyncQueue('auto');
    }
  };

  const handleDeleteCustomer = async (customerId: string): Promise<void> => {
    if (!activeCashier) return;
    const customer = customers.find((c) => c.id === customerId);
    if (!customer) return;
    // La deuda real está en las ventas; balanceUsd puede estar viejo.
    const hasPendingDebt = sales.some(
      (s) => s.customerId === customerId && (Number(s.pendingUsd) || 0) > 0
    );
    if (hasPendingDebt) return;
    const now = new Date().toISOString();
    const queueItem = buildSyncQueueItem({
      entityType: 'customer',
      entityId: customerId,
      operation: 'delete',
      summary: `Eliminar cliente: ${customer.name}`,
      timestamp: now,
    });

    await db.transaction('rw', [db.customers, db.syncQueue], async () => {
      await db.customers.delete(customerId);
      await db.syncQueue.put(queueItem);
    });

    await reloadAllData();
    if (navigator.onLine) {
      await triggerSyncQueue('auto');
    }
  };

  // Checkout helpers
  const activeMethodConfig = useMemo(
    () => PAYMENT_METHODS.find((m) => m.method === selectedMethod) || PAYMENT_METHODS[0],
    [selectedMethod]
  );

  const paidTotalUsd = useMemo(
    () => round2(payments.reduce((sum, p) => sum + p.amountUsd, 0)),
    [payments]
  );

  const remainingUsd = useMemo(
    () => round2(Math.max(0, cartTotals.totalUsd - paidTotalUsd)),
    [cartTotals.totalUsd, paidTotalUsd]
  );

  const changeUsd = useMemo(
    () => round2(Math.max(0, paidTotalUsd - cartTotals.totalUsd)),
    [cartTotals.totalUsd, paidTotalUsd]
  );

  const prefillPaymentInput = (method: PaymentMethod, targetUsd: number) => {
    const config = PAYMENT_METHODS.find((m) => m.method === method);
    if (!config || targetUsd <= 0) {
      setPaymentAmountInput('');
      return;
    }
    const suggested =
      config.currency === 'VES' ? round2(targetUsd * exchangeRate) : round2(targetUsd);
    setPaymentAmountInput(suggested.toFixed(2));
  };

  const rememberPaymentMethod = (method: PaymentMethod) => {
    setLastPaymentMethod(method);
    try {
      localStorage.setItem(LAST_PAYMENT_METHOD_STORAGE_KEY, method);
    } catch {
      // Ignore storage errors
    }
  };

  const openCheckoutModal = () => {
    if (cart.length === 0) return;
    setCompletedSale(null);
    setSaleType('cash');
    setPayments([]);
    setPaymentReference('');
    setCheckoutError('');
    setShowCheckoutNewCustomer(false);
    const defaultMethod: PaymentMethod = lastPaymentMethod || 'Efectivo Bs';
    setSelectedMethod(defaultMethod);
    prefillPaymentInput(defaultMethod, cartTotals.totalUsd);
    setCheckoutOpen(true);
    setMobileCartOpen(false);
  };

  useEffect(() => {
    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isInput = target && (
        target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.tagName === 'SELECT' ||
        target.isContentEditable
      );

      // F1 shortcut
      if (e.key === 'F1') {
        e.preventDefault();
        if (activeTab !== 'pos') {
          setActiveTab('pos');
        }
        setTimeout(() => {
          if (searchInputRef.current) {
            searchInputRef.current.focus();
            searchInputRef.current.select();
          }
        }, 50);
        return;
      }

      // F2 shortcut
      if (e.key === 'F2') {
        e.preventDefault();
        if (activeTab !== 'pos') {
          setActiveTab('pos');
        }
        setTimeout(() => {
          if (cart.length > 0 && !checkoutOpen && activeCashier) {
            openCheckoutModal();
          }
        }, 50);
        return;
      }

      // Escape handling
      if (e.key === 'Escape') {
        if (checkoutOpen) {
          e.preventDefault();
          setCheckoutOpen(false);
          setCompletedSale(null);
          setSelectedCustomerId('');
          return;
        }
        if (mobileCartOpen) {
          e.preventDefault();
          setMobileCartOpen(false);
          return;
        }
        if (customizeViewOpen) {
          e.preventDefault();
          setCustomizeViewOpen(false);
          return;
        }
        if (historyOpen) {
          e.preventDefault();
          setHistoryOpen(false);
          return;
        }
        if (isInput && target) {
          target.blur();
        }
        return;
      }

      // Checkout modal keyboard navigation
      if (checkoutOpen) {
        if (completedSale) {
          // Receipt screen: Enter must NOT close. Escape closes (handled above).
          if (e.key === 'Enter') {
            e.preventDefault();
          }
          return;
        }

        // Checkout open (normal payment selection)
        if (e.key === 'ArrowUp' || e.key === 'ArrowDown' || e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
          e.preventDefault();
          const currIdx = PAYMENT_METHODS.findIndex((m) => m.method === selectedMethod);
          if (currIdx === -1) return;
          let nextIdx = currIdx;
          if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
            nextIdx = (currIdx + 1) % PAYMENT_METHODS.length;
          } else {
            nextIdx = (currIdx - 1 + PAYMENT_METHODS.length) % PAYMENT_METHODS.length;
          }
          const nextMethod = PAYMENT_METHODS[nextIdx].method;
          setSelectedMethod(nextMethod);
          prefillPaymentInput(nextMethod, remainingUsd);
          return;
        }

        if (e.key === 'Enter' && !isInput) {
          e.preventDefault();
          if (selectedMethod === 'Cashea') {
            handleInitiateCasheaCheckout();
          } else if (paymentAmountInput.trim() !== '') {
            handleAddPaymentLine();
          } else {
            void handleConfirmSale();
          }
          return;
        }
        return;
      }

      // POS product grid & cart navigation (when activeTab === 'pos' and not inside input)
      if (activeTab === 'pos' && !isInput) {
        if (e.key === 'ArrowRight') {
          e.preventDefault();
          setActiveProductIndex((prev) => Math.min(filteredProducts.length - 1, prev + 1));
          return;
        }
        if (e.key === 'ArrowLeft') {
          e.preventDefault();
          setActiveProductIndex((prev) => Math.max(0, prev - 1));
          return;
        }
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          setActiveProductIndex((prev) => Math.min(filteredProducts.length - 1, prev + 4));
          return;
        }
        if (e.key === 'ArrowUp') {
          e.preventDefault();
          setActiveProductIndex((prev) => Math.max(0, prev - 4));
          return;
        }
        if (e.key === 'Enter') {
          e.preventDefault();
          const p = filteredProducts[activeProductIndex];
          if (p && (p.stockByBranch[activeBranchId] ?? 0) > 0) {
            handleCatalogProductTap(p, null);
          }
          return;
        }
        if (e.key === '+' || e.key === '=' || e.key === 'NumpadAdd') {
          e.preventDefault();
          const lastItem = cart[cart.length - 1];
          if (lastItem) {
            updateCartQuantity(lastItem.productId, 1);
          }
          return;
        }
        if (e.key === '-' || e.key === 'NumpadSubtract') {
          e.preventDefault();
          const lastItem = cart[cart.length - 1];
          if (lastItem) {
            updateCartQuantity(lastItem.productId, -1);
          }
          return;
        }
      }
    };

    window.addEventListener('keydown', handleGlobalKeyDown);
    return () => {
      window.removeEventListener('keydown', handleGlobalKeyDown);
    };
  }, [
    activeTab,
    cart,
    checkoutOpen,
    completedSale,
    activeCashier,
    mobileCartOpen,
    customizeViewOpen,
    historyOpen,
    filteredProducts,
    activeProductIndex,
    activeBranchId,
    selectedMethod,
    remainingUsd,
    paymentAmountInput,
  ]);

  const handleSelectMethod = (method: PaymentMethod) => {
    setSelectedMethod(method);
    setCheckoutError('');
    if (method === 'Cashea Manual') {
      setSaleType('credit');
      if (!creditDueDate) {
        const d = new Date();
        d.setDate(d.getDate() + 30);
        setCreditDueDate(d.toISOString().split('T')[0]);
      }
    } else {
      if (saleType === 'cash') {
        prefillPaymentInput(method, remainingUsd);
      }
    }
  };

  const buildPaymentEntryFromInput = (): SalePayment | null => {
    const raw = parseFloat(paymentAmountInput.replace(',', '.'));
    if (!Number.isFinite(raw) || raw <= 0) return null;

    const amountUsd =
      activeMethodConfig.currency === 'VES' ? round2(raw / exchangeRate) : round2(raw);
    const amountVes =
      activeMethodConfig.currency === 'VES' ? round2(raw) : round2(raw * exchangeRate);

    return {
      method: selectedMethod,
      amountUsd,
      amountVes,
      reference: paymentReference.trim() || undefined,
    };
  };

  const handleAddPaymentLine = () => {
    const entry = buildPaymentEntryFromInput();
    if (!entry) {
      setCheckoutError('Ingresa un monto válido para agregar el pago.');
      return;
    }
    rememberPaymentMethod(entry.method);
    const nextPayments = [...payments, entry];
    const nextPaid = round2(nextPayments.reduce((s, p) => s + p.amountUsd, 0));
    const nextRemaining = round2(Math.max(0, cartTotals.totalUsd - nextPaid));
    setPayments(nextPayments);
    setPaymentReference('');
    setCheckoutError('');
    if (saleType === 'cash') {
      prefillPaymentInput(selectedMethod, nextRemaining);
    } else {
      setPaymentAmountInput('');
    }
  };

  const handleRemovePaymentLine = (index: number) => {
    const nextPayments = payments.filter((_, idx) => idx !== index);
    const nextPaid = round2(nextPayments.reduce((s, p) => s + p.amountUsd, 0));
    const nextRemaining = round2(Math.max(0, cartTotals.totalUsd - nextPaid));
    setPayments(nextPayments);
    if (saleType === 'cash') {
      prefillPaymentInput(selectedMethod, nextRemaining);
    } else {
      setPaymentAmountInput('');
    }
  };

  const handleConfirmSale = async () => {
    if (isSubmittingSaleRef.current || !activeBranch || !activeCashier || cart.length === 0) return;
    isSubmittingSaleRef.current = true;
    setIsSubmittingSale(true);
    setCheckoutError('');

    try {
      const isCasheaManual = selectedMethod === 'Cashea Manual';
      const effectiveSaleType = isCasheaManual ? 'credit' : saleType;

      if (effectiveSaleType === 'credit' && !permissions.allowCreditSales) {
        setCheckoutError('Tu usuario no tiene permiso para registrar ventas a crédito o Cashea Manual.');
        return;
      }

      if (effectiveSaleType === 'credit' && !selectedCustomer) {
        setCheckoutError('Las ventas con Cashea Manual o Crédito requieren seleccionar o crear un cliente registrado (con Cédula / RIF).');
        return;
      }

      // For Cash sales, allow direct confirmation using the entered/prefilled amount input.
      // For "Efectivo Bs", also fall back to the full Bs total if Monto (Bs) is empty/zero.
      let finalPayments = [...payments];
      const autoAddedPayment = effectiveSaleType === 'cash' && finalPayments.length === 0;
      if (autoAddedPayment) {
        const quickEntry = buildPaymentEntryFromInput();
        if (quickEntry) {
          quickEntry.method = selectedMethod;
          if (
            selectedMethod === 'Efectivo Bs' &&
            Math.abs(quickEntry.amountVes - cartTotals.totalVes) < 0.005
          ) {
            quickEntry.amountUsd = cartTotals.totalUsd;
            quickEntry.amountVes = cartTotals.totalVes;
          }
          finalPayments = [quickEntry];
        } else if (selectedMethod === 'Efectivo Bs') {
          finalPayments = [
            {
              method: 'Efectivo Bs',
              amountUsd: cartTotals.totalUsd,
              amountVes: cartTotals.totalVes,
              reference: paymentReference.trim() || undefined,
            },
          ];
        }
      }

      const totalPaidUsd = round2(finalPayments.reduce((sum, p) => sum + p.amountUsd, 0));

      if (effectiveSaleType === 'cash' && totalPaidUsd + 0.01 < cartTotals.totalUsd) {
        setCheckoutError(
          `Faltan ${formatUsd(round2(cartTotals.totalUsd - totalPaidUsd))} (${formatVes(
            round2((cartTotals.totalUsd - totalPaidUsd) * exchangeRate)
          )}) para completar el pago de contado.`
        );
        return;
      }

      if (autoAddedPayment && finalPayments.length > 0) {
        setPayments(finalPayments);
      }

      const finalPendingUsd =
        effectiveSaleType === 'credit' ? round2(Math.max(0, cartTotals.totalUsd - totalPaidUsd)) : 0;
      const finalChangeUsd = round2(Math.max(0, totalPaidUsd - cartTotals.totalUsd));

      const now = new Date();
      const nowIso = now.toISOString();
      const receiptNumber = `P262-${String(sales.length + 1).padStart(4, '0')}`;

      const newSale: Sale = {
        id: `sale-${now.getTime()}`,
        receiptNumber,
        branchId: activeBranch.id,
        branchName: activeBranch.name,
        cashierId: activeCashier.id,
        cashierName: activeCashier.name,
        shiftId: activeShift?.id,
        customerId: selectedCustomer?.id ?? 'generic-client',
        customerName: selectedCustomer?.name ?? 'Cliente',
        customerPhone: selectedCustomer?.phone,
        saleType: effectiveSaleType,
        items: cart,
        exchangeRate,
        subtotalUsd: cartTotals.subtotalUsd,
        taxRate: cartTotals.taxRate,
        taxUsd: cartTotals.taxUsd,
        totalUsd: cartTotals.totalUsd,
        totalVes: cartTotals.totalVes,
        paidUsd: totalPaidUsd,
        pendingUsd: finalPendingUsd,
        changeUsd: finalChangeUsd,
        payments: finalPayments,
        extraCharges: cartTotals.appliedExtraCharges.length > 0 ? cartTotals.appliedExtraCharges : undefined,
        notes: orderNotes.trim() || undefined,
        dueDate: effectiveSaleType === 'credit' ? creditDueDate : undefined,
        createdAt: nowIso,
        updatedAt: nowIso,
        syncStatus: 'pending',
      };

      const queueItem = buildSyncQueueItem({
        entityType: 'sale',
        entityId: newSale.id,
        operation: 'create',
        summary: `Venta ${receiptNumber} (${saleType === 'cash' ? 'Contado' : 'Crédito'}) ${formatUsd(newSale.totalUsd)}`,
        timestamp: nowIso,
      });

      primePosAudio(soundEnabled);

      await db.transaction('rw', [db.sales, db.products, db.customers, db.syncQueue], async () => {
        await db.sales.put(newSale);

        for (const item of cart) {
          const prod = await db.products.get(item.productId);
          if (prod) {
            const currentStock = prod.stockByBranch[activeBranch.id] ?? 0;
            await db.products.update(prod.id, {
              stockByBranch: {
                ...prod.stockByBranch,
                [activeBranch.id]: Math.max(0, roundQty(currentStock - item.quantity)),
              },
              updatedAt: nowIso,
              syncStatus: 'pending',
              syncedAt: undefined,
            });
          }
        }

        if (saleType === 'credit' && finalPendingUsd > 0 && selectedCustomer) {
          await db.customers.update(selectedCustomer.id, {
            balanceUsd: round2((selectedCustomer.balanceUsd || 0) + finalPendingUsd),
            updatedAt: nowIso,
            syncStatus: 'pending',
            syncedAt: undefined,
          });
          await db.syncQueue.put(
            buildSyncQueueItem({
              entityType: 'customer',
              entityId: selectedCustomer.id,
              operation: 'update',
              summary: `Saldo cliente ${selectedCustomer.name} por venta a crédito ${receiptNumber}`,
              timestamp: nowIso,
            })
          );
        }

        await db.syncQueue.put(queueItem);
      });

      playCashRegisterSound(soundEnabled);
      if (finalPayments.length > 0) {
        rememberPaymentMethod(finalPayments[finalPayments.length - 1].method);
      }

      await reloadAllData();
      setCompletedSale(newSale);
      setCart([]);
      resetCasheaToggle();
      setOrderNotes('');
      setPayments([]);
      setSelectedCustomerId('');

      if (navigator.onLine) {
        void triggerSyncQueue('auto');
      }
    } finally {
      isSubmittingSaleRef.current = false;
      setIsSubmittingSale(false);
    }
  };

  const handleCopyReceipt = async (sale: Sale) => {
    try {
      await navigator.clipboard.writeText(buildWhatsAppReceiptText(sale, businessSettings));
      setCopiedReceiptId(sale.id);
      setTimeout(() => setCopiedReceiptId(null), 2000);
    } catch {
      setCopiedReceiptId(null);
    }
  };

  const renderCartContent = (isDesktopAside = false) => (
    <div
      className={`flex min-h-0 flex-col bg-white ${
        isDesktopAside ? 'h-full' : 'flex-auto overflow-hidden'
      }`}
    >
      <div
        className={`shrink-0 border-b border-slate-200 py-1.5 ${
          isDesktopAside ? 'px-3' : 'px-3.5'
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          <label
            htmlFor="customer-select"
            className="flex items-center gap-1 text-[11px] font-semibold text-slate-600"
          >
            <Users className="h-3 w-3 text-slate-400" />
            Cliente
          </label>
          <button
            type="button"
            onClick={() => setShowNewCustomerForm((prev) => !prev)}
            className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-semibold text-[#558B00] hover:bg-[#F7FEE7] hover:text-[#3F6212] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <UserPlus className="h-3 w-3" />
            {showNewCustomerForm ? 'Cancelar' : 'Nuevo'}
          </button>
        </div>

        {!showNewCustomerForm ? (
          <div className="mt-1">
            <select
              id="customer-select"
              value={selectedCustomerId}
              onChange={(e) => setSelectedCustomerId(e.target.value)}
              onFocus={() => {
                if (navigator.onLine) {
                  void processSyncQueue({ userId: cloudUser?.id, pullFromCloud: true }).then(() => reloadAllData());
                }
              }}
              className="w-full rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-xs font-medium text-slate-900 focus:border-[#76B900] focus:bg-white focus:outline-none"
            >
              <option value="">Cliente</option>
              {customers.map((customer) => (
                <option key={customer.id} value={customer.id}>
                  {customer.name}
                  {customer.documentId ? ` (${customer.documentId})` : ''}
                </option>
              ))}
            </select>
            {selectedCustomer && selectedCustomerDebtUsd > 0 && (
              <p className="mt-0.5 text-[11px] font-medium text-amber-700 font-mono tabular-nums">
                Por cobrar: {formatUsd(selectedCustomerDebtUsd)} ·{' '}
                {formatVes(round2(selectedCustomerDebtUsd * exchangeRate))}
              </p>
            )}
          </div>
        ) : (
          <form
            onSubmit={handleCreateCustomer}
            className="mt-1.5 space-y-1.5 rounded-lg border border-slate-200 bg-slate-50 p-2"
          >
            <input
              type="text"
              required
              placeholder="Nombre o razón social *"
              value={newCustomerName}
              onChange={(e) => setNewCustomerName(e.target.value)}
              className="w-full rounded-md border border-slate-200 bg-white px-2 py-1 text-xs text-slate-900 placeholder:text-slate-400 focus:border-[#76B900] focus:outline-none"
            />
            <div className="grid grid-cols-2 gap-1.5">
              <input
                type="text"
                placeholder="Cédula / RIF"
                value={newCustomerDoc}
                onChange={(e) => setNewCustomerDoc(e.target.value)}
                className="w-full rounded-md border border-slate-200 bg-white px-2 py-1 text-xs text-slate-900 placeholder:text-slate-400 focus:border-[#76B900] focus:outline-none"
              />
              <input
                type="tel"
                placeholder="WhatsApp (58412...)"
                value={newCustomerPhone}
                onChange={(e) => setNewCustomerPhone(e.target.value)}
                className="w-full rounded-md border border-slate-200 bg-white px-2 py-1 text-xs text-slate-900 placeholder:text-slate-400 focus:border-[#76B900] focus:outline-none"
              />
            </div>
            <button
              type="submit"
              className="w-full rounded-md bg-[#84CC16] px-2.5 py-1 text-xs font-semibold text-slate-950 hover:bg-[#76B900] transition-colors cursor-pointer"
            >
              Guardar y asignar
            </button>
          </form>
        )}
      </div>

      <div
        className={`min-h-0 overflow-y-auto overscroll-contain ${
          isDesktopAside ? 'flex-1 px-3 py-1' : 'flex-auto px-3.5 py-1'
        }`}
      >
        {cart.length === 0 ? (
          <div className="flex h-full min-h-[160px] flex-col items-center justify-center py-6 text-center">
            <ShoppingCart className="h-7 w-7 text-slate-300" />
            <p className="mt-2 text-xs font-semibold text-slate-700">Carrito vacío</p>
            <p className="mt-0.5 max-w-[210px] text-[11px] text-slate-500">
              Toca productos del catálogo o escanea un código SKU para iniciar.
            </p>
          </div>
        ) : (
          <ul className="divide-y divide-slate-100">
            {cart.map((item) => {
              const lineUsd = item.priceUsd * item.quantity;
              const prod = products.find((p) => p.id === item.productId);
              const maxStock = prod ? roundQty(getBranchStock(prod)) : item.quantity;
              const isFractional = isWeightOrVolumeUnit(item.unit);
              const qtyStep = getQuantityStep(item.unit);

              return (
                <li key={item.productId} className="py-1.5">
                  <div className="flex items-start justify-between gap-1.5">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold leading-tight text-slate-900">
                        {item.name}
                      </p>
                      <div className="text-[11px] leading-tight text-slate-400 tabular-nums">
                        <CartItemPriceEditor
                          item={item}
                          currency={currency}
                          exchangeRate={exchangeRate}
                          formatPrimary={formatPrimary}
                          onCommit={(p) => setCartItemPrice(item.productId, p)}
                        />
                        {item.sku ? ` · ${item.sku}` : ''}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => removeFromCart(item.productId)}
                      aria-label={`Eliminar ${item.name}`}
                      className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600 transition-colors cursor-pointer shrink-0"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>

                  <div className="mt-1 flex items-center justify-between gap-1.5">
                    <div className="inline-flex items-center gap-1">
                      <div className="inline-flex items-center rounded-md border border-slate-200 bg-slate-50">
                        <button
                          type="button"
                          onClick={() => updateCartQuantity(item.productId, -qtyStep)}
                          aria-label="Disminuir cantidad"
                          className="flex h-6 w-6 items-center justify-center rounded-l-md text-slate-700 hover:bg-slate-200/70 transition-colors cursor-pointer"
                        >
                          <Minus className="h-3 w-3" />
                        </button>
                        {isFractional ? (
                          <CartDecimalQtyInput
                            quantity={item.quantity}
                            maxStock={maxStock}
                            unitLabel={item.unit || 'kg'}
                            onCommit={(nextQty) => setCartItemQuantity(item.productId, nextQty)}
                          />
                        ) : (
                          <span className="w-6 text-center text-xs font-semibold tabular-nums text-slate-900">
                            {formatQuantity(item.quantity)}
                          </span>
                        )}
                        <button
                          type="button"
                          disabled={item.quantity >= maxStock - 0.0001}
                          onClick={() => updateCartQuantity(item.productId, qtyStep)}
                          aria-label="Aumentar cantidad"
                          className="flex h-6 w-6 items-center justify-center rounded-r-md text-slate-700 hover:bg-slate-200/70 disabled:opacity-40 transition-colors cursor-pointer"
                        >
                          <Plus className="h-3 w-3" />
                        </button>
                      </div>
                      {isFractional && (
                        <span className="text-[11px] font-medium text-slate-500">
                          {item.unit}
                        </span>
                      )}
                    </div>

                    <div className="text-right leading-tight tabular-nums">
                      <p
                        className={`text-xs font-semibold ${
                          currency === 'VES' ? 'text-[#558B00]' : 'text-slate-900'
                        }`}
                      >
                        {formatPrimary(lineUsd)}
                      </p>
                      <p
                        className={`text-[11px] ${
                          currency === 'USD' ? 'text-[#558B00] font-medium' : 'text-slate-400'
                        }`}
                      >
                        {formatSecondary(lineUsd)}
                      </p>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <div
        className={`shrink-0 border-t border-slate-200 space-y-1.5 ${
          isDesktopAside
            ? 'bg-slate-50/80 px-3 py-2'
            : 'bg-white px-3.5 pt-2 pb-[calc(1rem+env(safe-area-inset-bottom,0px))]'
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <label className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-600 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={applyTax}
                onChange={(e) => handleToggleTax(e.target.checked)}
                className="h-3.5 w-3.5 rounded border-slate-300 accent-[#76B900]"
              />
              IVA 16%
            </label>
            <label className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-600 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={applyCashea}
                onChange={(e) => handleToggleCashea(e.target.checked)}
                className="h-3.5 w-3.5 rounded border-slate-300 accent-[#76B900]"
              />
              Cashea
            </label>
          </div>
          {cart.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setCart([]);
                resetCasheaToggle();
                setSelectedCustomerId('');
              }}
              className="text-[11px] font-medium text-slate-500 hover:text-red-600 transition-colors cursor-pointer whitespace-nowrap"
            >
              Vaciar
            </button>
          )}
        </div>

        <input
          type="text"
          placeholder="Nota opcional del pedido..."
          value={orderNotes}
          onChange={(e) => setOrderNotes(e.target.value)}
          className="w-full rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs text-slate-900 placeholder:text-slate-400 focus:border-[#76B900] focus:outline-none"
        />

        <div className="space-y-0.5 text-[11px] text-slate-500 tabular-nums">
          <div className="flex items-center justify-between">
            <span>Subtotal ({formatQuantity(cartTotals.itemCount)})</span>
            <span className="font-medium text-slate-700">{formatPrimary(cartTotals.subtotalUsdExact)}</span>
          </div>
          {applyTax && (
            <div className="flex items-center justify-between">
              <span>IVA (16%)</span>
              <span className="font-medium text-slate-700">{formatPrimary(cartTotals.taxUsdExact)}</span>
            </div>
          )}
          {applyCashea && (
            <div className="flex items-center justify-between">
              <span>Comisión Cashea (6%)</span>
              <span className="font-medium text-slate-700">{formatPrimary(cartTotals.casheaUsdExact)}</span>
            </div>
          )}
          <div
            ref={isDesktopAside ? desktopCartTargetRef : undefined}
            className="flex items-baseline justify-between border-t border-slate-200 px-0.5 pt-1.5 transition-shadow"
          >
            <span className="text-xs font-extrabold text-slate-900">Total a pagar</span>
            <div className="text-right leading-tight tabular-nums">
              <p
                className={`text-2xl font-bold tracking-tight ${
                  currency === 'VES' ? 'text-[#558B00]' : 'text-slate-900'
                }`}
              >
                {formatPrimary(cartTotals.totalUsdExact)}
              </p>
              <p
                className={`text-[11px] font-medium ${
                  currency === 'USD' ? 'text-[#558B00]' : 'text-slate-400'
                }`}
              >
                {formatSecondary(cartTotals.totalUsdExact)}
              </p>
            </div>
          </div>
        </div>

        <button
          type="button"
          disabled={cart.length === 0 || !activeCashier}
          onClick={openCheckoutModal}
          title="Finalizar cobro (F2)"
          className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-[#84CC16] px-3 py-2 text-xs font-bold text-slate-950 hover:bg-[#76B900] disabled:bg-slate-200 disabled:text-slate-400 transition-colors cursor-pointer disabled:cursor-not-allowed"
        >
          <CreditCard className="h-3.5 w-3.5" />
          Cobrar {cart.length > 0 ? formatPrimary(cartTotals.totalUsd) : ''}
        </button>
      </div>
    </div>
  );

  if (isDirectWebCatalog) {
    return <WebCatalogView mode="public" />;
  }

  if (!authChecked) {
    return (
      <div className="flex min-h-screen w-full flex-col items-center justify-center bg-[#F8FAFC] px-4 text-slate-900">
        <p className="text-xl font-extrabold tracking-tight">
          Pos <span className="text-[#558B00]">262</span>
        </p>
        <div className="mt-3 inline-flex items-center gap-2 text-xs font-medium text-slate-500">
          <RefreshCw className="h-3.5 w-3.5 animate-spin text-[#76B900]" />
          <span>Verificando sesión...</span>
        </div>
      </div>
    );
  }

  if (passwordRecoveryOpen) {
    return (
      <PasswordRecoveryModal
        userEmail={cloudUser?.email}
        isOnline={isOnline}
        hasSession={Boolean(cloudUser)}
        onCompleted={() => {
          clearPasswordRecoveryUrl();
          setPasswordRecoveryOpen(false);
        }}
        onCancel={() => {
          clearPasswordRecoveryUrl();
          setPasswordRecoveryOpen(false);
        }}
      />
    );
  }

  if (!cloudUser) {
    return (
      <CloudAuthScreen
        mode="fullscreen"
        isOnline={isOnline}
        defaultBusinessName={businessSettings.businessName}
        onAuthSuccess={(user, name) => void handleCloudAuthSuccess(user, name)}
      />
    );
  }

  if (subscription.accessStatus === 'loading' || subscription.accessStatus === 'idle') {
    return (
      <div className="flex min-h-screen w-full flex-col items-center justify-center bg-[#090D12] px-4 text-white">
        <p className="text-xl font-extrabold tracking-tight">
          Pos <span className="text-[#84CC16]">262</span>
        </p>
        <div className="mt-4 inline-flex items-center gap-2 text-xs font-semibold text-slate-300">
          <RefreshCw className="h-3.5 w-3.5 animate-spin text-[#84CC16]" />
          <span>Verificando suscripción...</span>
        </div>
      </div>
    );
  }

  if (subscription.accessStatus === 'expired') {
    return (
      <SubscriptionLockScreen
        userEmail={cloudUser.email ?? ''}
        businessName={businessSettings.businessName}
        subscription={subscription}
        isOnline={isOnline}
        onRecheck={async () => {
          const next = await verifyUserSubscription(cloudUser.id);
          if (next.accessStatus === 'active') {
            await hydrateAccountScope(cloudUser.id, { syncFromCloud: true });
            return true;
          }
          return false;
        }}
        onSignOut={() => handleSignOutCloud()}
      />
    );
  }

  if (authChecked && !accountHydrated) {
    return (
      <div className="flex min-h-screen w-full flex-col items-center justify-center bg-[#F8FAFC] px-4 text-slate-900">
        <p className="text-xl font-extrabold tracking-tight">
          Pos <span className="text-[#558B00]">262</span>
        </p>
        <div className="mt-3 inline-flex items-center gap-2 text-xs font-medium text-slate-500">
          <RefreshCw className="h-3.5 w-3.5 animate-spin text-[#76B900]" />
          <span>Preparando tu cuenta...</span>
        </div>
      </div>
    );
  }

  const showTopRenewalBanner =
    Boolean(cloudUser) &&
    subscription.accessStatus === 'active' &&
    subscription.showRenewalBanner &&
    subscription.daysRemaining !== null;

  return (
    <div className="flex h-full min-h-screen flex-col bg-[#F8FAFC] text-slate-900">
      {showTopRenewalBanner && cloudUser && (
        <div className="z-40 border-b border-slate-800 bg-[#0F151D] px-3 py-1.5 text-white lg:px-5">
          <div className="mx-auto flex items-center justify-between gap-2 text-xs">
            <div className="flex min-w-0 items-center gap-2">
              <Clock className="h-3.5 w-3.5 shrink-0 text-[#84CC16]" />
              <p className="truncate font-semibold text-slate-100">
                {subscription.daysRemaining === 1
                  ? `Te queda 1 día de ${subscription.isTrial ? 'prueba' : 'suscripción'}`
                  : `Te quedan ${subscription.daysRemaining} días de ${
                      subscription.isTrial ? 'prueba' : 'suscripción'
                    }`}
                {subscription.record?.expiresAt && (
                  <span className="hidden font-mono font-normal tabular-nums text-slate-400 sm:inline">
                    {' '}
                    · Vence el{' '}
                    {new Date(subscription.record.expiresAt).toLocaleDateString('es-VE', {
                      day: '2-digit',
                      month: 'short',
                    })}
                  </span>
                )}
              </p>
            </div>
            <a
              href={buildSubscriptionRenewalWhatsAppUrl(cloudUser.email)}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex shrink-0 items-center gap-1 rounded-md bg-[#84CC16] px-2.5 py-0.5 text-[11px] font-extrabold text-slate-950 hover:bg-[#9AE62E] transition-colors whitespace-nowrap"
            >
              Renovar
            </a>
          </div>
        </div>
      )}
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white text-slate-900">
        <div className="mx-auto flex items-center justify-between gap-2 overflow-x-auto no-scrollbar whitespace-nowrap px-3 py-1.5 lg:px-5">
          <div className="flex items-center gap-2 shrink-0">
            <span className="text-sm font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0">
              Pos <span className="text-[#558B00]">262</span>
            </span>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <div
              title="Tasa diaria de cambio (editable en Configuración)"
              aria-label={`Tasa diaria de cambio: ${exchangeRate.toFixed(2)} Bolívares por Dólar`}
              className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-xs select-none shrink-0"
            >
              <span className="font-medium text-slate-500 whitespace-nowrap">Bs/$</span>
              <span className="font-semibold tabular-nums text-[#558B00] whitespace-nowrap">
                {exchangeRate.toFixed(2)}
              </span>
            </div>

            <div
              role="group"
              aria-label="Moneda de visualización"
              className="inline-flex items-center rounded-md border border-slate-200 bg-slate-50 p-0.5 shrink-0"
            >
              <button
                type="button"
                onClick={() => handleCurrencyChange('USD')}
                className={`rounded px-2 py-0.5 text-xs font-bold transition-colors whitespace-nowrap cursor-pointer ${
                  currency === 'USD'
                    ? 'bg-[#84CC16] text-slate-950'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                $
              </button>
              <button
                type="button"
                onClick={() => handleCurrencyChange('VES')}
                className={`rounded px-2 py-0.5 text-xs font-bold transition-colors whitespace-nowrap cursor-pointer ${
                  currency === 'VES'
                    ? 'bg-[#84CC16] text-slate-950'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Bs
              </button>
            </div>

            <button
              type="button"
              onClick={() => setLoginModalOpen(true)}
              title="Cambiar cajero"
              className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <UserCheck className="h-3.5 w-3.5 text-[#76B900]" />
              <span className="max-w-[80px] truncate">
                {activeCashier ? activeCashier.name : 'Ingresar'}
              </span>
            </button>

            <button
              type="button"
              onClick={handleToggleSound}
              aria-pressed={soundEnabled}
              aria-label={soundEnabled ? 'Silenciar sonidos POS' : 'Activar sonidos POS'}
              title={
                soundEnabled
                  ? 'Sonidos activados (clic para silenciar)'
                  : 'Sonidos silenciados (clic para activar)'
              }
              className={`inline-flex items-center justify-center rounded-md border p-1.5 transition-colors shrink-0 cursor-pointer ${
                soundEnabled
                  ? 'border-slate-200 bg-white text-[#558B00] hover:bg-slate-50'
                  : 'border-slate-200 bg-slate-100 text-slate-400 hover:bg-slate-200/70 hover:text-slate-600'
              }`}
            >
              {soundEnabled ? (
                <Volume2 className="h-3.5 w-3.5" />
              ) : (
                <VolumeX className="h-3.5 w-3.5" />
              )}
            </button>

            <button
              type="button"
              onClick={() => {
                setHistoryTab('sales');
                setHistoryOpen(true);
              }}
              aria-label="Historial de ventas y sincronización"
              title="Historial de ventas y cola offline"
              className="inline-flex items-center justify-center rounded-md border border-slate-200 bg-white p-1.5 text-slate-600 hover:bg-slate-50 hover:text-slate-900 transition-colors shrink-0 cursor-pointer"
            >
              <History className="h-3.5 w-3.5" />
            </button>

            {!isInstalled && (deferredPrompt || isIOS) && (
              <button
                type="button"
                onClick={deferredPrompt ? handleInstallPWA : () => setShowIOSInstallGuide(true)}
                className="inline-flex items-center gap-1 rounded-md bg-[#84CC16] px-2 py-1 text-xs font-semibold text-slate-950 hover:bg-[#76B900] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Download className="h-3 w-3" />
                <span>Instalar</span>
              </button>
            )}
          </div>
        </div>

        <div className="border-t border-slate-200 bg-slate-50 px-2.5 py-1.5 sm:px-3 lg:px-5">
          <div className="flex flex-nowrap items-center gap-1.5 overflow-x-auto no-scrollbar">
            <nav
              aria-label="Módulos"
              className="inline-flex items-center gap-0.5 rounded-md border border-slate-200 bg-white p-0.5 shrink-0"
            >
              {(() => {
                const isGroupedTabActive =
                  activeTab === 'customers' ||
                  activeTab === 'priceChecker' ||
                  activeTab === 'webCatalog' ||
                  activeTab === 'valuation' ||
                  activeTab === 'inventory' ||
                  activeTab === 'reports' ||
                  activeTab === 'analytics' ||
                  activeTab === 'costing' ||
                  activeTab === 'settings' ||
                  activeTab === 'subscriptions';
                return (
                  <button
                    ref={navMenuTriggerRef}
                    type="button"
                    aria-haspopup="menu"
                    aria-expanded={navMenuOpen}
                    onClick={() => {
                      if (!navMenuOpen) {
                        updateNavMenuPosition();
                      }
                      setNavMenuOpen((prev) => !prev);
                    }}
                    className={`inline-flex items-center gap-1 rounded px-1.5 py-1 text-[11px] sm:px-2 sm:text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      isGroupedTabActive || navMenuOpen
                        ? 'bg-[#84CC16] text-slate-950'
                        : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                    }`}
                  >
                    <Menu className="h-3 w-3 shrink-0" />
                    <span>Menú</span>
                    <ChevronDown
                      className={`h-3 w-3 shrink-0 transition-transform ${navMenuOpen ? 'rotate-180' : ''}`}
                    />
                  </button>
                );
              })()}
              <button
                type="button"
                onClick={() => {
                  setActiveTab('shifts');
                  setNavMenuOpen(false);
                }}
                className={`inline-flex items-center gap-1 rounded px-1.5 py-1 text-[11px] sm:px-2 sm:text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  activeTab === 'shifts'
                    ? 'bg-[#84CC16] text-slate-950'
                    : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                <Lock className="h-3 w-3 shrink-0" />
                Turno
              </button>
              <button
                type="button"
                onClick={() => {
                  setActiveTab('pos');
                  setNavMenuOpen(false);
                }}
                className={`rounded px-1.5 py-1 text-[11px] sm:px-2 sm:text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  activeTab === 'pos'
                    ? 'bg-[#84CC16] text-slate-950'
                    : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                POS
              </button>
            </nav>

            <button
              type="button"
              onClick={() => {
                setNavMenuOpen(false);
                setHistoryTab('queue');
                setHistoryOpen(true);
              }}
              title={
                cloudUser
                  ? `Cuenta nube: ${cloudUser.email} · Clic para ver cola de sincronización`
                  : 'Clic para ver cola de sincronización local'
              }
              className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                cloudSyncState === 'offline'
                  ? 'border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100/70'
                  : cloudSyncState === 'synced'
                  ? 'border-[#84CC16]/40 bg-[#F7FEE7] text-[#3F6212] hover:bg-[#ECFCCB]'
                  : cloudSyncState === 'error'
                  ? 'border-red-200 bg-red-50 text-red-700 hover:bg-red-100/70'
                  : 'border-slate-200 bg-white text-slate-800 hover:bg-slate-50'
              }`}
            >
              {cloudSyncState === 'offline' ? (
                <WifiOff className="h-3.5 w-3.5 shrink-0 text-amber-600" />
              ) : cloudSyncState === 'syncing' ? (
                <RefreshCw className="h-3.5 w-3.5 shrink-0 animate-spin text-[#76B900]" />
              ) : cloudSyncState === 'local' ? (
                <CloudOff className="h-3.5 w-3.5 shrink-0 text-slate-400" />
              ) : (
                <Cloud
                  className={`h-3.5 w-3.5 shrink-0 ${
                    cloudSyncState === 'error' ? 'text-red-500' : 'text-[#76B900]'
                  }`}
                />
              )}
              <span>Cola</span>
              <span className="font-semibold tabular-nums">
                ({pendingSyncSummary.total})
              </span>
            </button>
            <AppUpdateNotifier />
            <button
              type="button"
              onClick={() => setDarkMode((value) => !value)}
              title={darkMode ? 'Modo claro' : 'Modo oscuro'}
              aria-label={darkMode ? 'Activar modo claro' : 'Activar modo oscuro'}
              aria-pressed={darkMode}
              className="inline-flex h-[34px] w-[34px] shrink-0 cursor-pointer items-center justify-center rounded-full border border-slate-200 bg-white text-slate-600 transition-colors hover:bg-slate-50 hover:text-slate-900"
            >
              {darkMode ? (
                <Sun className="h-4 w-4 text-amber-500" />
              ) : (
                <Moon className="h-4 w-4" />
              )}
            </button>
          </div>
        </div>

        {syncNotice && (
          <div className="border-t border-[#84CC16]/30 bg-[#F7FEE7] px-3 py-1 text-xs font-medium text-[#3F6212] lg:px-5">
            {syncNotice}
          </div>
        )}
      </header>

      {navMenuOpen && navMenuPos && (
        <div
          ref={navMenuPanelRef}
          role="menu"
          aria-label="Menú de módulos"
          style={{ top: navMenuPos.top, left: navMenuPos.left }}
          className="fixed z-50 w-64 max-w-[calc(100vw-16px)] rounded-xl border border-slate-200 bg-white p-2 shadow-xl"
        >
          <div className="space-y-3">
            {/* Operación */}
            <div>
              <p className="px-2.5 pb-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                Operación
              </p>
              <div className="space-y-0.5">
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setActiveTab('customers');
                    setNavMenuOpen(false);
                  }}
                  className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-semibold transition-colors cursor-pointer ${
                    activeTab === 'customers'
                      ? 'bg-[#F7FEE7] text-[#3F6212]'
                      : 'text-slate-700 hover:bg-slate-50 hover:text-slate-900'
                  }`}
                >
                  <span className="inline-flex items-center gap-2">
                    <Users className="h-3.5 w-3.5 shrink-0" />
                    <span>Clientes</span>
                  </span>
                  {activeTab === 'customers' && <Check className="h-3.5 w-3.5 shrink-0 text-[#558B00]" />}
                </button>

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setActiveTab('services');
                    setNavMenuOpen(false);
                  }}
                  className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-semibold transition-colors cursor-pointer ${
                    activeTab === 'services'
                      ? 'bg-[#F7FEE7] text-[#3F6212]'
                      : 'text-slate-700 hover:bg-slate-50 hover:text-slate-900'
                  }`}
                >
                  <span className="inline-flex items-center gap-2">
                    <Smartphone className="h-3.5 w-3.5 shrink-0" />
                    <span>Servicios</span>
                  </span>
                  {activeTab === 'services' && <Check className="h-3.5 w-3.5 shrink-0 text-[#558B00]" />}
                </button>

                {(isAdmin || permissions.viewInventory) && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setActiveTab('inventory');
                      setNavMenuOpen(false);
                    }}
                    className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-semibold transition-colors cursor-pointer ${
                      activeTab === 'inventory'
                        ? 'bg-[#F7FEE7] text-[#3F6212]'
                        : 'text-slate-700 hover:bg-slate-50 hover:text-slate-900'
                    }`}
                  >
                    <span className="inline-flex items-center gap-2">
                      <Warehouse className="h-3.5 w-3.5 shrink-0" />
                      <span>Inventario</span>
                    </span>
                    {activeTab === 'inventory' && <Check className="h-3.5 w-3.5 shrink-0 text-[#558B00]" />}
                  </button>
                )}

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setActiveTab('priceChecker');
                    setNavMenuOpen(false);
                  }}
                  className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-semibold transition-colors cursor-pointer ${
                    activeTab === 'priceChecker'
                      ? 'bg-[#F7FEE7] text-[#3F6212]'
                      : 'text-slate-700 hover:bg-slate-50 hover:text-slate-900'
                  }`}
                >
                  <span className="inline-flex items-center gap-2">
                    <ScanBarcode className="h-3.5 w-3.5 shrink-0" />
                    <span>Verificador de precios</span>
                  </span>
                  {activeTab === 'priceChecker' && (
                    <Check className="h-3.5 w-3.5 shrink-0 text-[#558B00]" />
                  )}
                </button>

                {isAdmin && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setActiveTab('webCatalog');
                      setNavMenuOpen(false);
                    }}
                    className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-semibold transition-colors cursor-pointer ${
                      activeTab === 'webCatalog'
                        ? 'bg-[#F7FEE7] text-[#3F6212]'
                        : 'text-slate-700 hover:bg-slate-50 hover:text-slate-900'
                    }`}
                  >
                    <span className="inline-flex items-center gap-2">
                      <Store className="h-3.5 w-3.5 shrink-0" />
                      <span>Catálogo Web</span>
                    </span>
                    {activeTab === 'webCatalog' && (
                      <Check className="h-3.5 w-3.5 shrink-0 text-[#558B00]" />
                    )}
                  </button>
                )}
              </div>
            </div>

            {/* Finanzas */}
            <div className="border-t border-slate-100 pt-2">
              <p className="px-2.5 pb-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                Finanzas
              </p>
              <div className="space-y-0.5">
                {(isAdmin || permissions.viewInventory) && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setActiveTab('valuation');
                      setNavMenuOpen(false);
                    }}
                    className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-semibold transition-colors cursor-pointer ${
                      activeTab === 'valuation'
                        ? 'bg-[#F7FEE7] text-[#3F6212]'
                        : 'text-slate-700 hover:bg-slate-50 hover:text-slate-900'
                    }`}
                  >
                    <span className="inline-flex items-center gap-2">
                      <TrendingUp className="h-3.5 w-3.5 shrink-0" />
                      <span>Resumen financiero</span>
                    </span>
                    {activeTab === 'valuation' && <Check className="h-3.5 w-3.5 shrink-0 text-[#558B00]" />}
                  </button>
                )}

                {(isAdmin || permissions.viewReports) && (
                  <>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setActiveTab('reports');
                        setNavMenuOpen(false);
                      }}
                      className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-semibold transition-colors cursor-pointer ${
                        activeTab === 'reports'
                          ? 'bg-[#F7FEE7] text-[#3F6212]'
                          : 'text-slate-700 hover:bg-slate-50 hover:text-slate-900'
                      }`}
                    >
                      <span className="inline-flex items-center gap-2">
                        <BarChart3 className="h-3.5 w-3.5 shrink-0" />
                        <span>Reportes</span>
                      </span>
                      {activeTab === 'reports' && <Check className="h-3.5 w-3.5 shrink-0 text-[#558B00]" />}
                    </button>

                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setActiveTab('analytics');
                        setNavMenuOpen(false);
                      }}
                      className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-semibold transition-colors cursor-pointer ${
                        activeTab === 'analytics'
                          ? 'bg-[#F7FEE7] text-[#3F6212]'
                          : 'text-slate-700 hover:bg-slate-50 hover:text-slate-900'
                      }`}
                    >
                      <span className="inline-flex items-center gap-2">
                        <BarChart3 className="h-3.5 w-3.5 shrink-0" />
                        <span>Dashboard analítico</span>
                      </span>
                      {activeTab === 'analytics' && <Check className="h-3.5 w-3.5 shrink-0 text-[#558B00]" />}
                    </button>
                  </>
                )}

                {(isAdmin || permissions.manageCosting) && (
                  <>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setActiveTab('costing');
                        setNavMenuOpen(false);
                      }}
                      className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-semibold transition-colors cursor-pointer ${
                        activeTab === 'costing'
                          ? 'bg-[#F7FEE7] text-[#3F6212]'
                          : 'text-slate-700 hover:bg-slate-50 hover:text-slate-900'
                      }`}
                    >
                      <span className="inline-flex items-center gap-2">
                        <Calculator className="h-3.5 w-3.5 shrink-0" />
                        <span>Costos</span>
                      </span>
                      {activeTab === 'costing' && <Check className="h-3.5 w-3.5 shrink-0 text-[#558B00]" />}
                    </button>

                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setActiveTab('purchases');
                        setNavMenuOpen(false);
                      }}
                      className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-semibold transition-colors cursor-pointer ${
                        activeTab === 'purchases'
                          ? 'bg-[#F7FEE7] text-[#3F6212]'
                          : 'text-slate-700 hover:bg-slate-50 hover:text-slate-900'
                      }`}
                    >
                      <span className="inline-flex items-center gap-2">
                        <Truck className="h-3.5 w-3.5 shrink-0" />
                        <span>Compras y Proveedores</span>
                      </span>
                      {activeTab === 'purchases' && <Check className="h-3.5 w-3.5 shrink-0 text-[#558B00]" />}
                    </button>
                  </>
                )}
                {(isAdmin || permissions.manageCosting || permissions.viewReports) && (
                  <button type="button" role="menuitem" onClick={() => { setActiveTab('accounts'); setNavMenuOpen(false); }}
                    className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-semibold transition-colors cursor-pointer ${activeTab === 'accounts' ? 'bg-[#F7FEE7] text-[#3F6212]' : 'text-slate-700 hover:bg-slate-50 hover:text-slate-900'}`}>
                    <span className="inline-flex items-center gap-2"><Wallet className="h-3.5 w-3.5 shrink-0" /><span>Cuentas por cobrar / pagar</span></span>
                    {activeTab === 'accounts' && <Check className="h-3.5 w-3.5 shrink-0 text-[#558B00]" />}
                  </button>
                )}
              </div>
            </div>

            {/* Sistema */}
            <div className="border-t border-slate-100 pt-2">
              <p className="px-2.5 pb-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                Sistema
              </p>
               <div className="space-y-0.5">
                {isAdmin && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setActiveTab('settings');
                      setNavMenuOpen(false);
                    }}
                    className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-semibold transition-colors cursor-pointer ${
                      activeTab === 'settings'
                        ? 'bg-[#F7FEE7] text-[#3F6212]'
                        : 'text-slate-700 hover:bg-slate-50 hover:text-slate-900'
                    }`}
                  >
                    <span className="inline-flex items-center gap-2">
                      <Settings className="h-3.5 w-3.5 shrink-0" />
                      <span>Configuración</span>
                    </span>
                    {activeTab === 'settings' && <Check className="h-3.5 w-3.5 shrink-0 text-[#558B00]" />}
                  </button>
                )}

                {isSuperAdmin && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setActiveTab('subscriptions');
                      setNavMenuOpen(false);
                    }}
                    className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-semibold transition-colors cursor-pointer ${
                      activeTab === 'subscriptions'
                        ? 'bg-[#F7FEE7] text-[#3F6212]'
                        : 'text-slate-700 hover:bg-slate-50 hover:text-slate-900'
                    }`}
                  >
                    <span className="inline-flex items-center gap-2">
                      <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
                      <span>Suscripciones</span>
                    </span>
                    {activeTab === 'subscriptions' && (
                      <Check className="h-3.5 w-3.5 shrink-0 text-[#558B00]" />
                    )}
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {activeTab === 'pos' && (
        <>
          <main className="flex flex-1 overflow-hidden">
            <section className="flex flex-1 flex-col overflow-hidden">
              <div className="border-b border-slate-200 bg-white px-3.5 py-2.5 lg:px-5">
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex flex-1 items-center gap-2 max-w-xl">
                    <div className="relative flex-1">
                      <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                      <input
                        ref={searchInputRef}
                        type="search"
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        onKeyDown={handleSearchKeyDown}
                        placeholder="Buscar por nombre, SKU o código de barras (Enter, F1)..."
                        title="Atajo: F1"
                        className="w-full rounded-md border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-[#76B900] focus:bg-white focus:outline-none"
                      />
                    </div>
                    <div className="relative">
                      <button
                        type="button"
                        onClick={() => setCustomizeViewOpen(!customizeViewOpen)}
                        className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:border-slate-300 hover:text-slate-900 transition-colors cursor-pointer whitespace-nowrap"
                      >
                        <SlidersHorizontal className="h-3.5 w-3.5 text-slate-500" />
                        <span className="hidden sm:inline">Personalizar vista</span>
                        <span className="sm:hidden">Vista</span>
                        {activeCustomizeCount > 0 && (
                          <span className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-[#84CC16] text-[10px] font-bold text-slate-950">
                            {activeCustomizeCount}
                          </span>
                        )}
                      </button>

                      {customizeViewOpen && (
                        <div className="absolute right-0 top-full z-30 mt-1.5 w-64 rounded-lg border border-slate-200 bg-white p-3 shadow-lg">
                          <div className="flex items-center justify-between border-b border-slate-100 pb-2 mb-2">
                            <span className="text-xs font-bold text-slate-900">Personalizar vista POS</span>
                            <button
                              type="button"
                              onClick={() => setCustomizeViewOpen(false)}
                              className="text-slate-400 hover:text-slate-600 cursor-pointer"
                            >
                              <X className="h-4 w-4" />
                            </button>
                          </div>
                          <div className="space-y-2 text-xs text-slate-700">
                            <label className="flex items-center justify-between cursor-pointer select-none">
                              <span>Mostrar Foto</span>
                              <input
                                type="checkbox"
                                checked={showPhoto}
                                onChange={(e) => setShowPhoto(e.target.checked)}
                                className="rounded border-slate-300 text-[#84CC16] focus:ring-[#84CC16]"
                              />
                            </label>
                            <label className="flex items-center justify-between cursor-pointer select-none">
                              <span>Mostrar Categoría</span>
                              <input
                                type="checkbox"
                                checked={showCategory}
                                onChange={(e) => setShowCategory(e.target.checked)}
                                className="rounded border-slate-300 text-[#84CC16] focus:ring-[#84CC16]"
                              />
                            </label>
                            <label className="flex items-center justify-between cursor-pointer select-none">
                              <span>Mostrar SKU / Código</span>
                              <input
                                type="checkbox"
                                checked={showSku}
                                onChange={(e) => setShowSku(e.target.checked)}
                                className="rounded border-slate-300 text-[#84CC16] focus:ring-[#84CC16]"
                              />
                            </label>
                            <label className="flex items-center justify-between cursor-pointer select-none">
                              <span>Mostrar doble moneda ($ / Bs)</span>
                              <input
                                type="checkbox"
                                checked={showDualCurrency}
                                onChange={(e) => setShowDualCurrency(e.target.checked)}
                                className="rounded border-slate-300 text-[#84CC16] focus:ring-[#84CC16]"
                              />
                            </label>
                            <label className="flex items-center justify-between cursor-pointer select-none border-t border-slate-100 pt-2">
                              <span>Ocultar Agotados</span>
                              <input
                                type="checkbox"
                                checked={hideOutOfStock}
                                onChange={(e) => setHideOutOfStock(e.target.checked)}
                                className="rounded border-slate-300 text-[#84CC16] focus:ring-[#84CC16]"
                              />
                            </label>
                            <label className="flex items-center justify-between cursor-pointer select-none border-t border-slate-100 pt-2">
                              <span>Sonidos POS (caja y carrito)</span>
                              <input
                                type="checkbox"
                                checked={soundEnabled}
                                onChange={(e) => {
                                  const next = e.target.checked;
                                  setSoundEnabled(next);
                                  if (next) {
                                    primePosAudio(true);
                                  }
                                }}
                                className="rounded border-slate-300 text-[#84CC16] focus:ring-[#84CC16]"
                              />
                            </label>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                  <p className="text-xs font-medium text-slate-500 whitespace-nowrap shrink-0">
                    {filteredProducts.length} productos · {activeBranch?.name ?? 'Sucursal'}
                    {activeShift ? (
                      <span className="text-[#558B00] font-semibold"> · Turno abierto</span>
                    ) : null}
                  </p>
                </div>

                <div className="mt-2 flex items-center gap-1 overflow-x-auto no-scrollbar">
                  {categories.map((category) => {
                    const isActive = selectedCategory === category;
                    return (
                      <button
                        key={category}
                        type="button"
                        onClick={() => setSelectedCategory(category)}
                        className={`rounded-md px-2.5 py-1 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                          isActive
                            ? 'bg-[#84CC16] text-slate-950'
                            : 'border border-slate-200 bg-white text-slate-600 hover:border-slate-300 hover:text-slate-900'
                        }`}
                      >
                        {category}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="flex-1 overflow-y-auto p-3.5 pb-20 md:pb-5 lg:p-5">
                {!isReady ? (
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
                    {Array.from({ length: 6 }).map((_, idx) => (
                      <div
                        key={idx}
                        className="h-28 animate-pulse rounded-lg border border-slate-200 bg-white p-3"
                      />
                    ))}
                  </div>
                ) : filteredProducts.length === 0 ? (
                  <div className="flex flex-col items-center justify-center rounded-lg border border-slate-200 bg-white py-12 text-center">
                    <Search className="h-7 w-7 text-slate-300" />
                    <p className="mt-2.5 text-sm font-semibold text-slate-800">
                      No se encontraron productos
                    </p>
                    <p className="mt-1 text-xs text-slate-500">
                      Intenta con otro término o selecciona todas las categorías.
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        setSearchQuery('');
                        setSelectedCategory('Todos');
                      }}
                      className="mt-3 rounded-md bg-[#84CC16] px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-[#76B900] transition-colors cursor-pointer"
                    >
                      Limpiar filtros
                    </button>
                  </div>
                ) : (
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 md:grid-cols-2 lg:grid-cols-4 xl:grid-cols-5">
                    {filteredProducts.map((product, idx) => {
                      const stock = getBranchStock(product);
                      const inCartQty = getCartQuantity(product.id);
                      const outOfStock = stock <= 0;
                      const lowStock = stock > 0 && stock <= product.minStock;
                      const isActiveKeyboard = !checkoutOpen && activeTab === 'pos' && activeProductIndex === idx;

                      return (
                        <button
                          key={product.id}
                          ref={(el) => {
                            productRefs.current[idx] = el;
                          }}
                          type="button"
                          disabled={outOfStock}
                          onClick={(e) => handleCatalogProductTap(product, e.currentTarget)}
                          className={`group flex flex-col justify-between rounded-xl border p-2.5 text-left transition-all cursor-pointer ${
                            outOfStock
                              ? 'border-slate-200 bg-slate-100/70 opacity-60 cursor-not-allowed'
                              : isActiveKeyboard
                              ? 'border-[#76B900] bg-[#F7FEE7] ring-2 ring-[#76B900] shadow-md'
                              : inCartQty > 0
                              ? 'border-[#76B900] bg-[#F7FEE7]/50 ring-1 ring-[#84CC16]/30'
                              : 'border-slate-200 bg-white hover:border-[#76B900]/60'
                          }`}
                        >
                          <div>
                            {showPhoto && (
                              <ProductImageBox
                                src={product.imageUrl || product.image_url}
                                name={product.name}
                                fit="cover"
                                className="mb-2 h-28 sm:h-32 w-full rounded-xl overflow-hidden bg-slate-100 border-0"
                              />
                            )}
                            <div className="flex items-start justify-between gap-1.5">
                              <h2 className="text-[13px] font-extrabold leading-snug tracking-[-0.01em] text-slate-900 line-clamp-2 group-hover:text-[#3F6212] transition-colors">
                                {product.name}
                              </h2>
                              {inCartQty > 0 && (
                                <span className="shrink-0 rounded-full border border-[#84CC16]/40 bg-[#F7FEE7] px-1.5 py-0.5 text-[11px] font-semibold tabular-nums text-[#3F6212]">
                                  ×{formatQuantity(inCartQty)}
                                </span>
                              )}
                            </div>
                            {(showSku || showCategory || product.taxExempt) && (
                              <p className="mt-0.5 text-[11px] text-slate-400 truncate">
                                {showSku && <span className="tabular-nums">{product.sku}</span>}
                                {showSku && (showCategory || product.taxExempt) && <span> · </span>}
                                {showCategory && <span>{product.category}</span>}
                                {product.taxExempt && (
                                  <>
                                    <span> · </span>
                                    <span>Exento</span>
                                  </>
                                )}
                              </p>
                            )}
                          </div>

                          <div className="mt-2.5 flex items-end justify-between gap-1.5 border-t border-slate-100 pt-2 tabular-nums">
                            <div className="min-w-0">
                              <span
                                className={`inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-extrabold tabular-nums ${
                                  currency === 'VES'
                                    ? 'border-[#84CC16]/35 bg-[#F7FEE7] text-[#3F6212]'
                                    : 'border-slate-200 bg-slate-50 text-slate-900'
                                }`}
                              >
                                {formatPrimary(product.priceUsd)}
                              </span>
                              {showDualCurrency && (
                                <p
                                  className={`mt-1 pl-1 text-[11px] tabular-nums ${
                                    currency === 'USD'
                                      ? 'font-medium text-[#558B00]'
                                      : 'text-slate-400'
                                  }`}
                                >
                                  {formatSecondary(product.priceUsd)}
                                </p>
                              )}
                            </div>

                            <div className="text-right text-[11px] font-medium tabular-nums shrink-0">
                              {outOfStock ? (
                                <span className="font-semibold text-red-600">Agotado</span>
                              ) : lowStock ? (
                                <span className="font-semibold text-amber-600">
                                  Bajo: {formatQuantity(stock)}
                                </span>
                              ) : (
                                <span className="text-slate-400">
                                  {formatQuantity(stock)} {product.unit}
                                </span>
                              )}
                            </div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </section>

            <aside className="hidden shrink-0 border-l border-slate-200 md:block md:w-[310px] lg:w-[350px] xl:w-[380px]">
              {renderCartContent(true)}
            </aside>
          </main>

          <div className="fixed inset-x-0 bottom-0 z-30 block border-t border-slate-200 bg-white px-3 py-2 md:hidden">
            <div className="flex items-center justify-between gap-2">
              <button
                ref={mobileCartTargetRef}
                type="button"
                onClick={() => setMobileCartOpen(true)}
                className="flex flex-1 items-center justify-between rounded-lg border border-slate-200 bg-slate-900 px-3 py-2 text-xs font-semibold text-white cursor-pointer"
              >
                <span className="inline-flex items-center gap-1.5">
                  <ShoppingCart className="h-3.5 w-3.5" />
                  Carrito ({formatQuantity(cartTotals.itemCount)})
                </span>
                <span className="font-semibold tabular-nums">
                  {formatPrimary(cartTotals.totalUsdExact)}
                </span>
              </button>
              {cart.length > 0 && (
                <button
                  type="button"
                  onClick={openCheckoutModal}
                  title="Finalizar cobro (F2)"
                  className="rounded-lg bg-[#84CC16] px-3.5 py-2 text-xs font-bold text-slate-950 hover:bg-[#76B900] whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Cobrar
                </button>
              )}
            </div>
          </div>
        </>
      )}

      {activeTab === 'shifts' && activeCashier && activeBranch && (
        <div className="flex-1 overflow-y-auto">
          <ShiftManager
            activeCashier={activeCashier}
            activeBranch={activeBranch}
            branches={branches}
            activeShift={activeShift}
            shifts={shifts}
            sales={visibleSales}
            isBranchLocked={isBranchLocked}
            canDeleteShifts={isAdmin || permissions.deleteShifts}
            onOpenShift={handleOpenShift}
            onCloseShift={handleCloseShift}
            onDeleteShift={handleDeleteShift}
            onSwitchCashier={() => setLoginModalOpen(true)}
          />
        </div>
      )}

      {activeTab === 'customers' && activeCashier && (
        <div className="flex-1 overflow-y-auto">
          <CustomersModule
            customers={customers}
            sales={visibleSales}
            customerPayments={customerPayments}
            activeCashier={activeCashier}
            activeBranch={activeBranch}
            exchangeRate={exchangeRate}
            cloudUserId={cloudUser?.id ?? null}
            onRefreshData={async () => {
              await reloadAllData();
            }}
            onAddCustomer={handleRegisterCustomerFromModule}
            onDeleteCustomer={handleDeleteCustomer}
          />
        </div>
      )}

      {activeTab === 'valuation' && activeCashier && (isAdmin || permissions.viewInventory) && (
        <div className="flex-1 overflow-y-auto">
          <InventoryValuationPanel
            branches={branches}
            activeBranchId={activeBranchId}
            exchangeRate={exchangeRate}
            isBranchLocked={isBranchLocked}
            canEditInventory={isAdmin || permissions.editInventory}
            refreshKey={valuationRefreshKey}
            onQuickRestock={() => {
              setActiveTab('inventory');
            }}
            onCreateProduct={() => {
              setActiveTab('inventory');
            }}
            onOpenLoadStock={() => {
              setActiveTab('inventory');
            }}
            onOpenTransferStock={() => {
              setActiveTab('inventory');
            }}
          />
        </div>
      )}

      {activeTab === 'inventory' && activeCashier && (isAdmin || permissions.viewInventory) && (
        <div className="flex-1 overflow-y-auto">
          <InventoryManager
            branches={branches}
            activeBranchId={activeBranchId}
            products={products}
            transfers={transfers}
            sales={visibleSales}
            activeCashier={activeCashier}
            cloudUserId={cloudUser?.id ?? null}
            exchangeRate={exchangeRate}
            canEditInventory={isAdmin || permissions.editInventory}
            isBranchLocked={isBranchLocked}
            onLoadStock={handleLoadStock}
            onTransferStock={handleTransferStock}
            onCreateProduct={async (params) => {
              await handleCreateProduct(params);
            }}
            onUpdateProduct={handleUpdateProduct}
            onDeleteProduct={handleDeleteProduct}
            onOpenBranchSettings={isAdmin ? () => setActiveTab('settings') : undefined}
            onUpdateProductPricing={handleUpdateProductPricing}
          />
        </div>
      )}

      {activeTab === 'reports' && activeCashier && (isAdmin || permissions.viewReports) && (
        <div className="flex-1 overflow-y-auto">
          <ReportsManager
            sales={visibleSales}
            products={products}
            branches={branches}
            currency={currency}
            exchangeRate={exchangeRate}
            canEditOrDeleteSales={isAdmin || permissions.editOrDeleteSales}
            isBranchLocked={isBranchLocked}
            lockedBranchId={lockedBranchId ?? undefined}
            onSettleReceivable={handleSettleReceivable}
            onUpdateSale={handleUpdateSale}
            onDeleteSale={handleDeleteSale}
          />
        </div>
      )}

      {activeTab === 'analytics' && activeCashier && (isAdmin || permissions.viewReports) && (
        <div className="flex-1 overflow-y-auto">
          <AnalyticsDashboard
            sales={visibleSales}
            products={products}
            customers={customers}
            branches={branches}
            shifts={shifts}
            expenses={visibleExpenses}
            exchangeRate={exchangeRate}
            activeBranchId={activeBranchId}
            isBranchLocked={isBranchLocked}
            lockedBranchId={lockedBranchId ?? undefined}
          />
        </div>
      )}

      {activeTab === 'costing' && activeCashier && (isAdmin || permissions.manageCosting) && (
        <div className="flex-1 overflow-y-auto">
          <CostingManager
            products={products}
            branches={branches}
            activeBranchId={activeBranchId}
            activeCashier={activeCashier}
            expenses={visibleExpenses}
            sales={visibleSales}
            currency={currency}
            exchangeRate={exchangeRate}
            isBranchLocked={isBranchLocked}
            onUpdateProductPricing={handleUpdateProductPricing}
            onAddExpense={handleAddExpense}
            onUpdateExpense={handleUpdateExpense}
            onDeleteExpense={handleDeleteExpense}
          />
        </div>
      )}

      {activeTab === 'purchases' && activeCashier && (isAdmin || permissions.manageCosting) && (
        <div className="flex-1 overflow-y-auto">
          <PurchasesManager
            products={products}
            branches={activeBranches}
            activeBranchId={activeBranch?.id || ''}
            exchangeRate={exchangeRate}
            currency={currency}
            supplierQuotes={supplierQuotes}
            isBranchLocked={isBranchLocked}
            onAddSupplierQuote={handleAddSupplierQuote}
            onDeleteSupplierQuote={handleDeleteSupplierQuote}
            onCreateProduct={async (params) => {
              const res = await handleCreateProduct(params);
              return res;
            }}
            cashier={{ id: activeCashier.id, name: activeCashier.name }}
            onLotConfirmed={async () => {
              await reloadAllData();
              if (navigator.onLine) await triggerSyncQueue('auto');
            }}
            onLoadStock={async (params) => {
              await handleLoadStock(params);
            }}
          />
        </div>
      )}

      {activeTab === 'accounts' && activeCashier && (isAdmin || permissions.manageCosting || permissions.viewReports) && (
        <div className="flex-1 overflow-y-auto">
          <AccountsManager customers={customers} sales={visibleSales} customerPayments={customerPayments}
            accountsPayable={accountsPayable} supplierQuotes={supplierQuotes} activeCashier={activeCashier}
            activeBranch={activeBranch} exchangeRate={exchangeRate} cloudUserId={cloudUser?.id ?? null}
            onRefreshData={async () => { await reloadAllData(); if (navigator.onLine) await triggerSyncQueue('auto'); }}
            onAddCustomer={handleRegisterCustomerFromModule} onDeleteCustomer={handleDeleteCustomer} />
        </div>
      )}

      {activeTab === 'services' && activeCashier && (
        <div className="flex-1 overflow-y-auto">
          <ServicesManager
            branches={branches}
            activeBranchId={activeBranch.id}
            activeCashier={activeCashier}
            currency={currency}
            exchangeRate={exchangeRate}
            isBranchLocked={isBranchLocked}
            onBack={() => setActiveTab('pos')}
          />
        </div>
      )}

      {activeTab === 'settings' && isAdmin && (
        <div className="flex-1 overflow-y-auto">
          <SettingsManager
            cloudUser={cloudUser}
            isOnline={isOnline}
            isSyncing={isSyncing}
            cloudSyncState={cloudSyncState}
            lastSyncedAt={lastSyncedAt}
            lastSyncError={lastSyncError}
            pendingSyncSummary={pendingSyncSummary}
            subscription={subscription}
            businessSettings={businessSettings}
            cashiers={cashiers}
            activeCashier={activeCashier}
            branches={branches}
            visibleBranches={visibleBranches}
            activeBranchId={activeBranchId}
            isBranchLocked={isBranchLocked}
            onSelectBranch={handleBranchChange}
            counts={{
              products: products.length,
              customers: customers.length,
              sales: sales.length,
              shifts: shifts.length,
              transfers: transfers.length,
              quotes: supplierQuotes.length,
              expenses: expenses.length,
            }}
            onSaveBusinessSettings={handleSaveBusinessSettings}
            onRefreshAutoRate={handleRefreshAutoRate}
            onSaveExchangeRate={handleSaveExchangeRate}
            onManualSync={async () => {
              const result = await triggerSyncQueue('manual');
              if (!result || !result.ok) {
                return null;
              }
              if (result.pushedCount > 0 || result.pulledCount > 0) {
                return `Sincronizado: ${result.pushedCount} subidos · ${result.pulledCount} descargados${result.diagnostics ? ` · ${result.diagnostics.cloudRows} en nube · ${result.diagnostics.discardedStaleCount} viejos descartados · ${result.diagnostics.duplicateSkuGroups} SKU duplicados · ${result.diagnostics.demoCleanedCount} demo limpiados` : ''}.`;
              }
              return 'Todo está sincronizado con Supabase.';
            }}
            onSignOutCloud={() => handleSignOutCloud()}
            onOpenSyncQueue={() => {
              setHistoryTab('queue');
              setHistoryOpen(true);
            }}
            onCreateCashier={(params) =>
              handleCreateInternalUser({ ...params, role: 'cashier' })
            }
            onUpdateCashier={handleUpdateInternalUser}
            onDeleteCashier={handleDeleteInternalUser}
            onChangeAdminPin={handleChangeAdminPin}
            onCreateBranch={handleCreateBranch}
            onUpdateBranch={handleUpdateBranch}
            onToggleBranchActive={handleToggleBranchActive}
            onDeleteBranch={handleDeleteBranch}
            onResetOperationalData={handleResetOperationalData}
            products={products}
            onUpdateProduct={handleUpdateProduct}
          />
        </div>
      )}

      {activeTab === 'subscriptions' && isSuperAdmin && cloudUser && (
        <div className="flex-1 overflow-y-auto">
          <SubscriptionsAdminManager
            adminEmail={cloudUser.email || ''}
            currentUserId={cloudUser.id}
            isOnline={isOnline}
            onOwnSubscriptionUpdated={async () => {
              await verifyUserSubscription(cloudUser.id);
            }}
          />
        </div>
      )}

      {activeTab === 'priceChecker' && (
        <div className="flex-1 overflow-y-auto">
          <PriceCheckerView
            products={products}
            activeBranch={activeBranch}
            exchangeRate={exchangeRate}
            onExit={() => setActiveTab('pos')}
          />
        </div>
      )}

      {activeTab === 'webCatalog' && (
        <div className="flex min-h-0 flex-1 overflow-hidden">
          <WebCatalogView
            mode="embedded"
            initialProducts={products}
            initialBusinessSettings={businessSettings}
            initialExchangeRate={exchangeRate}
            activeBranchId={activeBranchId}
            storeUserId={cloudUser?.id}
            onExit={() => setActiveTab('pos')}
          />
        </div>
      )}

      {accountHydrated && (cashiers.length === 0 || onboardingStep !== null) && (
        <InternalUserOnboarding
          step={cashiers.length === 0 ? 'admin' : onboardingStep ?? 'cashiers'}
          branches={branches}
          activeBranchId={activeBranchId}
          cashiers={cashiers}
          businessName={businessSettings.businessName}
          onCreateAdmin={(params) =>
            handleCreateInternalUser({ ...params, role: 'admin' })
          }
          onCreateCashier={(params) =>
            handleCreateInternalUser({ ...params, role: 'cashier' })
          }
          onContinueToSystem={() => {
            setOnboardingStep(null);
            setLoginModalOpen(false);
          }}
        />
      )}

      {loginModalOpen &&
        accountHydrated &&
        onboardingStep === null &&
        cashiers.length > 0 && (
          <CashierLoginModal
            cashiers={cashiers}
            branches={branches}
            activeCashier={activeCashier}
            onLogin={handleCashierLogin}
            onClose={activeCashier ? () => setLoginModalOpen(false) : undefined}
          />
        )}

      {mobileCartOpen && (
        <div
          className="fixed inset-0 z-40 flex items-end bg-slate-950/50 md:hidden"
          onClick={() => setMobileCartOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Carrito de compras"
            onClick={(e) => e.stopPropagation()}
            style={{
              transform: isCartDragging || cartDragCurrentY > 0 ? `translateY(${cartDragCurrentY}px)` : undefined,
              transition: isCartDragging ? 'none' : 'transform 0.2s cubic-bezier(0.16, 1, 0.3, 1)',
            }}
            className="pos-bottom-sheet flex max-h-[86vh] w-full flex-col overflow-hidden rounded-t-2xl border-t border-slate-200 bg-white shadow-2xl supports-[height:100dvh]:max-h-[86dvh]"
          >
            <div
              onPointerDown={handleCartPointerDown}
              onPointerMove={handleCartPointerMove}
              onPointerUp={handleCartPointerUp}
              onPointerCancel={handleCartPointerUp}
              className="flex shrink-0 justify-center pt-2 pb-1 cursor-grab active:cursor-grabbing touch-none select-none"
            >
              <span className="h-1.5 w-10 rounded-full bg-slate-300" aria-hidden="true" />
            </div>
            <div
              onPointerDown={handleCartPointerDown}
              onPointerMove={handleCartPointerMove}
              onPointerUp={handleCartPointerUp}
              onPointerCancel={handleCartPointerUp}
              className="flex shrink-0 items-center justify-between border-b border-slate-200 px-3.5 py-2 cursor-grab active:cursor-grabbing touch-none select-none"
            >
              <h2 className="text-sm font-bold text-slate-900">
                Carrito ({formatQuantity(cartTotals.itemCount)})
              </h2>
              <button
                type="button"
                onClick={() => setMobileCartOpen(false)}
                aria-label="Cerrar carrito"
                className="rounded-md p-1 text-slate-500 hover:bg-slate-100 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            {renderCartContent(false)}
          </div>
        </div>
      )}

      {weightPrompt && (
        <WeightQuantityModal
          product={weightPrompt.product}
          exchangeRate={exchangeRate}
          maxAvailable={roundQty(getBranchStock(weightPrompt.product))}
          currentInCart={getCartQuantity(weightPrompt.product.id)}
          onConfirm={handleConfirmWeightPrompt}
          onClose={() => setWeightPrompt(null)}
        />
      )}

      {checkoutOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-3 sm:p-4">
          <div className="flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white">
            <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
              <div>
                <h2 className="text-sm font-bold text-slate-900">
                  {completedSale ? 'Venta registrada' : 'Finalizar cobro'}
                </h2>
                <p className="text-xs text-slate-500">
                  {activeBranch?.name} ·{' '}
                  {completedSale
                    ? formatCustomerName(completedSale.customerName)
                    : selectedCustomer
                    ? selectedCustomer.name
                    : 'Cliente'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setCheckoutOpen(false);
                  setCompletedSale(null);
                  setSelectedCustomerId('');
                }}
                aria-label="Cerrar ventana de cobro"
                className="rounded-md p-1 text-slate-500 hover:bg-slate-100 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {completedSale ? (
              <div className="flex-1 overflow-y-auto p-3 space-y-2.5">
                <div className="flex items-start justify-between gap-4 border-b border-slate-200 pb-2">
                  <div className="flex items-start gap-2.5">
                    <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-[#76B900]" />
                    <div>
                      <p className="text-sm font-bold text-slate-900">
                        Recibo {completedSale.receiptNumber}
                      </p>
                      <p className="mt-0.5 text-xs text-slate-600">
                        {completedSale.saleType === 'cash'
                          ? 'Venta de Contado · Cobrada'
                          : completedSale.pendingUsd > 0
                          ? `Crédito · Pendiente ${formatUsd(completedSale.pendingUsd)}`
                          : 'Crédito · Cobrada'}
                        <span aria-hidden="true"> · </span>
                        <span
                          className={
                            completedSale.syncStatus === 'synced'
                              ? 'font-semibold text-[#558B00]'
                              : 'font-semibold text-amber-700'
                          }
                        >
                          {completedSale.syncStatus === 'synced'
                            ? 'Sincronizada'
                            : 'Guardada offline (pendiente)'}
                        </span>
                      </p>
                    </div>
                  </div>
                  <div className="text-right font-mono tabular-nums">
                    <p className="text-base font-bold text-slate-900">
                      {formatUsd(completedSale.totalUsd)}
                    </p>
                    <p className="text-xs font-semibold text-[#558B00]">
                      {formatVes(completedSale.totalVes)}
                    </p>
                  </div>
                </div>

                <div className="rounded-lg border border-slate-200 bg-slate-50 p-2.5 font-mono text-[11px] leading-tight text-slate-700 whitespace-pre-wrap">
                  {buildWhatsAppReceiptText(completedSale, businessSettings)}
                </div>

                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  <a
                    href={buildWhatsAppUrl(completedSale, businessSettings)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#84CC16] px-3.5 py-2 text-xs font-bold text-slate-950 hover:bg-[#76B900] transition-colors sm:col-span-2"
                  >
                    <MessageCircle className="h-3.5 w-3.5" />
                    Enviar recibo por WhatsApp
                  </a>
                  <button
                    type="button"
                    onClick={() => void handleCopyReceipt(completedSale)}
                    className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer"
                  >
                    {copiedReceiptId === completedSale.id ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-[#76B900]" />
                        Copiado
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" />
                        Copiar texto
                      </>
                    )}
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setCheckoutOpen(false);
                    setCompletedSale(null);
                    setSelectedCustomerId('');
                  }}
                  className="w-full rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 transition-colors cursor-pointer"
                >
                  Nueva venta
                </button>
              </div>
            ) : (
              <div className="flex-1 overflow-y-auto p-4 space-y-4">
                <div className="grid grid-cols-2 gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3 font-mono tabular-nums">
                  <div>
                    <p className="font-sans text-[11px] font-medium text-slate-500">Total en Dólares</p>
                    <p className="mt-0.5 text-lg font-bold text-slate-900">
                      {formatUsd(cartTotals.totalUsd)}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="font-sans text-[11px] font-medium text-slate-500">
                      Total en Bolívares (Tasa {exchangeRate.toFixed(2)})
                    </p>
                    <p className="mt-0.5 text-lg font-bold text-[#558B00]">
                      {formatVes(cartTotals.totalVes)}
                    </p>
                  </div>
                </div>

                {permissions.allowCreditSales ? (
                  <div className="grid grid-cols-2 gap-1 rounded-lg border border-slate-200 bg-slate-50 p-0.5">
                    <button
                      type="button"
                      onClick={() => {
                        setSaleType('cash');
                        setCheckoutError('');
                        prefillPaymentInput(selectedMethod, remainingUsd);
                      }}
                      className={`rounded-md py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                        saleType === 'cash'
                          ? 'bg-[#84CC16] text-slate-950'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Contado
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setSaleType('credit');
                        setPaymentAmountInput('');
                        setPaymentReference('');
                        setCheckoutError('');
                      }}
                      className={`rounded-md py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                        saleType === 'credit'
                          ? 'bg-[#84CC16] text-slate-950'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Crédito
                    </button>
                  </div>
                ) : (
                  <div className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs">
                    <span className="font-semibold text-slate-900">Modalidad: Contado</span>
                    <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500">
                      <Lock className="h-3 w-3" />
                      Crédito restringido
                    </span>
                  </div>
                )}

                {saleType === 'credit' && permissions.allowCreditSales && (
                  <div className="space-y-2.5 rounded-lg border border-amber-200 bg-amber-50/70 p-3">
                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                      <div>
                        <div className="flex items-center justify-between gap-2">
                          <label className="block text-xs font-semibold text-slate-700">
                            Cliente asignado al crédito
                          </label>
                          <button
                            type="button"
                            onClick={() => setShowCheckoutNewCustomer((prev) => !prev)}
                            className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#558B00] hover:underline cursor-pointer"
                          >
                            <UserPlus className="h-3 w-3" />
                            {showCheckoutNewCustomer ? 'Cancelar' : 'Nuevo cliente'}
                          </button>
                        </div>
                        <select
                          value={selectedCustomerId}
                          onChange={(e) => {
                            setSelectedCustomerId(e.target.value);
                            setCheckoutError('');
                          }}
                          className="mt-1 w-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-[#76B900] focus:outline-none"
                        >
                          <option value="">Seleccionar cliente...</option>
                          {customers.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.name}
                              {c.documentId ? ` (${c.documentId})` : ''}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-slate-700">
                          Fecha de vencimiento
                        </label>
                        <input
                          type="date"
                          value={creditDueDate}
                          onChange={(e) => setCreditDueDate(e.target.value)}
                          className="mt-1 w-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:border-[#76B900] focus:outline-none"
                        />
                      </div>
                    </div>

                    {showCheckoutNewCustomer && (
                      <form
                        onSubmit={handleCreateCustomer}
                        className="grid grid-cols-1 gap-2 rounded-md border border-amber-200 bg-white p-2.5 sm:grid-cols-3"
                      >
                        <input
                          type="text"
                          required
                          placeholder="Nombre o razón social *"
                          value={newCustomerName}
                          onChange={(e) => setNewCustomerName(e.target.value)}
                          className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-900 focus:border-[#76B900] focus:bg-white focus:outline-none"
                        />
                        <input
                          type="text"
                          placeholder="Cédula / RIF (opcional)"
                          value={newCustomerDoc}
                          onChange={(e) => setNewCustomerDoc(e.target.value)}
                          className="rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-900 focus:border-[#76B900] focus:bg-white focus:outline-none"
                        />
                        <div className="flex gap-1.5">
                          <input
                            type="tel"
                            placeholder="WhatsApp"
                            value={newCustomerPhone}
                            onChange={(e) => setNewCustomerPhone(e.target.value)}
                            className="w-full rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-900 focus:border-[#76B900] focus:bg-white focus:outline-none"
                          />
                          <button
                            type="submit"
                            className="shrink-0 rounded-md bg-[#84CC16] px-2.5 py-1.5 text-xs font-bold text-slate-950 hover:bg-[#76B900] cursor-pointer"
                          >
                            Guardar
                          </button>
                        </div>
                      </form>
                    )}
                  </div>
                )}

                <div>
                  <p className="text-xs font-semibold text-slate-600">
                    Método de pago {saleType === 'credit' ? '(opcional abono inicial)' : ''}
                  </p>
                  <div className="mt-1.5 grid grid-cols-2 gap-1.5 sm:grid-cols-3">
                    {PAYMENT_METHODS.map((pm) => {
                      const active = selectedMethod === pm.method;
                      const Icon =
                        pm.method === 'Pago Móvil'
                          ? Smartphone
                          : pm.method === 'Punto de Venta' || pm.method === 'Biopago'
                          ? CreditCard
                          : pm.method === 'Binance USDT'
                          ? Wallet
                          : Banknote;

                      return (
                        <button
                          key={pm.method}
                          type="button"
                          onClick={() => handleSelectMethod(pm.method)}
                          className={`flex items-center gap-1.5 rounded-md border px-2.5 py-2 text-left text-xs font-semibold transition-colors cursor-pointer ${
                            active
                              ? 'border-[#76B900] bg-[#F7FEE7] text-slate-950'
                              : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300'
                          }`}
                        >
                          <Icon className={`h-3.5 w-3.5 shrink-0 ${active ? 'text-[#558B00]' : 'text-slate-400'}`} />
                          <span className="truncate">{pm.method}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {selectedMethod === 'Cashea' ? (
                  <div className="rounded-lg border border-[#84CC16]/40 bg-[#F7FEE7] p-4 text-center space-y-3">
                    <p className="text-xs font-semibold text-[#3F6212]">
                      Financiamiento con Cashea. Serás redirigido de forma segura para completar el pago.
                    </p>
                    <button
                      type="button"
                      onClick={handleInitiateCasheaCheckout}
                      className="w-full rounded-lg bg-[#84CC16] px-4 py-2.5 text-xs font-bold text-slate-950 hover:bg-[#76B900] transition-colors cursor-pointer shadow-sm"
                    >
                      Pagar con Cashea ({formatUsd(cartTotals.totalUsd)} / {formatVes(cartTotals.totalVes)})
                    </button>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
                    <div className="sm:col-span-5">
                      <label className="block text-xs font-medium text-slate-600">
                        Monto ({activeMethodConfig.currency === 'VES' ? 'Bs' : 'USD $'})
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        value={paymentAmountInput}
                        onChange={(e) => setPaymentAmountInput(e.target.value)}
                        placeholder="0.00"
                        className="mt-1 w-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs font-bold tabular-nums text-slate-900 focus:border-[#76B900] focus:outline-none"
                      />
                    </div>
                    <div className="sm:col-span-4">
                      <label className="block text-xs font-medium text-slate-600">
                        Referencia {activeMethodConfig.requiresRef ? '(últimos 4-6)' : '(opcional)'}
                      </label>
                      <input
                        type="text"
                        value={paymentReference}
                        onChange={(e) => setPaymentReference(e.target.value)}
                        placeholder="Ej: 482910"
                        className="mt-1 w-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:border-[#76B900] focus:outline-none"
                      />
                    </div>
                    <div className="flex items-end sm:col-span-3">
                      <button
                        type="button"
                        onClick={handleAddPaymentLine}
                        className="w-full rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-100 transition-colors whitespace-nowrap cursor-pointer"
                      >
                        + Agregar
                      </button>
                    </div>
                  </div>
                )}

                {payments.length > 0 && (
                  <div className="divide-y divide-slate-100 rounded-lg border border-slate-200 bg-white">
                    {payments.map((payment, index) => (
                      <div
                        key={`${payment.method}-${index}`}
                        className="flex items-center justify-between px-3 py-2 text-xs"
                      >
                        <div>
                          <span className="font-semibold text-slate-900">{payment.method}</span>
                          {payment.reference && (
                            <span className="ml-2 font-mono text-slate-500">
                              Ref: {payment.reference}
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-2.5 font-mono tabular-nums">
                          <span className="font-semibold text-slate-900">
                            {formatUsd(payment.amountUsd)}{' '}
                            <span className="text-[#558B00]">({formatVes(payment.amountVes)})</span>
                          </span>
                          <button
                            type="button"
                            onClick={() => handleRemovePaymentLine(index)}
                            aria-label="Eliminar pago"
                            className="text-slate-400 hover:text-red-600 cursor-pointer"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {saleType === 'credit' && paymentAmountInput.trim() !== '' && (
                  <p className="text-[11px] font-medium text-amber-700">
                    Pulsa <strong>+ Agregar</strong> para incluir este abono inicial, o déjalo vacío para enviar el 100% del monto a Cuentas por cobrar.
                  </p>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-200 pt-2.5 text-xs font-mono tabular-nums">
                  <div>
                    <span className="font-sans text-slate-500">
                      {saleType === 'credit' ? 'Abono inicial: ' : 'Registrado: '}
                    </span>
                    <span className="font-bold text-slate-900">{formatUsd(paidTotalUsd)}</span>
                  </div>
                  {remainingUsd > 0 ? (
                    <div className="font-bold text-amber-700">
                      <span className="font-sans font-medium">
                        {saleType === 'credit' ? 'Queda a crédito: ' : 'Faltante: '}
                      </span>
                      {formatUsd(remainingUsd)} ({formatVes(round2(remainingUsd * exchangeRate))})
                    </div>
                  ) : (
                    <div className="font-bold text-[#558B00]">
                      <span className="font-sans font-medium">Vuelto: </span>
                      {formatUsd(changeUsd)} ({formatVes(round2(changeUsd * exchangeRate))})
                    </div>
                  )}
                </div>

                {checkoutError && (
                  <p className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
                    {checkoutError}
                  </p>
                )}

                <div className="flex items-center justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setCheckoutOpen(false)}
                    className="rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer"
                  >
                    Cancelar
                  </button>
                  <button
                    type="button"
                    disabled={isSubmittingSale}
                    onClick={() => void handleConfirmSale()}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#84CC16] px-4 py-2 text-xs font-bold text-slate-950 hover:bg-[#76B900] disabled:opacity-50 transition-colors cursor-pointer"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    {isSubmittingSale ? 'Procesando...' : (saleType === 'credit' ? 'Registrar crédito' : 'Confirmar venta')}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {historyOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-3 sm:p-4">
          <div className="flex max-h-[88vh] w-full max-w-3xl flex-col overflow-hidden rounded-xl border border-slate-200 bg-white">
            <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-slate-200 px-4 py-3">
              <div>
                <h2 className="text-sm font-bold text-slate-900">
                  Cola de sincronización offline e historial
                </h2>
                <p className="text-xs text-slate-500">
                  Estado: <strong>{isOnline ? 'En línea' : 'Offline'}</strong> · Pendientes:{' '}
                  <strong className="font-mono tabular-nums">{pendingSyncSummary.total}</strong> ({pendingSyncSummary.pendingSales} ventas,{' '}
                  {pendingSyncSummary.pendingShifts} turnos, {pendingSyncSummary.pendingTransfers} stock,{' '}
                  {pendingSyncSummary.pendingExpenses} gastos
                  {pendingSyncSummary.pendingOther > 0 ? `, ${pendingSyncSummary.pendingOther} otros` : ''})
                  {lastSyncedAt
                    ? ` · Última sync: ${new Date(lastSyncedAt).toLocaleString('es-VE', {
                        dateStyle: 'short',
                        timeStyle: 'short',
                      })}`
                    : ''}
                  {lastSyncDiagnostics ? ` · ${lastSyncDiagnostics}` : ''}
                  {lastSyncError ? ` · Error: ${lastSyncError}` : ''}
                </p>
              </div>
              <div className="flex items-center gap-1.5">
                {demoProductCount > 0 && (
                  <button
                    type="button"
                    disabled={!isOnline || isSyncing}
                    onClick={() => {
                      if (window.confirm(`Se eliminarán permanentemente ${demoProductCount} producto(s) demo conocidos y no volverán a cargarse. ¿Continuar?`)) {
                        void triggerSyncQueue('manual');
                      }
                    }}
                    className="inline-flex items-center gap-1 rounded-md bg-red-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-red-700 disabled:bg-slate-200 disabled:text-slate-500 transition-colors cursor-pointer disabled:cursor-not-allowed"
                  >
                    <Trash2 className="h-3 w-3" />
                    Limpiar productos demo ({demoProductCount})
                  </button>
                )}
                <button
                  type="button"
                  disabled={!isOnline || isSyncing}
                  onClick={() => void triggerSyncQueue('manual')}
                  className="inline-flex items-center gap-1 rounded-md bg-[#84CC16] px-2.5 py-1.5 text-xs font-semibold text-slate-950 hover:bg-[#76B900] disabled:bg-slate-200 disabled:text-slate-500 transition-colors cursor-pointer disabled:cursor-not-allowed"
                >
                  <RefreshCw className={`h-3 w-3 ${isSyncing ? 'animate-spin' : ''}`} />
                  {isSyncing ? 'Sincronizando...' : 'Sincronizar ahora'}
                </button>
                <button
                  type="button"
                  onClick={() => setHistoryOpen(false)}
                  aria-label="Cerrar historial"
                  className="rounded-md p-1 text-slate-500 hover:bg-slate-100 cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="flex items-center gap-1.5 border-b border-slate-200 bg-slate-50 px-4 py-2">
              <button
                type="button"
                onClick={() => setHistoryTab('queue')}
                className={`rounded-md px-2.5 py-1 text-xs font-semibold transition-colors cursor-pointer ${
                  historyTab === 'queue'
                    ? 'bg-[#84CC16] text-slate-950'
                    : 'text-slate-600 hover:bg-white hover:text-slate-900'
                }`}
              >
                Cola offline ({pendingSyncSummary.total} pendientes / {syncQueue.length})
              </button>
              <button
                type="button"
                onClick={() => setHistoryTab('sales')}
                className={`rounded-md px-2.5 py-1 text-xs font-semibold transition-colors cursor-pointer ${
                  historyTab === 'sales'
                    ? 'bg-[#84CC16] text-slate-950'
                    : 'text-slate-600 hover:bg-white hover:text-slate-900'
                }`}
              >
                Historial de ventas ({visibleSales.length})
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4">
              {historyTab === 'queue' ? (
                syncQueue.length === 0 ? (
                  <div className="flex flex-col items-center justify-center py-10 text-center">
                    <CheckCircle2 className="h-7 w-7 text-[#76B900]" />
                    <p className="mt-2.5 text-sm font-semibold text-slate-700">
                      Cola de sincronización al día
                    </p>
                    <p className="mt-1 text-xs text-slate-500">
                      Cada venta, turno, carga/traslado de stock o gasto se guarda primero en IndexedDB con marca de tiempo y se sincroniza automáticamente al volver la conexión.
                    </p>
                  </div>
                ) : (
                  <div className="divide-y divide-slate-200 rounded-lg border border-slate-200">
                    {syncQueue.map((item) => (
                      <div
                        key={item.id}
                        className="flex flex-col gap-1.5 p-3 sm:flex-row sm:items-center sm:justify-between"
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-slate-900">
                            [{formatSyncEntityLabel(item.entityType)}] {item.summary}
                          </p>
                          <p className="mt-0.5 font-mono text-[11px] text-slate-500 tabular-nums">
                            Creado:{' '}
                            {new Date(item.timestamp).toLocaleString('es-VE', {
                              dateStyle: 'short',
                              timeStyle: 'medium',
                            })}
                            {item.syncedAt
                              ? ` · Sincronizado: ${new Date(item.syncedAt).toLocaleString(
                                  'es-VE',
                                  {
                                    dateStyle: 'short',
                                    timeStyle: 'medium',
                                  }
                                )}`
                              : ''}
                          </p>
                        </div>

                        <span
                          className={`text-xs font-semibold whitespace-nowrap shrink-0 ${
                            item.syncStatus === 'synced' ? 'text-[#558B00]' : 'text-amber-700'
                          }`}
                        >
                          {item.syncStatus === 'synced' ? 'Sincronizado' : 'Pendiente offline'}
                        </span>
                      </div>
                    ))}
                  </div>
                )
              ) : visibleSales.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-10 text-center">
                  <Clock className="h-7 w-7 text-slate-300" />
                  <p className="mt-2.5 text-sm font-semibold text-slate-700">
                    Aún no hay ventas registradas
                  </p>
                  <p className="mt-1 text-xs text-slate-500">
                    La tasa activa ({exchangeRate.toFixed(2)} Bs/$) y todos los registros se guardan en IndexedDB para trabajar offline.
                  </p>
                </div>
              ) : (
                <div className="divide-y divide-slate-200 rounded-lg border border-slate-200">
                  {visibleSales.map((sale) => (
                    <div
                      key={sale.id}
                      className="flex flex-col gap-2.5 p-3 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5 text-xs font-bold text-slate-900">
                          <span className="font-mono">{sale.receiptNumber}</span>
                          <span aria-hidden="true" className="text-slate-300">·</span>
                          <span className="truncate">{formatCustomerName(sale.customerName)}</span>
                        </div>
                        <p className="mt-0.5 text-[11px] text-slate-500">
                          {sale.branchName} · {sale.cashierName} ·{' '}
                          {sale.saleType === 'cash'
                            ? 'Contado'
                            : sale.pendingUsd > 0
                            ? `Crédito (Pend. ${formatUsd(sale.pendingUsd)})`
                            : 'Crédito (Cobrada)'}{' '}
                          ·{' '}
                          {new Date(sale.createdAt).toLocaleString('es-VE', {
                            dateStyle: 'short',
                            timeStyle: 'short',
                          })}
                          {' · '}
                          <span
                            className={
                              sale.syncStatus === 'synced'
                                ? 'font-semibold text-[#558B00]'
                                : 'font-semibold text-amber-700'
                            }
                          >
                            {sale.syncStatus === 'synced' ? 'Sincronizada' : 'Pendiente offline'}
                          </span>
                        </p>
                      </div>

                      <div className="flex items-center justify-between gap-2.5 sm:justify-end">
                        <div className="text-left sm:text-right font-mono tabular-nums">
                          <p className="text-xs font-bold text-slate-900">
                            {formatUsd(sale.totalUsd)}
                          </p>
                          <p className="text-[11px] font-medium text-[#558B00]">
                            {formatVes(sale.totalVes)}
                          </p>
                        </div>
                        <a
                          href={buildWhatsAppUrl(sale, businessSettings)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 rounded-md border border-[#84CC16]/60 bg-[#F7FEE7] px-2.5 py-1 text-xs font-semibold text-[#3F6212] hover:bg-[#ECFCCB] whitespace-nowrap shrink-0"
                        >
                          <MessageCircle className="h-3.5 w-3.5" />
                          WhatsApp
                        </a>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {showIOSInstallGuide && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4">
          <div className="w-full max-w-sm rounded-xl border border-slate-200 bg-white p-4">
            <h3 className="text-sm font-bold text-slate-900">Instalar Pos 262 en iOS</h3>
            <p className="mt-2 text-xs text-slate-600 leading-relaxed">
              1. Toca el botón <strong>Compartir</strong> en la barra inferior de Safari.
              <br />
              2. Desliza y selecciona <strong>Agregar a pantalla de inicio</strong>.
            </p>
            <button
              type="button"
              onClick={() => setShowIOSInstallGuide(false)}
              className="mt-3.5 w-full rounded-lg bg-[#84CC16] py-2 text-xs font-bold text-slate-950 hover:bg-[#76B900] cursor-pointer"
            >
              Entendido
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

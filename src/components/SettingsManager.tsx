import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  Check,
  CheckCircle2,
  ChevronDown,
  Cloud,
  CloudOff,
  CreditCard,
  Database,
  Eye,
  EyeOff,
  FileText,
  KeyRound,
  Lock,
  LogOut,
  Pencil,
  Plus,
  Power,
  RefreshCw,
  RotateCcw,
  Save,
  ShieldCheck,
  SlidersHorizontal,
  Store,
  Trash2,
  UserPlus,
  Users,
  WifiOff,
  X,
} from 'lucide-react';
import type { User } from '@supabase/supabase-js';
import type {
  Branch,
  BusinessSettings,
  Cashier,
  CashierPermissions,
  CloudSyncState,
  ExtraChargeOption,
  Product,
  SubscriptionState,
} from '../types/pos';
import type { PendingSyncSummary } from '../services/syncQueue';
import { DEFAULT_ENABLED_PAYMENT_METHODS } from '../db/posDb';
import { buildSubscriptionRenewalWhatsAppUrl } from '../services/subscription';
import {
  CASHIER_PERMISSION_ITEMS,
  DEFAULT_CASHIER_PERMISSIONS,
  countActivePermissions,
  normalizeCashierPermissions,
  toggleCashierPermission,
} from '../services/permissions';


type SettingsSectionId =
  | 'comercio'
  | 'ticket'
  | 'metodos'
  | 'categorias'
  | 'usuarios'
  | 'sucursales'
  | 'nube'
  | 'peligro';

// Solo apariencia: envuelve las secciones existentes en un acordeón.
// Los controles y handlers de adentro quedan tal cual; el contenido
// cerrado sigue montado (oculto) para no perder lo escrito en formularios.
const SettingsAccordionSection: React.FC<{
  id: SettingsSectionId;
  title: string;
  subtitle: string;
  icon: React.ReactNode;
  openSection: SettingsSectionId | null;
  onToggle: (id: SettingsSectionId) => void;
  badge?: React.ReactNode;
  danger?: boolean;
  children: React.ReactNode;
}> = ({ id, title, subtitle, icon, openSection, onToggle, badge, danger, children }) => {
  const open = openSection === id;
  return (
    <section
      className={`overflow-hidden rounded-xl border bg-white ${
        danger ? 'border-red-200' : 'border-slate-200'
      }`}
    >
      <button
        type="button"
        aria-expanded={open}
        onClick={() => onToggle(id)}
        className="flex w-full items-center gap-2.5 px-4 py-3.5 text-left cursor-pointer hover:bg-slate-50 transition-colors sm:px-5"
      >
        <span className="shrink-0">{icon}</span>
        <span className="min-w-0 flex-1">
          <span
            className={`block truncate text-sm font-extrabold ${
              danger ? 'text-red-700' : 'text-slate-900'
            }`}
          >
            {title}
          </span>
          <span className="block truncate text-[11px] text-slate-500">{subtitle}</span>
        </span>
        {badge}
        <ChevronDown
          className={`h-4 w-4 shrink-0 text-slate-400 transition-transform ${
            open ? 'rotate-180' : ''
          }`}
        />
      </button>
      <div className={open ? 'space-y-4 border-t border-slate-200 p-4 sm:p-5' : 'hidden'}>
        {children}
      </div>
    </section>
  );
};

interface SettingsManagerProps {
  cloudUser: User | null;
  isOnline: boolean;
  isSyncing: boolean;
  cloudSyncState: CloudSyncState;
  lastSyncedAt: string | null;
  lastSyncError: string | null;
  pendingSyncSummary: PendingSyncSummary;
  subscription: SubscriptionState;
  businessSettings: BusinessSettings;
  cashiers: Cashier[];
  activeCashier: Cashier | null;
  branches: Branch[];
  visibleBranches: Branch[];
  activeBranchId: string;
  isBranchLocked?: boolean;
  onSelectBranch: (branchId: string) => void;
  counts: {
    products: number;
    customers: number;
    sales: number;
    shifts: number;
    transfers: number;
    quotes: number;
    expenses: number;
  };
  onSaveBusinessSettings: (next: {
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
  }) => Promise<void>;
  onRefreshAutoRate?: () => Promise<{ rate: number; updatedAt?: string } | null>;
  onSaveExchangeRate: (exchangeRate: number) => Promise<void>;
  onManualSync: () => Promise<string | null>;
  onSignOutCloud: () => Promise<void>;
  onOpenSyncQueue: () => void;
  onCreateCashier: (params: {
    name: string;
    pin: string;
    branchId: string;
    permissions: CashierPermissions;
  }) => Promise<Cashier>;
  onUpdateCashier: (cashier: Cashier) => Promise<void>;
  onDeleteCashier: (cashierId: string) => Promise<void>;
  onChangeAdminPin: (params: {
    currentPin: string;
    newPin: string;
    confirmPin: string;
  }) => Promise<{ ok: boolean; error?: string }>;
  onCreateBranch: (params: {
    name: string;
    code: string;
    address: string;
    phone: string;
  }) => Promise<Branch>;
  onUpdateBranch: (branch: Branch) => Promise<void>;
  onToggleBranchActive: (branchId: string) => Promise<{ ok: boolean; error?: string }>;
  onDeleteBranch: (branchId: string) => Promise<{ ok: boolean; error?: string }>;
  onResetOperationalData: () => Promise<{
    ok: boolean;
    cloudCleared: boolean;
    errorMessage?: string;
  }>;
  products?: Product[];
  onUpdateProduct?: (product: Product) => Promise<void>;
}

export const SettingsManager: React.FC<SettingsManagerProps> = ({
  cloudUser,
  isOnline,
  isSyncing,
  cloudSyncState,
  lastSyncedAt,
  lastSyncError,
  pendingSyncSummary,
  subscription,
  businessSettings,
  cashiers,
  activeCashier,
  branches,
  visibleBranches,
  activeBranchId,
  isBranchLocked = false,
  onSelectBranch,
  counts,
  onSaveBusinessSettings,
  onRefreshAutoRate,
  onSaveExchangeRate,
  onManualSync,
  onSignOutCloud,
  onOpenSyncQueue,
  onCreateCashier,
  onUpdateCashier,
  onDeleteCashier,
  onChangeAdminPin,
  onCreateBranch,
  onUpdateBranch,
  onToggleBranchActive,
  onDeleteBranch,
  onResetOperationalData,
  products,
  onUpdateProduct,
}) => {
  const round2 = (value: number): number => Math.round((value + Number.EPSILON) * 100) / 100;
  const CUSTOM_CATEGORIES_STORAGE_KEY = 'pos_262_custom_categories';
  const mergeSortedCategories = (cats: string[]): string[] => {
    const seen = new Map<string, string>();
    cats.forEach((raw) => {
      const cleaned = raw.trim();
      if (!cleaned) return;
      const key = cleaned.toLowerCase();
      if (!seen.has(key)) {
        seen.set(key, cleaned);
      }
    });
    return Array.from(seen.values()).sort((a, b) =>
      a.localeCompare(b, 'es', { sensitivity: 'base' })
    );
  };

  const [categoryModalOpen, setCategoryModalOpen] = useState<boolean>(false);
  const [openSettingsSection, setOpenSettingsSection] =
    useState<SettingsSectionId | null>('comercio');
  const toggleSettingsSection = (id: SettingsSectionId) =>
    setOpenSettingsSection((prev) => (prev === id ? null : id));
  const [newCatInput, setNewCatInput] = useState<string>('');
  const [editingCatOld, setEditingCatOld] = useState<string | null>(null);
  const [editingCatName, setEditingCatName] = useState<string>('');
  const [catFeedback, setCatFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const productList = products || [];

  const customCategories = useMemo(() => {
    try {
      const raw = localStorage.getItem(CUSTOM_CATEGORIES_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed.map(String);
      }
    } catch {}
    return ['Bebidas', 'General', 'Limpieza', 'Snacks', 'Víveres'];
  }, []);

  const allCategories = useMemo(() => {
    return mergeSortedCategories([
      ...productList.map((p) => p.category),
      ...customCategories,
    ]);
  }, [productList, customCategories]);

  const saveCustomCategories = (next: string[]) => {
    const sorted = mergeSortedCategories(next);
    try {
      localStorage.setItem(CUSTOM_CATEGORIES_STORAGE_KEY, JSON.stringify(sorted));
    } catch {}
  };

  const handleAddCategory = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = newCatInput.trim();
    if (!cleaned) return;
    const existing = mergeSortedCategories([...allCategories, cleaned]);
    saveCustomCategories(existing);
    setNewCatInput('');
    setCatFeedback({ type: 'ok', text: `Categoría "${cleaned}" agregada correctamente.` });
  };

  const handleRenameCategory = async (oldName: string) => {
    const cleaned = editingCatName.trim();
    if (!cleaned || cleaned.toLowerCase() === oldName.toLowerCase()) {
      setEditingCatOld(null);
      return;
    }
    const matchingProducts = productList.filter(
      (p) => p.category.trim().toLowerCase() === oldName.toLowerCase()
    );
    if (onUpdateProduct) {
      for (const prod of matchingProducts) {
        await onUpdateProduct({
          ...prod,
          category: cleaned,
        });
      }
    }
    const updatedCustom = customCategories.map((c: string) =>
      c.trim().toLowerCase() === oldName.toLowerCase() ? cleaned : c
    );
    if (!updatedCustom.some((c: string) => c.trim().toLowerCase() === cleaned.toLowerCase())) {
      updatedCustom.push(cleaned);
    }
    saveCustomCategories(updatedCustom);
    setEditingCatOld(null);
    setEditingCatName('');
    setCatFeedback({ type: 'ok', text: `Categoría "${oldName}" renombrada a "${cleaned}" (${matchingProducts.length} productos actualizados).` });
  };

  const handleDeleteCategory = async (catName: string) => {
    const matchingProducts = productList.filter(
      (p) => p.category.trim().toLowerCase() === catName.toLowerCase()
    );
    if (matchingProducts.length > 0) {
      const confirmReassign = window.confirm(
        `La categoría "${catName}" tiene ${matchingProducts.length} productos asociados. ¿Deseas reasignarlos a "General" y eliminar "${catName}"?`
      );
      if (!confirmReassign) return;
      if (onUpdateProduct) {
        for (const prod of matchingProducts) {
          await onUpdateProduct({
            ...prod,
            category: 'General',
          });
        }
      }
    } else {
      const confirmDelete = window.confirm(`¿Estás seguro de eliminar la categoría "${catName}"?`);
      if (!confirmDelete) return;
    }
    const updatedCustom = customCategories.filter(
      (c: string) => c.trim().toLowerCase() !== catName.toLowerCase()
    );
    saveCustomCategories(updatedCustom);
    setCatFeedback({ type: 'ok', text: `Categoría "${catName}" eliminada correctamente.` });
  };
  const [businessName, setBusinessName] = useState<string>(businessSettings.businessName);
  const [rif, setRif] = useState<string>(businessSettings.rif);
  const [phone, setPhone] = useState<string>(businessSettings.phone);
  const [address, setAddress] = useState<string>(businessSettings.address);
  const [customHeader, setCustomHeader] = useState<string>(businessSettings.customHeader || '');
  const [customFooter, setCustomFooter] = useState<string>(businessSettings.customFooter || '¡Gracias por su compra!');
  const [showCustomerInfo, setShowCustomerInfo] = useState<boolean>(businessSettings.showCustomerInfo !== false);
  const [showItemLines, setShowItemLines] = useState<boolean>(businessSettings.showItemLines !== false);
  const [showUsdReference, setShowUsdReference] = useState<boolean>(businessSettings.showUsdReference !== false);
  const [showBsTotal, setShowBsTotal] = useState<boolean>(businessSettings.showBsTotal !== false);
  const [showPaymentMethod, setShowPaymentMethod] = useState<boolean>(businessSettings.showPaymentMethod !== false);
  const [showOrderNote, setShowOrderNote] = useState<boolean>(businessSettings.showOrderNote !== false);
  const [showBranchName, setShowBranchName] = useState<boolean>(businessSettings.showBranchName !== false);
  const [showExchangeRateLine, setShowExchangeRateLine] = useState<boolean>(businessSettings.showExchangeRateLine !== false);
  const [enabledPaymentMethods, setEnabledPaymentMethods] = useState<Record<string, boolean>>(() => ({
    ...DEFAULT_ENABLED_PAYMENT_METHODS,
    ...(businessSettings.enabledPaymentMethods || {}),
  }));

  const handleTogglePaymentMethod = async (key: string) => {
    const currentVal = enabledPaymentMethods[key] ?? DEFAULT_ENABLED_PAYMENT_METHODS[key] ?? false;
    const nextVal = !currentVal;

    const nextMap = {
      ...DEFAULT_ENABLED_PAYMENT_METHODS,
      ...enabledPaymentMethods,
      [key]: nextVal,
    };

    const activeCount = Object.values(nextMap).filter(Boolean).length;
    if (activeCount === 0) {
      return;
    }

    setEnabledPaymentMethods(nextMap);

    await onSaveBusinessSettings({
      businessName,
      rif,
      phone,
      address,
      exchangeRate: parseFloat(exchangeRateInput.replace(',', '.')) || businessSettings.exchangeRate,
      exchangeRateMode: rateMode,
      exchangeRateUpdatedAt: businessSettings.exchangeRateUpdatedAt,
      customHeader,
      customFooter,
      showCustomerInfo,
      showItemLines,
      showUsdReference,
      showBsTotal,
      showPaymentMethod,
      showOrderNote,
      showBranchName,
      showExchangeRateLine,
      extraCharges: businessSettings.extraCharges || [],
      enabledPaymentMethods: nextMap,
    });
  };
  const [exchangeRateInput, setExchangeRateInput] = useState<string>(
    businessSettings.exchangeRate.toFixed(2)
  );
  const [rateMode, setRateMode] = useState<'auto' | 'manual'>(
    businessSettings.exchangeRateMode || 'auto'
  );
  const [isRefreshingRate, setIsRefreshingRate] = useState<boolean>(false);
  const [savingManualRate, setSavingManualRate] = useState<boolean>(false);
  const [rateStatusMessage, setRateStatusMessage] = useState<string>(
    businessSettings.exchangeRateMode === 'manual'
      ? 'Modo manual activo. Puedes editar la tasa libremente.'
      : 'Tasa automática vinculada con DolarAPI.'
  );
  const [saving, setSaving] = useState<boolean>(false);
  const [signingOut, setSigningOut] = useState<boolean>(false);
  const [saveMessage, setSaveMessage] = useState<string>('');
  const [syncFeedback, setSyncFeedback] = useState<string>('');
  const [formError, setFormError] = useState<string>('');

  // Internal cashier creation & permissions editing state
  const [showAddCashierForm, setShowAddCashierForm] = useState<boolean>(false);
  const [newCashierName, setNewCashierName] = useState<string>('');
  const [newCashierPin, setNewCashierPin] = useState<string>('');
  const [newCashierBranchId, setNewCashierBranchId] = useState<string>(
    activeBranchId || branches[0]?.id || 'branch-principal'
  );
  const [newCashierPermissions, setNewCashierPermissions] = useState<CashierPermissions>({
    ...DEFAULT_CASHIER_PERMISSIONS,
  });
  const [cashierFormError, setCashierFormError] = useState<string>('');
  const [cashierFormSuccess, setCashierFormSuccess] = useState<string>('');
  const [creatingCashier, setCreatingCashier] = useState<boolean>(false);

  const [editingCashierId, setEditingCashierId] = useState<string | null>(null);
  const [editCashierBranchId, setEditCashierBranchId] = useState<string>('');
  const [editCashierPermissions, setEditCashierPermissions] = useState<CashierPermissions>({
    ...DEFAULT_CASHIER_PERMISSIONS,
  });
  const [savingCashierEdit, setSavingCashierEdit] = useState<boolean>(false);

  // Admin PIN configuration state
  const [showChangeAdminPinForm, setShowChangeAdminPinForm] = useState<boolean>(false);
  const [currentAdminPin, setCurrentAdminPin] = useState<string>('');
  const [newAdminPin, setNewAdminPin] = useState<string>('');
  const [confirmAdminPin, setConfirmAdminPin] = useState<string>('');
  const [showAdminPins, setShowAdminPins] = useState<boolean>(false);
  const [savingAdminPin, setSavingAdminPin] = useState<boolean>(false);
  const [adminPinAttempts, setAdminPinAttempts] = useState<number>(0);
  const [adminPinLockoutUntil, setAdminPinLockoutUntil] = useState<number>(0);
  const [adminPinFeedback, setAdminPinFeedback] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);

  // Branch CRUD state
  const [showAddBranchForm, setShowAddBranchForm] = useState<boolean>(false);
  const [newBranchName, setNewBranchName] = useState<string>('');
  const [newBranchCode, setNewBranchCode] = useState<string>('');
  const [newBranchAddress, setNewBranchAddress] = useState<string>('');
  const [newBranchPhone, setNewBranchPhone] = useState<string>('');
  const [creatingBranch, setCreatingBranch] = useState<boolean>(false);

  const [editingBranchId, setEditingBranchId] = useState<string | null>(null);
  const [editBranchName, setEditBranchName] = useState<string>('');
  const [editBranchCode, setEditBranchCode] = useState<string>('');
  const [editBranchAddress, setEditBranchAddress] = useState<string>('');
  const [editBranchPhone, setEditBranchPhone] = useState<string>('');
  const [savingBranchEdit, setSavingBranchEdit] = useState<boolean>(false);
  const [confirmDeleteBranchId, setConfirmDeleteBranchId] = useState<string | null>(null);
  const [branchFeedback, setBranchFeedback] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);

  // Operational data reset (double confirmation)
  const [resetPanelOpen, setResetPanelOpen] = useState<boolean>(false);
  const [resetConfirmText, setResetConfirmText] = useState<string>('');
  const [resettingData, setResettingData] = useState<boolean>(false);
  const [resetFeedback, setResetFeedback] = useState<{
    type: 'ok' | 'err';
    text: string;
  } | null>(null);

  useEffect(() => {
    setBusinessName(businessSettings.businessName);
    setRif(businessSettings.rif);
    setPhone(businessSettings.phone);
    setAddress(businessSettings.address);
    setCustomHeader(businessSettings.customHeader || '');
    setCustomFooter(businessSettings.customFooter || '¡Gracias por su compra!');
    setShowCustomerInfo(businessSettings.showCustomerInfo !== false);
    setShowItemLines(businessSettings.showItemLines !== false);
    setShowUsdReference(businessSettings.showUsdReference !== false);
    setShowBsTotal(businessSettings.showBsTotal !== false);
    setShowPaymentMethod(businessSettings.showPaymentMethod !== false);
    setShowOrderNote(businessSettings.showOrderNote !== false);
    setShowBranchName(businessSettings.showBranchName !== false);
    setShowExchangeRateLine(businessSettings.showExchangeRateLine !== false);
    const formattedRate = businessSettings.exchangeRate.toFixed(2);
    setExchangeRateInput(formattedRate);
    if (businessSettings.enabledPaymentMethods) {
      setEnabledPaymentMethods({
        ...DEFAULT_ENABLED_PAYMENT_METHODS,
        ...businessSettings.enabledPaymentMethods,
      });
    }
  }, [businessSettings]);

  useEffect(() => {
    if (branches.length > 0 && !branches.some((b) => b.id === newCashierBranchId)) {
      setNewCashierBranchId(branches[0].id);
    }
  }, [branches, newCashierBranchId]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');
    setSaveMessage('');

    const trimmedName = businessName.trim();
    const parsedRate = parseFloat(exchangeRateInput.replace(',', '.'));

    if (!trimmedName) {
      setFormError('El nombre del comercio es obligatorio.');
      return;
    }
    if (!Number.isFinite(parsedRate) || parsedRate <= 0) {
      setFormError('Ingresa una tasa de cambio válida mayor a 0.');
      return;
    }

    setSaving(true);
    try {
      await onSaveBusinessSettings({
        businessName: trimmedName,
        rif: rif.trim(),
        phone: phone.trim(),
        address: address.trim(),
        exchangeRate: Math.round((parsedRate + Number.EPSILON) * 100) / 100,
        exchangeRateMode: rateMode,
        exchangeRateUpdatedAt: new Date().toISOString(),
        customHeader: customHeader.trim(),
        customFooter: customFooter.trim(),
        showCustomerInfo,
        showItemLines,
        showUsdReference,
        showBsTotal,
        showPaymentMethod,
        showOrderNote,
        showBranchName,
        showExchangeRateLine,
        enabledPaymentMethods,
      });
      setSaveMessage(
        cloudUser && isOnline
          ? 'Datos del comercio guardados en IndexedDB y sincronizados con la nube.'
          : 'Datos del comercio guardados en IndexedDB (se sincronizarán al conectar).'
      );
    } finally {
      setSaving(false);
    }
  };

  const handleSignOut = async () => {
    setSigningOut(true);
    try {
      await onSignOutCloud();
    } finally {
      setSigningOut(false);
    }
  };

  const handleTriggerManualSync = async () => {
    setSyncFeedback('');
    const message = await onManualSync();
    if (message) {
      setSyncFeedback(message);
    }
  };

  const handleAddCashierSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setCashierFormError('');
    setCashierFormSuccess('');

    const trimmedName = newCashierName.trim();
    if (!trimmedName) {
      setCashierFormError('Ingresa el nombre del Cajero.');
      return;
    }
    if (!/^\d{4}$/.test(newCashierPin)) {
      setCashierFormError('El PIN de acceso debe tener exactamente 4 dígitos numéricos.');
      return;
    }

    setCreatingCashier(true);
    try {
      await onCreateCashier({
        name: trimmedName,
        pin: newCashierPin,
        branchId: newCashierBranchId || activeBranchId || branches[0]?.id || 'branch-principal',
        permissions: normalizeCashierPermissions(newCashierPermissions, 'cashier'),
      });
      setNewCashierName('');
      setNewCashierPin('');
      setNewCashierPermissions({ ...DEFAULT_CASHIER_PERMISSIONS });
      setCashierFormSuccess(`Cajero "${trimmedName}" creado con sus permisos configurados.`);
      setShowAddCashierForm(false);
    } finally {
      setCreatingCashier(false);
    }
  };

  const resetAdminPinFields = () => {
    setCurrentAdminPin('');
    setNewAdminPin('');
    setConfirmAdminPin('');
    setShowAdminPins(false);
  };

  const handleChangeAdminPinSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAdminPinFeedback(null);

    const now = Date.now();
    if (adminPinLockoutUntil > now) {
      const waitSec = Math.ceil((adminPinLockoutUntil - now) / 1000);
      setAdminPinFeedback({
        type: 'err',
        text: `Demasiados intentos fallidos. Espera ${waitSec}s antes de reintentar.`,
      });
      return;
    }

    const cleanCurrent = currentAdminPin.trim();
    const cleanNew = newAdminPin.trim();
    const cleanConfirm = confirmAdminPin.trim();

    if (!cleanCurrent) {
      setAdminPinFeedback({ type: 'err', text: 'Ingresa tu PIN actual de Administrador.' });
      return;
    }
    if (!/^\d{6,12}$/.test(cleanNew)) {
      setAdminPinFeedback({
        type: 'err',
        text: 'El nuevo PIN de Administrador debe tener entre 6 y 12 dígitos numéricos.',
      });
      return;
    }
    if (cleanNew !== cleanConfirm) {
      setAdminPinFeedback({
        type: 'err',
        text: 'La confirmación del nuevo PIN no coincide.',
      });
      return;
    }
    const isTrivial =
      cleanNew === '1234' ||
      /^(.)\1+$/.test(cleanNew) ||
      '01234567890123456789'.includes(cleanNew) ||
      '98765432109876543210'.includes(cleanNew);
    if (isTrivial) {
      setAdminPinFeedback({
        type: 'err',
        text: 'Elige un PIN más seguro (evita secuencias como 123456 o dígitos repetidos).',
      });
      return;
    }

    setSavingAdminPin(true);
    try {
      const result = await onChangeAdminPin({
        currentPin: cleanCurrent,
        newPin: cleanNew,
        confirmPin: cleanConfirm,
      });
      if (!result.ok) {
        if (result.error?.toLowerCase().includes('actual')) {
          const nextAttempts = adminPinAttempts + 1;
          setAdminPinAttempts(nextAttempts);
          setCurrentAdminPin('');
          if (nextAttempts >= 5) {
            setAdminPinLockoutUntil(Date.now() + 30_000);
            setAdminPinFeedback({
              type: 'err',
              text: 'Demasiados intentos incorrectos. Intenta nuevamente en 30 segundos.',
            });
            return;
          }
        }
        setAdminPinFeedback({
          type: 'err',
          text: result.error || 'No se pudo actualizar el PIN de Administrador.',
        });
        return;
      }

      setAdminPinAttempts(0);
      setAdminPinLockoutUntil(0);
      resetAdminPinFields();
      setShowChangeAdminPinForm(false);
      setAdminPinFeedback({
        type: 'ok',
        text:
          cloudUser && isOnline
            ? 'PIN de Administrador actualizado y sincronizado con la nube.'
            : 'PIN de Administrador actualizado localmente (se sincronizará al conectar).',
      });
    } finally {
      setSavingAdminPin(false);
    }
  };

  const openEditCashierPermissions = (user: Cashier) => {
    setCashierFormError('');
    setCashierFormSuccess('');
    setEditingCashierId(user.id);
    setEditCashierBranchId(user.branchId || branches[0]?.id || 'branch-principal');
    setEditCashierPermissions(normalizeCashierPermissions(user.permissions, 'cashier'));
  };

  const handleSaveCashierPermissions = async (user: Cashier) => {
    setSavingCashierEdit(true);
    setCashierFormError('');
    setCashierFormSuccess('');
    try {
      await onUpdateCashier({
        ...user,
        branchId: editCashierBranchId || user.branchId,
        permissions: normalizeCashierPermissions(editCashierPermissions, 'cashier'),
      });
      setEditingCashierId(null);
      setCashierFormSuccess(`Permisos y sucursal de "${user.name}" actualizados correctamente.`);
    } finally {
      setSavingCashierEdit(false);
    }
  };

  const handleCreateBranchSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBranchFeedback(null);

    const trimmedName = newBranchName.trim();
    const trimmedCode =
      newBranchCode.trim().toUpperCase() || `SUC-${String(branches.length + 1).padStart(2, '0')}`;

    if (!trimmedName) {
      setBranchFeedback({ type: 'err', text: 'Ingresa el nombre de la sucursal.' });
      return;
    }

    setCreatingBranch(true);
    try {
      const created = await onCreateBranch({
        name: trimmedName,
        code: trimmedCode,
        address: newBranchAddress.trim(),
        phone: newBranchPhone.trim(),
      });
      setNewBranchName('');
      setNewBranchCode('');
      setNewBranchAddress('');
      setNewBranchPhone('');
      setShowAddBranchForm(false);
      setBranchFeedback({
        type: 'ok',
        text: `Sucursal "${created.name} (${created.code})" creada correctamente.`,
      });
    } finally {
      setCreatingBranch(false);
    }
  };

  const startEditBranch = (branch: Branch) => {
    setConfirmDeleteBranchId(null);
    setBranchFeedback(null);
    setEditingBranchId(branch.id);
    setEditBranchName(branch.name);
    setEditBranchCode(branch.code);
    setEditBranchAddress(branch.address);
    setEditBranchPhone(branch.phone);
  };

  const handleSaveBranchEdit = async (branch: Branch) => {
    setBranchFeedback(null);
    const trimmedName = editBranchName.trim();
    const trimmedCode = editBranchCode.trim().toUpperCase();
    if (!trimmedName || !trimmedCode) {
      setBranchFeedback({
        type: 'err',
        text: 'El nombre y el código de la sucursal son obligatorios.',
      });
      return;
    }

    setSavingBranchEdit(true);
    try {
      await onUpdateBranch({
        ...branch,
        name: trimmedName,
        code: trimmedCode,
        address: editBranchAddress.trim(),
        phone: editBranchPhone.trim(),
      });
      setEditingBranchId(null);
      setBranchFeedback({
        type: 'ok',
        text: `Sucursal actualizada: "${trimmedName} (${trimmedCode})". Stock, turnos y traslados intactos.`,
      });
    } finally {
      setSavingBranchEdit(false);
    }
  };

  const handleToggleBranch = async (branch: Branch) => {
    setBranchFeedback(null);
    const result = await onToggleBranchActive(branch.id);
    if (!result.ok && result.error) {
      setBranchFeedback({ type: 'err', text: result.error });
    } else {
      setBranchFeedback({
        type: 'ok',
        text: branch.isActive
          ? `Sucursal "${branch.name}" desactivada.`
          : `Sucursal "${branch.name}" activada nuevamente.`,
      });
    }
  };

  const handleConfirmDeleteBranch = async (branch: Branch) => {
    setBranchFeedback(null);
    const result = await onDeleteBranch(branch.id);
    setConfirmDeleteBranchId(null);
    if (!result.ok && result.error) {
      setBranchFeedback({ type: 'err', text: result.error });
    } else {
      setBranchFeedback({
        type: 'ok',
        text: `Sucursal "${branch.name} (${branch.code})" eliminada.`,
      });
    }
  };

  const handleExecuteOperationalReset = async () => {
    if (resetConfirmText.trim().toUpperCase() !== 'BORRAR') return;
    setResettingData(true);
    setResetFeedback(null);
    try {
      const result = await onResetOperationalData();
      if (result.ok) {
        setResetPanelOpen(false);
        setResetConfirmText('');
        setResetFeedback({
          type: 'ok',
          text: result.cloudCleared
            ? 'Borrado total completado en este dispositivo y en Supabase. Todos los contadores quedaron en 0 y los datos eliminados no volverán a aparecer (cuenta y suscripción intactas).'
            : 'Borrado total aplicado localmente (contadores en 0). La limpieza en Supabase se completará automáticamente al reconectar.',
        });
      } else {
        setResetFeedback({
          type: 'err',
          text:
            result.errorMessage ||
            'Se vaciaron los datos locales, pero ocurrió un error al limpiar la nube. Se reintentará al sincronizar.',
        });
      }
    } finally {
      setResettingData(false);
    }
  };

  const syncStatusLabel =
    cloudSyncState === 'offline'
      ? 'Offline'
      : cloudSyncState === 'syncing'
      ? 'Sincronizando...'
      : cloudSyncState === 'synced'
      ? 'Sincronizado'
      : cloudSyncState === 'pending'
      ? `Pendiente (${pendingSyncSummary.total})`
      : cloudSyncState === 'error'
      ? 'Error de sincronización'
      : 'Solo local (sin nube)';

  if (activeCashier?.role !== 'admin') {
    return null;
  }

  return (
    <div className="mx-auto max-w-5xl space-y-3 p-4 lg:p-5">
      <form onSubmit={handleSubmit} className="space-y-3">
      <SettingsAccordionSection
        id="comercio"
        title="Comercio y tasa"
        subtitle="Datos del comercio y tasa de cambio"
        icon={<Store className="h-4 w-4 text-[#76B900]" />}
        openSection={openSettingsSection}
        onToggle={toggleSettingsSection}
        badge={(
          <span
            className={`text-[11px] font-semibold ${
              businessSettings.syncStatus === 'synced' ? 'text-[#558B00]' : 'text-amber-700'
            }`}
          >
            {businessSettings.syncStatus === 'synced' ? 'Sincronizado' : 'Pendiente offline'}
          </span>
        )}
        danger={false}
      >
        <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
          <div>
            <label
              htmlFor="settings-business-name"
              className="block text-xs font-semibold text-slate-700"
            >
              Nombre del comercio *
            </label>
            <input
              id="settings-business-name"
              type="text"
              required
              value={businessName}
              onChange={(e) => setBusinessName(e.target.value)}
              placeholder="Comercial"
              className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs text-slate-900 focus:border-[#76B900] focus:bg-white focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="settings-rif" className="block text-xs font-semibold text-slate-700">
              RIF
            </label>
            <input
              id="settings-rif"
              type="text"
              value={rif}
              onChange={(e) => setRif(e.target.value)}
              placeholder="J-00000000-0"
              className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 font-mono text-xs text-slate-900 focus:border-[#76B900] focus:bg-white focus:outline-none"
            />
          </div>

          <div>
            <label htmlFor="settings-phone" className="block text-xs font-semibold text-slate-700">
              Teléfono / WhatsApp
            </label>
            <input
              id="settings-phone"
              type="text"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="+58 412-5550101"
              className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 font-mono text-xs text-slate-900 focus:border-[#76B900] focus:bg-white focus:outline-none"
            />
          </div>

          <div className="sm:col-span-2 space-y-2.5 rounded-lg border border-slate-200 bg-slate-50/70 p-3.5">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
              <div>
                <label className="block text-xs font-bold text-slate-900">
                  Modo de Tasa de Cambio (Bs / $) *
                </label>
                <p className="text-[11px] text-slate-500">
                  Selecciona tasa automática o tasa manual personalizada.
                </p>
              </div>
              <div className="flex items-center gap-1.5 bg-slate-200/70 p-1 rounded-lg">
                <button
                  type="button"
                  onClick={async () => {
                    setRateMode('auto');
                    if (onRefreshAutoRate) {
                      setIsRefreshingRate(true);
                      const res = await onRefreshAutoRate();
                      setIsRefreshingRate(false);
                      if (res) {
                        setExchangeRateInput(res.rate.toFixed(2));
                        setRateStatusMessage('Tasa automática actualizada correctamente desde DolarAPI.');
                      } else {
                        setRateStatusMessage('No se pudo conectar con DolarAPI (usando última tasa guardada). Cambia a tasa manual si deseas fijarla tú mismo.');
                      }
                    }
                  }}
                  className={`rounded px-3 py-1 text-xs font-semibold transition-colors cursor-pointer ${
                    rateMode === 'auto'
                      ? 'bg-[#84CC16] text-slate-950 shadow-xs font-bold'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Tasa automática
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setRateMode('manual');
                    setRateStatusMessage('Modo manual activo. Puedes editar la tasa libremente.');
                  }}
                  className={`rounded px-3 py-1 text-xs font-semibold transition-colors cursor-pointer ${
                    rateMode === 'manual'
                      ? 'bg-white text-slate-900 shadow-xs font-bold'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Tasa manual
                </button>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 pt-1">
              <div className="flex-1">
                <label htmlFor="settings-rate" className="block text-[11px] font-semibold text-slate-700 mb-1">
                  Valor actual (Bs / $)
                </label>
                <input
                  id="settings-rate"
                  type="number"
                  step="0.01"
                  min="0.01"
                  required
                  disabled={rateMode === 'auto'}
                  value={exchangeRateInput}
                  onChange={(e) => setExchangeRateInput(e.target.value)}
                  className={`w-full rounded-lg border border-slate-200 py-1.5 px-3 font-mono text-xs font-bold tabular-nums text-[#558B00] focus:border-[#76B900] focus:bg-white focus:outline-none ${
                    rateMode === 'auto' ? 'bg-slate-100 cursor-not-allowed opacity-80' : 'bg-white'
                  }`}
                />
              </div>

              {rateMode === 'manual' && (
                <div className="sm:self-end">
                  <button
                    type="button"
                    disabled={savingManualRate}
                    onClick={async () => {
                      const parsed = parseFloat(exchangeRateInput.replace(',', '.'));
                      if (!Number.isFinite(parsed) || parsed <= 0) {
                        setRateStatusMessage('Ingresa una tasa manual válida mayor a 0.');
                        return;
                      }
                      const rounded = Math.round((parsed + Number.EPSILON) * 100) / 100;
                      setSavingManualRate(true);
                      await onSaveExchangeRate(rounded);
                      setSavingManualRate(false);
                      setRateStatusMessage(`Tasa manual guardada correctamente a Bs ${rounded.toFixed(2)}/$.`);
                    }}
                    className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#84CC16] px-3.5 py-2 text-xs font-bold text-slate-950 hover:bg-[#76B900] transition-colors cursor-pointer disabled:opacity-50 whitespace-nowrap"
                  >
                    <Save className="h-3.5 w-3.5" />
                    <span>{savingManualRate ? 'Guardando...' : 'Guardar tasa'}</span>
                  </button>
                </div>
              )}

              {rateMode === 'auto' && (
                <div className="sm:self-end">
                  <button
                    type="button"
                    disabled={isRefreshingRate}
                    onClick={async () => {
                      if (onRefreshAutoRate) {
                        setIsRefreshingRate(true);
                        const res = await onRefreshAutoRate();
                        setIsRefreshingRate(false);
                        if (res) {
                          setExchangeRateInput(res.rate.toFixed(2));
                          setRateStatusMessage('Tasa actualizada correctamente desde DolarAPI.');
                        } else {
                          setRateStatusMessage('No se pudo conectar con DolarAPI (usando última tasa guardada). Cambia a tasa manual si deseas fijarla tú mismo.');
                        }
                      }
                    }}
                    className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 transition-colors cursor-pointer disabled:opacity-50"
                  >
                    <RefreshCw className={`h-3.5 w-3.5 text-slate-500 ${isRefreshingRate ? 'animate-spin' : ''}`} />
                    <span>Actualizar ahora</span>
                  </button>
                </div>
              )}
            </div>

            {rateStatusMessage && (
              <p className={`text-[11px] font-medium pt-1 ${rateStatusMessage.includes('No se pudo') ? 'text-amber-700' : 'text-slate-600'}`}>
                {rateStatusMessage}
              </p>
            )}
          </div>

          <div className="sm:col-span-2">
            <label
              htmlFor="settings-address"
              className="block text-xs font-semibold text-slate-700"
            >
              Dirección fiscal
            </label>
            <input
              id="settings-address"
              type="text"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              placeholder="Av. Bolívar, Edif. Comercial Local 4"
              className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs text-slate-900 focus:border-[#76B900] focus:bg-white focus:outline-none"
            />
          </div>
        </div>
          {formError && (
            <p className="sm:col-span-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
              {formError}
            </p>
          )}

          {saveMessage && (
            <p className="sm:col-span-2 flex items-center gap-1.5 rounded-lg border border-[#84CC16]/40 bg-[#F7FEE7] px-3 py-2 text-xs font-medium text-[#3F6212]">
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#76B900]" />
              {saveMessage}
            </p>
          )}

          <div className="sm:col-span-2">
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#84CC16] px-4 py-2 text-xs font-bold text-slate-950 hover:bg-[#76B900] disabled:bg-slate-200 disabled:text-slate-400 transition-colors cursor-pointer"
            >
              <Save className="h-3.5 w-3.5" />
              {saving ? 'Guardando...' : 'Guardar configuración'}
            </button>
          </div>
      </SettingsAccordionSection>

      <SettingsAccordionSection
        id="ticket"
        title="Ticket"
        subtitle="Factura, ticket de impresión y recibos"
        icon={<FileText className="h-4 w-4 text-[#76B900]" />}
        openSection={openSettingsSection}
        onToggle={toggleSettingsSection}
        danger={false}
      >
          <div className="space-y-4">
            <div className="flex items-center gap-2">
              <FileText className="h-4 w-4 text-[#76B900]" />
              <div>
                <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wider">Editor de Factura y Ticket de Impresión</h3>
                <p className="text-[11px] text-slate-500">
                  Personaliza la cabecera, pie de página y los campos visibles en tus tickets y recibos
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="space-y-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    Encabezado Personalizado (Línea superior opcional)
                  </label>
                  <input
                    type="text"
                    value={customHeader}
                    onChange={(e) => setCustomHeader(e.target.value)}
                    placeholder="Ej. SUCURSAL PRINCIPAL - CENTRO"
                    className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs text-slate-900 focus:border-[#76B900] focus:bg-white focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 mb-1">
                    Pie de Página / Mensaje de Agradecimiento
                  </label>
                  <textarea
                    rows={2}
                    value={customFooter}
                    onChange={(e) => setCustomFooter(e.target.value)}
                    placeholder="Ej. ¡Gracias por su compra! Vuelva pronto."
                    className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs text-slate-900 focus:border-[#76B900] focus:bg-white focus:outline-none resize-none"
                  />
                </div>

                <div className="space-y-2 pt-2 border-t border-slate-200">
                  <p className="text-[11px] font-bold text-slate-900">Campos a mostrar en el ticket:</p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
                    <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={showCustomerInfo}
                        onChange={(e) => setShowCustomerInfo(e.target.checked)}
                        className="h-3.5 w-3.5 rounded border-slate-300 accent-[#76B900]"
                      />
                      <span>Información del cliente</span>
                    </label>
                    <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={showItemLines}
                        onChange={(e) => setShowItemLines(e.target.checked)}
                        className="h-3.5 w-3.5 rounded border-slate-300 accent-[#76B900]"
                      />
                      <span>Líneas de productos</span>
                    </label>
                    <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={showUsdReference}
                        onChange={(e) => setShowUsdReference(e.target.checked)}
                        className="h-3.5 w-3.5 rounded border-slate-300 accent-[#76B900]"
                      />
                      <span>Referencia en USD ($)</span>
                    </label>
                    <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={showBsTotal}
                        onChange={(e) => setShowBsTotal(e.target.checked)}
                        className="h-3.5 w-3.5 rounded border-slate-300 accent-[#76B900]"
                      />
                      <span>Total en Bolívares (Bs)</span>
                    </label>
                    <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={showPaymentMethod}
                        onChange={(e) => setShowPaymentMethod(e.target.checked)}
                        className="h-3.5 w-3.5 rounded border-slate-300 accent-[#76B900]"
                      />
                      <span>Métodos de pago</span>
                    </label>
                    <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={showOrderNote}
                        onChange={(e) => setShowOrderNote(e.target.checked)}
                        className="h-3.5 w-3.5 rounded border-slate-300 accent-[#76B900]"
                      />
                      <span>Nota del pedido</span>
                    </label>
                    <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={showBranchName}
                        onChange={(e) => setShowBranchName(e.target.checked)}
                        className="h-3.5 w-3.5 rounded border-slate-300 accent-[#76B900]"
                      />
                      <span>Mostrar nombre de sucursal</span>
                    </label>
                    <label className="inline-flex items-center gap-2 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={showExchangeRateLine}
                        onChange={(e) => setShowExchangeRateLine(e.target.checked)}
                        className="h-3.5 w-3.5 rounded border-slate-300 accent-[#76B900]"
                      />
                      <span>Mostrar línea de tasa aplicada</span>
                    </label>
                  </div>
                </div>
              </div>

              {/* Live Preview Card */}
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-2">
                <div className="flex items-center justify-between border-b border-slate-200 pb-1.5">
                  <span className="text-xs font-bold text-slate-700">Vista Previa del Ticket</span>
                  <span className="rounded bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-800">En vivo</span>
                </div>
                <div className="rounded-lg border border-slate-200 bg-white p-2.5 font-mono text-[10px] leading-tight text-slate-800 space-y-0.5 shadow-2xs">
                  {customHeader && <p className="text-center font-bold text-slate-900">{customHeader}</p>}
                  {customHeader && <p className="text-center text-slate-400">------------------------------</p>}
                  <p className="text-center font-extrabold text-slate-900">
                    *{businessName || 'Comercial'}{showBranchName ? ' — Sucursal Principal' : ''}*
                  </p>
                  {rif && <p className="text-center text-slate-600">RIF: {rif}</p>}
                  {address && <p className="text-center text-slate-600">Dirección: {address}</p>}
                  {phone && <p className="text-center text-slate-600">Teléfono: {phone}</p>}
                  <p className="text-slate-600">Recibo: P262-0001</p>
                  <p className="text-slate-600">Fecha: 28/11/2026 14:30</p>
                  <p className="text-slate-600">Cajero: Admin Principal</p>
                  {showCustomerInfo && <p className="text-slate-600">Cliente: Juan Pérez</p>}
                  <p className="text-slate-600">Modalidad: Contado</p>
                  {showExchangeRateLine && (
                    <p className="text-slate-600">Tasa aplicada: Bs {exchangeRateInput || '930.00'} / $</p>
                  )}
                  <p className="text-slate-400">------------------------------</p>
                  {showItemLines && (
                    <>
                      <p className="text-slate-800">1x Producto Ejemplo A</p>
                      <p className="text-slate-600 pl-3">
                        {showUsdReference && '$10.00'} {showUsdReference && showBsTotal && '/ '} {showBsTotal && 'Bs 9,300.00'}
                      </p>
                      <p className="text-slate-400">------------------------------</p>
                    </>
                  )}
                  <p className="text-slate-800">Subtotal: $10.00</p>
                  <p className="font-bold text-slate-900">
                    TOTAL: {showUsdReference && '$10.00'} {showUsdReference && showBsTotal && '/ '} {showBsTotal && 'Bs 9,300.00'}
                  </p>
                  {showPaymentMethod && (
                    <p className="text-slate-600">Pagos: • Pago Móvil: Bs 9,300.00 ($10.00)</p>
                  )}
                  {showOrderNote && <p className="text-slate-600 italic">Nota: Ejemplo de nota</p>}
                  {customFooter && <p className="text-center text-slate-400">------------------------------</p>}
                  {customFooter && <p className="text-center font-semibold text-slate-900">{customFooter}</p>}
                </div>
              </div>
            </div>
          </div>
          {formError && (
            <p className="sm:col-span-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
              {formError}
            </p>
          )}

          {saveMessage && (
            <p className="sm:col-span-2 flex items-center gap-1.5 rounded-lg border border-[#84CC16]/40 bg-[#F7FEE7] px-3 py-2 text-xs font-medium text-[#3F6212]">
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#76B900]" />
              {saveMessage}
            </p>
          )}

          <div className="sm:col-span-2">
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#84CC16] px-4 py-2 text-xs font-bold text-slate-950 hover:bg-[#76B900] disabled:bg-slate-200 disabled:text-slate-400 transition-colors cursor-pointer"
            >
              <Save className="h-3.5 w-3.5" />
              {saving ? 'Guardando...' : 'Guardar configuración'}
            </button>
          </div>
      </SettingsAccordionSection>

      <SettingsAccordionSection
        id="metodos"
        title="Métodos de pago"
        subtitle="Métodos habilitados en la pantalla de cobro"
        icon={<CreditCard className="h-4 w-4 text-[#76B900]" />}
        openSection={openSettingsSection}
        onToggle={toggleSettingsSection}
        danger={false}
      >
          <div className="space-y-4">
            <div className="flex items-center gap-2">
              <CreditCard className="h-4 w-4 text-[#76B900]" />
              <div>
                <h3 className="text-xs font-bold text-slate-900 uppercase tracking-wider">Métodos de Pago Habilitados (Auto-Guardado)</h3>
                <p className="text-[11px] text-slate-500">
                  Activa o desactiva los métodos de pago disponibles en la pantalla de cobro del POS en tiempo real
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {[
                { key: 'efectivoBs', label: 'Efectivo Bolívares (Bs)', desc: 'Efectivo moneda nacional' },
                { key: 'efectivoDivisa', label: 'Efectivo Divisa ($)', desc: 'Efectivo moneda extranjera' },
                { key: 'pagoMovil', label: 'Pago Móvil', desc: 'Transferencia móvil instantánea' },
                { key: 'biopago', label: 'Biopago', desc: 'Sistema biométrico de pago' },
                { key: 'puntoDeVenta', label: 'Punto de Venta (POS)', desc: 'Terminal bancario de tarjeta' },
                { key: 'binanceUsdt', label: 'Binance (USDT)', desc: 'Criptomonedas estables' },
                { key: 'casheaManual', label: 'Cashea Manual', desc: 'Financiamiento por cuotas offline' },
                { key: 'credit', label: 'Crédito / Fiado', desc: 'Ventas a cobrar con saldo pendiente' },
              ].map((item) => {
                const isEnabled = enabledPaymentMethods[item.key] ?? DEFAULT_ENABLED_PAYMENT_METHODS[item.key] ?? false;
                return (
                  <label
                    key={item.key}
                    className="flex items-start justify-between gap-3 rounded-xl border border-slate-200 bg-white p-3 hover:border-slate-300 transition-colors cursor-pointer select-none shadow-2xs"
                  >
                    <div className="space-y-0.5">
                      <span className="text-xs font-bold text-slate-900">{item.label}</span>
                      <p className="text-[10px] text-slate-500">{item.desc}</p>
                    </div>
                    <input
                      type="checkbox"
                      checked={isEnabled}
                      onChange={() => handleTogglePaymentMethod(item.key)}
                      className="mt-0.5 h-4 w-4 rounded border-slate-300 accent-[#76B900] cursor-pointer"
                    />
                  </label>
                );
              })}
            </div>
          </div>
          {formError && (
            <p className="sm:col-span-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
              {formError}
            </p>
          )}

          {saveMessage && (
            <p className="sm:col-span-2 flex items-center gap-1.5 rounded-lg border border-[#84CC16]/40 bg-[#F7FEE7] px-3 py-2 text-xs font-medium text-[#3F6212]">
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#76B900]" />
              {saveMessage}
            </p>
          )}

          <div className="sm:col-span-2">
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#84CC16] px-4 py-2 text-xs font-bold text-slate-950 hover:bg-[#76B900] disabled:bg-slate-200 disabled:text-slate-400 transition-colors cursor-pointer"
            >
              <Save className="h-3.5 w-3.5" />
              {saving ? 'Guardando...' : 'Guardar configuración'}
            </button>
          </div>
      </SettingsAccordionSection>
      </form>

      <SettingsAccordionSection
        id="categorias"
        title="Categorías"
        subtitle="Categorías de productos e inventario"
        icon={<SlidersHorizontal className="h-4 w-4 text-[#76B900]" />}
        openSection={openSettingsSection}
        onToggle={toggleSettingsSection}
        danger={false}
      >
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-xs text-slate-500">
            Administra las categorías de tu inventario y catálogo web ({allCategories.length} categorías)
          </p>
          <button
            type="button"
            onClick={() => {
              setCatFeedback(null);
              setCategoryModalOpen(true);
            }}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#84CC16] px-3.5 py-1.5 text-xs font-bold text-slate-950 hover:bg-[#76B900] transition-colors whitespace-nowrap cursor-pointer self-start sm:self-auto"
          >
            <Pencil className="h-3.5 w-3.5" />
            Editar categorías
          </button>
        </div>
      </SettingsAccordionSection>

      {/* Category Manager Modal */}
      {categoryModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-3 sm:p-4">
          <div className="flex max-h-[92vh] w-full max-w-lg flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
              <div className="flex items-center gap-2">
                <SlidersHorizontal className="h-4 w-4 text-[#76B900]" />
                <div>
                  <h3 className="text-sm font-bold text-slate-900">Gestión de categorías</h3>
                  <p className="text-xs text-slate-500">Añade, renombra o elimina categorías de productos</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setCategoryModalOpen(false)}
                aria-label="Cerrar"
                className="rounded-md p-1 text-slate-500 hover:bg-slate-100 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-4">
              <form onSubmit={handleAddCategory} className="flex items-center gap-2">
                <input
                  type="text"
                  placeholder="Nueva categoría..."
                  value={newCatInput}
                  onChange={(e) => setNewCatInput(e.target.value)}
                  className="flex-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-[#76B900] focus:bg-white focus:outline-none"
                />
                <button
                  type="submit"
                  className="inline-flex items-center gap-1 rounded-lg bg-[#84CC16] px-3.5 py-1.5 text-xs font-bold text-slate-950 hover:bg-[#76B900] transition-colors whitespace-nowrap cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Añadir
                </button>
              </form>

              {catFeedback && (
                <p
                  className={`flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium ${
                    catFeedback.type === 'ok'
                      ? 'border-[#84CC16]/40 bg-[#F7FEE7] text-[#3F6212]'
                      : 'border-red-200 bg-red-50 text-red-700'
                  }`}
                >
                  {catFeedback.type === 'ok' && (
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#76B900]" />
                  )}
                  <span>{catFeedback.text}</span>
                </p>
              )}

              <div className="divide-y divide-slate-100 rounded-lg border border-slate-200 overflow-hidden max-h-72 overflow-y-auto">
                {allCategories.length === 0 ? (
                  <p className="p-4 text-center text-xs text-slate-500">No hay categorías registradas.</p>
                ) : (
                  allCategories.map((cat: string) => {
                    const count = productList.filter(
                      (p) => p.category.trim().toLowerCase() === cat.toLowerCase()
                    ).length;
                    const isEditing = editingCatOld === cat;

                    return (
                      <div key={cat} className="flex items-center justify-between gap-3 p-3 hover:bg-slate-50/70">
                        {isEditing ? (
                          <div className="flex flex-1 items-center gap-2">
                            <input
                              type="text"
                              value={editingCatName}
                              onChange={(e) => setEditingCatName(e.target.value)}
                              className="flex-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs text-slate-900 focus:border-[#76B900] focus:outline-none"
                            />
                            <button
                              type="button"
                              onClick={() => void handleRenameCategory(cat)}
                              className="rounded-md bg-[#84CC16] px-2.5 py-1 text-xs font-bold text-slate-950 hover:bg-[#76B900] cursor-pointer"
                            >
                              Guardar
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingCatOld(null)}
                              className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                            >
                              Cancelar
                            </button>
                          </div>
                        ) : (
                          <>
                            <div className="min-w-0">
                              <p className="truncate text-xs font-semibold text-slate-900">{cat}</p>
                              <p className="text-[11px] text-slate-500 font-mono tabular-nums">
                                {count} {count === 1 ? 'producto' : 'productos'} asociados
                              </p>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingCatOld(cat);
                                  setEditingCatName(cat);
                                  setCatFeedback(null);
                                }}
                                title="Renombrar categoría"
                                className="rounded-md p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
                              >
                                <Pencil className="h-3.5 w-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleDeleteCategory(cat)}
                                title="Eliminar categoría"
                                className="rounded-md p-1.5 text-red-500 hover:bg-red-50 hover:text-red-700 cursor-pointer"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            </div>

            <div className="flex items-center justify-end border-t border-slate-200 px-4 py-3">
              <button
                type="button"
                onClick={() => setCategoryModalOpen(false)}
                className="rounded-lg bg-slate-900 px-4 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 cursor-pointer"
              >
                Cerrar
              </button>
            </div>
          </div>
        </div>
      )}

      <SettingsAccordionSection
        id="usuarios"
        title="Usuarios y permisos"
        subtitle="Administrador, cajeros, PIN y permisos"
        icon={<Users className="h-4 w-4 text-[#76B900]" />}
        openSection={openSettingsSection}
        onToggle={toggleSettingsSection}
        danger={false}
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
          <div className="flex items-center gap-2">
            <Users className="h-4 w-4 text-[#76B900]" />
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                Usuarios internos (Administrador y Cajeros)
              </h2>
              <p className="text-xs text-slate-500">
                Administra los perfiles con acceso a caja y el PIN de Administrador. Los PIN permanecen siempre ocultos.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => {
                setShowChangeAdminPinForm((prev) => {
                  const next = !prev;
                  if (!next) resetAdminPinFields();
                  return next;
                });
                setShowAddCashierForm(false);
                setAdminPinFeedback(null);
              }}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                showChangeAdminPinForm
                  ? 'border-[#76B900] bg-[#F7FEE7] text-[#3F6212]'
                  : 'border-slate-200 bg-white text-slate-700 hover:border-[#76B900] hover:text-slate-900'
              }`}
            >
              <KeyRound className="h-3.5 w-3.5" />
              {showChangeAdminPinForm ? 'Cerrar cambio de PIN' : 'Cambiar PIN de Administrador'}
            </button>

            <button
              type="button"
              onClick={() => {
                setShowAddCashierForm((prev) => !prev);
                setShowChangeAdminPinForm(false);
                setCashierFormError('');
                setCashierFormSuccess('');
              }}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#84CC16] px-3 py-1.5 text-xs font-bold text-slate-950 hover:bg-[#76B900] transition-colors cursor-pointer whitespace-nowrap"
            >
              <UserPlus className="h-3.5 w-3.5" />
              {showAddCashierForm ? 'Cerrar formulario' : 'Agregar Cajero'}
            </button>
          </div>
        </div>

        {showChangeAdminPinForm && (
          <form
            onSubmit={handleChangeAdminPinSubmit}
            className="space-y-3 rounded-lg border border-slate-200 bg-slate-50/70 p-3.5"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-xs font-bold text-slate-900">Cambiar PIN de Administrador</p>
                <p className="text-[11px] text-slate-500">
                  Usa entre 6 y 12 dígitos numéricos (sin secuencias simples ni dígitos repetidos).
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowAdminPins((prev) => !prev)}
                className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-600 hover:text-slate-900 cursor-pointer"
              >
                {showAdminPins ? (
                  <>
                    <EyeOff className="h-3.5 w-3.5" />
                    Ocultar
                  </>
                ) : (
                  <>
                    <Eye className="h-3.5 w-3.5" />
                    Mostrar
                  </>
                )}
              </button>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div>
                <label
                  htmlFor="settings-admin-current-pin"
                  className="block text-xs font-semibold text-slate-700"
                >
                  PIN actual *
                </label>
                <div className="relative mt-1">
                  <Lock className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                  <input
                    id="settings-admin-current-pin"
                    type={showAdminPins ? 'text' : 'password'}
                    inputMode="numeric"
                    maxLength={12}
                    autoComplete="current-password"
                    required
                    placeholder="••••••"
                    value={currentAdminPin}
                    onChange={(e) => {
                      setCurrentAdminPin(e.target.value.replace(/\D/g, '').slice(0, 12));
                      setAdminPinFeedback(null);
                    }}
                    className="w-full rounded-lg border border-slate-200 bg-white py-1.5 pl-8 pr-3 font-mono text-xs tracking-[0.2em] text-slate-900 focus:border-[#76B900] focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="settings-admin-new-pin"
                  className="block text-xs font-semibold text-slate-700"
                >
                  Nuevo PIN (6–12 dígitos) *
                </label>
                <div className="relative mt-1">
                  <KeyRound className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                  <input
                    id="settings-admin-new-pin"
                    type={showAdminPins ? 'text' : 'password'}
                    inputMode="numeric"
                    pattern="[0-9]{6,12}"
                    minLength={6}
                    maxLength={12}
                    autoComplete="new-password"
                    required
                    placeholder="6 a 12 dígitos"
                    value={newAdminPin}
                    onChange={(e) => {
                      setNewAdminPin(e.target.value.replace(/\D/g, '').slice(0, 12));
                      setAdminPinFeedback(null);
                    }}
                    className="w-full rounded-lg border border-slate-200 bg-white py-1.5 pl-8 pr-3 font-mono text-xs tracking-[0.2em] text-slate-900 focus:border-[#76B900] focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="settings-admin-confirm-pin"
                  className="block text-xs font-semibold text-slate-700"
                >
                  Confirmar nuevo PIN *
                </label>
                <div className="relative mt-1">
                  <KeyRound className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                  <input
                    id="settings-admin-confirm-pin"
                    type={showAdminPins ? 'text' : 'password'}
                    inputMode="numeric"
                    pattern="[0-9]{6,12}"
                    minLength={6}
                    maxLength={12}
                    autoComplete="new-password"
                    required
                    placeholder="Repite el nuevo PIN"
                    value={confirmAdminPin}
                    onChange={(e) => {
                      setConfirmAdminPin(e.target.value.replace(/\D/g, '').slice(0, 12));
                      setAdminPinFeedback(null);
                    }}
                    className="w-full rounded-lg border border-slate-200 bg-white py-1.5 pl-8 pr-3 font-mono text-xs tracking-[0.2em] text-slate-900 focus:border-[#76B900] focus:outline-none"
                  />
                </div>
              </div>
            </div>

            {adminPinFeedback?.type === 'err' && (
              <p className="rounded-md border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-medium text-red-700">
                {adminPinFeedback.text}
              </p>
            )}

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  resetAdminPinFields();
                  setShowChangeAdminPinForm(false);
                  setAdminPinFeedback(null);
                }}
                className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={savingAdminPin}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#84CC16] px-3.5 py-1.5 text-xs font-bold text-slate-950 hover:bg-[#76B900] disabled:bg-slate-200 disabled:text-slate-400 transition-colors cursor-pointer"
              >
                <Save className="h-3.5 w-3.5" />
                {savingAdminPin ? 'Guardando...' : 'Guardar nuevo PIN'}
              </button>
            </div>
          </form>
        )}

        {adminPinFeedback?.type === 'ok' && (
          <div className="flex items-center gap-1.5 rounded-lg border border-[#84CC16]/40 bg-[#F7FEE7] px-3 py-2 text-xs font-medium text-[#3F6212]">
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#76B900]" />
            <span>{adminPinFeedback.text}</span>
          </div>
        )}

        {showAddCashierForm && (
          <form
            onSubmit={handleAddCashierSubmit}
            className="grid grid-cols-1 gap-3 rounded-lg border border-slate-200 bg-slate-50/70 p-3.5 sm:grid-cols-3"
          >
            <div>
              <label
                htmlFor="settings-new-cashier-name"
                className="block text-xs font-semibold text-slate-700"
              >
                Nombre del Cajero *
              </label>
              <input
                id="settings-new-cashier-name"
                type="text"
                required
                value={newCashierName}
                onChange={(e) => {
                  setNewCashierName(e.target.value);
                  setCashierFormError('');
                }}
                placeholder="Ej. Luis Ramírez"
                className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-[#76B900] focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="settings-new-cashier-pin"
                className="block text-xs font-semibold text-slate-700"
              >
                PIN de 4 dígitos *
              </label>
              <div className="relative mt-1">
                <KeyRound className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  id="settings-new-cashier-pin"
                  type="password"
                  inputMode="numeric"
                  pattern="[0-9]{4}"
                  maxLength={4}
                  autoComplete="new-password"
                  required
                  placeholder="••••"
                  value={newCashierPin}
                  onChange={(e) => {
                    setNewCashierPin(e.target.value.replace(/\D/g, '').slice(0, 4));
                    setCashierFormError('');
                  }}
                  className="w-full rounded-lg border border-slate-200 bg-white py-1.5 pl-8 pr-3 font-mono text-xs tracking-[0.35em] text-slate-900 focus:border-[#76B900] focus:outline-none"
                />
              </div>
            </div>

            <div>
              <label
                htmlFor="settings-new-cashier-branch"
                className="block text-xs font-semibold text-slate-700"
              >
                Sucursal asignada
              </label>
              <select
                id="settings-new-cashier-branch"
                value={newCashierBranchId}
                onChange={(e) => setNewCashierBranchId(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-800 focus:border-[#76B900] focus:outline-none"
              >
                {branches.map((branch) => (
                  <option key={branch.id} value={branch.id}>
                    {branch.name} ({branch.code})
                  </option>
                ))}
              </select>
            </div>

            <div className="sm:col-span-3 space-y-2 border-t border-slate-200 pt-3">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-bold text-slate-800">
                  Permisos del Cajero (por defecto restrictivos)
                </p>
                <span className="font-mono text-[11px] font-semibold text-slate-500 tabular-nums">
                  {countActivePermissions(newCashierPermissions)}/{CASHIER_PERMISSION_ITEMS.length} activos
                </span>
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {CASHIER_PERMISSION_ITEMS.map((perm) => {
                  const checked = newCashierPermissions[perm.key];
                  return (
                    <label
                      key={perm.key}
                      className={`flex items-start gap-2.5 rounded-lg border p-2.5 text-xs transition-colors cursor-pointer ${
                        checked
                          ? 'border-[#76B900] bg-[#F7FEE7]/70'
                          : 'border-slate-200 bg-white hover:border-slate-300'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={(e) =>
                          setNewCashierPermissions((prev) =>
                            toggleCashierPermission(prev, perm.key, e.target.checked)
                          )
                        }
                        className="mt-0.5 h-3.5 w-3.5 rounded accent-[#76B900] cursor-pointer"
                      />
                      <span className="min-w-0">
                        <span className="block font-semibold text-slate-900">{perm.label}</span>
                        <span className="block text-[11px] leading-snug text-slate-500">
                          {perm.description}
                        </span>
                      </span>
                    </label>
                  );
                })}
              </div>
            </div>

            {cashierFormError && (
              <p className="sm:col-span-3 rounded-md border border-red-200 bg-red-50 px-3 py-1.5 text-xs font-medium text-red-700">
                {cashierFormError}
              </p>
            )}

            <div className="sm:col-span-3 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setShowAddCashierForm(false);
                  setCashierFormError('');
                  setNewCashierPermissions({ ...DEFAULT_CASHIER_PERMISSIONS });
                }}
                className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={creatingCashier}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#84CC16] px-3.5 py-1.5 text-xs font-bold text-slate-950 hover:bg-[#76B900] disabled:bg-slate-200 disabled:text-slate-400 transition-colors cursor-pointer"
              >
                <UserPlus className="h-3.5 w-3.5" />
                {creatingCashier ? 'Guardando...' : 'Guardar Cajero'}
              </button>
            </div>
          </form>
        )}

        {cashierFormSuccess && (
          <div className="flex items-center gap-1.5 rounded-lg border border-[#84CC16]/40 bg-[#F7FEE7] px-3 py-2 text-xs font-medium text-[#3F6212]">
            <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#76B900]" />
            <span>{cashierFormSuccess}</span>
          </div>
        )}

        {cashiers.length === 0 ? (
          <p className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-500">
            No hay usuarios internos creados en esta cuenta.
          </p>
        ) : (
          <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200 bg-white">
            {cashiers.map((user) => {
              const branch = branches.find((b) => b.id === user.branchId);
              const isCurrent = activeCashier?.id === user.id;
              const isEditingThis = editingCashierId === user.id;
              const canDelete = user.role === 'cashier' && !isCurrent;
              const activePermCount =
                user.role === 'admin'
                  ? CASHIER_PERMISSION_ITEMS.length
                  : countActivePermissions(user.permissions);

              return (
                <li key={user.id} className="px-3.5 py-2.5 text-xs">
                  <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <div
                        className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-md ${
                          user.role === 'admin'
                            ? 'bg-[#F7FEE7] text-[#558B00] border border-[#84CC16]/40'
                            : 'bg-slate-100 text-slate-600'
                        }`}
                      >
                        <ShieldCheck className="h-3.5 w-3.5" />
                      </div>
                      <div className="min-w-0">
                        <p className="truncate font-bold text-slate-900">
                          {user.name}
                          {isCurrent && (
                            <span className="ml-1.5 font-semibold text-[#558B00]">(Activo)</span>
                          )}
                        </p>
                        <p className="text-[11px] text-slate-500">
                          {user.role === 'admin' ? 'Administrador · Acceso total' : 'Cajero'}
                          {branch ? ` · ${branch.name}` : ''}
                          {user.role === 'cashier' && (
                            <span className="font-mono tabular-nums">
                              {' '}
                              · {activePermCount}/{CASHIER_PERMISSION_ITEMS.length} permisos
                            </span>
                          )}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <span className="text-[11px] font-medium text-slate-400">PIN protegido</span>
                      {user.role === 'cashier' && (
                        <button
                          type="button"
                          onClick={() =>
                            isEditingThis
                              ? setEditingCashierId(null)
                              : openEditCashierPermissions(user)
                          }
                          className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-semibold transition-colors cursor-pointer ${
                            isEditingThis
                              ? 'border-[#76B900] bg-[#F7FEE7] text-[#3F6212]'
                              : 'border-slate-200 bg-white text-slate-700 hover:border-[#76B900] hover:text-slate-900'
                          }`}
                        >
                          <SlidersHorizontal className="h-3 w-3" />
                          {isEditingThis ? 'Cerrar' : 'Permisos'}
                        </button>
                      )}
                      {canDelete && (
                        <button
                          type="button"
                          onClick={() => void onDeleteCashier(user.id)}
                          aria-label={`Eliminar cajero ${user.name}`}
                          className="rounded-md p-1 text-slate-400 hover:bg-red-50 hover:text-red-600 transition-colors cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  {isEditingThis && user.role === 'cashier' && (
                    <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50/80 p-3 space-y-3">
                      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-slate-900">
                            Configurar permisos de {user.name}
                          </p>
                          <p className="text-[11px] text-slate-500">
                            Este cajero operará exclusivamente en su sucursal asignada sin poder cambiarse de tienda.
                          </p>
                        </div>
                        <div className="shrink-0 sm:w-56">
                          <label className="block text-[11px] font-semibold text-slate-700">
                            Sucursal única asignada
                          </label>
                          <select
                            value={editCashierBranchId}
                            onChange={(e) => setEditCashierBranchId(e.target.value)}
                            className="mt-0.5 w-full rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-900 focus:border-[#76B900] focus:outline-none"
                          >
                            {branches.map((b) => (
                              <option key={b.id} value={b.id}>
                                {b.name} ({b.code})
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        {CASHIER_PERMISSION_ITEMS.map((perm) => {
                          const checked = editCashierPermissions[perm.key];
                          return (
                            <label
                              key={perm.key}
                              className={`flex items-start gap-2.5 rounded-lg border p-2 text-xs transition-colors cursor-pointer ${
                                checked
                                  ? 'border-[#76B900] bg-[#F7FEE7]/70'
                                  : 'border-slate-200 bg-white hover:border-slate-300'
                              }`}
                            >
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={(e) =>
                                  setEditCashierPermissions((prev) =>
                                    toggleCashierPermission(prev, perm.key, e.target.checked)
                                  )
                                }
                                className="mt-0.5 h-3.5 w-3.5 rounded accent-[#76B900] cursor-pointer"
                              />
                              <span className="min-w-0">
                                <span className="block font-semibold text-slate-900">
                                  {perm.label}
                                </span>
                                <span className="block text-[11px] leading-snug text-slate-500">
                                  {perm.description}
                                </span>
                              </span>
                            </label>
                          );
                        })}
                      </div>

                      <div className="flex items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setEditingCashierId(null)}
                          className="rounded-md border border-slate-200 bg-white px-3 py-1 text-xs font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer"
                        >
                          Cancelar
                        </button>
                        <button
                          type="button"
                          disabled={savingCashierEdit}
                          onClick={() => void handleSaveCashierPermissions(user)}
                          className="inline-flex items-center gap-1 rounded-md bg-[#84CC16] px-3 py-1 text-xs font-bold text-slate-950 hover:bg-[#76B900] disabled:opacity-50 cursor-pointer"
                        >
                          <Check className="h-3.5 w-3.5" />
                          {savingCashierEdit ? 'Guardando...' : 'Guardar permisos'}
                        </button>
                      </div>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </SettingsAccordionSection>

      <SettingsAccordionSection
        id="sucursales"
        title="Sucursales"
        subtitle="Sucursal activa, tiendas y códigos"
        icon={<Building2 className="h-4 w-4 text-[#76B900]" />}
        openSection={openSettingsSection}
        onToggle={toggleSettingsSection}
        danger={false}
      >
      <section className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
          <div className="w-full sm:max-w-xs min-w-0">
            <label
              htmlFor="settings-active-branch-select"
              className="block text-xs font-bold text-slate-900"
            >
              Sucursal activa
            </label>
            <div className="relative mt-1.5 flex items-center">
              {isBranchLocked ? (
                <Lock className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-slate-400" />
              ) : (
                <Building2 className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-slate-400" />
              )}
              <select
                id="settings-active-branch-select"
                aria-label="Seleccionar sucursal"
                value={activeBranchId}
                disabled={isBranchLocked}
                title={
                  isBranchLocked
                    ? 'Sucursal fija asignada a este cajero'
                    : 'Seleccionar sucursal activa'
                }
                onChange={(e) => onSelectBranch(e.target.value)}
                className={`w-full truncate rounded-lg border border-slate-200 py-1.5 pl-8 pr-3 text-xs font-medium focus:border-[#76B900] focus:bg-white focus:outline-none ${
                  isBranchLocked
                    ? 'bg-slate-100 text-slate-600 cursor-not-allowed'
                    : 'bg-slate-50 text-slate-900 cursor-pointer'
                }`}
              >
                {visibleBranches.map((branch) => (
                  <option key={branch.id} value={branch.id}>
                    {branch.name} ({branch.code})
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>
      </section>

      <section className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
          <div className="flex items-center gap-2">
            <Building2 className="h-4 w-4 text-[#76B900]" />
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                Sucursales y tiendas ({branches.length})
              </h2>
              <p className="text-xs text-slate-500">
                Crea, edita nombre/código, desactiva o elimina sucursales sin perder stock ni historial asociado
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              setShowAddBranchForm((prev) => !prev);
              setBranchFeedback(null);
            }}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#84CC16] px-3 py-1.5 text-xs font-bold text-slate-950 hover:bg-[#76B900] transition-colors cursor-pointer whitespace-nowrap"
          >
            <Plus className="h-3.5 w-3.5" />
            {showAddBranchForm ? 'Cerrar formulario' : 'Nueva sucursal'}
          </button>
        </div>

        {showAddBranchForm && (
          <form
            onSubmit={handleCreateBranchSubmit}
            className="grid grid-cols-1 gap-3 rounded-lg border border-slate-200 bg-slate-50/70 p-3.5 sm:grid-cols-2"
          >
            <div>
              <label className="block text-xs font-semibold text-slate-700">
                Nombre de la sucursal *
              </label>
              <input
                type="text"
                required
                placeholder="Ej. Sucursal Oeste"
                value={newBranchName}
                onChange={(e) => setNewBranchName(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-[#76B900] focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700">Código *</label>
              <input
                type="text"
                required
                placeholder={`Ej. SUC-${String(branches.length + 1).padStart(2, '0')}`}
                value={newBranchCode}
                onChange={(e) => setNewBranchCode(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-mono text-xs uppercase text-slate-900 focus:border-[#76B900] focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700">Dirección</label>
              <input
                type="text"
                placeholder="Av. Principal, Local 2"
                value={newBranchAddress}
                onChange={(e) => setNewBranchAddress(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-[#76B900] focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700">Teléfono</label>
              <input
                type="text"
                placeholder="+58 412-0000000"
                value={newBranchPhone}
                onChange={(e) => setNewBranchPhone(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 font-mono text-xs text-slate-900 focus:border-[#76B900] focus:outline-none"
              />
            </div>

            <div className="sm:col-span-2 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowAddBranchForm(false)}
                className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={creatingBranch}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#84CC16] px-3.5 py-1.5 text-xs font-bold text-slate-950 hover:bg-[#76B900] disabled:bg-slate-200 disabled:text-slate-400 transition-colors cursor-pointer"
              >
                <Save className="h-3.5 w-3.5" />
                {creatingBranch ? 'Guardando...' : 'Guardar sucursal'}
              </button>
            </div>
          </form>
        )}

        {branchFeedback && (
          <div
            className={`flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium ${
              branchFeedback.type === 'ok'
                ? 'border-[#84CC16]/40 bg-[#F7FEE7] text-[#3F6212]'
                : 'border-red-200 bg-red-50 text-red-700'
            }`}
          >
            {branchFeedback.type === 'ok' && (
              <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#76B900]" />
            )}
            <span>{branchFeedback.text}</span>
          </div>
        )}

        <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200 bg-white">
          {branches.map((branch) => {
            const isEditing = editingBranchId === branch.id;
            const isConfirmingDelete = confirmDeleteBranchId === branch.id;
            const isSelected = activeBranchId === branch.id;

            if (isEditing) {
              return (
                <li key={branch.id} className="bg-[#F7FEE7]/60 p-3.5">
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700">
                        Nombre *
                      </label>
                      <input
                        type="text"
                        value={editBranchName}
                        onChange={(e) => setEditBranchName(e.target.value)}
                        className="mt-0.5 w-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-[#76B900] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700">
                        Código *
                      </label>
                      <input
                        type="text"
                        value={editBranchCode}
                        onChange={(e) => setEditBranchCode(e.target.value)}
                        className="mt-0.5 w-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs uppercase text-slate-900 focus:border-[#76B900] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700">
                        Dirección
                      </label>
                      <input
                        type="text"
                        value={editBranchAddress}
                        onChange={(e) => setEditBranchAddress(e.target.value)}
                        className="mt-0.5 w-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-[#76B900] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-700">
                        Teléfono
                      </label>
                      <input
                        type="text"
                        value={editBranchPhone}
                        onChange={(e) => setEditBranchPhone(e.target.value)}
                        className="mt-0.5 w-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:border-[#76B900] focus:outline-none"
                      />
                    </div>
                  </div>
                  <div className="mt-2.5 flex items-center justify-end gap-1.5">
                    <button
                      type="button"
                      onClick={() => setEditingBranchId(null)}
                      className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer"
                    >
                      <X className="h-3 w-3" />
                      Cancelar
                    </button>
                    <button
                      type="button"
                      disabled={savingBranchEdit}
                      onClick={() => void handleSaveBranchEdit(branch)}
                      className="inline-flex items-center gap-1 rounded-md bg-[#84CC16] px-3 py-1 text-xs font-bold text-slate-950 hover:bg-[#76B900] disabled:opacity-50 cursor-pointer"
                    >
                      <Check className="h-3 w-3" />
                      {savingBranchEdit ? 'Guardando...' : 'Guardar'}
                    </button>
                  </div>
                </li>
              );
            }

            return (
              <li
                key={branch.id}
                className="flex flex-col gap-2 px-3.5 py-2.5 text-xs sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0">
                  <p className="font-bold text-slate-900">
                    {branch.name}{' '}
                    <span className="font-mono font-semibold text-slate-600">({branch.code})</span>
                    {isSelected && (
                      <span className="ml-1.5 font-semibold text-[#558B00]">· En caja</span>
                    )}
                    {!branch.isActive && (
                      <span className="ml-1.5 font-semibold text-amber-700">· Inactiva</span>
                    )}
                  </p>
                  <p className="mt-0.5 text-[11px] text-slate-500">
                    {branch.address || 'Sin dirección'}
                    {branch.phone ? ` · ${branch.phone}` : ''}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                  {isConfirmingDelete ? (
                    <>
                      <button
                        type="button"
                        onClick={() => void handleConfirmDeleteBranch(branch)}
                        className="rounded bg-red-600 px-2.5 py-1 text-[11px] font-bold text-white hover:bg-red-700 cursor-pointer"
                      >
                        Confirmar eliminar
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteBranchId(null)}
                        className="rounded border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer"
                      >
                        Cancelar
                      </button>
                    </>
                  ) : (
                    <>
                      {!isSelected && branch.isActive && !isBranchLocked && (
                        <button
                          type="button"
                          onClick={() => onSelectBranch(branch.id)}
                          className="inline-flex items-center gap-1 rounded-md border border-[#84CC16]/50 bg-[#F7FEE7] px-2 py-1 text-[11px] font-semibold text-[#3F6212] hover:bg-[#ECFCCB] cursor-pointer"
                        >
                          Usar en caja
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => startEditBranch(branch)}
                        className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700 hover:border-[#76B900] hover:text-slate-900 cursor-pointer"
                      >
                        <Pencil className="h-3 w-3" />
                        Editar
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleToggleBranch(branch)}
                        className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                      >
                        <Power className="h-3 w-3" />
                        {branch.isActive ? 'Desactivar' : 'Activar'}
                      </button>
                      {branches.length > 1 && (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteBranchId(branch.id)}
                          aria-label={`Eliminar sucursal ${branch.name}`}
                          className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600 cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </section>
      </SettingsAccordionSection>

      <SettingsAccordionSection
        id="nube"
        title="Nube y sincronización"
        subtitle="Cuenta, cola offline y base de datos local"
        icon={<Cloud className="h-4 w-4 text-[#76B900]" />}
        openSection={openSettingsSection}
        onToggle={toggleSettingsSection}
        danger={false}
      >
      <section className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3.5">
          <div className="flex items-center gap-2">
            {cloudUser ? (
              <Cloud className="h-4 w-4 text-[#76B900]" />
            ) : (
              <CloudOff className="h-4 w-4 text-slate-400" />
            )}
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                Cuenta en la nube y sincronización (Supabase)
              </h2>
              <p className="text-xs text-slate-500">
                IndexedDB opera al instante en caja; la nube sincroniza tus dispositivos automáticamente.
              </p>
            </div>
          </div>

          <span
            className={`text-xs font-semibold ${
              cloudSyncState === 'synced'
                ? 'text-[#558B00]'
                : cloudSyncState === 'offline' || cloudSyncState === 'pending'
                ? 'text-amber-700'
                : cloudSyncState === 'error'
                ? 'text-red-600'
                : 'text-slate-500'
            }`}
          >
            {syncStatusLabel}
          </span>
        </div>

        {cloudUser ? (
          <div className="space-y-3.5">
            <div className="flex flex-col gap-3 rounded-lg border border-slate-200 bg-slate-50/70 p-3.5 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <p className="text-[11px] font-medium text-slate-500">Correo conectado</p>
                <p className="truncate text-sm font-bold text-slate-900">{cloudUser.email}</p>
                <p className="mt-0.5 text-[11px] text-slate-500 font-mono tabular-nums">
                  {lastSyncedAt
                    ? `Última sincronización: ${new Date(lastSyncedAt).toLocaleString('es-VE', {
                        dateStyle: 'short',
                        timeStyle: 'short',
                      })}`
                    : 'Aún sin sincronización completada'}
                  {' · '}
                  Pendientes: {pendingSyncSummary.total}
                </p>
                {subscription.record && subscription.accessStatus === 'active' && (
                  <p className="mt-1 text-[11px] font-medium text-slate-600 font-mono tabular-nums">
                    <span className="font-sans font-semibold text-[#558B00]">
                      {subscription.planLabel}
                    </span>
                    {' · '}
                    Vigente hasta{' '}
                    {new Date(subscription.record.expiresAt).toLocaleDateString('es-VE', {
                      day: '2-digit',
                      month: 'short',
                      year: 'numeric',
                    })}
                    {subscription.daysRemaining !== null && (
                      <>
                        {' · '}
                        {subscription.daysRemaining === 1
                          ? '1 día restante'
                          : `${subscription.daysRemaining} días restantes`}
                      </>
                    )}
                    {' · '}
                    <a
                      href={buildSubscriptionRenewalWhatsAppUrl(cloudUser.email)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="font-sans font-bold text-[#558B00] underline underline-offset-2 hover:text-[#3F6212]"
                    >
                      Renovar
                    </a>
                  </p>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={!isOnline || isSyncing}
                  onClick={() => void handleTriggerManualSync()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#84CC16] px-3 py-1.5 text-xs font-bold text-slate-950 hover:bg-[#76B900] disabled:bg-slate-200 disabled:text-slate-400 transition-colors cursor-pointer disabled:cursor-not-allowed whitespace-nowrap"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
                  {isSyncing ? 'Sincronizando...' : 'Sincronizar ahora'}
                </button>

                <button
                  type="button"
                  disabled={signingOut}
                  onClick={() => void handleSignOut()}
                  title="Cierra la sesión y vuelve al inicio con correo y contraseña sin borrar los datos del comercio"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:border-red-200 hover:bg-red-50 hover:text-red-700 transition-colors cursor-pointer whitespace-nowrap"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  {signingOut ? 'Cerrando sesión...' : 'Cerrar sesión'}
                </button>
              </div>
            </div>

            {syncFeedback && !lastSyncError && (
              <div className="flex items-center gap-1.5 rounded-lg border border-[#84CC16]/40 bg-[#F7FEE7] px-3 py-2 text-xs font-medium text-[#3F6212]">
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#76B900]" />
                <span>{syncFeedback}</span>
              </div>
            )}

            {!isOnline && (
              <div className="flex items-center gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                <WifiOff className="h-3.5 w-3.5 shrink-0 text-amber-600" />
                <span>
                  Sin conexión a internet. Todas las ventas y movimientos se guardan localmente y se subirán automáticamente al reconectar.
                </span>
              </div>
            )}

            {lastSyncError && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
                Detalle de sincronización: {lastSyncError}
              </div>
            )}
          </div>
        ) : null}
      </section>

      <section className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
          <div className="flex items-center gap-2">
            <Database className="h-4 w-4 text-slate-700" />
            <div>
              <h2 className="text-sm font-bold text-slate-900">
                Base de datos local (IndexedDB) y cola de sincronización
              </h2>
              <p className="text-xs text-slate-500">
                Todos los registros se respaldan en <span className="font-mono">sync_records</span> filtrados por tu usuario autenticado
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onOpenSyncQueue}
            className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer whitespace-nowrap"
          >
            Ver cola offline ({pendingSyncSummary.total})
          </button>
        </div>

        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 lg:grid-cols-7 font-mono tabular-nums">
          {[
            { label: 'Productos', value: counts.products },
            { label: 'Clientes', value: counts.customers },
            { label: 'Ventas', value: counts.sales },
            { label: 'Turnos', value: counts.shifts },
            { label: 'Movimientos', value: counts.transfers },
            { label: 'Proveedores', value: counts.quotes },
            { label: 'Gastos', value: counts.expenses },
          ].map((stat) => (
            <div key={stat.label} className="rounded-lg border border-slate-200 bg-slate-50/70 p-2.5">
              <p className="font-sans text-[11px] font-medium text-slate-500">{stat.label}</p>
              <p className="mt-0.5 text-base font-bold text-slate-900">{stat.value}</p>
            </div>
          ))}
        </div>
      </section>
      </SettingsAccordionSection>

      <SettingsAccordionSection
        id="peligro"
        title="Zona peligrosa"
        subtitle="Borrar todos los datos y dejar en blanco"
        icon={<AlertTriangle className="h-4 w-4 text-red-600" />}
        openSection={openSettingsSection}
        onToggle={toggleSettingsSection}
        danger={true}
      >
        <div className="rounded-lg border border-red-200 bg-red-50/50 p-3.5 space-y-3">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-start gap-2">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
              <div>
                <h3 className="text-xs font-bold text-slate-900">
                  Borrar todos los datos y dejar en blanco
                </h3>
                <p className="mt-0.5 text-[11px] text-slate-600">
                  Elimina permanentemente todos los productos/stock, clientes, ventas, cuentas por cobrar, turnos/cierres, movimientos, cotizaciones de proveedores, gastos y cola pendiente (en este dispositivo y en Supabase), dejando una sola sucursal principal limpia sin datos demo.{' '}
                  <strong className="text-slate-800">
                    Conserva únicamente tu cuenta, suscripción activa y usuarios internos.
                  </strong>
                </p>
              </div>
            </div>

            {!resetPanelOpen && (
              <button
                type="button"
                onClick={() => {
                  setResetPanelOpen(true);
                  setResetConfirmText('');
                  setResetFeedback(null);
                }}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-red-300 bg-white px-3 py-1.5 text-xs font-bold text-red-700 hover:bg-red-50 transition-colors cursor-pointer whitespace-nowrap"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Borrar todo y dejar en blanco
              </button>
            )}
          </div>

          {resetPanelOpen && (
            <div className="rounded-lg border border-red-200 bg-white p-3 space-y-2.5">
              <p className="text-xs font-semibold text-red-700">
                Confirmación doble requerida: se eliminarán permanentemente {counts.products}{' '}
                productos, {counts.customers} clientes, {counts.sales} ventas, {counts.shifts}{' '}
                turnos, {counts.transfers} movimientos, {counts.quotes} cotizaciones de proveedores y{' '}
                {counts.expenses} gastos. Todos los contadores quedarán en 0.
              </p>
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                <input
                  type="text"
                  value={resetConfirmText}
                  onChange={(e) => setResetConfirmText(e.target.value)}
                  placeholder="Escribe BORRAR para confirmar"
                  className="flex-1 rounded-md border border-slate-300 bg-slate-50 px-3 py-1.5 font-mono text-xs font-bold uppercase text-slate-900 focus:border-red-500 focus:bg-white focus:outline-none"
                />
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      setResetPanelOpen(false);
                      setResetConfirmText('');
                    }}
                    className="rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                  >
                    Cancelar
                  </button>
                  <button
                    type="button"
                    disabled={
                      resettingData || resetConfirmText.trim().toUpperCase() !== 'BORRAR'
                    }
                    onClick={() => void handleExecuteOperationalReset()}
                    className="inline-flex items-center gap-1.5 rounded-md bg-red-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-red-700 disabled:bg-slate-200 disabled:text-slate-400 transition-colors cursor-pointer disabled:cursor-not-allowed whitespace-nowrap"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    {resettingData ? 'Borrando todo...' : 'Confirmar borrado total'}
                  </button>
                </div>
              </div>
            </div>
          )}

          {resetFeedback && (
            <p
              className={`flex items-center gap-1.5 rounded-md border px-3 py-2 text-xs font-medium ${
                resetFeedback.type === 'ok'
                  ? 'border-[#84CC16]/40 bg-[#F7FEE7] text-[#3F6212]'
                  : 'border-red-200 bg-red-50 text-red-700'
              }`}
            >
              {resetFeedback.type === 'ok' && (
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#76B900]" />
              )}
              <span>{resetFeedback.text}</span>
            </p>
          )}
        </div>
      </SettingsAccordionSection>
    </div>
  );
};

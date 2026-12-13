import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  DollarSign,
  Download,
  FileText,
  History,
  MessageCircle,
  Pencil,
  Plus,
  Receipt,
  RotateCcw,
  Save,
  Search,
  Trash2,
  User,
  Users,
  X,
} from 'lucide-react';
import type {
  Branch,
  Cashier,
  Customer,
  CustomerPaymentKind,
  CustomerPaymentRecord,
  PaymentMethod,
  Sale,
} from '../types/pos';
import {
  CUSTOMER_PAYMENT_KIND_LABELS,
  allocatePaymentFifo,
  buildCustomerPaymentId,
  buildCustomerPaymentsCsv,
  collectLegacyPayments,
  computeReversal,
  isReversed,
} from '../services/customerPayments';
import { db, updateCustomer } from '../db/posDb';
import { buildSyncQueueItem, processSyncQueue } from '../services/syncQueue';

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

const formatTitleCase = (name?: string): string => {
  if (!name) return '';
  return name
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .map((w) => (w ? w.charAt(0).toUpperCase() + w.slice(1) : ''))
    .join(' ');
};

const normalizeSearch = (value?: string): string =>
  (value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();

const normalizeWhatsAppPhone = (rawPhone?: string): string => {
  if (!rawPhone) return '';
  const cleaned = rawPhone.replace(/\D/g, '');
  if (cleaned.startsWith('58') && cleaned.length >= 11) return cleaned;
  if (cleaned.startsWith('0') && cleaned.length === 11) return `58${cleaned.substring(1)}`;
  if (cleaned.length === 10) return `58${cleaned}`;
  return cleaned;
};

const buildPaymentReceiptText = (
  customer: Customer,
  paidUsd: number,
  paidVes: number,
  paymentMethod: string,
  reference: string,
  remainingBalanceUsd: number,
  extra?: { createdAt?: string; kindLabel?: string; note?: string }
): string => {
  return `🧾 COMPROBANTE DE PAGO / ABONO
Cliente: ${customer.name}
Cédula/RIF: ${customer.documentId || 'S/C'}
${extra?.createdAt ? `Fecha: ${new Date(extra.createdAt).toLocaleString('es-VE')}\n` : ''}${extra?.kindLabel ? `Tipo: ${extra.kindLabel}\n` : ''}Monto Abonado: ${formatUsd(paidUsd)} (${formatVes(paidVes)})
Método: ${paymentMethod}
${reference ? `Referencia: ${reference}\n` : ''}${extra?.note ? `Nota: ${extra.note}\n` : ''}Saldo Pendiente Actual: ${formatUsd(remainingBalanceUsd)}
¡Gracias por su pago! - Pos 262`;
};

const buildPaymentWhatsAppUrl = (phone?: string, text?: string): string => {
  const norm = normalizeWhatsAppPhone(phone);
  const encoded = encodeURIComponent(text || '');
  if (norm) {
    return `https://wa.me/${norm}?text=${encoded}`;
  }
  return `https://wa.me/?text=${encoded}`;
};

interface CustomersModuleProps {
  customers: Customer[];
  sales: Sale[];
  customerPayments?: CustomerPaymentRecord[];
  activeCashier?: Cashier | null;
  activeBranch?: Branch | null;
  exchangeRate: number;
  cloudUserId?: string | null;
  onRefreshData?: () => Promise<void>;
  onAddCustomer?: (customer: Customer) => Promise<void>;
  onDeleteCustomer?: (customerId: string) => Promise<void>;
  debtOnly?: boolean;
}

export const CustomersModule: React.FC<CustomersModuleProps> = ({
  customers,
  sales,
  customerPayments = [],
  activeCashier,
  activeBranch,
  exchangeRate,
  cloudUserId,
  onRefreshData,
  onAddCustomer,
  onDeleteCustomer,
  debtOnly = false,
}) => {
  const [searchTerm, setSearchTerm] = useState<string>('');
  const [selectedCustomerId, setSelectedCustomerId] = useState<string>(customers[0]?.id || '');
  const [historyFilter, setHistoryFilter] = useState<'all' | 'debt' | 'paid'>('all');
  const [listFilter, setListFilter] = useState<'all' | 'debt' | 'paid'>(debtOnly ? 'debt' : 'all');
  const [expandedSaleId, setExpandedSaleId] = useState<string | null>(null);

  // Edit customer modal state
  const [isEditing, setIsEditing] = useState<boolean>(false);
  const [editName, setEditName] = useState<string>('');
  const [editDocumentId, setEditDocumentId] = useState<string>('');
  const [editPhone, setEditPhone] = useState<string>('');
  const [editNotes, setEditNotes] = useState<string>('');
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string>('');

  useEffect(() => {
    if (navigator.onLine) {
      void processSyncQueue({ userId: cloudUserId || undefined, pullFromCloud: true }).then(() => {
        if (onRefreshData) void onRefreshData();
      });
    }
  }, [cloudUserId]);

  // New customer modal state
  const [isCreating, setIsCreating] = useState<boolean>(false);
  const [newName, setNewName] = useState<string>('');
  const [newDocumentId, setNewDocumentId] = useState<string>('');
  const [newPhone, setNewPhone] = useState<string>('');
  const [newNotes, setNewNotes] = useState<string>('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Payment modal state ("Cobrar")
  const [isPaymentModalOpen, setIsPaymentModalOpen] = useState<boolean>(false);
  const [paymentCustomer, setPaymentCustomer] = useState<Customer | null>(null);
  const [paymentAmountVesInput, setPaymentAmountVesInput] = useState<string>('');
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('Pago Móvil');
  const [paymentReference, setPaymentReference] = useState<string>('');
  const [paymentKind, setPaymentKind] = useState<CustomerPaymentKind>('abono');
  const [paymentNote, setPaymentNote] = useState<string>('');
  const [reversalTarget, setReversalTarget] = useState<CustomerPaymentRecord | null>(null);
  const [reversalReason, setReversalReason] = useState<string>('');
  const [paymentSuccessReceipt, setPaymentSuccessReceipt] = useState<{
    customer: Customer;
    paidUsd: number;
    paidVes: number;
    method: string;
    reference: string;
    remainingUsd: number;
    createdAt: string;
    kindLabel: string;
    note: string;
  } | null>(null);

  const safeRate = Number.isFinite(exchangeRate) && exchangeRate > 0 ? exchangeRate : 1;

  // Deuda real por cliente, calculada desde las ventas pendientes.
  // No se usa `balanceUsd` de la ficha: es un dato duplicado que puede
  // quedar viejo en la nube aunque las ventas ya estén pagadas.
  const debtByCustomerId = useMemo(() => {
    const map = new Map<string, number>();
    for (const sale of sales) {
      const pending = Number(sale.pendingUsd);
      if (!sale.customerId || !Number.isFinite(pending) || pending <= 0) continue;
      map.set(sale.customerId, round2((map.get(sale.customerId) ?? 0) + pending));
    }
    return map;
  }, [sales]);

  const debtOf = (customerId: string): number => debtByCustomerId.get(customerId) ?? 0;

  const customersWithDebt = useMemo(
    () => customers.filter((c) => debtOf(c.id) > 0).length,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [customers, debtByCustomerId]
  );
  const totalPendingAllUsd = useMemo(
    () => round2(customers.reduce((sum, c) => sum + debtOf(c.id), 0)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [customers, debtByCustomerId]
  );

  // Filtered customers list: búsqueda sin acentos + estado, con deuda primero
  const filteredCustomers = useMemo(() => {
    const term = normalizeSearch(searchTerm);
    const termDigits = term.replace(/\D/g, '');
    return customers
      .filter((c) => {
        if (listFilter === 'debt' && debtOf(c.id) <= 0) return false;
        if (listFilter === 'paid' && debtOf(c.id) > 0) return false;
        if (!term) return true;
        return (
          normalizeSearch(c.name).includes(term) ||
          normalizeSearch(c.documentId).includes(term) ||
          (!!termDigits && (c.phone || '').replace(/\D/g, '').includes(termDigits))
        );
      })
      .sort((a, b) => debtOf(b.id) - debtOf(a.id) || a.name.localeCompare(b.name));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [customers, searchTerm, listFilter, debtByCustomerId]);

  const selectedCustomer = useMemo(() => {
    if (!customers.length) return null;
    return customers.find((c) => c.id === selectedCustomerId) || filteredCustomers[0] || customers[0];
  }, [customers, filteredCustomers, selectedCustomerId]);

  // Customer sales and metrics
  const customerSales = useMemo(() => {
    if (!selectedCustomer) return [];
    return sales
      .filter((s) => s.customerId === selectedCustomer.id)
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }, [sales, selectedCustomer]);

  const customerMetrics = useMemo(() => {
    let totalPurchasedUsd = 0;
    let totalPendingUsd = 0;
    const purchaseCount = customerSales.length;

    for (const sale of customerSales) {
      totalPurchasedUsd += Math.max(0, Number(sale.totalUsd) || 0);
      totalPendingUsd += Math.max(0, Number(sale.pendingUsd) || 0);
    }

    return {
      totalPurchasedUsd: round2(totalPurchasedUsd),
      totalPurchasedVes: round2(totalPurchasedUsd * safeRate),
      totalPendingUsd: round2(totalPendingUsd),
      totalPendingVes: round2(totalPendingUsd * safeRate),
      purchaseCount,
    };
  }, [customerSales, safeRate]);

  // Filtered purchase history
  const filteredSalesHistory = useMemo(() => {
    return customerSales.filter((sale) => {
      const pending = Math.max(0, Number(sale.pendingUsd) || 0);
      if (historyFilter === 'debt') return pending > 0;
      if (historyFilter === 'paid') return pending <= 0;
      return true;
    });
  }, [customerSales, historyFilter]);

  // Registro permanente de abonos del cliente seleccionado, más nuevo primero.
  const selectedPayments = useMemo(() => {
    if (!selectedCustomer) return [];
    return customerPayments
      .filter((r) => r.customerId === selectedCustomer.id)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }, [customerPayments, selectedCustomer]);

  // Pagos viejos dentro de las ventas, sin registro permanente ni fecha.
  const legacyPayments = useMemo(() => collectLegacyPayments(customerSales), [customerSales]);

  const handleExportPaymentsCsv = () => {
    if (!selectedCustomer) return;
    const csv = buildCustomerPaymentsCsv({
      records: selectedPayments,
      legacy: legacyPayments.map((entry) => ({ ...entry, customerName: selectedCustomer.name })),
    });
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `abonos-${selectedCustomer.name.replace(/[^a-zA-Z0-9]+/g, '-').toLowerCase()}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const handleOpenEdit = (c: Customer) => {
    setEditName(c.name);
    setEditDocumentId(c.documentId || '');
    setEditPhone(c.phone || '');
    setEditNotes(c.notes || '');
    setErrorMsg('');
    setIsEditing(true);
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCustomer) return;
    const trimmedName = editName.trim().slice(0, 120);
    if (!trimmedName) {
      setErrorMsg('El nombre del cliente es obligatorio.');
      return;
    }
    setIsSaving(true);
    setErrorMsg('');
    try {
      await updateCustomer(selectedCustomer.id, {
        name: trimmedName,
        documentId: editDocumentId.trim().slice(0, 40),
        phone: editPhone.trim().slice(0, 30),
        notes: editNotes.trim().slice(0, 500),
      });
      if (navigator.onLine) {
        await processSyncQueue({ userId: cloudUserId || undefined, pullFromCloud: true });
      }
      if (onRefreshData) await onRefreshData();
      setIsEditing(false);
    } catch (err: any) {
      setErrorMsg(err?.message || 'Error al actualizar el cliente.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleRequestDelete = (c: Customer) => {
    setErrorMsg('');
    if (debtOf(c.id) > 0) {
      setErrorMsg('No se puede eliminar este cliente porque tiene deuda pendiente. Debe saldar su cuenta primero.');
      return;
    }
    setConfirmDeleteId(c.id);
  };

  const handleConfirmDelete = async (c: Customer) => {
    setErrorMsg('');
    if (debtOf(c.id) > 0) {
      setConfirmDeleteId(null);
      setErrorMsg('No se puede eliminar este cliente porque tiene deuda pendiente. Debe saldar su cuenta primero.');
      return;
    }
    setConfirmDeleteId(null);
    if (onDeleteCustomer) {
      await onDeleteCustomer(c.id);
    }
  };

  const handleCreateCustomer = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = newName.trim().slice(0, 120);
    if (!trimmedName) {
      setErrorMsg('El nombre del cliente es obligatorio.');
      return;
    }
    const newCust: Customer = {
      id: `cust-${Date.now()}`,
      name: trimmedName,
      documentId: newDocumentId.trim().slice(0, 40) || 'V-00000000',
      phone: newPhone.trim().slice(0, 30),
      notes: newNotes.trim().slice(0, 500),
      creditLimitUsd: 500,
      balanceUsd: 0,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      syncStatus: 'pending',
    };
    if (onAddCustomer) {
      await onAddCustomer(newCust);
    }
    setNewName('');
    setNewDocumentId('');
    setNewPhone('');
    setNewNotes('');
    setIsCreating(false);
    setSelectedCustomerId(newCust.id);
  };

  const handleOpenPaymentModal = (c: Customer) => {
    setPaymentCustomer(c);
    const debtVes = round2(debtOf(c.id) * safeRate);
    setPaymentAmountVesInput(debtVes > 0 ? debtVes.toFixed(2) : '0.00');
    setPaymentMethod('Pago Móvil');
    setPaymentReference('');
    setPaymentKind('abono');
    setPaymentNote('');
    setPaymentSuccessReceipt(null);
    setErrorMsg('');
    setIsPaymentModalOpen(true);
  };

  const handleRegisterPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!paymentCustomer) return;
    const paidVes = parseFloat(paymentAmountVesInput.replace(',', '.')) || 0;
    if (paidVes <= 0) {
      setErrorMsg('El monto del pago debe ser mayor a cero.');
      return;
    }
    const paidUsd = round2(paidVes / safeRate);
    const currentDebtUsd = debtOf(paymentCustomer.id);
    if (currentDebtUsd <= 0) {
      setErrorMsg('Este cliente ya está al día: no tiene deuda pendiente en sus ventas.');
      return;
    }
    if (paidUsd > round2(currentDebtUsd + 0.01)) {
      setErrorMsg(`El abono supera la deuda pendiente de ${formatUsd(currentDebtUsd)}.`);
      return;
    }

    try {
      const now = new Date().toISOString();
      const customerSalesAll = sales.filter((sale) => sale.customerId === paymentCustomer.id);
      const allocation = allocatePaymentFifo({ customerSales: customerSalesAll, amountUsd: paidUsd });
      if (allocation.appliedUsd <= 0) {
        setErrorMsg('Este cliente ya está al día: no tiene deuda pendiente en sus ventas.');
        return;
      }
      const newBalance = allocation.balanceAfterUsd;
      const ledgerId = buildCustomerPaymentId(now);
      const note = paymentNote.trim().slice(0, 300) || undefined;

      // Registro permanente: nace en la misma transacción que el abono.
      // Nunca se edita ni se borra; un error se corrige con reversión.
      const ledgerRecord: CustomerPaymentRecord = {
        id: ledgerId,
        customerId: paymentCustomer.id,
        customerName: paymentCustomer.name,
        kind: paymentKind,
        amountUsd: allocation.appliedUsd,
        amountVes: round2(allocation.appliedUsd * safeRate),
        exchangeRate: safeRate,
        method: paymentMethod,
        reference: paymentReference.trim() || undefined,
        note,
        cashierId: activeCashier?.id,
        cashierName: activeCashier?.name,
        branchId: activeBranch?.id,
        branchName: activeBranch?.name,
        allocations: allocation.allocations,
        balanceAfterUsd: newBalance,
        createdAt: now,
        updatedAt: now,
        syncStatus: 'pending',
        syncedAt: undefined,
      };

      const queueItems = [
        ...allocation.updates.map((u) =>
          buildSyncQueueItem({
            entityType: 'sale',
            entityId: u.saleId,
            operation: 'update',
            summary: `Abono FIFO cliente ${paymentCustomer.name}`,
            timestamp: now,
          })
        ),
        buildSyncQueueItem({
          entityType: 'customer',
          entityId: paymentCustomer.id,
          operation: 'update',
          summary: `Saldo cliente ${paymentCustomer.name} tras abono`,
          timestamp: now,
        }),
        buildSyncQueueItem({
          entityType: 'customerPayment',
          entityId: ledgerId,
          operation: 'create',
          summary: `${CUSTOMER_PAYMENT_KIND_LABELS[paymentKind]} cliente ${paymentCustomer.name}`,
          timestamp: now,
        }),
      ];

      await db.transaction(
        'rw',
        [db.sales, db.customers, db.customerPayments, db.syncQueue],
        async () => {
          for (const u of allocation.updates) {
            const sale = customerSalesAll.find((item) => item.id === u.saleId);
            const applied = allocation.allocations.find((a) => a.saleId === u.saleId);
            if (!sale || !applied) continue;
            await db.sales.update(u.saleId, {
              paidUsd: u.nextPaidUsd,
              pendingUsd: u.nextPendingUsd,
              payments: [
                ...(sale.payments || []),
                {
                  method: paymentMethod,
                  amountUsd: applied.amountUsd,
                  amountVes: round2(applied.amountUsd * safeRate),
                  reference: paymentReference.trim() || undefined,
                  ledgerId,
                  createdAt: now,
                  kind: paymentKind,
                  note,
                },
              ],
              updatedAt: now,
              syncStatus: 'pending',
              syncedAt: undefined,
            });
          }
          await db.customers.update(paymentCustomer.id, {
            balanceUsd: newBalance,
            updatedAt: now,
            syncStatus: 'pending',
            syncedAt: undefined,
          });
          await db.customerPayments.put(ledgerRecord);
          for (const q of queueItems) {
            await db.syncQueue.put(q);
          }
        }
      );

      if (onRefreshData) await onRefreshData();
      if (navigator.onLine) {
        const syncRes = await processSyncQueue({ userId: cloudUserId || undefined, pullFromCloud: true });
        if (!syncRes.ok) {
          setErrorMsg(`Abono guardado localmente, pero falló la sincronización con Supabase: ${syncRes.errorMessage || 'Verifique su conexión'}. Se reintentará.`);
        } else if (onRefreshData) {
          await onRefreshData();
        }
      }

      setPaymentSuccessReceipt({
        customer: paymentCustomer,
        paidUsd: allocation.appliedUsd,
        paidVes: round2(allocation.appliedUsd * safeRate),
        method: paymentMethod,
        reference: paymentReference.trim(),
        remainingUsd: newBalance,
        createdAt: now,
        kindLabel: CUSTOMER_PAYMENT_KIND_LABELS[paymentKind],
        note: note || '',
      });
    } catch (err: any) {
      setErrorMsg(err?.message || 'Error al registrar el pago del cliente.');
    }
  };

  /**
   * Reversión de un abono: no borra ni edita el original. Crea un
   * registro nuevo de tipo 'reversion' con motivo, reabre lo aplicado
   * a cada venta y recalcula el saldo del cliente, todo en una
   * transacción. El original queda visible, marcado como revertido.
   */
  const handleConfirmReversal = async () => {
    if (!reversalTarget || !selectedCustomer) return;
    const reason = reversalReason.trim().slice(0, 300);
    if (!reason) {
      setErrorMsg('Escribe el motivo de la reversión. Quedará guardado en el registro.');
      return;
    }
    if (reversalTarget.kind === 'reversion' || isReversed(reversalTarget, customerPayments)) {
      setErrorMsg('Este registro ya fue revertido o es una reversión. No se puede revertir otra vez.');
      setReversalTarget(null);
      return;
    }
    const customerSalesAll = sales.filter((sale) => sale.customerId === selectedCustomer.id);
    const reversal = computeReversal({ record: reversalTarget, customerSales: customerSalesAll });
    if (!reversal.safe) {
      setErrorMsg(reversal.reason || 'No es seguro revertir este abono ahora.');
      return;
    }
    try {
      const now = new Date().toISOString();
      const reversalId = buildCustomerPaymentId(now);
      const reversalRecord: CustomerPaymentRecord = {
        id: reversalId,
        customerId: selectedCustomer.id,
        customerName: selectedCustomer.name,
        kind: 'reversion',
        amountUsd: reversalTarget.amountUsd,
        amountVes: reversalTarget.amountVes,
        exchangeRate: reversalTarget.exchangeRate,
        method: reversalTarget.method,
        reference: reversalTarget.reference,
        note: `Reversión de ${CUSTOMER_PAYMENT_KIND_LABELS[reversalTarget.kind]} del ${new Date(reversalTarget.createdAt).toLocaleString('es-VE')}`,
        cashierId: activeCashier?.id,
        cashierName: activeCashier?.name,
        branchId: activeBranch?.id,
        branchName: activeBranch?.name,
        allocations: reversalTarget.allocations,
        balanceAfterUsd: reversal.balanceAfterUsd,
        reversalOfId: reversalTarget.id,
        reversalReason: reason,
        createdAt: now,
        updatedAt: now,
        syncStatus: 'pending',
        syncedAt: undefined,
      };
      const queueItems = [
        ...reversal.updates.map((u) =>
          buildSyncQueueItem({
            entityType: 'sale',
            entityId: u.saleId,
            operation: 'update',
            summary: `Reversión de abono cliente ${selectedCustomer.name}`,
            timestamp: now,
          })
        ),
        buildSyncQueueItem({
          entityType: 'customer',
          entityId: selectedCustomer.id,
          operation: 'update',
          summary: `Saldo cliente ${selectedCustomer.name} tras reversión`,
          timestamp: now,
        }),
        buildSyncQueueItem({
          entityType: 'customerPayment',
          entityId: reversalId,
          operation: 'create',
          summary: `Reversión de abono cliente ${selectedCustomer.name}`,
          timestamp: now,
        }),
      ];
      await db.transaction(
        'rw',
        [db.sales, db.customers, db.customerPayments, db.syncQueue],
        async () => {
          for (const u of reversal.updates) {
            const sale = customerSalesAll.find((item) => item.id === u.saleId);
            const applied = reversalTarget.allocations.find((a) => a.saleId === u.saleId);
            if (!sale || !applied) continue;
            await db.sales.update(u.saleId, {
              paidUsd: u.nextPaidUsd,
              pendingUsd: u.nextPendingUsd,
              payments: [
                ...(sale.payments || []),
                {
                  method: reversalTarget.method,
                  amountUsd: round2(-applied.amountUsd),
                  amountVes: round2(-applied.amountUsd * reversalTarget.exchangeRate),
                  reference: reversalTarget.reference,
                  ledgerId: reversalId,
                  createdAt: now,
                  kind: 'reversion' as const,
                  note: reason,
                },
              ],
              updatedAt: now,
              syncStatus: 'pending',
              syncedAt: undefined,
            });
          }
          await db.customers.update(selectedCustomer.id, {
            balanceUsd: reversal.balanceAfterUsd,
            updatedAt: now,
            syncStatus: 'pending',
            syncedAt: undefined,
          });
          await db.customerPayments.put(reversalRecord);
          for (const q of queueItems) {
            await db.syncQueue.put(q);
          }
        }
      );
      setReversalTarget(null);
      setReversalReason('');
      setErrorMsg('');
      if (onRefreshData) await onRefreshData();
      if (navigator.onLine) {
        const syncRes = await processSyncQueue({ userId: cloudUserId || undefined, pullFromCloud: true });
        if (!syncRes.ok) {
          setErrorMsg(`Reversión guardada localmente, pero falló la sincronización: ${syncRes.errorMessage || 'Verifique su conexión'}. Se reintentará.`);
        } else if (onRefreshData) {
          await onRefreshData();
        }
      }
    } catch (err: any) {
      setErrorMsg(err?.message || 'Error al revertir el abono.');
    }
  };

  return (
    <div className="flex flex-col bg-slate-50 text-slate-900 min-h-full overflow-y-auto p-4 lg:p-6 space-y-6 pb-24 lg:pb-8">
      {errorMsg && (
        <div className="rounded-lg bg-amber-50 border border-amber-200 p-3.5 text-xs text-amber-800 flex items-center justify-between shadow-xs">
          <div className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4 text-amber-600 shrink-0" />
            <span>{errorMsg}</span>
          </div>
          <button
            type="button"
            onClick={() => setErrorMsg('')}
            className="text-amber-600 hover:text-amber-900 cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* TOP SECTION: Listado de Clientes & Search / Actions */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3 shadow-sm">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 border-b border-slate-100 pb-2.5">
          <div className="flex items-center gap-2">
            <Users className="h-4 w-4 text-[#76B900]" />
            <h3 className="text-xs sm:text-sm font-bold text-slate-900">Listado de Clientes ({customers.length})</h3>
          </div>
          <button
            type="button"
            onClick={() => setIsCreating(true)}
            className="flex items-center gap-1.5 rounded-lg bg-[#76B900] px-3 py-1.5 text-xs font-bold text-slate-950 transition-colors hover:bg-[#65a30d] cursor-pointer shadow-2xs self-start sm:self-auto"
          >
            <Plus className="h-4 w-4" />
            Nuevo Cliente
          </button>
        </div>

        {/* Resumen calculado desde las ventas pendientes, no desde la ficha */}
        <div className="grid grid-cols-3 gap-2 sm:gap-3">
          <div className="rounded-lg border border-amber-200 bg-amber-50 p-2.5 sm:p-3">
            <p className="text-[11px] font-semibold text-amber-700">Saldo total pendiente</p>
            <p className="tabular-nums text-base sm:text-lg font-black text-slate-900">{formatUsd(totalPendingAllUsd)}</p>
            <p className="tabular-nums text-[11px] text-slate-500">{formatVes(totalPendingAllUsd * safeRate)}</p>
          </div>
          <div className="rounded-lg border border-slate-200 bg-white p-2.5 sm:p-3">
            <p className="text-[11px] font-semibold text-slate-500">Con deuda</p>
            <p className="tabular-nums text-base sm:text-lg font-black text-amber-700">{customersWithDebt}</p>
            <p className="text-[11px] text-slate-500">de {customers.length} clientes</p>
          </div>
          <div className="rounded-lg border border-[#76B900]/40 bg-[#F7FEE7] p-2.5 sm:p-3">
            <p className="text-[11px] font-semibold text-[#3F6212]">Al día</p>
            <p className="tabular-nums text-base sm:text-lg font-black text-[#3F6212]">{customers.length - customersWithDebt}</p>
            <p className="text-[11px] text-slate-500">sin deuda pendiente</p>
          </div>
        </div>

        {/* Search Bar */}
        <div className="relative">
          <Search className="absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            placeholder="Buscar por nombre, cédula o teléfono..."
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            className="w-full rounded-lg border border-slate-200 bg-white py-1.5 pl-8 pr-3 text-xs text-slate-950 placeholder-slate-400 focus:border-[#76B900] focus:outline-none"
          />
        </div>

        <div className="flex items-center gap-1.5" role="group" aria-label="Filtrar clientes por estado">
          {([
            ['all', `Todos (${customers.length})`],
            ['debt', `Con deuda (${customersWithDebt})`],
            ['paid', `Al día (${customers.length - customersWithDebt})`],
          ] as const).map(([value, label]) => (
            <button
              key={value}
              type="button"
              onClick={() => setListFilter(value)}
              className={`rounded-full px-3 py-1 text-xs font-semibold transition-colors cursor-pointer border ${
                listFilter === value
                  ? value === 'debt'
                    ? 'bg-amber-500 border-amber-500 text-white'
                    : 'bg-[#76B900] border-[#76B900] text-slate-950'
                  : 'bg-white border-slate-200 text-slate-600 hover:border-[#76B900]'
              }`}
            >
              {label}
            </button>
          ))}
          {(searchTerm || listFilter !== 'all') && (
            <span className="text-[11px] text-slate-500">{filteredCustomers.length} resultado{filteredCustomers.length === 1 ? '' : 's'}</span>
          )}
        </div>

        {/* Customer Cards Grid */}
        {filteredCustomers.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">
            No se encontraron clientes con ese filtro o búsqueda.
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 sm:gap-3">
            {filteredCustomers.map((c) => {
              const isSelected = selectedCustomer?.id === c.id;
              const debtUsd = debtOf(c.id);
              const overLimit = debtUsd > 0 && c.creditLimitUsd > 0 && debtUsd > c.creditLimitUsd;
              const displayName = formatTitleCase(c.name);
              return (
                <div
                  key={c.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => {
                    setSelectedCustomerId(c.id);
                    setConfirmDeleteId(null);
                    setErrorMsg('');
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      setSelectedCustomerId(c.id);
                      setConfirmDeleteId(null);
                      setErrorMsg('');
                    }
                  }}
                  className={`w-full text-left rounded-xl p-2.5 sm:p-3 transition-all cursor-pointer border border-l-4 outline-none space-y-2 ${debtUsd > 0 ? (overLimit ? 'border-l-red-500' : 'border-l-amber-400') : 'border-l-[#76B900]'} ${
                    isSelected
                      ? 'border-[#76B900] bg-[#F7FEE7] shadow-2xs ring-1 ring-[#76B900]/30'
                      : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50/50'
                  }`}
                >
                  {/* Fila 1: Nombre (izq) y Cédula (der) */}
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-slate-900 truncate">{displayName}</span>
                    <span className="text-[11px] text-slate-400 font-mono shrink-0">{c.documentId || 'S/C'}</span>
                  </div>
                  {/* Fila 2: Teléfono (izq) y Deuda / Al día + Cobrar (der) */}
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="text-slate-500 truncate">{c.phone || 'Sin teléfono'}</span>
                    <div className="flex items-center gap-2 shrink-0">
                      {debtUsd > 0 ? (
                        <span className="text-right">
                          <span className={`block tabular-nums font-bold text-xs ${overLimit ? 'text-red-600' : 'text-amber-700'}`}>
                            {formatUsd(debtUsd)}
                          </span>
                          <span className="block tabular-nums text-[10px] text-slate-500">{formatVes(debtUsd * safeRate)}</span>
                        </span>
                      ) : (
                        <span className="rounded-full bg-[#F7FEE7] border border-[#76B900]/40 px-2 py-0.5 text-[11px] font-semibold text-[#3F6212]">
                          Al día
                        </span>
                      )}
                      {debtUsd > 0 && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleOpenPaymentModal(c);
                          }}
                          className="px-2.5 py-1 text-xs font-bold rounded-md bg-[#76B900] text-slate-950 hover:bg-[#65a30d] transition-colors cursor-pointer shadow-2xs"
                        >
                          Cobrar
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* BOTTOM SECTION: Active Customer Detail & Purchase History */}
      {!selectedCustomer ? (
        <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-slate-500 shadow-sm">
          <div className="space-y-2">
            <User className="mx-auto h-12 w-12 text-slate-300" />
            <p className="text-sm font-medium text-slate-600">No hay clientes seleccionados o registrados.</p>
          </div>
        </div>
      ) : (
        <div className="space-y-6">
          {/* Customer Header Card */}
          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <h1 className="text-lg font-extrabold text-slate-900">{selectedCustomer.name}</h1>
                  <span className="rounded bg-slate-100 px-2 py-0.5 text-[11px] font-mono text-slate-700 border border-slate-200">
                    {selectedCustomer.documentId || 'Cédula / RIF no especificada'}
                  </span>
                </div>
                <p className="text-xs text-slate-500">
                  Teléfono: <span className="text-slate-800 font-medium">{selectedCustomer.phone || 'No registrado'}</span> · Creado:{' '}
                  {new Date(selectedCustomer.createdAt).toLocaleDateString()}
                </p>
                {selectedCustomer.notes && (
                  <p className="text-xs text-slate-500 mt-1 italic">
                    Notas: <span className="text-slate-700">{selectedCustomer.notes}</span>
                  </p>
                )}
              </div>

              <div className="flex items-center gap-2 self-start sm:self-auto flex-wrap">
                {debtOf(selectedCustomer.id) > 0 && (
                  <button
                    type="button"
                    onClick={() => handleOpenPaymentModal(selectedCustomer)}
                    className="flex items-center gap-1.5 rounded-lg bg-[#76B900] px-3.5 py-2 text-xs font-bold text-white transition-colors hover:bg-[#65a30d] cursor-pointer shadow-xs"
                  >
                    <DollarSign className="h-4 w-4" />
                    Cobrar Deuda
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => handleOpenEdit(selectedCustomer)}
                  className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-700 transition-colors hover:border-[#76B900] hover:bg-slate-50 cursor-pointer shadow-xs"
                >
                  <Pencil className="h-3.5 w-3.5 text-[#76B900]" />
                  Editar cliente
                </button>
                {confirmDeleteId === selectedCustomer.id ? (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void handleConfirmDelete(selectedCustomer)}
                      className="rounded-lg bg-red-600 px-3 py-2 text-xs font-bold text-white transition-colors hover:bg-red-700 cursor-pointer shadow-xs"
                    >
                      Confirmar eliminar
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(null)}
                      className="rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer"
                    >
                      Cancelar
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => handleRequestDelete(selectedCustomer)}
                    className="flex items-center gap-1.5 rounded-lg border border-red-200 bg-white px-3 py-2 text-xs font-bold text-red-600 transition-colors hover:border-red-300 hover:bg-red-50 cursor-pointer shadow-xs"
                  >
                    <Trash2 className="h-3.5 w-3.5 text-red-500" />
                    Eliminar
                  </button>
                )}
              </div>
            </div>

            {/* 3 Summary Cards */}
            <div className="mt-5 grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5">
                <div className="flex items-center justify-between text-xs text-slate-500 font-medium">
                  <span>Deuda pendiente</span>
                  <AlertCircle className="h-4 w-4 text-amber-600" />
                </div>
                <div className="mt-2 tabular-nums">
                  <p className="text-lg font-black text-slate-900">{formatUsd(customerMetrics.totalPendingUsd)}</p>
                  <p className="text-[11px] text-slate-500">{formatVes(customerMetrics.totalPendingVes)}</p>
                </div>
              </div>

              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5">
                <div className="flex items-center justify-between text-xs text-slate-500 font-medium">
                  <span>Total comprado</span>
                  <DollarSign className="h-4 w-4 text-[#76B900]" />
                </div>
                <div className="mt-2 tabular-nums">
                  <p className="text-lg font-black text-slate-900">{formatUsd(customerMetrics.totalPurchasedUsd)}</p>
                  <p className="text-[11px] text-slate-500">{formatVes(customerMetrics.totalPurchasedVes)}</p>
                </div>
              </div>

              <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5">
                <div className="flex items-center justify-between text-xs text-slate-500 font-medium">
                  <span>Cantidad de compras</span>
                  <Receipt className="h-4 w-4 text-sky-600" />
                </div>
                <div className="mt-2 tabular-nums">
                  <p className="text-lg font-black text-slate-900">{customerMetrics.purchaseCount}</p>
                  <p className="text-[11px] text-slate-500">Transacciones registradas</p>
                </div>
              </div>
            </div>
          </div>

          {/* Purchase History Section */}
          <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4 shadow-sm">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-slate-200 pb-3">
              <div className="flex items-center gap-2">
                <FileText className="h-5 w-5 text-[#76B900]" />
                <h3 className="text-sm font-bold text-slate-900">Historial de Compras</h3>
              </div>

              <div className="flex items-center gap-1.5 bg-slate-100 p-1 rounded-lg border border-slate-200">
                <button
                  type="button"
                  onClick={() => setHistoryFilter('all')}
                  className={`rounded px-2.5 py-1 text-xs font-semibold transition-colors cursor-pointer ${
                    historyFilter === 'all' ? 'bg-[#76B900] text-white shadow-xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Todas ({customerSales.length})
                </button>
                <button
                  type="button"
                  onClick={() => setHistoryFilter('debt')}
                  className={`rounded px-2.5 py-1 text-xs font-semibold transition-colors cursor-pointer ${
                    historyFilter === 'debt' ? 'bg-amber-500 text-white shadow-xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Con deuda
                </button>
                <button
                  type="button"
                  onClick={() => setHistoryFilter('paid')}
                  className={`rounded px-2.5 py-1 text-xs font-semibold transition-colors cursor-pointer ${
                    historyFilter === 'paid' ? 'bg-emerald-600 text-white shadow-xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Pagadas
                </button>
              </div>
            </div>

            {filteredSalesHistory.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                No hay compras registradas para este filtro.
              </div>
            ) : (
              <div className="space-y-3">
                {filteredSalesHistory.map((sale) => {
                  const isExpanded = expandedSaleId === sale.id;
                  const pending = Math.max(0, Number(sale.pendingUsd) || 0);
                  const isDebt = pending > 0;

                  return (
                    <div
                      key={sale.id}
                      className="rounded-lg border border-slate-200 bg-white transition-all hover:border-slate-300 shadow-2xs"
                    >
                      <div className="p-3.5 flex flex-col md:flex-row md:items-center md:justify-between gap-3">
                        <div className="space-y-1">
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-bold text-slate-900 font-mono">{sale.receiptNumber}</span>
                            <span
                              className={`rounded px-2 py-0.5 text-[10px] font-bold ${
                                isDebt ? 'bg-amber-100 text-amber-800 border border-amber-200' : 'bg-emerald-100 text-emerald-800 border border-emerald-200'
                              }`}
                            >
                              {isDebt ? 'Con saldo pendiente' : 'Pagada'}
                            </span>
                          </div>
                          <div className="flex items-center gap-3 text-xs text-slate-500">
                            <span className="flex items-center gap-1">
                              <Clock className="h-3 w-3" />
                              {new Date(sale.createdAt).toLocaleString()}
                            </span>
                            <span>·</span>
                            <span>Sucursal: {sale.branchName || 'Principal'}</span>
                            <span>·</span>
                            <span>Método: {sale.payments?.[0]?.method || 'Efectivo'}</span>
                          </div>
                        </div>

                        <div className="flex items-center justify-between md:justify-end gap-4">
                          <div className="text-right tabular-nums">
                            <p className="text-xs font-extrabold text-slate-900">{formatUsd(sale.totalUsd)}</p>
                            {pending > 0 ? (
                              <p className="text-[11px] font-semibold text-amber-600">
                                Saldo: {formatUsd(pending)} ({formatVes(pending * safeRate)})
                              </p>
                            ) : (
                              <p className="text-[11px] text-emerald-600 font-medium">Pagado 100%</p>
                            )}
                          </div>

                          <button
                            type="button"
                            onClick={() => setExpandedSaleId(isExpanded ? null : sale.id)}
                            className="flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
                          >
                            <span>{isExpanded ? 'Ocultar' : 'Productos'}</span>
                            {isExpanded ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                          </button>
                        </div>
                      </div>

                      {isExpanded && (
                        <div className="border-t border-slate-200 bg-slate-50 p-3.5 space-y-2">
                          <p className="text-[11px] font-bold text-slate-500 uppercase tracking-wider">
                            Productos en la compra ({sale.items?.length || 0})
                          </p>
                          <div className="space-y-1.5">
                            {sale.items?.map((item, idx) => (
                              <div
                                key={`${item.productId}-${idx}`}
                                className="flex items-center justify-between rounded bg-white px-3 py-2 text-xs border border-slate-200 shadow-2xs"
                              >
                                <div>
                                  <p className="font-semibold text-slate-900">{item.name}</p>
                                  <p className="text-[11px] text-slate-500 font-mono">
                                    SKU: {item.sku} · Cantidad: {item.quantity} {item.unit || 'und'}
                                  </p>
                                </div>
                                <div className="text-right">
                                  <p className="font-bold text-slate-900">{formatUsd(item.priceUsd * item.quantity)}</p>
                                  <p className="text-[10px] text-slate-500">({formatUsd(item.priceUsd)} c/u)</p>
                                </div>
                              </div>
                            ))}
                          </div>
                          {sale.notes && (
                            <p className="text-xs text-slate-500 pt-2 italic">
                              Nota de venta: <span className="text-slate-800">{sale.notes}</span>
                            </p>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Historial de Abonos: registro permanente, no se borra */}
          <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4 shadow-sm">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-slate-200 pb-3">
              <div className="flex items-center gap-2">
                <History className="h-5 w-5 text-[#76B900]" />
                <div>
                  <h3 className="text-sm font-extrabold text-slate-900">Historial de Abonos</h3>
                  <p className="text-[11px] text-slate-500">
                    Registro permanente con fecha y hora. No se borra ni se edita.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={handleExportPaymentsCsv}
                className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 transition-colors hover:border-[#76B900] hover:bg-slate-50 cursor-pointer self-start sm:self-auto"
              >
                <Download className="h-3.5 w-3.5 text-[#76B900]" />
                Exportar CSV
              </button>
            </div>

            {selectedPayments.length === 0 && legacyPayments.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                Este cliente todavía no tiene abonos registrados.
              </div>
            ) : (
              <div className="space-y-3">
                {selectedPayments.map((record) => {
                  const reversed = isReversed(record, customerPayments);
                  const isReversal = record.kind === 'reversion';
                  return (
                    <div
                      key={record.id}
                      className={`rounded-lg border bg-white p-3.5 shadow-2xs ${
                        isReversal
                          ? 'border-red-200'
                          : reversed
                            ? 'border-amber-200 opacity-80'
                            : 'border-slate-200'
                      }`}
                    >
                      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
                        <div className="space-y-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span
                              className={`rounded px-2 py-0.5 text-[10px] font-extrabold ${
                                isReversal
                                  ? 'bg-red-100 text-red-800 border border-red-200'
                                  : record.kind === 'correccion_saldo_viejo'
                                    ? 'bg-amber-100 text-amber-800 border border-amber-200'
                                    : 'bg-[#F7FEE7] text-[#3F6212] border border-[#76B900]/40'
                              }`}
                            >
                              {CUSTOMER_PAYMENT_KIND_LABELS[record.kind]}
                            </span>
                            {reversed && (
                              <span className="rounded px-2 py-0.5 text-[10px] font-extrabold bg-amber-100 text-amber-800 border border-amber-200">
                                Revertido
                              </span>
                            )}
                            <span className="text-xs font-bold text-slate-700">
                              {new Date(record.createdAt).toLocaleString('es-VE')}
                            </span>
                          </div>
                          <p className="text-xs text-slate-500">
                            {record.method}
                            {record.reference ? ` · Ref. ${record.reference}` : ''}
                            {record.cashierName ? ` · Cajero: ${record.cashierName}` : ''}
                            {record.branchName ? ` · ${record.branchName}` : ''}
                            {' · Tasa '}
                            {record.exchangeRate.toLocaleString('es-VE', { minimumFractionDigits: 2 })}
                          </p>
                          {record.note && (
                            <p className="text-xs text-slate-600 italic">Nota: {record.note}</p>
                          )}
                          {record.reversalReason && (
                            <p className="text-xs text-red-700 italic">
                              Motivo de reversión: {record.reversalReason}
                            </p>
                          )}
                          <p className="text-[11px] text-slate-500">
                            Aplicado a:{' '}
                            {record.allocations
                              .map((a) => `${a.receiptNumber} (${formatUsd(a.amountUsd)})`)
                              .join(' · ') || 'Sin ventas aplicadas'}
                          </p>
                        </div>
                        <div className="flex items-center justify-between md:justify-end gap-4">
                          <div className="text-right tabular-nums">
                            <p
                              className={`text-base font-black ${
                                isReversal ? 'text-red-700' : 'text-slate-900'
                              }`}
                            >
                              {isReversal ? '−' : ''}
                              {formatUsd(record.amountUsd)}
                            </p>
                            <p className="text-[11px] text-slate-500">{formatVes(record.amountVes)}</p>
                            <p className="text-[11px] font-bold text-slate-600">
                              Saldo después: {formatUsd(record.balanceAfterUsd)}
                            </p>
                          </div>
                          {!isReversal && !reversed && (
                            <button
                              type="button"
                              onClick={() => {
                                setReversalTarget(record);
                                setReversalReason('');
                                setErrorMsg('');
                              }}
                              className="flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-bold text-slate-700 hover:border-red-300 hover:bg-red-50 hover:text-red-700 cursor-pointer"
                            >
                              <RotateCcw className="h-3.5 w-3.5" />
                              Revertir
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}

                {legacyPayments.map((entry) => (
                  <div
                    key={entry.key}
                    className="rounded-lg border border-dashed border-slate-300 bg-slate-50 p-3.5"
                  >
                    <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-2">
                      <div className="space-y-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="rounded px-2 py-0.5 text-[10px] font-extrabold bg-slate-200 text-slate-700 border border-slate-300">
                            Pago anterior
                          </span>
                          <span className="text-xs font-bold text-slate-500">
                            Sin fecha registrada
                          </span>
                        </div>
                        <p className="text-xs text-slate-500">
                          {entry.method}
                          {entry.reference ? ` · Ref. ${entry.reference}` : ''} · Venta{' '}
                          {entry.receiptNumber}
                        </p>
                      </div>
                      <div className="text-right tabular-nums">
                        <p className="text-base font-black text-slate-700">
                          {formatUsd(entry.amountUsd)}
                        </p>
                        <p className="text-[11px] text-slate-500">{formatVes(entry.amountVes)}</p>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}



      {/* Payment Modal ("Cobrar Deuda") */}
      {isPaymentModalOpen && paymentCustomer && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4 backdrop-blur-[1px]">
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 space-y-4 shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <DollarSign className="h-4 w-4 text-[#76B900]" />
                Cobrar Deuda: {paymentCustomer.name}
              </h3>
              <button
                type="button"
                onClick={() => {
                  setIsPaymentModalOpen(false);
                  setPaymentSuccessReceipt(null);
                }}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {errorMsg && (
              <div className="rounded-lg bg-red-50 border border-red-200 p-3 text-xs text-red-700">
                {errorMsg}
              </div>
            )}

            {paymentSuccessReceipt ? (
              <div className="space-y-4 py-2">
                <div className="flex items-center gap-3 rounded-lg bg-[#F7FEE7] border border-[#76B900]/40 p-3.5 text-xs text-[#3F6212]">
                  <CheckCircle2 className="h-5 w-5 text-[#76B900] shrink-0" />
                  <div>
                    <p className="font-bold">¡Pago registrado con éxito!</p>
                    <p className="text-[11px] text-slate-600">
                      Se ha abonado {formatUsd(paymentSuccessReceipt.paidUsd)} ({formatVes(paymentSuccessReceipt.paidVes)}) a la cuenta de {paymentSuccessReceipt.customer.name}.
                    </p>
                  </div>
                </div>

                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 font-mono text-xs text-slate-700 whitespace-pre-wrap">
                  {buildPaymentReceiptText(
                    paymentSuccessReceipt.customer,
                    paymentSuccessReceipt.paidUsd,
                    paymentSuccessReceipt.paidVes,
                    paymentSuccessReceipt.method,
                    paymentSuccessReceipt.reference,
                    paymentSuccessReceipt.remainingUsd,
                    {
                      createdAt: paymentSuccessReceipt.createdAt,
                      kindLabel: paymentSuccessReceipt.kindLabel,
                      note: paymentSuccessReceipt.note,
                    }
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-2">
                  <a
                    href={buildPaymentWhatsAppUrl(
                      paymentSuccessReceipt.customer.phone,
                      buildPaymentReceiptText(
                        paymentSuccessReceipt.customer,
                        paymentSuccessReceipt.paidUsd,
                        paymentSuccessReceipt.paidVes,
                        paymentSuccessReceipt.method,
                        paymentSuccessReceipt.reference,
                        paymentSuccessReceipt.remainingUsd,
                        {
                          createdAt: paymentSuccessReceipt.createdAt,
                          kindLabel: paymentSuccessReceipt.kindLabel,
                          note: paymentSuccessReceipt.note,
                        }
                      )
                    )}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#84CC16] px-4 py-2.5 text-xs font-bold text-slate-950 hover:bg-[#76B900] transition-colors"
                  >
                    <MessageCircle className="h-4 w-4" />
                    Enviar por WhatsApp
                  </a>
                  <button
                    type="button"
                    onClick={() => {
                      setIsPaymentModalOpen(false);
                      setPaymentSuccessReceipt(null);
                    }}
                    className="rounded-lg bg-slate-900 px-4 py-2.5 text-xs font-bold text-white hover:bg-slate-800 cursor-pointer"
                  >
                    Cerrar
                  </button>
                </div>
              </div>
            ) : (
              <form onSubmit={handleRegisterPayment} className="space-y-4">
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 font-mono tabular-nums space-y-1">
                  <div className="flex justify-between text-xs text-slate-600 font-sans">
                    <span>Deuda actual pendiente:</span>
                    <span className="font-bold text-amber-700">{formatUsd(debtOf(paymentCustomer.id))}</span>
                  </div>
                  <div className="flex justify-between text-xs text-slate-600 font-sans">
                    <span>Equivalente en Bolívares:</span>
                    <span className="font-bold text-slate-900">{formatVes(debtOf(paymentCustomer.id) * safeRate)}</span>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">Monto a abonar (Bs) *</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    required
                    value={paymentAmountVesInput}
                    onChange={(e) => setPaymentAmountVesInput(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs font-bold text-slate-900 focus:border-[#76B900] focus:outline-none"
                  />
                  <div className="mt-1 flex items-center justify-between gap-2">
                    <p className="text-[11px] text-slate-500 font-mono">Equivalente en USD: {formatUsd((parseFloat(paymentAmountVesInput.replace(',', '.')) || 0) / safeRate)}</p>
                    <button type="button" onClick={() => setPaymentAmountVesInput((debtOf(paymentCustomer.id) * safeRate).toFixed(2))} className="rounded-md bg-[#76B900] px-2.5 py-1 text-[11px] font-extrabold text-slate-950">Cobrar todo</button>
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">Tipo de registro *</label>
                  <select
                    value={paymentKind}
                    onChange={(e) => {
                      const kind = e.target.value as CustomerPaymentKind;
                      setPaymentKind(kind);
                      if (kind === 'cashea_pago_comercio') setPaymentMethod('Cashea');
                    }}
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-900 focus:border-[#76B900] focus:outline-none"
                  >
                    <option value="abono">Abono del cliente</option>
                    <option value="cashea_pago_comercio">Cashea ya pagó al comercio</option>
                    <option value="correccion_saldo_viejo">Corrección de saldo viejo</option>
                  </select>
                  <p className="mt-1 text-[11px] text-slate-500">
                    Quedará guardado con fecha y hora en el registro permanente de abonos.
                  </p>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">Método de pago *</label>
                  <select
                    value={paymentMethod}
                    onChange={(e) => setPaymentMethod(e.target.value as PaymentMethod)}
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-900 focus:border-[#76B900] focus:outline-none"
                  >
                    <option value="Pago Móvil">Pago Móvil</option>
                    <option value="Efectivo Bs">Efectivo Bs</option>
                    <option value="Punto de Venta">Punto de Venta</option>
                    <option value="Biopago">Biopago</option>
                    <option value="Efectivo Divisa $">Efectivo Divisa $</option>
                    <option value="Binance USDT">Binance USDT</option>
                    <option value="Cashea">Cashea</option>
                  </select>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">Número de referencia (opcional)</label>
                  <input
                    type="text"
                    placeholder="Ej: 12345678"
                    value={paymentReference}
                    onChange={(e) => setPaymentReference(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-[#76B900] focus:outline-none"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-600 mb-1">Nota (opcional)</label>
                  <input
                    type="text"
                    placeholder="Ej: Cashea ya pagó / cliente ya había pagado"
                    value={paymentNote}
                    onChange={(e) => setPaymentNote(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-[#76B900] focus:outline-none"
                  />
                </div>

                <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
                  <button
                    type="button"
                    onClick={() => setIsPaymentModalOpen(false)}
                    className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    className="flex items-center gap-1.5 rounded-lg bg-[#76B900] px-4 py-2 text-xs font-bold text-white hover:bg-[#65a30d] cursor-pointer"
                  >
                    <DollarSign className="h-4 w-4" />
                    Registrar Pago
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {/* Reversal Modal: crea un registro nuevo, no borra el original */}
      {reversalTarget && selectedCustomer && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4 backdrop-blur-[1px]">
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 space-y-4 shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h3 className="text-sm font-extrabold text-slate-900 flex items-center gap-2">
                <RotateCcw className="h-4 w-4 text-red-600" />
                Revertir abono de {selectedCustomer.name}
              </h3>
              <button
                type="button"
                onClick={() => setReversalTarget(null)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="rounded-lg border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900 space-y-1">
              <p className="font-extrabold">
                {CUSTOMER_PAYMENT_KIND_LABELS[reversalTarget.kind]} de{' '}
                {formatUsd(reversalTarget.amountUsd)} ·{' '}
                {new Date(reversalTarget.createdAt).toLocaleString('es-VE')}
              </p>
              <p>
                El registro original no se borra. Se crea una reversión con tu motivo y la deuda
                vuelve a abrirse en las ventas aplicadas (
                {reversalTarget.allocations.map((a) => a.receiptNumber).join(', ')}).
              </p>
            </div>
            {errorMsg && (
              <div className="rounded-lg bg-red-50 border border-red-200 p-3 text-xs text-red-700">
                {errorMsg}
              </div>
            )}
            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">
                Motivo de la reversión *
              </label>
              <input
                type="text"
                placeholder="Ej: se registró dos veces por error"
                value={reversalReason}
                onChange={(e) => setReversalReason(e.target.value)}
                className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-[#76B900] focus:outline-none"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setReversalTarget(null)}
                className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => void handleConfirmReversal()}
                className="flex items-center gap-1.5 rounded-lg bg-red-600 px-4 py-2 text-xs font-extrabold text-white hover:bg-red-700 cursor-pointer"
              >
                <RotateCcw className="h-4 w-4" />
                Confirmar reversión
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Edit Customer Modal */}
      {isEditing && selectedCustomer && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4 backdrop-blur-[1px]">
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 space-y-4 shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <Pencil className="h-4 w-4 text-[#76B900]" />
                Editar Cliente: {selectedCustomer.name}
              </h3>
              <button
                type="button"
                onClick={() => setIsEditing(false)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {errorMsg && (
              <div className="rounded-lg bg-red-50 border border-red-200 p-3 text-xs text-red-700">
                {errorMsg}
              </div>
            )}

            <form onSubmit={handleSaveEdit} className="space-y-3.5">
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Nombre / Razón Social *</label>
                <input
                  type="text"
                  required
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-[#76B900] focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Cédula / RIF</label>
                <input
                  type="text"
                  value={editDocumentId}
                  onChange={(e) => setEditDocumentId(e.target.value)}
                  placeholder="V-12345678 o J-12345678-9"
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-[#76B900] focus:outline-none font-mono"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Teléfono</label>
                <input
                  type="text"
                  value={editPhone}
                  onChange={(e) => setEditPhone(e.target.value)}
                  placeholder="0412-1234567"
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-[#76B900] focus:outline-none font-mono"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Notas / Observaciones</label>
                <textarea
                  rows={2}
                  value={editNotes}
                  onChange={(e) => setEditNotes(e.target.value)}
                  placeholder="Notas internas del cliente..."
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-[#76B900] focus:outline-none resize-none"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setIsEditing(false)}
                  className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={isSaving}
                  className="flex items-center gap-1.5 rounded-lg bg-[#76B900] px-4 py-2 text-xs font-bold text-white hover:bg-[#65a30d] disabled:opacity-50 cursor-pointer"
                >
                  <Save className="h-4 w-4" />
                  {isSaving ? 'Guardando...' : 'Guardar Cambios'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* New Customer Modal */}
      {isCreating && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4 backdrop-blur-[1px]">
          <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-6 space-y-4 shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                <Plus className="h-4 w-4 text-[#76B900]" />
                Registrar Nuevo Cliente
              </h3>
              <button
                type="button"
                onClick={() => setIsCreating(false)}
                className="text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleCreateCustomer} className="space-y-3.5">
              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Nombre / Razón Social *</label>
                <input
                  type="text"
                  required
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="Nombre completo o empresa"
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-[#76B900] focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Cédula / RIF</label>
                <input
                  type="text"
                  value={newDocumentId}
                  onChange={(e) => setNewDocumentId(e.target.value)}
                  placeholder="V-12345678 o J-12345678-9"
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-[#76B900] focus:outline-none font-mono"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Teléfono</label>
                <input
                  type="text"
                  value={newPhone}
                  onChange={(e) => setNewPhone(e.target.value)}
                  placeholder="0412-1234567"
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-[#76B900] focus:outline-none font-mono"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-600 mb-1">Notas / Observaciones</label>
                <textarea
                  rows={2}
                  value={newNotes}
                  onChange={(e) => setNewNotes(e.target.value)}
                  placeholder="Notas internas..."
                  className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-[#76B900] focus:outline-none resize-none"
                />
              </div>

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
                <button
                  type="button"
                  onClick={() => setIsCreating(false)}
                  className="rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="flex items-center gap-1.5 rounded-lg bg-[#76B900] px-4 py-2 text-xs font-bold text-white hover:bg-[#65a30d] cursor-pointer"
                >
                  <Plus className="h-4 w-4" />
                  Registrar Cliente
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Banknote,
  Calendar,
  CheckCircle2,
  Clock,
  CreditCard,
  KeyRound,
  Lock,
  LogOut,
  PlayCircle,
  ShieldCheck,
  Trash2,
  TrendingUp,
  UserCheck,
  Wallet,
  X,
} from 'lucide-react';
import type { Branch, Cashier, Sale, Shift } from '../types/pos';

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

interface CashierLoginModalProps {
  cashiers: Cashier[];
  branches: Branch[];
  activeCashier: Cashier | null;
  onLogin: (cashier: Cashier) => void;
  onClose?: () => void;
}

export const CashierLoginModal: React.FC<CashierLoginModalProps> = ({
  cashiers,
  branches,
  activeCashier,
  onLogin,
  onClose,
}) => {
  const [selectedCashierId, setSelectedCashierId] = useState<string>(
    activeCashier?.id || cashiers[0]?.id || ''
  );
  const [pinInput, setPinInput] = useState<string>('');
  const [error, setError] = useState<string>('');
  const [failedAttempts, setFailedAttempts] = useState<number>(0);
  const [lockoutUntil, setLockoutUntil] = useState<number>(0);
  const [nowTs, setNowTs] = useState<number>(() => Date.now());

  const remainingLockSeconds = Math.max(0, Math.ceil((lockoutUntil - nowTs) / 1000));
  const isLockedOut = remainingLockSeconds > 0;

  useEffect(() => {
    if (!isLockedOut) return;
    const timer = window.setInterval(() => {
      const current = Date.now();
      setNowTs(current);
      if (current >= lockoutUntil) {
        setFailedAttempts(0);
        setLockoutUntil(0);
        setError('');
      }
    }, 500);
    return () => window.clearInterval(timer);
  }, [isLockedOut, lockoutUntil]);

  const selectedCashier = useMemo(
    () => cashiers.find((c) => c.id === selectedCashierId) || cashiers[0],
    [cashiers, selectedCashierId]
  );

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCashier) return;
    const current = Date.now();
    if (lockoutUntil > current) {
      const waitSec = Math.ceil((lockoutUntil - current) / 1000);
      setError(`Demasiados intentos fallidos. Espera ${waitSec}s antes de reintentar.`);
      return;
    }
    if (pinInput.trim() !== selectedCashier.pin) {
      const nextAttempts = failedAttempts + 1;
      setFailedAttempts(nextAttempts);
      setPinInput('');
      if (nextAttempts >= 5) {
        const until = current + 30_000;
        setLockoutUntil(until);
        setNowTs(current);
        setError('Demasiados intentos fallidos. Acceso bloqueado durante 30 segundos.');
      } else {
        setError(
          `PIN incorrecto. Verifica las credenciales (${5 - nextAttempts} intentos restantes).`
        );
      }
      return;
    }
    setFailedAttempts(0);
    setLockoutUntil(0);
    setError('');
    setPinInput('');
    onLogin(selectedCashier);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/45 p-4 backdrop-blur-[1px]">
      <div className="w-full max-w-md rounded-xl border border-slate-200 bg-white p-5">
        <div className="flex items-center justify-between border-b border-slate-200 pb-3">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-[#76B900]" />
            <div>
              <h2 className="text-sm font-bold text-slate-900">Acceso de Cajero / Admin</h2>
              <p className="text-xs text-slate-500">Pos 262 · Selecciona usuario e ingresa tu PIN</p>
            </div>
          </div>
          {onClose && activeCashier && (
            <button
              type="button"
              onClick={onClose}
              className="rounded-md px-2 py-1 text-xs font-medium text-slate-500 hover:bg-slate-100 hover:text-slate-900 cursor-pointer whitespace-nowrap"
            >
              Cancelar
            </button>
          )}
        </div>

        <form onSubmit={handleSubmit} className="mt-4 space-y-3.5">
          <div className="space-y-1.5">
            <p className="text-xs font-semibold text-slate-600">Usuario</p>
            <div className="grid grid-cols-1 gap-1.5">
              {cashiers.map((cashier) => {
                const isSelected = cashier.id === selectedCashier?.id;
                const branch = branches.find((b) => b.id === cashier.branchId);
                return (
                  <button
                    key={cashier.id}
                    type="button"
                    onClick={() => {
                      setSelectedCashierId(cashier.id);
                      setPinInput('');
                      setError('');
                    }}
                    className={`flex items-center justify-between rounded-lg border px-3 py-2.5 text-left transition-colors cursor-pointer ${
                      isSelected
                        ? 'border-[#76B900] bg-[#F7FEE7] text-slate-900'
                        : 'border-slate-200 bg-white text-slate-800 hover:border-slate-300 hover:bg-slate-50'
                    }`}
                  >
                    <div>
                      <p className="text-xs font-bold text-slate-900">{cashier.name}</p>
                      <p className="text-[11px] text-slate-500">
                        {cashier.role === 'admin' ? 'Administrador' : 'Cajero'}
                        {branch ? ` · ${branch.name}` : ''}
                      </p>
                    </div>
                    <span
                      className={`text-[11px] font-semibold ${
                        isSelected ? 'text-[#558B00]' : 'text-slate-400'
                      }`}
                    >
                      {cashier.role === 'admin' ? 'Admin' : 'Cajero'}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <label htmlFor="cashier-pin" className="block text-xs font-semibold text-slate-600">
              PIN de acceso
            </label>
            <div className="relative mt-1">
              <KeyRound className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
              <input
                id="cashier-pin"
                type="password"
                inputMode="numeric"
                pattern="[0-9]{4,12}"
                minLength={4}
                maxLength={12}
                autoComplete="current-password"
                required
                autoFocus
                placeholder="••••••"
                value={pinInput}
                onChange={(e) => {
                  setPinInput(e.target.value.replace(/\D/g, '').slice(0, 12));
                  setError('');
                }}
                className="w-full rounded-lg border border-slate-200 bg-slate-50 py-2 pl-8 pr-3 font-mono text-sm tracking-[0.25em] text-slate-900 focus:border-[#76B900] focus:bg-white focus:outline-none"
              />
            </div>
          </div>

          {error && (
            <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={isLockedOut}
            className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-[#84CC16] px-3 py-2 text-xs font-bold text-slate-950 hover:bg-[#76B900] disabled:bg-slate-200 disabled:text-slate-500 transition-colors cursor-pointer"
          >
            <UserCheck className="h-3.5 w-3.5" />
            {isLockedOut ? `Reintentar en ${remainingLockSeconds}s` : 'Ingresar a caja'}
          </button>
        </form>
      </div>
    </div>
  );
};

interface ShiftManagerProps {
  activeCashier: Cashier;
  activeBranch: Branch;
  branches: Branch[];
  activeShift: Shift | null;
  shifts: Shift[];
  sales: Sale[];
  isBranchLocked?: boolean;
  canDeleteShifts?: boolean;
  onOpenShift: (params: {
    openingFundUsd: number;
    openingFundVes: number;
    openingNote?: string;
  }) => Promise<void>;
  onCloseShift: (params: {
    shiftId: string;
    countedCashUsd: number;
    countedCashVes: number;
    expectedCashUsd: number;
    expectedCashVes: number;
    digitalTotalUsd: number;
    creditTotalUsd: number;
    salesCount: number;
    closingNote?: string;
  }) => Promise<void>;
  onDeleteShift?: (shiftId: string) => Promise<void>;
  onSwitchCashier: () => void;
}

export const ShiftManager: React.FC<ShiftManagerProps> = ({
  activeCashier,
  activeBranch,
  branches,
  activeShift,
  shifts,
  sales,
  isBranchLocked = false,
  canDeleteShifts = false,
  onOpenShift,
  onCloseShift,
  onDeleteShift,
  onSwitchCashier,
}) => {
  const [openingFundUsdInput, setOpeningFundUsdInput] = useState<string>('0.00');
  const [openingFundVesInput, setOpeningFundVesInput] = useState<string>('0.00');
  const [openingNote, setOpeningNote] = useState<string>('');
  const [openError, setOpenError] = useState<string>('');

  const [countedUsdInput, setCountedUsdInput] = useState<string>('0.00');
  const [countedVesInput, setCountedVesInput] = useState<string>('0.00');
  const [closingNote, setClosingNote] = useState<string>('');
  const [closeError, setCloseError] = useState<string>('');
  const [successMessage, setSuccessMessage] = useState<string>('');
  const [confirmCloseOpen, setConfirmCloseOpen] = useState<boolean>(false);
  const [isClosingShift, setIsClosingShift] = useState<boolean>(false);

  const [filterFromDate, setFilterFromDate] = useState<string>('');
  const [filterToDate, setFilterToDate] = useState<string>('');
  const [filterBranchId, setFilterBranchId] = useState<string>(
    isBranchLocked ? activeBranch.id : 'all'
  );
  const [confirmDeleteShiftId, setConfirmDeleteShiftId] = useState<string | null>(null);
  const [deletingShiftId, setDeletingShiftId] = useState<string | null>(null);

  useEffect(() => {
    setCountedUsdInput('0.00');
    setCountedVesInput('0.00');
    setClosingNote('');
    setCloseError('');
    setConfirmCloseOpen(false);
    setIsClosingShift(false);
  }, [activeShift?.id]);

  useEffect(() => {
    if (isBranchLocked) {
      setFilterBranchId(activeBranch.id);
    }
  }, [isBranchLocked, activeBranch.id]);

  const activeShiftMetrics = useMemo(() => {
    if (!activeShift) {
      return {
        salesCount: 0,
        cashUsdIn: 0,
        cashVesIn: 0,
        expectedCashUsd: 0,
        expectedCashVes: 0,
        digitalTotalUsd: 0,
        creditTotalUsd: 0,
        totalSalesUsd: 0,
      };
    }

    const shiftSales = sales.filter(
      (s) =>
        s.shiftId === activeShift.id ||
        (!s.shiftId &&
          s.branchId === activeShift.branchId &&
          s.cashierId === activeShift.cashierId &&
          s.createdAt >= activeShift.openedAt)
    );

    let cashUsdIn = 0;
    let cashVesIn = 0;
    let digitalTotalUsd = 0;
    let creditTotalUsd = 0;
    let totalSalesUsd = 0;

    shiftSales.forEach((sale) => {
      totalSalesUsd = round2(totalSalesUsd + sale.totalUsd);
      creditTotalUsd = round2(creditTotalUsd + sale.pendingUsd);

      let hasCashUsdPayment = false;
      let hasCashVesPayment = false;
      sale.payments.forEach((payment) => {
        if (payment.method === 'Efectivo Divisa $') {
          cashUsdIn = round2(cashUsdIn + payment.amountUsd);
          hasCashUsdPayment = true;
        } else if (payment.method === 'Efectivo Bs') {
          cashVesIn = round2(cashVesIn + payment.amountVes);
          hasCashVesPayment = true;
        } else {
          digitalTotalUsd = round2(digitalTotalUsd + payment.amountUsd);
        }
      });

      if (sale.changeUsd > 0) {
        if (hasCashUsdPayment) {
          cashUsdIn = round2(cashUsdIn - sale.changeUsd);
        } else if (hasCashVesPayment) {
          cashVesIn = round2(cashVesIn - round2(sale.changeUsd * sale.exchangeRate));
        }
      }
    });

    const expectedCashUsd = round2(activeShift.openingFundUsd + cashUsdIn);
    const expectedCashVes = round2(activeShift.openingFundVes + cashVesIn);

    return {
      salesCount: shiftSales.length,
      cashUsdIn,
      cashVesIn,
      expectedCashUsd,
      expectedCashVes,
      digitalTotalUsd,
      creditTotalUsd,
      totalSalesUsd,
    };
  }, [activeShift, sales]);

  const parsedCountedUsd = parseFloat(countedUsdInput.replace(',', '.'));
  const parsedCountedVes = parseFloat(countedVesInput.replace(',', '.'));
  const liveDiffUsd = Number.isFinite(parsedCountedUsd)
    ? round2(parsedCountedUsd - activeShiftMetrics.expectedCashUsd)
    : null;
  const liveDiffVes = Number.isFinite(parsedCountedVes)
    ? round2(parsedCountedVes - activeShiftMetrics.expectedCashVes)
    : null;

  const handleOpenSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setOpenError('');
    setSuccessMessage('');

    const fundUsd = parseFloat(openingFundUsdInput.replace(',', '.'));
    const fundVes = parseFloat(openingFundVesInput.replace(',', '.'));

    if (!Number.isFinite(fundUsd) || fundUsd < 0 || !Number.isFinite(fundVes) || fundVes < 0) {
      setOpenError('Ingresa montos numéricos válidos (0 o mayor) para el fondo inicial en $ y Bs.');
      return;
    }

    await onOpenShift({
      openingFundUsd: round2(fundUsd),
      openingFundVes: round2(fundVes),
      openingNote: openingNote.trim() || undefined,
    });

    setOpeningNote('');
    setSuccessMessage('Turno abierto correctamente y registrado en IndexedDB.');
  };

  const handleCloseSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeShift) return;
    setCloseError('');
    setSuccessMessage('');

    const countedUsd = parseFloat(countedUsdInput.replace(',', '.'));
    const countedVes = parseFloat(countedVesInput.replace(',', '.'));

    if (!Number.isFinite(countedUsd) || countedUsd < 0 || !Number.isFinite(countedVes) || countedVes < 0) {
      setCloseError('Debes ingresar el conteo físico de efectivo en USD ($) y en Bolívares (Bs).');
      return;
    }

    setConfirmCloseOpen(true);
  };

  const handleConfirmCloseShift = async () => {
    if (!activeShift || isClosingShift) return;
    setCloseError('');
    setSuccessMessage('');

    const countedUsd = parseFloat(countedUsdInput.replace(',', '.'));
    const countedVes = parseFloat(countedVesInput.replace(',', '.'));

    if (!Number.isFinite(countedUsd) || countedUsd < 0 || !Number.isFinite(countedVes) || countedVes < 0) {
      setConfirmCloseOpen(false);
      setCloseError('Debes ingresar el conteo físico de efectivo en USD ($) y en Bolívares (Bs).');
      return;
    }

    setIsClosingShift(true);
    try {
      await onCloseShift({
        shiftId: activeShift.id,
        countedCashUsd: round2(countedUsd),
        countedCashVes: round2(countedVes),
        expectedCashUsd: activeShiftMetrics.expectedCashUsd,
        expectedCashVes: activeShiftMetrics.expectedCashVes,
        digitalTotalUsd: activeShiftMetrics.digitalTotalUsd,
        creditTotalUsd: activeShiftMetrics.creditTotalUsd,
        salesCount: activeShiftMetrics.salesCount,
        closingNote: closingNote.trim() || undefined,
      });

      setConfirmCloseOpen(false);
      setCountedUsdInput('0.00');
      setCountedVesInput('0.00');
      setClosingNote('');
      setSuccessMessage('Turno cerrado y arqueo guardado en el historial.');
    } finally {
      setIsClosingShift(false);
    }
  };

  const effectiveFilterBranchId = isBranchLocked ? activeBranch.id : filterBranchId;

  const filteredShiftHistory = useMemo(() => {
    return shifts.filter((shift) => {
      if (effectiveFilterBranchId !== 'all' && shift.branchId !== effectiveFilterBranchId) {
        return false;
      }
      const shiftDate = shift.openedAt.slice(0, 10);
      if (filterFromDate && shiftDate < filterFromDate) return false;
      if (filterToDate && shiftDate > filterToDate) return false;
      return true;
    });
  }, [shifts, effectiveFilterBranchId, filterFromDate, filterToDate]);

  const handleConfirmDeleteShift = async (shift: Shift) => {
    if (!canDeleteShifts || !onDeleteShift) return;
    setDeletingShiftId(shift.id);
    setSuccessMessage('');
    try {
      await onDeleteShift(shift.id);
      setConfirmDeleteShiftId(null);
      setSuccessMessage(`Turno de ${shift.cashierName} (${shift.branchName}) eliminado del historial.`);
    } finally {
      setDeletingShiftId(null);
    }
  };

  const renderDiffLabel = (diff: number, formatter: (v: number) => string) => {
    if (Math.abs(diff) < 0.01) {
      return <span className="font-semibold text-[#558B00]">Cuadrado ({formatter(0)})</span>;
    }
    if (diff > 0) {
      return <span className="font-semibold text-[#558B00]">Sobrante +{formatter(diff)}</span>;
    }
    return <span className="font-semibold text-red-600">Faltante {formatter(diff)}</span>;
  };

  return (
    <div className="mx-auto max-w-6xl space-y-5 p-4 lg:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3">
        <div>
          <p className="text-[11px] font-medium text-slate-500">Sesión activa</p>
          <p className="text-sm font-bold text-slate-900">
            {activeCashier.name}{' '}
            <span className="font-normal text-slate-500">
              · {activeCashier.role === 'admin' ? 'Administrador' : 'Cajero'} · {activeBranch.name}
            </span>
          </p>
        </div>
        <button
          type="button"
          onClick={onSwitchCashier}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 hover:text-slate-900 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <LogOut className="h-3.5 w-3.5 text-slate-500" />
          Cambiar cajero
        </button>
      </div>

      {successMessage && (
        <div className="flex items-center gap-2 rounded-lg border border-[#84CC16]/40 bg-[#F7FEE7] px-3.5 py-2 text-xs font-semibold text-[#3F6212]">
          <CheckCircle2 className="h-4 w-4 shrink-0 text-[#76B900]" />
          {successMessage}
        </div>
      )}

      {!activeShift ? (
        <section className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5">
          <div className="flex items-center gap-2 border-b border-slate-200 pb-3">
            <PlayCircle className="h-4 w-4 text-[#76B900]" />
            <div>
              <h2 className="text-sm font-bold text-slate-900">Apertura de turno</h2>
              <p className="text-xs text-slate-500">
                Registra el fondo inicial en caja para {activeBranch.name} antes de iniciar ventas.
              </p>
            </div>
          </div>

          <form onSubmit={handleOpenSubmit} className="mt-4 grid grid-cols-1 gap-3.5 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-semibold text-slate-700">
                Fondo inicial en Dólares (USD $) *
              </label>
              <input
                type="number"
                step="0.01"
                min="0"
                required
                value={openingFundUsdInput}
                onChange={(e) => setOpeningFundUsdInput(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 font-mono text-sm font-bold tabular-nums text-slate-900 focus:border-[#76B900] focus:bg-white focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700">
                Fondo inicial en Bolívares (Bs) *
              </label>
              <input
                type="number"
                step="0.01"
                min="0"
                required
                value={openingFundVesInput}
                onChange={(e) => setOpeningFundVesInput(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 font-mono text-sm font-bold tabular-nums text-[#558B00] focus:border-[#76B900] focus:bg-white focus:outline-none"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="block text-xs font-semibold text-slate-700">
                Nota de apertura (opcional)
              </label>
              <input
                type="text"
                placeholder="Ej: Sencillo en billetes de $1 y $5 recibido de turno anterior..."
                value={openingNote}
                onChange={(e) => setOpeningNote(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-[#76B900] focus:bg-white focus:outline-none"
              />
            </div>

            {openError && (
              <p className="sm:col-span-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
                {openError}
              </p>
            )}

            <div className="sm:col-span-2">
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#84CC16] px-4 py-2 text-xs font-bold text-slate-950 hover:bg-[#76B900] transition-colors cursor-pointer"
              >
                <PlayCircle className="h-3.5 w-3.5" />
                Abrir turno en {activeBranch.name}
              </button>
            </div>
          </form>
        </section>
      ) : (
        <section className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
            <div className="flex items-center gap-2">
              <Lock className="h-4 w-4 text-amber-600" />
              <div>
                <h2 className="text-sm font-bold text-slate-900">
                  Cierre y arqueo de caja · Turno abierto
                </h2>
                <p className="text-xs text-slate-500">
                  Abierto el{' '}
                  {new Date(activeShift.openedAt).toLocaleString('es-VE', {
                    dateStyle: 'short',
                    timeStyle: 'short',
                  })}{' '}
                  por {activeShift.cashierName} · {activeShift.branchName}
                </p>
              </div>
            </div>
            <span className="text-xs font-semibold tabular-nums text-[#558B00]">
              {activeShiftMetrics.salesCount} ventas en este turno
            </span>
          </div>

          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-4 font-mono tabular-nums">
            <div className="rounded-xl border border-slate-200 border-l-4 border-l-[#84CC16] bg-slate-50/70 p-3.5 shadow-xs">
              <div className="flex items-center justify-between">
                <p className="font-sans text-[11px] font-semibold text-slate-500">Esperado en caja ($)</p>
                <Wallet className="h-4 w-4 text-[#76B900]" />
              </div>
              <p className="mt-1.5 text-base font-bold text-slate-900">
                {formatUsd(activeShiftMetrics.expectedCashUsd)}
              </p>
              <p className="mt-0.5 font-sans text-[11px] text-slate-500">
                Fondo {formatUsd(activeShift.openingFundUsd)} + Ventas {formatUsd(activeShiftMetrics.cashUsdIn)}
              </p>
            </div>

            <div className="rounded-xl border border-slate-200 border-l-4 border-l-[#558B00] bg-slate-50/70 p-3.5 shadow-xs">
              <div className="flex items-center justify-between">
                <p className="font-sans text-[11px] font-semibold text-slate-500">Esperado en caja (Bs)</p>
                <Banknote className="h-4 w-4 text-[#558B00]" />
              </div>
              <p className="mt-1.5 text-base font-bold text-[#558B00]">
                {formatVes(activeShiftMetrics.expectedCashVes)}
              </p>
              <p className="mt-0.5 font-sans text-[11px] text-slate-500">
                Fondo {formatVes(activeShift.openingFundVes)} + Ventas {formatVes(activeShiftMetrics.cashVesIn)}
              </p>
            </div>

            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 shadow-xs">
              <div className="flex items-center justify-between">
                <p className="font-sans text-[11px] font-semibold text-slate-500">Pagos digitales / banco</p>
                <CreditCard className="h-4 w-4 text-slate-500" />
              </div>
              <p className="mt-1.5 text-base font-bold text-slate-900">
                {formatUsd(activeShiftMetrics.digitalTotalUsd)}
              </p>
              <p className="mt-0.5 font-sans text-[11px] text-slate-500">
                Pago Móvil, Biopago, Punto, USDT
              </p>
            </div>

            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 shadow-xs">
              <div className="flex items-center justify-between">
                <p className="font-sans text-[11px] font-semibold text-slate-500">Créditos otorgados</p>
                <TrendingUp className="h-4 w-4 text-slate-500" />
              </div>
              <p className="mt-1.5 text-base font-bold text-slate-900">
                {formatUsd(activeShiftMetrics.creditTotalUsd)}
              </p>
              <p className="mt-0.5 font-sans text-[11px] text-slate-500">
                Total vendido: {formatUsd(activeShiftMetrics.totalSalesUsd)}
              </p>
            </div>
          </div>

          {activeShift.openingNote && (
            <p className="text-xs text-slate-600">
              <span className="font-semibold text-slate-800">Nota de apertura:</span>{' '}
              {activeShift.openingNote}
            </p>
          )}

          <form onSubmit={handleCloseSubmit} className="space-y-3.5 border-t border-slate-200 pt-4">
            <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  Efectivo físico contado en USD ($) *
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  required
                  placeholder="0.00"
                  value={countedUsdInput}
                  onChange={(e) => setCountedUsdInput(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 font-mono text-sm font-bold tabular-nums text-slate-900 focus:border-[#76B900] focus:bg-white focus:outline-none"
                />
                {liveDiffUsd !== null && (
                  <p className="mt-1 text-xs font-mono tabular-nums">
                    Diferencia $: {renderDiffLabel(liveDiffUsd, formatUsd)}
                  </p>
                )}
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700">
                  Efectivo físico contado en Bolívares (Bs) *
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  required
                  placeholder="0.00"
                  value={countedVesInput}
                  onChange={(e) => setCountedVesInput(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 font-mono text-sm font-bold tabular-nums text-[#558B00] focus:border-[#76B900] focus:bg-white focus:outline-none"
                />
                {liveDiffVes !== null && (
                  <p className="mt-1 text-xs font-mono tabular-nums">
                    Diferencia Bs: {renderDiffLabel(liveDiffVes, formatVes)}
                  </p>
                )}
              </div>

              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-slate-700">
                  Observaciones de cierre (opcional)
                </label>
                <input
                  type="text"
                  placeholder="Ej: Retiro parcial guardado en caja fuerte, billetes deteriorados..."
                  value={closingNote}
                  onChange={(e) => setClosingNote(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-[#76B900] focus:bg-white focus:outline-none"
                />
              </div>
            </div>

            {closeError && (
              <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs font-medium text-red-700">
                {closeError}
              </p>
            )}

            <button
              type="submit"
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 transition-colors cursor-pointer"
            >
              <Lock className="h-3.5 w-3.5" />
              Cerrar turno y guardar arqueo
            </button>
          </form>
        </section>
      )}

      <section className="rounded-xl border border-slate-200 bg-white p-4 sm:p-5 space-y-4">
        <div className="flex flex-col gap-3 border-b border-slate-200 pb-3.5 lg:flex-row lg:items-end lg:justify-between">
          <div>
            <h2 className="text-sm font-bold text-slate-900">Historial de turnos y cierres</h2>
            <p className="text-xs text-slate-500">
              {filteredShiftHistory.length} turnos registrados en IndexedDB
            </p>
          </div>

          <div className="flex flex-wrap items-end gap-2">
            <div>
              <label className="block text-[11px] font-medium text-slate-500">Desde</label>
              <div className="relative mt-0.5">
                <Calendar className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  type="date"
                  value={filterFromDate}
                  onChange={(e) => setFilterFromDate(e.target.value)}
                  className="rounded-lg border border-slate-200 bg-slate-50 py-1 pl-7 pr-2 font-mono text-xs text-slate-900 focus:border-[#76B900] focus:bg-white focus:outline-none"
                />
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-500">Hasta</label>
              <div className="relative mt-0.5">
                <Calendar className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
                <input
                  type="date"
                  value={filterToDate}
                  onChange={(e) => setFilterToDate(e.target.value)}
                  className="rounded-lg border border-slate-200 bg-slate-50 py-1 pl-7 pr-2 font-mono text-xs text-slate-900 focus:border-[#76B900] focus:bg-white focus:outline-none"
                />
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-medium text-slate-500">
                Sucursal {isBranchLocked ? '(Fija)' : ''}
              </label>
              <select
                value={effectiveFilterBranchId}
                disabled={isBranchLocked}
                onChange={(e) => {
                  if (!isBranchLocked) setFilterBranchId(e.target.value);
                }}
                className="mt-0.5 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-900 focus:border-[#76B900] focus:bg-white focus:outline-none disabled:cursor-not-allowed disabled:opacity-75"
              >
                {!isBranchLocked && <option value="all">Todas</option>}
                {(isBranchLocked
                  ? branches.filter((b) => b.id === activeBranch.id)
                  : branches
                ).map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </div>

            {(filterFromDate || filterToDate || (!isBranchLocked && filterBranchId !== 'all')) && (
              <button
                type="button"
                onClick={() => {
                  setFilterFromDate('');
                  setFilterToDate('');
                  if (!isBranchLocked) setFilterBranchId('all');
                }}
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer"
              >
                Limpiar
              </button>
            )}
          </div>
        </div>

        {filteredShiftHistory.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-8 text-center">
            <Clock className="h-7 w-7 text-slate-300" />
            <p className="mt-2 text-xs font-semibold text-slate-700">Sin turnos para el filtro seleccionado</p>
            <p className="mt-0.5 text-xs text-slate-500">
              Abre un turno o ajusta el rango de fechas para consultar cierres anteriores.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 pr-4 font-semibold">Fecha / Cajero</th>
                  <th className="py-2 px-3 font-semibold text-right">Fondo inicial</th>
                  <th className="py-2 px-3 font-semibold text-right">Esperado</th>
                  <th className="py-2 px-3 font-semibold text-right">Contado físico</th>
                  <th className="py-2 px-3 font-semibold text-right">Diferencia</th>
                  <th className="py-2 pl-3 font-semibold text-right">Estado / Sync</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredShiftHistory.map((shift) => (
                  <tr key={shift.id} className="align-top hover:bg-slate-50/70">
                    <td className="py-2.5 pr-4">
                      <p className="font-semibold text-slate-900">
                        {shift.cashierName} · {shift.branchName}
                      </p>
                      <p className="mt-0.5 text-[11px] text-slate-500 font-mono tabular-nums">
                        Abre:{' '}
                        {new Date(shift.openedAt).toLocaleString('es-VE', {
                          dateStyle: 'short',
                          timeStyle: 'short',
                        })}
                        {shift.closedAt
                          ? ` · Cierra: ${new Date(shift.closedAt).toLocaleString('es-VE', {
                              dateStyle: 'short',
                              timeStyle: 'short',
                            })}`
                          : ''}
                      </p>
                      {(shift.openingNote || shift.closingNote) && (
                        <p className="mt-0.5 text-[11px] text-slate-600">
                          {shift.openingNote ? `Apertura: ${shift.openingNote}` : ''}
                          {shift.openingNote && shift.closingNote ? ' | ' : ''}
                          {shift.closingNote ? `Cierre: ${shift.closingNote}` : ''}
                        </p>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700">
                      <p>{formatUsd(shift.openingFundUsd)}</p>
                      <p className="text-[11px] text-[#558B00]">{formatVes(shift.openingFundVes)}</p>
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700">
                      {shift.status === 'closed' ? (
                        <>
                          <p>{formatUsd(shift.expectedCashUsd ?? 0)}</p>
                          <p className="text-[11px] text-[#558B00]">
                            {formatVes(shift.expectedCashVes ?? 0)}
                          </p>
                        </>
                      ) : (
                        <span className="font-sans text-slate-400">En curso</span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-900 font-semibold">
                      {shift.status === 'closed' ? (
                        <>
                          <p>{formatUsd(shift.countedCashUsd ?? 0)}</p>
                          <p className="text-[11px] font-normal text-[#558B00]">
                            {formatVes(shift.countedCashVes ?? 0)}
                          </p>
                        </>
                      ) : (
                        <span className="font-sans font-normal text-slate-400">—</span>
                      )}
                    </td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                      {shift.status === 'closed' ? (
                        <div className="space-y-0.5">
                          <p>{renderDiffLabel(shift.diffUsd ?? 0, formatUsd)}</p>
                          <p className="text-[11px]">
                            {renderDiffLabel(shift.diffVes ?? 0, formatVes)}
                          </p>
                        </div>
                      ) : (
                        <span className="font-sans text-slate-400">—</span>
                      )}
                    </td>
                    <td className="py-2.5 pl-3 text-right whitespace-nowrap">
                      <p
                        className={
                          shift.status === 'open'
                            ? 'font-semibold text-[#558B00]'
                            : 'font-semibold text-slate-700'
                        }
                      >
                        {shift.status === 'open' ? 'Abierto' : 'Cerrado'}
                      </p>
                      <p
                        className={`mt-0.5 text-[11px] font-semibold ${
                          shift.syncStatus === 'synced' ? 'text-[#558B00]' : 'text-amber-700'
                        }`}
                      >
                        {shift.syncStatus === 'synced' ? 'Sincronizado' : 'Pendiente offline'}
                      </p>
                      {canDeleteShifts && onDeleteShift && (
                        <div className="mt-1.5 flex justify-end">
                          {confirmDeleteShiftId === shift.id ? (
                            <div className="inline-flex items-center gap-1">
                              <button
                                type="button"
                                disabled={deletingShiftId === shift.id}
                                onClick={() => void handleConfirmDeleteShift(shift)}
                                className="rounded bg-red-600 px-2 py-0.5 text-[10px] font-bold text-white hover:bg-red-700 disabled:opacity-50 cursor-pointer"
                              >
                                {deletingShiftId === shift.id ? '...' : 'Eliminar'}
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteShiftId(null)}
                                className="rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-semibold text-slate-600 hover:bg-slate-50 cursor-pointer"
                              >
                                No
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteShiftId(shift.id)}
                              aria-label={`Eliminar turno de ${shift.cashierName}`}
                              className="inline-flex items-center gap-1 rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[10px] font-semibold text-slate-500 hover:border-red-200 hover:bg-red-50 hover:text-red-600 cursor-pointer"
                            >
                              <Trash2 className="h-3 w-3" />
                              Eliminar
                            </button>
                          )}
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {confirmCloseOpen && activeShift && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-3 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="confirm-close-shift-title"
        >
          <div className="w-full max-w-md overflow-hidden rounded-xl border border-slate-200 bg-white">
            <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
              <div className="flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 text-amber-600" />
                <div>
                  <h3 id="confirm-close-shift-title" className="text-sm font-bold text-slate-900">
                    Confirmar cierre de turno
                  </h3>
                  <p className="text-xs text-slate-500">
                    {activeShift.cashierName} · {activeShift.branchName}
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={isClosingShift}
                onClick={() => setConfirmCloseOpen(false)}
                aria-label="Cancelar cierre de turno"
                className="rounded-md p-1 text-slate-500 hover:bg-slate-100 disabled:opacity-50 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-3.5 p-4">
              <p className="text-xs leading-relaxed text-slate-600">
                ¿Estás seguro de que deseas cerrar el turno actual y guardar este arqueo de caja? Esta acción registrará el cierre definitivo en el historial.
              </p>

              <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs">
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">Ventas en turno</span>
                  <span className="font-mono font-semibold tabular-nums text-slate-900">
                    {activeShiftMetrics.salesCount}
                  </span>
                </div>
                <div className="flex items-center justify-between border-t border-slate-200/80 pt-2">
                  <span className="text-slate-500">Contado en USD ($)</span>
                  <span className="font-mono font-bold tabular-nums text-slate-900">
                    {formatUsd(Number.isFinite(parsedCountedUsd) ? round2(parsedCountedUsd) : 0)}
                  </span>
                </div>
                {liveDiffUsd !== null && (
                  <div className="flex items-center justify-between">
                    <span className="text-slate-500">Diferencia ($)</span>
                    <span className="font-mono tabular-nums">{renderDiffLabel(liveDiffUsd, formatUsd)}</span>
                  </div>
                )}
                <div className="flex items-center justify-between border-t border-slate-200/80 pt-2">
                  <span className="text-slate-500">Contado en Bolívares (Bs)</span>
                  <span className="font-mono font-bold tabular-nums text-[#558B00]">
                    {formatVes(Number.isFinite(parsedCountedVes) ? round2(parsedCountedVes) : 0)}
                  </span>
                </div>
                {liveDiffVes !== null && (
                  <div className="flex items-center justify-between">
                    <span className="text-slate-500">Diferencia (Bs)</span>
                    <span className="font-mono tabular-nums">{renderDiffLabel(liveDiffVes, formatVes)}</span>
                  </div>
                )}
                {closingNote.trim() && (
                  <div className="border-t border-slate-200/80 pt-2">
                    <span className="block text-slate-500">Observaciones</span>
                    <p className="mt-0.5 text-slate-700">{closingNote.trim()}</p>
                  </div>
                )}
              </div>

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  disabled={isClosingShift}
                  onClick={() => setConfirmCloseOpen(false)}
                  className="rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 transition-colors cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  disabled={isClosingShift}
                  onClick={() => void handleConfirmCloseShift()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-60 transition-colors cursor-pointer"
                >
                  <Lock className="h-3.5 w-3.5" />
                  {isClosingShift ? 'Cerrando turno...' : 'Confirmar y cerrar turno'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

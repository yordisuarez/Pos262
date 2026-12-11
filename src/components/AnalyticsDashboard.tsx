import React, { useMemo, useState } from 'react';
import {
  BarChart3,
  Calendar,
  DollarSign,
  TrendingUp,
  Users,
  Warehouse,
  Wallet,
  CreditCard,
  AlertTriangle,
  Receipt,
  Building2,
  X,
} from 'lucide-react';
import type { Branch, Customer, Expense, Product, Sale, Shift } from '../types/pos';
import { InventoryValuationPanel } from './InventoryValuationPanel';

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

interface AnalyticsDashboardProps {
  sales: Sale[];
  products: Product[];
  customers: Customer[];
  branches: Branch[];
  shifts: Shift[];
  expenses: Expense[];
  exchangeRate: number;
  activeBranchId: string;
  isBranchLocked: boolean;
  lockedBranchId?: string;
}

export const AnalyticsDashboard: React.FC<AnalyticsDashboardProps> = ({
  sales,
  products,
  customers,
  branches,
  shifts,
  expenses,
  exchangeRate,
  activeBranchId,
  isBranchLocked,
  lockedBranchId,
}) => {
  const [activeTab, setActiveTab] = useState<'analytics' | 'inventoryReport'>('analytics');
  const [dateFilter, setDateFilter] = useState<'today' | 'week' | 'month' | 'all' | 'range'>('month');
  const [startDate, setStartDate] = useState<string>(() => {
    const d = new Date();
    d.setDate(d.getDate() - 30);
    return d.toISOString().split('T')[0];
  });
  const [endDate, setEndDate] = useState<string>(() => {
    return new Date().toISOString().split('T')[0];
  });
  const [branchFilter, setBranchFilter] = useState<string>(
    isBranchLocked && lockedBranchId ? lockedBranchId : 'all'
  );

  const effectiveBranchFilter = isBranchLocked && lockedBranchId ? lockedBranchId : branchFilter;

  const { periodStartTime, periodEndTime } = useMemo(() => {
    const now = new Date();
    if (dateFilter === 'today') {
      const start = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0).getTime();
      const end = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 59, 59, 999).getTime();
      return { periodStartTime: start, periodEndTime: end };
    }
    if (dateFilter === 'week') {
      const start = now.getTime() - 7 * 24 * 60 * 60 * 1000;
      return { periodStartTime: start, periodEndTime: now.getTime() };
    }
    if (dateFilter === 'month') {
      const start = now.getTime() - 30 * 24 * 60 * 60 * 1000;
      return { periodStartTime: start, periodEndTime: now.getTime() };
    }
    if (dateFilter === 'range') {
      const start = startDate ? new Date(`${startDate}T00:00:00`).getTime() : 0;
      const end = endDate ? new Date(`${endDate}T23:59:59`).getTime() : now.getTime();
      return { periodStartTime: start, periodEndTime: end };
    }
    return { periodStartTime: 0, periodEndTime: Number.MAX_SAFE_INTEGER };
  }, [dateFilter, startDate, endDate]);

  const filteredSales = useMemo(() => {
    return sales.filter((sale) => {
      if (effectiveBranchFilter !== 'all' && sale.branchId !== effectiveBranchFilter) {
        return false;
      }
      const createdMs = new Date(sale.createdAt).getTime();
      if (createdMs < periodStartTime || createdMs > periodEndTime) {
        return false;
      }
      return true;
    });
  }, [sales, effectiveBranchFilter, periodStartTime, periodEndTime]);

  const metrics = useMemo(() => {
    let grossSalesUsd = 0;
    let totalCostUsd = 0;
    let totalReceivableUsd = 0;
    let cashUsdIn = 0;
    let cashVesIn = 0;

    const paymentMethodStats: Record<string, { count: number; totalUsd: number; totalVes: number }> = {
      'Efectivo Divisa $': { count: 0, totalUsd: 0, totalVes: 0 },
      'Efectivo Bs': { count: 0, totalUsd: 0, totalVes: 0 },
      'Pago Móvil': { count: 0, totalUsd: 0, totalVes: 0 },
      'Punto de Venta': { count: 0, totalUsd: 0, totalVes: 0 },
      'Biopago': { count: 0, totalUsd: 0, totalVes: 0 },
      'Binance USDT': { count: 0, totalUsd: 0, totalVes: 0 },
      'Cashea Manual': { count: 0, totalUsd: 0, totalVes: 0 },
      'Crédito': { count: 0, totalUsd: 0, totalVes: 0 },
    };

    const productSalesMap = new Map<string, { qty: number; revenueUsd: number; profitUsd: number }>();

    filteredSales.forEach((sale) => {
      grossSalesUsd = round2(grossSalesUsd + sale.totalUsd);
      totalReceivableUsd = round2(totalReceivableUsd + sale.pendingUsd);

      let saleCostUsd = 0;
      sale.items.forEach((item) => {
        const itemCost = round2(item.costUsd * item.quantity);
        saleCostUsd = round2(saleCostUsd + itemCost);

        const existing = productSalesMap.get(item.productId) || { qty: 0, revenueUsd: 0, profitUsd: 0 };
        const itemRev = round2(item.priceUsd * item.quantity);
        const itemProf = round2(itemRev - itemCost);
        productSalesMap.set(item.productId, {
          qty: existing.qty + item.quantity,
          revenueUsd: round2(existing.revenueUsd + itemRev),
          profitUsd: round2(existing.profitUsd + itemProf),
        });
      });
      totalCostUsd = round2(totalCostUsd + saleCostUsd);

      if (sale.saleType === 'credit' && sale.pendingUsd > 0) {
        paymentMethodStats['Crédito'].count += 1;
        paymentMethodStats['Crédito'].totalUsd = round2(paymentMethodStats['Crédito'].totalUsd + sale.pendingUsd);
        paymentMethodStats['Crédito'].totalVes = round2(paymentMethodStats['Crédito'].totalVes + sale.pendingUsd * exchangeRate);
      }

      let hasCashUsd = false;
      let hasCashVes = false;
      sale.payments.forEach((payment) => {
        let pmKey = payment.method;
        if (pmKey === 'Cashea' || pmKey === 'casheaManual' || pmKey === 'Cashea manual') {
          pmKey = 'Cashea Manual';
        }
        if (!paymentMethodStats[pmKey]) {
          paymentMethodStats[pmKey] = { count: 0, totalUsd: 0, totalVes: 0 };
        }
        paymentMethodStats[pmKey].count += 1;
        paymentMethodStats[pmKey].totalUsd = round2(paymentMethodStats[pmKey].totalUsd + payment.amountUsd);
        paymentMethodStats[pmKey].totalVes = round2(paymentMethodStats[pmKey].totalVes + payment.amountVes);

        if (payment.method === 'Efectivo Divisa $') {
          cashUsdIn = round2(cashUsdIn + payment.amountUsd);
          hasCashUsd = true;
        } else if (payment.method === 'Efectivo Bs') {
          cashVesIn = round2(cashVesIn + payment.amountVes);
          hasCashVes = true;
        }
      });

      if (sale.changeUsd > 0) {
        if (hasCashUsd) {
          cashUsdIn = round2(cashUsdIn - sale.changeUsd);
        } else if (hasCashVes) {
          cashVesIn = round2(cashVesIn - round2(sale.changeUsd * exchangeRate));
        }
      }
    });

    const netProfitUsd = round2(grossSalesUsd - totalCostUsd);
    const netMarginPercent = grossSalesUsd > 0 ? round2((netProfitUsd / grossSalesUsd) * 100) : 0;
    const transactionCount = filteredSales.length;
    const averageTicketUsd = transactionCount > 0 ? round2(grossSalesUsd / transactionCount) : 0;

    const topProducts = Array.from(productSalesMap.entries())
      .map(([productId, data]) => ({
        product: products.find((p) => p.id === productId),
        ...data,
      }))
      .filter((item) => item.product != null)
      .sort((a, b) => b.revenueUsd - a.revenueUsd)
      .slice(0, 5);

    return {
      grossSalesUsd,
      totalCostUsd,
      netProfitUsd,
      netMarginPercent,
      transactionCount,
      averageTicketUsd,
      totalReceivableUsd,
      cashUsdIn,
      cashVesIn,
      paymentMethodStats,
      topProducts,
    };
  }, [filteredSales, products, exchangeRate]);

  const inventoryMetrics = useMemo(() => {
    let totalCostValuationUsd = 0;
    let totalSaleValuationUsd = 0;
    let lowStockCount = 0;

    products.forEach((product) => {
      const stock =
        effectiveBranchFilter === 'all'
          ? Object.values(product.stockByBranch).reduce((a, b) => a + b, 0)
          : product.stockByBranch[effectiveBranchFilter] ?? 0;

      totalCostValuationUsd = round2(totalCostValuationUsd + product.costUsd * stock);
      totalSaleValuationUsd = round2(totalSaleValuationUsd + product.priceUsd * stock);

      const threshold =
        effectiveBranchFilter === 'all'
          ? product.minStock * Math.max(1, branches.length)
          : product.minStock;
      if (stock <= threshold) {
        lowStockCount++;
      }
    });

    return {
      totalCostValuationUsd,
      totalSaleValuationUsd,
      lowStockCount,
    };
  }, [products, effectiveBranchFilter, branches.length]);

  const customersWithBalance = useMemo(() => {
    return customers
      .filter((c) => c.balanceUsd > 0)
      .sort((a, b) => b.balanceUsd - a.balanceUsd);
  }, [customers]);

  const renderAmountPair = (usd: number, vesMultiplier = exchangeRate, isProfit = false) => (
    <div className="flex flex-col">
      <span className={`text-base font-bold tabular-nums ${isProfit ? 'text-[#558B00]' : 'text-slate-900'}`}>
        {formatUsd(usd)}
      </span>
      <span className="text-xs font-semibold text-[#558B00] tabular-nums">
        {formatVes(round2(usd * vesMultiplier))}
      </span>
    </div>
  );

  return (
    <div className="mx-auto max-w-7xl space-y-5 p-4 lg:p-6">
      {/* Top Header & Filters */}
      <div className="flex flex-col gap-4 rounded-xl border border-slate-200 bg-white p-4 sm:flex-row sm:items-center sm:justify-between shadow-xs">
        <div>
          <h1 className="text-base font-bold text-slate-900">Panel de Analítica y Negocio</h1>
          <p className="text-xs text-slate-500">
            {dateFilter === 'range' && startDate && endDate
              ? `Mostrando periodo del ${startDate} al ${endDate}`
              : 'Métricas ejecutivas de ventas, inventario y caja en tiempo real.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Exchange rate badge */}
          <div className="inline-flex items-center gap-1.5 rounded-lg border border-[#84CC16]/40 bg-[#F7FEE7] px-3 py-1.5 text-xs font-bold text-[#3F6212]">
            <span>Tasa: Bs {exchangeRate.toFixed(2)} / $</span>
          </div>

          {/* Branch filter */}
          {!isBranchLocked && (
            <div className="relative">
              <select
                aria-label="Filtrar por sucursal"
                value={branchFilter}
                onChange={(e) => setBranchFilter(e.target.value)}
                className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-800 focus:border-[#76B900] focus:bg-white focus:outline-none cursor-pointer"
              >
                <option value="all">Todas las sucursales</option>
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* Date range filter */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center rounded-lg border border-slate-200 bg-slate-100/70 p-1">
              {(
                [
                  { id: 'today', label: 'Hoy' },
                  { id: 'week', label: '7 días' },
                  { id: 'month', label: '30 días' },
                  { id: 'all', label: 'Todo' },
                  { id: 'range', label: 'Rango' },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setDateFilter(tab.id)}
                  className={`rounded-md px-2.5 py-1 text-xs font-semibold transition-colors cursor-pointer ${
                    dateFilter === tab.id
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {dateFilter === 'range' && (
              <div className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs shadow-xs">
                <span className="font-semibold text-slate-700">Desde:</span>
                <input
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  className="rounded border border-slate-200 bg-slate-50 px-2.5 py-1 font-mono text-xs text-slate-900 focus:border-[#76B900] focus:outline-none"
                />
                <span className="font-semibold text-slate-700">Hasta:</span>
                <input
                  type="date"
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                  className="rounded border border-slate-200 bg-slate-50 px-2.5 py-1 font-mono text-xs text-slate-900 focus:border-[#76B900] focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setDateFilter('month')}
                  title="Cerrar rango"
                  className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Sub-tabs for Analytics vs Inventory Report */}
      <div className="flex items-center gap-2 border-b border-slate-200 pb-3">
        <button
          type="button"
          onClick={() => setActiveTab('analytics')}
          className={`rounded-lg px-4 py-2 text-xs font-bold transition-colors cursor-pointer ${
            activeTab === 'analytics'
              ? 'bg-[#76B900] text-slate-950 shadow-xs'
              : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
          }`}
        >
          Analítica General de Ventas y Caja
        </button>
        <button
          type="button"
          onClick={() => setActiveTab('inventoryReport')}
          className={`rounded-lg px-4 py-2 text-xs font-bold transition-colors cursor-pointer ${
            activeTab === 'inventoryReport'
              ? 'bg-[#76B900] text-slate-950 shadow-xs'
              : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
          }`}
        >
          Reporte Detallado de Inventario y Valuación
        </button>
      </div>

      {activeTab === 'inventoryReport' ? (
        <InventoryValuationPanel
          branches={branches}
          activeBranchId={effectiveBranchFilter}
          exchangeRate={exchangeRate}
          isBranchLocked={isBranchLocked}
        />
      ) : (
        <>
      {/* Executive Business KPIs */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <div className="rounded-xl border border-slate-200 border-l-4 border-l-[#84CC16] bg-white p-4 shadow-xs space-y-1">
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-xs font-semibold">Ventas Brutas</span>
            <DollarSign className="h-4 w-4 text-[#76B900]" />
          </div>
          {renderAmountPair(metrics.grossSalesUsd)}
          <p className="text-[11px] text-slate-400">{metrics.transactionCount} transacciones en el periodo</p>
        </div>

        <div className="rounded-xl border border-slate-200 border-l-4 border-l-[#558B00] bg-white p-4 shadow-xs space-y-1">
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-xs font-semibold">Ganancia Neta</span>
            <TrendingUp className="h-4 w-4 text-[#558B00]" />
          </div>
          {renderAmountPair(metrics.netProfitUsd, exchangeRate, true)}
          <p className="text-[11px] text-[#558B00] font-medium">Margen: {metrics.netMarginPercent}%</p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs space-y-1">
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-xs font-semibold">Ticket Promedio</span>
            <Receipt className="h-4 w-4 text-slate-400" />
          </div>
          {renderAmountPair(metrics.averageTicketUsd)}
          <p className="text-[11px] text-slate-400">Por venta realizada</p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs space-y-1">
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-xs font-semibold">Créditos por Cobrar</span>
            <CreditCard className="h-4 w-4 text-amber-600" />
          </div>
          {renderAmountPair(metrics.totalReceivableUsd)}
          <p className="text-[11px] text-amber-700 font-medium">
            {customersWithBalance.length} clientes con saldo pendiente
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs space-y-1 sm:col-span-2 lg:col-span-1">
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-xs font-semibold">Valoración Inventario</span>
            <Warehouse className="h-4 w-4 text-slate-400" />
          </div>
          {renderAmountPair(inventoryMetrics.totalSaleValuationUsd)}
          <p className="text-[11px] text-slate-400">
            Costo: {formatUsd(inventoryMetrics.totalCostValuationUsd)}
          </p>
        </div>
      </div>

      {/* Cash Drawer & Payment Methods Breakdown */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs space-y-4 lg:col-span-2">
          <div className="flex items-center justify-between border-b border-slate-200 pb-3">
            <div className="flex items-center gap-2">
              <Wallet className="h-4 w-4 text-[#76B900]" />
              <h2 className="text-sm font-bold text-slate-900">Desglose por Método de Pago</h2>
            </div>
            <span className="text-xs font-semibold text-slate-500 tabular-nums">
              Ingresos del periodo
            </span>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {Object.entries(metrics.paymentMethodStats).map(([methodName, stat]) => (
              <div key={methodName} className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 flex items-center justify-between">
                <div>
                  <p className="text-xs font-bold text-slate-900">{methodName}</p>
                  <p className="text-[11px] text-slate-500">{stat.count} operaciones</p>
                </div>
                <div className="text-right">
                  <p className="text-xs font-bold text-slate-900 tabular-nums">{formatUsd(stat.totalUsd)}</p>
                  <p className="text-[11px] font-semibold text-[#558B00] tabular-nums">{formatVes(stat.totalVes)}</p>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Expected Cash in Drawer */}
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
          <div className="border-b border-slate-200 pb-3">
            <h2 className="text-sm font-bold text-slate-900">Efectivo Esperado en Caja</h2>
            <p className="text-xs text-slate-500">Dinero físico recolectado en ventas</p>
          </div>

          <div className="space-y-3">
            <div className="rounded-lg border border-[#84CC16]/30 bg-[#F7FEE7] p-3.5 space-y-1">
              <p className="text-xs font-semibold text-[#3F6212]">Efectivo Divisa ($) neto</p>
              <p className="text-lg font-bold text-slate-900 tabular-nums">{formatUsd(metrics.cashUsdIn)}</p>
            </div>

            <div className="rounded-lg border border-[#558B00]/30 bg-[#F7FEE7]/60 p-3.5 space-y-1">
              <p className="text-xs font-semibold text-[#3F6212]">Efectivo Bolívares (Bs) neto</p>
              <p className="text-lg font-bold text-[#558B00] tabular-nums">{formatVes(metrics.cashVesIn)}</p>
            </div>

            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs text-slate-600">
              <p className="font-semibold text-slate-800">Nota de arqueo:</p>
              <p className="mt-0.5">Incluye cobros en efectivo menos vueltos entregados durante el turno/periodo.</p>
            </div>
          </div>
        </div>
      </div>

      {/* Inventory & Customer Insights */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        {/* Top Selling Products */}
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
          <div className="flex items-center justify-between border-b border-slate-200 pb-3">
            <div className="flex items-center gap-2">
              <TrendingUp className="h-4 w-4 text-[#76B900]" />
              <h2 className="text-sm font-bold text-slate-900">Productos Más Vendidos</h2>
            </div>
            {inventoryMetrics.lowStockCount > 0 && (
              <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-bold text-amber-800 border border-amber-200">
                <AlertTriangle className="h-3 w-3" />
                {inventoryMetrics.lowStockCount} alertas de stock bajo
              </span>
            )}
          </div>

          {metrics.topProducts.length === 0 ? (
            <p className="py-6 text-center text-xs text-slate-500">
              No hay ventas registradas en este periodo.
            </p>
          ) : (
            <div className="space-y-2.5">
              {metrics.topProducts.map((item, idx) => (
                <div key={item.product?.id || idx} className="flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50/70 p-3 text-xs">
                  <div>
                    <p className="font-bold text-slate-900">{item.product?.name}</p>
                    <p className="text-[11px] text-slate-500">
                      Cantidad vendida: {item.qty} un · Ganancia: {formatUsd(item.profitUsd)}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="font-bold text-slate-900 tabular-nums">{formatUsd(item.revenueUsd)}</p>
                    <p className="text-[11px] font-semibold text-[#558B00] tabular-nums">
                      {formatVes(round2(item.revenueUsd * exchangeRate))}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Customers with Accounts Receivable */}
        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-xs space-y-4">
          <div className="flex items-center justify-between border-b border-slate-200 pb-3">
            <div className="flex items-center gap-2">
              <Users className="h-4 w-4 text-[#76B900]" />
              <h2 className="text-sm font-bold text-slate-900">Cuentas por Cobrar de Clientes</h2>
            </div>
            <span className="text-xs font-semibold text-slate-500 tabular-nums">
              Total: {formatUsd(metrics.totalReceivableUsd)}
            </span>
          </div>

          {customersWithBalance.length === 0 ? (
            <p className="py-6 text-center text-xs text-slate-500">
              No hay clientes con saldos pendientes de crédito.
            </p>
          ) : (
            <div className="max-h-72 overflow-y-auto space-y-2.5 pr-1">
              {customersWithBalance.map((cust) => (
                <div key={cust.id} className="flex items-center justify-between rounded-lg border border-slate-200 bg-slate-50/70 p-3 text-xs">
                  <div>
                    <p className="font-bold text-slate-900">{cust.name}</p>
                    <p className="text-[11px] text-slate-500">
                      {cust.phone || 'Sin teléfono'} {cust.documentId ? `· ${cust.documentId}` : ''}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="font-bold text-amber-700 tabular-nums">{formatUsd(cust.balanceUsd)}</p>
                    <p className="text-[11px] font-semibold text-[#558B00] tabular-nums">
                      {formatVes(round2(cust.balanceUsd * exchangeRate))}
                    </p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
        </>
      )}
    </div>
  );
};

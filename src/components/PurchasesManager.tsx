import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  Building2,
  CheckCircle2,
  DollarSign,
  Download,
  FileSpreadsheet,
  MessageCircle,
  PackagePlus,
  Plus,
  Scale,
  Search,
  ShoppingCart,
  Trash2,
  Truck,
  Wallet,
  X,
} from 'lucide-react';
import type { Branch, CurrencyMode, Product, SupplierQuote } from '../types/pos';
import { PurchaseLotManager } from './PurchaseLotManager';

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

interface PurchasesManagerProps {
  products: Product[];
  branches: Branch[];
  activeBranchId: string;
  exchangeRate: number;
  currency: CurrencyMode;
  supplierQuotes: SupplierQuote[];
  isBranchLocked?: boolean;
  onAddSupplierQuote: (params: {
    supplierName: string;
    supplierPhone?: string;
    productId: string;
    productName: string;
    productSku: string;
    bulkCostUsd: number;
    unitsPerBulk: number;
    notes?: string;
  }) => Promise<void>;
  onDeleteSupplierQuote: (quoteId: string) => Promise<void>;
  onCreateProduct: (params: {
    name: string;
    sku: string;
    category: string;
    unit: string;
    minStock: number;
    costUsd: number;
    priceUsd: number;
    taxExempt: boolean;
    stockByBranch: Record<string, number>;
  }) => Promise<any>;
  cashier: { id: string; name: string };
  onLotConfirmed: () => Promise<void>;
  onLoadStock: (params: {
    branchId: string;
    productId: string;
    quantity: number;
    notes?: string;
  }) => Promise<void>;
}

interface OrderItem {
  quoteId: string;
  productId: string;
  productName: string;
  supplierName: string;
  presentation: string;
  bulkCostUsd: number;
  unitsPerBulk: number;
  quantity: string;
}

export const PurchasesManager: React.FC<PurchasesManagerProps> = ({
  products,
  branches,
  activeBranchId,
  exchangeRate,
  currency,
  supplierQuotes,
  isBranchLocked = false,
  onAddSupplierQuote,
  onDeleteSupplierQuote,
  onCreateProduct,
  cashier,
  onLotConfirmed,
  onLoadStock,
}) => {
  const [activeTab, setActiveTab] = useState<'lot' | 'comparator' | 'builder'>('lot');

  // Comparator & Supplier DB state
  const [supplierFilter, setSupplierFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [newSupplierModalOpen, setNewSupplierModalOpen] = useState<boolean>(false);
  
  // Product input fields with free text & autocomplete
  const [productNameInput, setProductNameInput] = useState<string>('');
  const [supplierNameInput, setSupplierNameInput] = useState<string>('');
  const [supplierPhoneInput, setSupplierPhoneInput] = useState<string>('');
  const [presentationInput, setPresentationInput] = useState<string>('Bulto x 24');
  const [bulkCostInput, setBulkCostInput] = useState<string>('');
  const [unitsPerBulkInput, setUnitsPerBulkInput] = useState<string>('24');
  const [createInPosCatalog, setCreateInPosCatalog] = useState<boolean>(false);
  const [quoteNotesInput, setQuoteNotesInput] = useState<string>('');
  const [quoteFeedback, setQuoteFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // Order Builder state
  const [orderItems, setOrderItems] = useState<OrderItem[]>([]);
  const [paymentCurrency, setPaymentCurrency] = useState<CurrencyMode>('USD');
  const [discountPercent, setDiscountPercent] = useState<string>('0');
  const [targetBranchId, setTargetBranchId] = useState<string>(activeBranchId);
  const [orderFeedback, setOrderFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [ingestingStock, setIngestingStock] = useState<boolean>(false);

  const operationalBranches = useMemo(() => {
    const active = branches.filter((b) => b.isActive);
    const pool = active.length > 0 ? active : branches;
    if (isBranchLocked) {
      const assigned = pool.filter((b) => b.id === activeBranchId);
      return assigned.length > 0 ? assigned : pool.slice(0, 1);
    }
    return pool;
  }, [branches, isBranchLocked, activeBranchId]);

  const uniqueSuppliers = useMemo(() => {
    return Array.from(new Set(supplierQuotes.map((q) => q.supplierName))).sort();
  }, [supplierQuotes]);

  const filteredQuotes = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return supplierQuotes.filter((quote) => {
      if (supplierFilter !== 'all' && quote.supplierName !== supplierFilter) return false;
      if (!q) return true;
      return (
        quote.productName.toLowerCase().includes(q) ||
        quote.productSku.toLowerCase().includes(q) ||
        quote.supplierName.toLowerCase().includes(q) ||
        (quote.notes && quote.notes.toLowerCase().includes(q))
      );
    });
  }, [supplierQuotes, supplierFilter, searchQuery]);

  const productMarketComparison = useMemo(() => {
    const map = new Map<string, SupplierQuote[]>();
    supplierQuotes.forEach((quote) => {
      const list = map.get(quote.productId) || [];
      list.push(quote);
      map.set(quote.productId, list);
    });
    return map;
  }, [supplierQuotes]);

  const handleCreateQuote = async (e: React.FormEvent) => {
    e.preventDefault();
    setQuoteFeedback(null);

    const nameClean = productNameInput.trim();
    const supClean = supplierNameInput.trim();
    const cost = parseFloat(bulkCostInput.replace(',', '.'));
    const units = parseFloat(unitsPerBulkInput.replace(',', '.')) || 1;

    if (!nameClean) {
      setQuoteFeedback({ type: 'err', text: 'Ingresa el nombre del producto.' });
      return;
    }
    if (!supClean) {
      setQuoteFeedback({ type: 'err', text: 'Ingresa el nombre del proveedor.' });
      return;
    }
    if (!Number.isFinite(cost) || cost <= 0) {
      setQuoteFeedback({ type: 'err', text: 'Ingresa un costo válido.' });
      return;
    }

    try {
      // Check if product exists in catalog or match by name
      let matchedProduct = products.find((p) => p.name.toLowerCase() === nameClean.toLowerCase());
      let productId = matchedProduct?.id;
      let productSku = matchedProduct?.sku || `SKU-${Math.floor(1000 + Math.random() * 9000)}`;

      if (!matchedProduct && createInPosCatalog) {
        const unitCostCalc = round2(cost / Math.max(1, units));
        const newProd = await onCreateProduct({
          name: nameClean,
          sku: productSku,
          category: 'General',
          unit: 'und',
          minStock: 5,
          costUsd: unitCostCalc,
          priceUsd: round2(unitCostCalc * 1.3),
          taxExempt: false,
          stockByBranch: {},
        });
        if (newProd && newProd.id) {
          productId = newProd.id;
          productSku = newProd.sku;
        }
      }

      if (!productId) {
        productId = `free-prod-${Date.now()}`;
      }

      await onAddSupplierQuote({
        supplierName: supClean,
        supplierPhone: supplierPhoneInput.trim() || undefined,
        productId,
        productName: nameClean,
        productSku,
        bulkCostUsd: cost,
        unitsPerBulk: units,
        notes: [presentationInput, quoteNotesInput].filter(Boolean).join(' · ') || undefined,
      });

      setQuoteFeedback({ type: 'ok', text: 'Referencia de precio guardada exitosamente.' });
      setBulkCostInput('');
      setQuoteNotesInput('');
      setProductNameInput('');
      setTimeout(() => {
        setNewSupplierModalOpen(false);
        setQuoteFeedback(null);
      }, 600);
    } catch (err: any) {
      setQuoteFeedback({ type: 'err', text: err?.message || 'No se pudo guardar la referencia.' });
    }
  };

  const addQuoteToOrder = (quote: SupplierQuote) => {
    const existingIdx = orderItems.findIndex((item) => item.quoteId === quote.id);
    if (existingIdx >= 0) {
      const updated = [...orderItems];
      const cur = parseFloat(updated[existingIdx].quantity) || 0;
      updated[existingIdx].quantity = String(cur + 1);
      setOrderItems(updated);
    } else {
      setOrderItems([
        ...orderItems,
        {
          quoteId: quote.id,
          productId: quote.productId,
          productName: quote.productName,
          supplierName: quote.supplierName,
          presentation: quote.notes || `${quote.unitsPerBulk} un`,
          bulkCostUsd: quote.bulkCostUsd,
          unitsPerBulk: quote.unitsPerBulk,
          quantity: '1',
        },
      ]);
    }
    setActiveTab('builder');
  };

  const updateOrderItemQty = (index: number, val: string) => {
    const updated = [...orderItems];
    updated[index].quantity = val;
    setOrderItems(updated);
  };

  const removeOrderItem = (index: number) => {
    setOrderItems(orderItems.filter((_, i) => i !== index));
  };

  const orderCalculations = useMemo(() => {
    let subtotalUsd = 0;
    orderItems.forEach((item) => {
      const qty = parseFloat(item.quantity.replace(',', '.')) || 0;
      subtotalUsd = round2(subtotalUsd + qty * item.bulkCostUsd);
    });

    const discPct = Math.max(0, Math.min(100, parseFloat(discountPercent.replace(',', '.')) || 0));
    const discountUsd = round2((subtotalUsd * discPct) / 100);
    const totalUsd = round2(Math.max(0, subtotalUsd - discountUsd));
    const totalVes = round2(totalUsd * exchangeRate);

    return {
      subtotalUsd,
      discountUsd,
      totalUsd,
      totalVes,
    };
  }, [orderItems, discountPercent, exchangeRate]);

  const handleSendWhatsApp = () => {
    if (orderItems.length === 0) {
      setOrderFeedback({ type: 'err', text: 'Agrega al menos un producto al pedido.' });
      return;
    }

    const lines = [
      ...orderItems.map((item) => {
        const qty = parseFloat(item.quantity.replace(',', '.')) || 0;
        const totalRef = round2(qty * item.bulkCostUsd);
        return `${qty} ${item.presentation || 'und'} ${item.productName} — Ref: ${formatUsd(totalRef)}`;
      }),
      `Total: ${formatUsd(orderCalculations.totalUsd)}`,
    ];

    const text = encodeURIComponent(lines.join('\n'));
    window.open(`https://wa.me/?text=${text}`, '_blank');
  };

  const handleIngestToStock = async () => {
    if (orderItems.length === 0) {
      setOrderFeedback({ type: 'err', text: 'No hay productos en el pedido para ingresar.' });
      return;
    }

    try {
      setIngestingStock(true);
      setOrderFeedback(null);

      for (const item of orderItems) {
        const qty = parseFloat(item.quantity.replace(',', '.')) || 0;
        const totalUnits = round2(qty * item.unitsPerBulk);
        if (totalUnits > 0) {
          await onLoadStock({
            branchId: targetBranchId,
            productId: item.productId,
            quantity: totalUnits,
            notes: `Ingreso compra (${item.supplierName}): ${qty} × ${item.presentation}`,
          });
        }
      }

      setOrderFeedback({ type: 'ok', text: '¡Mercancía ingresada y sumada al stock exitosamente!' });
      setOrderItems([]);
    } catch (err: any) {
      setOrderFeedback({ type: 'err', text: err?.message || 'Error al ingresar al stock.' });
    } finally {
      setIngestingStock(false);
    }
  };

  return (
    <div className="mx-auto max-w-7xl space-y-5 p-4 lg:p-6">
      {/* Top Header */}
      <div className="flex flex-col gap-4 rounded-xl border border-slate-200 bg-white p-4 sm:flex-row sm:items-center sm:justify-between shadow-xs">
        <div>
          <h1 className="text-base font-bold text-slate-900">Módulo de Compras y Proveedores</h1>
          <p className="text-xs text-slate-500">
            Comparador de precios, armador de pedidos flexible e ingreso directo al inventario.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setActiveTab('lot')}
            className={`rounded-lg px-4 py-2 text-xs font-bold transition-colors cursor-pointer ${
              activeTab === 'lot'
                ? 'bg-[#76B900] text-slate-950 shadow-xs'
                : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
            }`}
          >
            Nuevo lote / Facturas
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('comparator')}
            className={`rounded-lg px-4 py-2 text-xs font-bold transition-colors cursor-pointer ${
              activeTab === 'comparator'
                ? 'bg-[#76B900] text-slate-950 shadow-xs'
                : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
            }`}
          >
            Base de Proveedores ({supplierQuotes.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('builder')}
            className={`relative rounded-lg px-4 py-2 text-xs font-bold transition-colors cursor-pointer ${
              activeTab === 'builder'
                ? 'bg-[#76B900] text-slate-950 shadow-xs'
                : 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-50'
            }`}
          >
            Armador de Pedidos
            {orderItems.length > 0 && (
              <span className="absolute -top-1.5 -right-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-red-600 text-[10px] font-bold text-white shadow-xs">
                {orderItems.length}
              </span>
            )}
          </button>
        </div>
      </div>

      {activeTab === 'lot' ? (
        <PurchaseLotManager
          products={products}
          branches={operationalBranches}
          activeBranchId={activeBranchId}
          isBranchLocked={isBranchLocked}
          cashier={cashier}
          exchangeRate={exchangeRate}
          supplierNames={supplierQuotes.map((q) => q.supplierName)}
          onConfirmed={onLotConfirmed}
        />
      ) : activeTab === 'comparator' ? (
        <div className="space-y-4">
          {/* Filters & Actions */}
          <div className="flex flex-col gap-3 rounded-xl border border-slate-200 bg-white p-4 sm:flex-row sm:items-center sm:justify-between shadow-xs">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" />
                <input
                  type="text"
                  placeholder="Buscar por producto, SKU o proveedor..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="rounded-lg border border-slate-200 bg-slate-50 pl-9 pr-3 py-1.5 text-xs text-slate-900 focus:border-[#76B900] focus:bg-white focus:outline-none w-64"
                />
              </div>

              <select
                aria-label="Filtrar por proveedor"
                value={supplierFilter}
                onChange={(e) => setSupplierFilter(e.target.value)}
                className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-800 focus:border-[#76B900] focus:bg-white focus:outline-none cursor-pointer"
              >
                <option value="all">Todos los proveedores</option>
                {uniqueSuppliers.map((sup) => (
                  <option key={sup} value={sup}>
                    {sup}
                  </option>
                ))}
              </select>
            </div>

            <button
              type="button"
              onClick={() => setNewSupplierModalOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#84CC16] px-3.5 py-2 text-xs font-bold text-slate-950 hover:bg-[#76B900] transition-colors cursor-pointer shadow-xs"
            >
              <Plus className="h-4 w-4" />
              Registrar Referencia / Precio
            </button>
          </div>

          {/* Quotes Table */}
          <div className="rounded-xl border border-slate-200 bg-white shadow-xs overflow-hidden">
            <div className="border-b border-slate-200 px-4 py-3">
              <h2 className="text-sm font-bold text-slate-950">Comparador de Mercado y Precios de Proveedores</h2>
              <p className="text-xs text-slate-500">Historial de cotizaciones y costos por presentación</p>
            </div>

            {filteredQuotes.length === 0 ? (
              <p className="py-12 text-center text-xs text-slate-500">
                No hay referencias de precios registradas con este filtro.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-700">
                    <tr>
                      <th className="px-4 py-2.5">Producto</th>
                      <th className="px-4 py-2.5">Proveedor</th>
                      <th className="px-4 py-2.5">Presentación</th>
                      <th className="px-4 py-2.5 text-right">Costo Presentación ($)</th>
                      <th className="px-4 py-2.5 text-right">Costo Unitario ($)</th>
                      <th className="px-4 py-2.5">Notas</th>
                      <th className="px-4 py-2.5 text-right">Acciones</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredQuotes.map((quote) => {
                      const allForProduct = productMarketComparison.get(quote.productId) || [];
                      const bestUnitCost = Math.min(...allForProduct.map((q) => q.unitCostUsd));
                      const isBestPrice = quote.unitCostUsd <= bestUnitCost && allForProduct.length > 1;

                      return (
                        <tr key={quote.id} className="hover:bg-slate-50/60">
                          <td className="px-4 py-3">
                            <p className="font-bold text-slate-900">{quote.productName}</p>
                            <span className="font-mono text-[11px] text-slate-500">{quote.productSku}</span>
                          </td>
                          <td className="px-4 py-3 font-semibold text-slate-800">{quote.supplierName}</td>
                          <td className="px-4 py-3 text-slate-600">{quote.notes || `${quote.unitsPerBulk} unds`}</td>
                          <td className="px-4 py-3 text-right font-mono font-bold text-slate-900">
                            {formatUsd(quote.bulkCostUsd)}
                          </td>
                          <td className="px-4 py-3 text-right font-mono font-bold">
                            <span className={isBestPrice ? 'text-[#3F6212] bg-[#F7FEE7] px-2 py-0.5 rounded border border-[#84CC16]/40' : 'text-slate-900'}>
                              {formatUsd(quote.unitCostUsd)}
                            </span>
                            {isBestPrice && <span className="ml-1 text-[10px] text-[#3F6212] font-semibold">⭐ Mejor precio</span>}
                          </td>
                          <td className="px-4 py-3 text-slate-500 max-w-xs truncate">{quote.notes || '—'}</td>
                          <td className="px-4 py-3 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => addQuoteToOrder(quote)}
                                className="inline-flex items-center gap-1 rounded border border-[#84CC16]/50 bg-[#F7FEE7] px-2 py-1 text-[11px] font-bold text-[#3F6212] hover:bg-[#EEFCD3] cursor-pointer"
                                title="Agregar al armador de pedidos"
                              >
                                <ShoppingCart className="h-3 w-3" />
                                Pedir
                              </button>
                              <button
                                type="button"
                                onClick={() => void onDeleteSupplierQuote(quote.id)}
                                aria-label="Eliminar cotización"
                                className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600 cursor-pointer"
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          {/* Order Builder Control Bar */}
          <div className="flex flex-col gap-4 rounded-xl border border-slate-200 bg-white p-4 sm:flex-row sm:items-center sm:justify-between shadow-xs">
            <div className="flex flex-wrap items-center gap-3">
              <div>
                <label className="block text-[11px] font-semibold text-slate-600">Sucursal para recepción</label>
                <select
                  aria-label="Sucursal para recepción"
                  value={targetBranchId}
                  disabled={isBranchLocked}
                  onChange={(e) => setTargetBranchId(e.target.value)}
                  className="mt-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-900 focus:border-[#76B900] focus:bg-white focus:outline-none disabled:opacity-75"
                >
                  {operationalBranches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name} ({b.code})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-600">Moneda de Pago</label>
                <select
                  aria-label="Moneda de Pago"
                  value={paymentCurrency}
                  onChange={(e) => setPaymentCurrency(e.target.value as CurrencyMode)}
                  className="mt-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-900 focus:border-[#76B900] focus:bg-white focus:outline-none"
                >
                  <option value="USD">Dólares ($)</option>
                  <option value="VES">Bolívares (Bs)</option>
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-slate-600">Descuento (%)</label>
                <input
                  type="number"
                  min="0"
                  max="100"
                  step="any"
                  value={discountPercent}
                  onChange={(e) => setDiscountPercent(e.target.value)}
                  className="mt-1 w-24 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-mono text-xs font-bold text-slate-900 focus:border-[#76B900] focus:bg-white focus:outline-none"
                />
              </div>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleSendWhatsApp}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#25D366] px-4 py-2 text-xs font-bold text-white hover:bg-[#20ba5a] transition-colors cursor-pointer shadow-xs"
              >
                <MessageCircle className="h-4 w-4" />
                Enviar pedido por WhatsApp
              </button>
              <button
                type="button"
                disabled={ingestingStock || orderItems.length === 0}
                onClick={() => void handleIngestToStock()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#84CC16] px-4 py-2 text-xs font-bold text-slate-950 hover:bg-[#76B900] disabled:opacity-50 transition-colors cursor-pointer shadow-xs"
              >
                <PackagePlus className="h-4 w-4" />
                {ingestingStock ? 'Ingresando...' : 'Ingresar al Stock'}
              </button>
            </div>
          </div>

          {/* Order Items Table */}
          <div className="rounded-xl border border-slate-200 bg-white shadow-xs overflow-hidden">
            <div className="border-b border-slate-200 px-4 py-3 flex items-center justify-between">
              <div>
                <h2 className="text-sm font-bold text-slate-950">Armador de Pedido de Compra</h2>
                <p className="text-xs text-slate-500">Cálculo por presentación seleccionada</p>
              </div>
              <span className="text-xs font-semibold text-slate-700 bg-slate-100 px-2.5 py-1 rounded-full">
                {orderItems.length} ítems en orden
              </span>
            </div>

            {orderItems.length === 0 ? (
              <div className="py-16 text-center space-y-2">
                <ShoppingCart className="mx-auto h-8 w-8 text-slate-300" />
                <p className="text-xs text-slate-500">No hay productos en el armador de pedidos.</p>
                <button
                  type="button"
                  onClick={() => setActiveTab('comparator')}
                  className="inline-flex items-center gap-1 text-xs font-bold text-[#558B00] hover:underline cursor-pointer"
                >
                  + Ir al comparador para agregar productos
                </button>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-700">
                    <tr>
                      <th className="px-4 py-2.5">Producto</th>
                      <th className="px-4 py-2.5">Proveedor</th>
                      <th className="px-4 py-2.5">Presentación</th>
                      <th className="px-4 py-2.5 text-right">Costo Pres. ($)</th>
                      <th className="px-4 py-2.5 text-center w-32">Cantidad</th>
                      <th className="px-4 py-2.5 text-right">Subtotal ($)</th>
                      <th className="px-4 py-2.5 text-right">Acción</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {orderItems.map((item, idx) => {
                      const qty = parseFloat(item.quantity.replace(',', '.')) || 0;
                      const subUsd = round2(qty * item.bulkCostUsd);

                      return (
                        <tr key={`${item.quoteId}-${idx}`} className="hover:bg-slate-50/60">
                          <td className="px-4 py-3 font-bold text-slate-900">{item.productName}</td>
                          <td className="px-4 py-3 text-slate-700 font-medium">{item.supplierName}</td>
                          <td className="px-4 py-3 text-slate-500">{item.presentation}</td>
                          <td className="px-4 py-3 text-right font-mono text-slate-900">{formatUsd(item.bulkCostUsd)}</td>
                          <td className="px-4 py-3 text-center">
                            <input
                              type="number"
                              min="0"
                              step="any"
                              value={item.quantity}
                              onChange={(e) => updateOrderItemQty(idx, e.target.value)}
                              className="w-24 rounded-md border border-slate-200 bg-white px-2 py-1 font-mono text-xs font-bold text-center text-slate-900 focus:border-[#76B900] focus:outline-none"
                            />
                          </td>
                          <td className="px-4 py-3 text-right font-mono font-bold text-slate-900">{formatUsd(subUsd)}</td>
                          <td className="px-4 py-3 text-right">
                            <button
                              type="button"
                              onClick={() => removeOrderItem(idx)}
                              aria-label="Quitar ítem"
                              className="rounded p-1 text-slate-400 hover:bg-red-50 hover:text-red-600 cursor-pointer"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {orderItems.length > 0 && (
              <div className="border-t border-slate-200 bg-slate-50/80 p-4 space-y-2 text-right font-mono">
                <div className="text-xs text-slate-600">
                  Subtotal: <span className="font-bold text-slate-900">{formatUsd(orderCalculations.subtotalUsd)}</span>
                </div>
                {orderCalculations.discountUsd > 0 && (
                  <div className="text-xs text-emerald-700">
                    Descuento ({discountPercent}%): <span className="font-bold">-{formatUsd(orderCalculations.discountUsd)}</span>
                  </div>
                )}
                <div className="text-sm font-bold text-slate-950 border-t border-slate-200 pt-2">
                  Total Neto: <span className="text-[#558B00]">{formatUsd(orderCalculations.totalUsd)}</span>{' '}
                  <span className="text-xs text-slate-500">({formatVes(orderCalculations.totalVes)})</span>
                </div>
              </div>
            )}
          </div>

          {orderFeedback && (
            <p
              className={`flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium ${
                orderFeedback.type === 'ok'
                  ? 'border-[#84CC16]/40 bg-[#F7FEE7] text-[#3F6212]'
                  : 'border-red-200 bg-red-50 text-red-700'
              }`}
            >
              {orderFeedback.type === 'ok' && <CheckCircle2 className="h-4 w-4 shrink-0 text-[#76B900]" />}
              {orderFeedback.text}
            </p>
          )}
        </div>
      )}

      {/* New Supplier / Quote Modal */}
      {newSupplierModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-3 sm:p-4">
          <div className="flex max-h-[92vh] w-full max-w-lg flex-col overflow-hidden rounded-xl border border-slate-200 bg-white shadow-2xl">
            <div className="flex items-center justify-between border-b border-slate-200 px-4 py-3">
              <div className="flex items-center gap-2">
                <Truck className="h-4 w-4 text-[#76B900]" />
                <div>
                  <h3 className="text-sm font-bold text-slate-900">Registrar Referencia de Proveedor</h3>
                  <p className="text-xs text-slate-500">Búsqueda o creación libre de producto</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setNewSupplierModalOpen(false)}
                aria-label="Cerrar"
                className="rounded-md p-1 text-slate-500 hover:bg-slate-100 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleCreateQuote} className="flex-1 overflow-y-auto p-4 space-y-3.5">
              <div>
                <label className="block text-xs font-semibold text-slate-700">Producto (Autocompletado o Nombre Libre) *</label>
                <input
                  type="text"
                  required
                  list="catalog-products-list"
                  placeholder="Escribe nombre de producto o selecciona..."
                  value={productNameInput}
                  onChange={(e) => setProductNameInput(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-900 focus:border-[#76B900] focus:bg-white focus:outline-none"
                />
                <datalist id="catalog-products-list">
                  {products.map((p) => (
                    <option key={p.id} value={p.name} />
                  ))}
                </datalist>
              </div>

              <div className="flex items-center gap-2">
                <input
                  type="checkbox"
                  id="create-in-pos"
                  checked={createInPosCatalog}
                  onChange={(e) => setCreateInPosCatalog(e.target.checked)}
                  className="h-3.5 w-3.5 rounded border-slate-300 accent-[#76B900]"
                />
                <label htmlFor="create-in-pos" className="text-xs font-medium text-slate-700 cursor-pointer select-none">
                  También crear este producto en el catálogo POS si es nuevo
                </label>
              </div>

              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-semibold text-slate-700">Nombre del Proveedor *</label>
                  <input
                    type="text"
                    required
                    placeholder="Ej: Distribuidora Central C.A."
                    value={supplierNameInput}
                    onChange={(e) => setSupplierNameInput(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-900 focus:border-[#76B900] focus:bg-white focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700">Teléfono / WhatsApp (opcional)</label>
                  <input
                    type="tel"
                    placeholder="Ej: 0412-5551234"
                    value={supplierPhoneInput}
                    onChange={(e) => setSupplierPhoneInput(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-900 focus:border-[#76B900] focus:bg-white focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700">Presentación *</label>
                  <input
                    type="text"
                    required
                    placeholder="Ej: Caja, Bulto, Media, Docena"
                    value={presentationInput}
                    onChange={(e) => setPresentationInput(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-900 focus:border-[#76B900] focus:bg-white focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700">Costo Total ($) *</label>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    required
                    placeholder="0.00"
                    value={bulkCostInput}
                    onChange={(e) => setBulkCostInput(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-mono text-xs font-bold text-slate-900 focus:border-[#76B900] focus:bg-white focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700">Unidades Equiv. *</label>
                  <input
                    type="number"
                    min="1"
                    step="any"
                    required
                    placeholder="Ej: 24, 12, 1"
                    value={unitsPerBulkInput}
                    onChange={(e) => setUnitsPerBulkInput(e.target.value)}
                    className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 font-mono text-xs font-bold text-slate-900 focus:border-[#76B900] focus:bg-white focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700">Nota adicional (opcional)</label>
                <input
                  type="text"
                  placeholder="Ej: Entrega a domicilio o condiciones"
                  value={quoteNotesInput}
                  onChange={(e) => setQuoteNotesInput(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs text-slate-900 focus:border-[#76B900] focus:bg-white focus:outline-none"
                />
              </div>

              {quoteFeedback && (
                <p
                  className={`flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium ${
                    quoteFeedback.type === 'ok'
                      ? 'border-[#84CC16]/40 bg-[#F7FEE7] text-[#3F6212]'
                      : 'border-red-200 bg-red-50 text-red-700'
                  }`}
                >
                  {quoteFeedback.type === 'ok' && <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#76B900]" />}
                  {quoteFeedback.text}
                </p>
              )}

              <div className="flex items-center justify-end gap-2 border-t border-slate-200 pt-3">
                <button
                  type="button"
                  onClick={() => setNewSupplierModalOpen(false)}
                  className="rounded-lg border border-slate-200 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#84CC16] px-4 py-1.5 text-xs font-bold text-slate-950 hover:bg-[#76B900] transition-colors cursor-pointer"
                >
                  Guardar referencia
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

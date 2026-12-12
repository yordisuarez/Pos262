import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Camera, CheckCircle2, Layers, Plus, Trash2, Truck, X } from 'lucide-react';
import type { Branch, Product, StockTransfer } from '../types/pos';
import { db } from '../db/posDb';
import { buildSyncQueueItem } from '../services/syncQueue';
import { generateSku } from '../utils/skuGenerator';
import {
  allocateTransport, createConfirmGuard, findLotProductMatch, groupLotLines,
  makeLotNumber, normalizeInvoiceName, round2, round4, weightedAverageCost,
} from '../utils/purchaseLot';

interface Props {
  products: Product[];
  branches: Branch[];
  activeBranchId: string;
  isBranchLocked?: boolean;
  cashier: { id: string; name: string };
  onConfirmed: () => Promise<void>;
}

interface LotLine {
  id: string;
  name: string;
  sku: string;
  category: string;
  quantity: string;
  unitCostUsd: string;
  salePriceUsd: string;
  manualTransportUsd: string;
  decision: 'undecided' | 'accept' | 'reject';
  matchedProductId: string;
}

interface Photo { id: string; name: string; url: string }

const ALIAS_KEY = 'pos262_invoice_aliases_v1';
const num = (value: string) => parseFloat(value.replace(',', '.')) || 0;
const money = (value: number) => `$${value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const newLine = (): LotLine => ({
  id: `line-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
  name: '', sku: '', category: 'General', quantity: '1', unitCostUsd: '',
  salePriceUsd: '', manualTransportUsd: '', decision: 'undecided', matchedProductId: '',
});
const loadAliases = (): Record<string, string> => {
  try { return JSON.parse(localStorage.getItem(ALIAS_KEY) || '{}'); } catch { return {}; }
};

export const PurchaseLotManager: React.FC<Props> = ({ products, branches, activeBranchId, isBranchLocked, cashier, onConfirmed }) => {
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [lotNumber, setLotNumber] = useState(() => makeLotNumber());
  const [branchId, setBranchId] = useState(activeBranchId);
  const [transportTotal, setTransportTotal] = useState('');
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [lines, setLines] = useState<LotLine[]>([newLine()]);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [confirming, setConfirming] = useState(false);
  const guardRef = useRef(createConfirmGuard());
  const aliasesRef = useRef(loadAliases());

  useEffect(() => { if (isBranchLocked) setBranchId(activeBranchId); }, [activeBranchId, isBranchLocked]);
  useEffect(() => () => photos.forEach((p) => URL.revokeObjectURL(p.url)), []); // eslint-disable-line react-hooks/exhaustive-deps

  const matches = useMemo(() => new Map(lines.map((line) => [
    line.id,
    line.name.trim() ? findLotProductMatch(line.name, line.sku, products, aliasesRef.current) : { kind: 'none' as const, score: 0 },
  ])), [lines, products]);

  const transport = useMemo(() => allocateTransport(
    lines.map((line) => ({
      name: line.name, category: line.category, quantity: Math.max(0, num(line.quantity)),
      manualTransportUsd: line.manualTransportUsd.trim() === '' ? null : Math.max(0, num(line.manualTransportUsd)),
    })),
    num(transportTotal),
  ), [lines, transportTotal]);

  const merchandiseUsd = round2(lines.reduce((sum, l) => sum + num(l.quantity) * num(l.unitCostUsd), 0));

  const updateLine = (id: string, patch: Partial<LotLine>) =>
    setLines((prev) => prev.map((line) => line.id === id ? { ...line, ...patch } : line));

  const addPhotos = (files: FileList | null) => {
    if (!files) return;
    const next = Array.from(files).filter((f) => f.type.startsWith('image/')).map((file) => ({
      id: `${file.name}-${file.lastModified}-${Math.random().toString(36).slice(2, 6)}`,
      name: file.name, url: URL.createObjectURL(file),
    }));
    setPhotos((prev) => [...prev, ...next]);
  };

  const groupRepeated = () => {
    const numeric = lines.map((line) => {
      const match = matches.get(line.id);
      const acceptedId = line.decision === 'accept' ? line.matchedProductId : match?.kind === 'exact' || match?.kind === 'alias' ? match.product?.id : '';
      return {
        ...line, quantity: num(line.quantity), unitCostUsd: num(line.unitCostUsd),
        manualTransportUsd: line.manualTransportUsd.trim() === '' ? null : num(line.manualTransportUsd),
        matchKey: acceptedId || 'new',
      };
    });
    const grouped = groupLotLines(numeric);
    setLines(grouped.map((line) => ({
      ...line, quantity: String(line.quantity), unitCostUsd: String(line.unitCostUsd),
      manualTransportUsd: line.manualTransportUsd === null ? '' : String(line.manualTransportUsd),
    })));
    setFeedback({ type: 'ok', text: 'Productos repetidos agrupados. Revisa cantidades y costos.' });
  };

  const confirmLot = async () => {
    if (!guardRef.current.tryAcquire()) return;
    setConfirming(true);
    setFeedback(null);
    try {
      const branch = branches.find((b) => b.id === branchId) || branches[0];
      if (!branch) throw new Error('Selecciona una sucursal.');
      if (transport.error) throw new Error(transport.error);
      const validLines = lines.filter((l) => l.name.trim());
      if (!validLines.length) throw new Error('Agrega al menos un producto.');

      const prepared = validLines.map((line, index) => {
        const match = matches.get(line.id);
        const quantity = num(line.quantity);
        const unitCost = num(line.unitCostUsd);
        if (quantity <= 0 || unitCost < 0) throw new Error(`Revisa cantidad y costo de ${line.name}.`);
        let product: Product | undefined;
        if (match?.kind === 'exact' || match?.kind === 'alias') product = match.product;
        else if (match?.kind === 'candidate') {
          if (line.decision === 'undecided') throw new Error(`Confirma si ${line.name} es el mismo producto del inventario.`);
          if (line.decision === 'accept') product = products.find((p) => p.id === line.matchedProductId) || match.product;
        }
        const transportUsd = transport.allocations[lines.indexOf(line)] || 0;
        const realUnitCost = round4(unitCost + (quantity > 0 ? transportUsd / quantity : 0));
        const salePrice = num(line.salePriceUsd) || product?.priceUsd || round2(realUnitCost * 1.3);
        if (!product && salePrice <= 0) throw new Error(`Pon precio de venta para ${line.name}.`);
        return { line, product, quantity, unitCost, transportUsd, realUnitCost, salePrice, index };
      });

      const now = new Date().toISOString();
      const plannedSkus = products.map((p) => p.sku);
      const aliases = { ...aliasesRef.current };

      await db.transaction('rw', [db.products, db.stockTransfers, db.syncQueue], async () => {
        for (const item of prepared) {
          let product = item.product ? await db.products.get(item.product.id) : undefined;
          if (item.product && !product) throw new Error(`No se encontró ${item.line.name} en este dispositivo. Sincroniza e intenta otra vez.`);
          if (!product) {
            const requestedSku = item.line.sku.trim().toUpperCase();
            if (requestedSku && plannedSkus.some((sku) => sku.toUpperCase() === requestedSku)) {
              throw new Error(`El SKU ${requestedSku} ya existe.`);
            }
            const sku = requestedSku || generateSku({
              category: item.line.category || 'General', name: item.line.name, existingSkus: plannedSkus,
            });
            plannedSkus.push(sku);
            product = {
              id: `prod-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
              name: item.line.name.trim().slice(0, 140), sku,
              category: item.line.category.trim().slice(0, 80) || 'General',
              unit: 'und', minStock: 0, costUsd: item.realUnitCost,
              priceUsd: round2(item.salePrice), taxExempt: false,
              stockByBranch: { [branch.id]: Number(item.quantity.toFixed(3)) },
              updatedAt: now, syncStatus: 'pending', syncedAt: undefined,
            };
            await db.products.put(product);
            await db.syncQueue.put(buildSyncQueueItem({
              entityType: 'product', entityId: product.id, operation: 'create',
              summary: `Nuevo producto lote ${lotNumber}: ${product.sku}`, timestamp: now,
            }));
          } else {
            const oldTotalStock = Object.values(product.stockByBranch).reduce((a, b) => a + b, 0);
            const nextCost = weightedAverageCost(oldTotalStock, product.costUsd, item.quantity, item.realUnitCost);
            const currentBranchStock = product.stockByBranch[branch.id] ?? 0;
            product = {
              ...product, costUsd: nextCost,
              stockByBranch: { ...product.stockByBranch, [branch.id]: Number((currentBranchStock + item.quantity).toFixed(3)) },
              updatedAt: now, syncStatus: 'pending', syncedAt: undefined,
            };
            await db.products.put(product);
            await db.syncQueue.put(buildSyncQueueItem({
              entityType: 'product', entityId: product.id, operation: 'update',
              summary: `Reposición lote ${lotNumber}: ${product.sku}`, timestamp: now,
            }));
          }

          aliases[normalizeInvoiceName(item.line.name)] = product.id;
          const movement: StockTransfer = {
            id: `lot-${Date.now()}-${item.index}-${Math.random().toString(36).slice(2, 6)}`,
            type: 'load', productId: product.id, productName: product.name, productSku: product.sku,
            toBranchId: branch.id, toBranchName: branch.name, quantity: item.quantity,
            cashierId: cashier.id, cashierName: cashier.name,
            notes: `Lote ${lotNumber} · ${date} · Factura ${money(item.unitCost)}/und · Transporte ${money(item.transportUsd)} · Costo real ${money(item.realUnitCost)}/und`,
            createdAt: now, updatedAt: now, syncStatus: 'pending',
          };
          await db.stockTransfers.put(movement);
          await db.syncQueue.put(buildSyncQueueItem({
            entityType: 'stockTransfer', entityId: movement.id, operation: 'load',
            summary: `Lote ${lotNumber}: +${item.quantity} ${product.sku}`, timestamp: now,
          }));
        }
      });

      aliasesRef.current = aliases;
      try { localStorage.setItem(ALIAS_KEY, JSON.stringify(aliases)); } catch { /* alias local opcional */ }
      await onConfirmed();
      setFeedback({ type: 'ok', text: `Lote ${lotNumber} confirmado: compra, stock y costo real cargados.` });
      photos.forEach((p) => URL.revokeObjectURL(p.url));
      setPhotos([]); setLines([newLine()]); setTransportTotal(''); setLotNumber(makeLotNumber());
    } catch (err: any) {
      setFeedback({ type: 'err', text: err?.message || 'No se pudo confirmar el lote.' });
    } finally {
      guardRef.current.release();
      setConfirming(false);
    }
  };

  const inputClass = 'w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-2 text-sm font-bold text-slate-900 focus:border-[#76B900] focus:bg-white focus:outline-none';
  const labelClass = 'block text-[11px] font-extrabold uppercase tracking-wide text-slate-500';

  return (
    <div className="space-y-4">
      <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 text-base font-extrabold text-slate-900"><Layers className="h-5 w-5 text-[#76B900]" /> Nuevo lote de compra</h2>
            <p className="mt-1 text-xs font-semibold text-slate-500">Foto, revisión y confirmación. Nada entra al inventario hasta confirmar.</p>
          </div>
          <span className="rounded-full bg-[#F7FEE7] px-3 py-1 text-xs font-extrabold text-[#3F6212]">{lotNumber}</span>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <label><span className={labelClass}>Fecha</span><input type="date" value={date} onChange={(e) => setDate(e.target.value)} className={inputClass} /></label>
          <label><span className={labelClass}>Sucursal</span>
            <select value={branchId} disabled={isBranchLocked} onChange={(e) => setBranchId(e.target.value)} className={inputClass}>
              {branches.filter((b) => b.isActive).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
          </label>
          <label><span className={labelClass}>Transporte total $</span><input type="number" min="0" step="0.01" value={transportTotal} onChange={(e) => setTransportTotal(e.target.value)} placeholder="45.00" className={inputClass} /></label>
          <div className="rounded-lg bg-slate-50 px-3 py-2 text-xs font-bold text-slate-700">
            Mercancía {money(merchandiseUsd)}<br />Transporte asignado {money(transport.assignedUsd)} · Falta {money(transport.remainingUsd)}
          </div>
        </div>

        <div className="mt-4 rounded-xl border border-dashed border-slate-300 bg-slate-50 p-3">
          <label className="flex cursor-pointer items-center gap-2 text-sm font-extrabold text-slate-800">
            <Camera className="h-5 w-5 text-[#76B900]" /> Fotos de facturas
            <input type="file" accept="image/*" multiple className="hidden" onChange={(e) => addPhotos(e.target.files)} />
          </label>
          <p className="mt-1 text-xs font-semibold text-slate-500">Fase 1: la foto se ve aquí para revisar y los datos se escriben en la tabla. La lectura automática con IA se conectará después; falta la clave del servicio. La foto no se sube a Supabase.</p>
          {photos.length > 0 && (
            <div className="mt-3 flex flex-wrap gap-2">
              {photos.map((photo) => (
                <div key={photo.id} className="relative">
                  <img src={photo.url} alt={photo.name} className="h-24 w-24 rounded-lg border border-slate-200 object-cover" />
                  <button type="button" aria-label="Quitar foto" onClick={() => { URL.revokeObjectURL(photo.url); setPhotos((prev) => prev.filter((p) => p.id !== photo.id)); }} className="absolute -right-1.5 -top-1.5 rounded-full bg-red-600 p-1 text-white"><X className="h-3 w-3" /></button>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-xs sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-extrabold text-slate-900">Productos del lote</h3>
          <div className="flex gap-2">
            <button type="button" onClick={groupRepeated} className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-extrabold text-slate-700">Agrupar repetidos</button>
            <button type="button" onClick={() => setLines((prev) => [...prev, newLine()])} className="inline-flex items-center gap-1 rounded-lg bg-[#76B900] px-3 py-2 text-xs font-extrabold text-slate-950"><Plus className="h-4 w-4" /> Producto</button>
          </div>
        </div>

        <div className="mt-3 space-y-3">
          {lines.map((line, index) => {
            const match = matches.get(line.id);
            const quantity = num(line.quantity);
            const transportUsd = transport.allocations[index] || 0;
            const realUnit = quantity > 0 ? num(line.unitCostUsd) + transportUsd / quantity : 0;
            const stock = match?.product ? (match.product.stockByBranch[branchId] ?? 0) : 0;
            return (
              <article key={line.id} className="rounded-xl border border-slate-200 bg-slate-50/60 p-3">
                <div className="grid grid-cols-2 gap-2 lg:grid-cols-12">
                  <label className="col-span-2 lg:col-span-4"><span className={labelClass}>Nombre en factura</span><input value={line.name} onChange={(e) => updateLine(line.id, { name: e.target.value, decision: 'undecided', matchedProductId: '' })} placeholder="Ej. HARINA PAN 1KG" className={inputClass} /></label>
                  <label className="lg:col-span-2"><span className={labelClass}>SKU opcional</span><input value={line.sku} onChange={(e) => updateLine(line.id, { sku: e.target.value, decision: 'undecided', matchedProductId: '' })} className={inputClass} /></label>
                  <label className="lg:col-span-2"><span className={labelClass}>Categoría</span><input value={line.category} onChange={(e) => updateLine(line.id, { category: e.target.value })} className={inputClass} /></label>
                  <label><span className={labelClass}>Cantidad</span><input type="number" min="0" step="any" value={line.quantity} onChange={(e) => updateLine(line.id, { quantity: e.target.value })} className={inputClass} /></label>
                  <label><span className={labelClass}>Costo factura $</span><input type="number" min="0" step="any" value={line.unitCostUsd} onChange={(e) => updateLine(line.id, { unitCostUsd: e.target.value })} className={inputClass} /></label>
                  <label><span className={labelClass}>Precio venta $</span><input type="number" min="0" step="any" value={line.salePriceUsd} onChange={(e) => updateLine(line.id, { salePriceUsd: e.target.value })} placeholder={match?.product ? String(match.product.priceUsd) : 'Auto'} className={inputClass} /></label>
                  <label><span className={labelClass}>Transporte manual $</span><input type="number" min="0" step="any" value={line.manualTransportUsd} onChange={(e) => updateLine(line.id, { manualTransportUsd: e.target.value })} placeholder={money(transportUsd)} className={`${inputClass} ${line.manualTransportUsd ? 'border-amber-400' : ''}`} /></label>
                </div>

                <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs font-bold text-slate-600">
                  <span><Truck className="mr-1 inline h-4 w-4 text-[#76B900]" />Transporte {money(transportUsd)} · Costo real unidad <b className="text-[#3F6212]">{money(realUnit)}</b></span>
                  <button type="button" onClick={() => setLines((prev) => prev.length > 1 ? prev.filter((l) => l.id !== line.id) : prev)} className="inline-flex items-center gap-1 rounded-lg px-2 py-1 font-extrabold text-red-600 hover:bg-red-50"><Trash2 className="h-4 w-4" /> Quitar</button>
                </div>

                {match?.product && (match.kind === 'exact' || match.kind === 'alias') && (
                  <p className="mt-2 rounded-lg bg-[#F7FEE7] px-3 py-2 text-xs font-extrabold text-[#3F6212]">Reposición: {match.product.name} · {match.product.sku} · Stock {stock}. Solo cambia el lote.</p>
                )}
                {match?.product && match.kind === 'candidate' && (
                  <div className="mt-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2">
                    <p className="text-xs font-extrabold text-amber-900">¿Es este producto? {match.product.name} · {match.product.sku} · Stock {stock}</p>
                    <div className="mt-2 flex gap-2">
                      <button type="button" onClick={() => updateLine(line.id, { decision: 'accept', matchedProductId: match.product!.id, category: match.product!.category, salePriceUsd: line.salePriceUsd || String(match.product!.priceUsd) })} className={`rounded-lg px-3 py-1.5 text-xs font-extrabold ${line.decision === 'accept' ? 'bg-[#76B900] text-slate-950' : 'bg-white text-slate-700'}`}>Sí, es el mismo</button>
                      <button type="button" onClick={() => updateLine(line.id, { decision: 'reject', matchedProductId: '' })} className={`rounded-lg px-3 py-1.5 text-xs font-extrabold ${line.decision === 'reject' ? 'bg-slate-900 text-white' : 'bg-white text-slate-700'}`}>No, es nuevo</button>
                    </div>
                  </div>
                )}
                {line.name.trim() && match?.kind === 'none' && <p className="mt-2 text-xs font-extrabold text-slate-500">Producto nuevo: se creará al confirmar, SKU automático si lo dejas vacío.</p>}
              </article>
            );
          })}
        </div>

        {transport.error && <p className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-xs font-extrabold text-red-700">{transport.error}</p>}
        {feedback && <p className={`mt-3 rounded-lg px-3 py-2 text-xs font-extrabold ${feedback.type === 'ok' ? 'bg-[#F7FEE7] text-[#3F6212]' : 'bg-red-50 text-red-700'}`}>{feedback.text}</p>}
        <button type="button" disabled={confirming} onClick={() => void confirmLot()} className="mt-4 inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#76B900] px-4 py-3 text-sm font-extrabold text-slate-950 disabled:opacity-60 sm:w-auto">
          <CheckCircle2 className="h-5 w-5" /> {confirming ? 'Confirmando…' : 'Confirmar lote y cargar'}
        </button>
      </section>
    </div>
  );
};

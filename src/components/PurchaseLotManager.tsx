import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Camera, CheckCircle2, ImagePlus, Layers, Plus, RefreshCcw, Sparkles, Trash2, Truck, X } from 'lucide-react';
import type { AccountPayable, Branch, Product, StockTransfer } from '../types/pos';
import { db } from '../db/posDb';
import { buildSyncQueueItem } from '../services/syncQueue';
import { generateSku } from '../utils/skuGenerator';
import { processInvoicePhoto } from '../services/invoiceAiClient';
import { convertInvoiceLineToUsd, invoiceDuplicateKey, type InvoiceAiResult } from '../utils/invoiceAi';
import {
  allocateTransport, createConfirmGuard, findLotProductMatch, groupLotLines,
  makeLotNumber, normalizeInvoiceName, round2, round4, weightedAverageCost,
} from '../utils/purchaseLot';
import { lotPayableId, shouldCreateLotPayable, supplierSuggestions } from '../utils/accounts';

interface Props {
  products: Product[];
  branches: Branch[];
  activeBranchId: string;
  isBranchLocked?: boolean;
  cashier: { id: string; name: string };
  exchangeRate: number;
  supplierNames?: string[];
  onConfirmed: () => Promise<void>;
}

interface LotLine {
  id: string;
  name: string;
  sku: string;
  category: string;
  quantity: string;
  packageQuantity: string;
  unitsPerPackage: string;
  packageCostUsd: string;
  unitCostUsd: string;
  salePriceUsd: string;
  manualTransportUsd: string;
  decision: 'undecided' | 'accept' | 'reject';
  matchedProductId: string;
  confidence?: number;
}

interface Photo { id: string; name: string; url: string; file: File; status: 'pending' | 'processing' | 'done' | 'error'; error?: string }
interface InvoiceHeader extends Omit<InvoiceAiResult, 'lines'> { photoId: string; duplicate: boolean }

const ALIAS_KEY = 'pos262_invoice_aliases_v1';
const CONFIRMED_INVOICES_KEY = 'pos262_confirmed_invoice_keys_v1';
const num = (value: string) => parseFloat(value.replace(',', '.')) || 0;
const money = (value: number) => `$${value.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const newLine = (): LotLine => ({
  id: `line-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
  name: '', sku: '', category: 'General', quantity: '1', packageQuantity: '1', unitsPerPackage: '1', packageCostUsd: '', unitCostUsd: '',
  salePriceUsd: '', manualTransportUsd: '', decision: 'undecided', matchedProductId: '',
});
const loadAliases = (): Record<string, string> => {
  try { return JSON.parse(localStorage.getItem(ALIAS_KEY) || '{}'); } catch { return {}; }
};

export const PurchaseLotManager: React.FC<Props> = ({ products, branches, activeBranchId, isBranchLocked, cashier, exchangeRate, supplierNames = [], onConfirmed }) => {
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [lotNumber, setLotNumber] = useState(() => makeLotNumber());
  const [branchId, setBranchId] = useState(activeBranchId);
  const [transportTotal, setTransportTotal] = useState('45.00');
  const [supplierName, setSupplierName] = useState('');
  const [isCredit, setIsCredit] = useState(false);
  const [initialPayment, setInitialPayment] = useState('');
  const [payableDueDate, setPayableDueDate] = useState('');
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [invoices, setInvoices] = useState<InvoiceHeader[]>([]);
  const [processingPhotos, setProcessingPhotos] = useState(false);
  const [lines, setLines] = useState<LotLine[]>([newLine()]);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [confirming, setConfirming] = useState(false);
  const guardRef = useRef(createConfirmGuard());
  const aliasesRef = useRef(loadAliases());
  const [cameraOpen, setCameraOpen] = useState(false);
  const [cameraError, setCameraError] = useState('');
  const [captured, setCaptured] = useState<{ url: string; file: File } | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fallbackCameraRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => { if (isBranchLocked) setBranchId(activeBranchId); }, [activeBranchId, isBranchLocked]);
  const photosRef = useRef<Photo[]>([]);
  useEffect(() => { photosRef.current = photos; }, [photos]);
  useEffect(() => () => photosRef.current.forEach((p) => URL.revokeObjectURL(p.url)), []);
  useEffect(() => () => { streamRef.current?.getTracks().forEach((t) => t.stop()); }, []);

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

  const lineSubtotalUsd = (l: LotLine) => num(l.packageCostUsd) > 0
    ? round2(num(l.packageQuantity) * num(l.packageCostUsd))
    : round2(num(l.quantity) * num(l.unitCostUsd));
  const merchandiseUsd = round2(lines.filter((l) => l.name.trim()).reduce((sum, l) => sum + lineSubtotalUsd(l), 0));
  const invoicesTotalUsd = round2(invoices.reduce((sum, invoice) => sum + (
    invoice.currency === 'VES' && exchangeRate > 0 ? invoice.total / exchangeRate : invoice.total
  ), 0));
  const merchandiseDifferenceUsd = round2(merchandiseUsd - invoicesTotalUsd);

  const updateLine = (id: string, patch: Partial<LotLine>) =>
    setLines((prev) => prev.map((line) => line.id === id ? { ...line, ...patch } : line));

  // Empaques x unidades y Ref. por empaque se mantienen cuadrados con
  // unidades totales y costo por unidad que entran a stock.
  const updatePackageLine = (line: LotLine, patch: Partial<LotLine>) => {
    const next = { ...line, ...patch };
    const units = Math.max(0, num(next.unitsPerPackage)) || 1;
    if (patch.packageQuantity !== undefined || patch.unitsPerPackage !== undefined) {
      next.quantity = String(Number((num(next.packageQuantity) * units).toFixed(3)));
    }
    if (patch.quantity !== undefined) {
      next.packageQuantity = String(Number((num(next.quantity) / units).toFixed(3)));
    }
    if (patch.packageCostUsd !== undefined || patch.unitsPerPackage !== undefined) {
      next.unitCostUsd = next.packageCostUsd.trim() === '' ? next.unitCostUsd : String(round4(num(next.packageCostUsd) / units));
    }
    if (patch.unitCostUsd !== undefined) {
      next.packageCostUsd = next.unitCostUsd.trim() === '' ? '' : String(round4(num(next.unitCostUsd) * units));
    }
    updateLine(line.id, next);
  };

  const addPhotos = (files: FileList | File[] | null): Photo[] => {
    if (!files) return [];
    const list = Array.from(files as ArrayLike<File>);
    const room = Math.max(0, 8 - photosRef.current.length);
    const accepted = list.filter((f) => ['image/jpeg', 'image/png', 'image/webp'].includes(f.type)).slice(0, room);
    if (accepted.length !== list.length) setFeedback({ type: 'err', text: 'Solo JPG, PNG o WEBP, máximo 8 fotos por lote.' });
    const next = accepted.map((file) => ({
      id: `${file.name}-${file.lastModified}-${Math.random().toString(36).slice(2, 6)}`,
      name: file.name, url: URL.createObjectURL(file), file, status: 'pending' as const,
    }));
    if (next.length) setPhotos((prev) => [...prev, ...next].slice(0, 8));
    return next;
  };

  const processPhotos = async (explicit?: Photo[]) => {
    const pending = explicit?.length
      ? explicit
      : photos.filter((photo) => photo.status === 'pending' || photo.status === 'error');
    if (!pending.length || processingPhotos) return;
    setProcessingPhotos(true);
    setFeedback(null);
    let added = 0;
    const knownKeys = new Set<string>();
    try { (JSON.parse(localStorage.getItem(CONFIRMED_INVOICES_KEY) || '[]') as string[]).forEach((k) => knownKeys.add(k)); } catch { /* opcional */ }
    invoices.forEach((invoice) => { const key = invoiceDuplicateKey(invoice.supplier, invoice.invoiceNumber); if (key) knownKeys.add(key); });

    for (const photo of pending) {
      setPhotos((prev) => prev.map((p) => p.id === photo.id ? { ...p, status: 'processing', error: undefined } : p));
      try {
        const result = await processInvoicePhoto(photo.file);
        const key = invoiceDuplicateKey(result.supplier, result.invoiceNumber);
        const duplicate = Boolean(key && knownKeys.has(key));
        if (key) knownKeys.add(key);
        const { lines: aiLines, ...header } = result;
        setInvoices((prev) => [...prev, { ...header, photoId: photo.id, duplicate }]);
        if (result.date) setDate(result.date);
        if (result.supplier) setSupplierName((current) => current || result.supplier);
        if (result.invoiceNumber) {
          const invoiceLot = `FACT-${result.invoiceNumber.trim().replace(/[^A-Za-z0-9-]+/g, '-')}`;
          setLotNumber((current) => current.startsWith('LOTE-') || current === invoiceLot ? invoiceLot : current);
        }
        const mapped = aiLines.map((line) => {
          const converted = convertInvoiceLineToUsd(line, result.currency, exchangeRate);
          return {
            ...newLine(), name: line.name, sku: line.sku, category: line.category || 'General',
            quantity: String(line.totalUnits), packageQuantity: String(line.packageQuantity),
            unitsPerPackage: String(line.unitsPerPackage), packageCostUsd: String(converted.packageCostUsd),
            unitCostUsd: String(converted.unitCostUsd),
            confidence: line.confidence,
          };
        });
        added += mapped.length;
        setLines((prev) => {
          const onlyEmpty = prev.length === 1 && !prev[0].name.trim();
          return onlyEmpty ? mapped : [...prev, ...mapped];
        });
        setPhotos((prev) => prev.map((p) => p.id === photo.id ? { ...p, status: 'done' } : p));
      } catch (error: any) {
        setPhotos((prev) => prev.map((p) => p.id === photo.id ? { ...p, status: 'error', error: error?.message || 'No se pudo procesar.' } : p));
      }
    }
    setProcessingPhotos(false);
    setFeedback(added
      ? { type: 'ok', text: `IA agregó ${added} productos a la tabla. Revisa, agrupa repetidos y confirma. La foto no se guardó.` }
      : { type: 'err', text: 'No se agregó ningún producto. Revisa el aviso de cada foto o carga manual.' });
  };

  // Cámara dentro de la app: la foto vive solo en memoria (File + object URL),
  // nunca se guarda en IndexedDB, localStorage, Supabase ni logs.
  const stopCamera = () => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
  };

  const closeCamera = () => {
    stopCamera();
    if (captured) URL.revokeObjectURL(captured.url);
    setCaptured(null);
    setCameraOpen(false);
    setCameraError('');
  };

  const openCamera = async () => {
    setCameraError('');
    if (!navigator.mediaDevices?.getUserMedia) {
      fallbackCameraRef.current?.click();
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
        audio: false,
      });
      streamRef.current = stream;
      setCaptured(null);
      setCameraOpen(true);
    } catch {
      // Permiso denegado o sin cámara: cámara nativa del teléfono.
      fallbackCameraRef.current?.click();
    }
  };

  useEffect(() => {
    if (!cameraOpen || captured || !videoRef.current || !streamRef.current) return;
    videoRef.current.srcObject = streamRef.current;
    void videoRef.current.play().catch(() => undefined);
  }, [cameraOpen, captured]);

  const capturePhoto = () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth) { setCameraError('La cámara aún no está lista. Espera un segundo.'); return; }
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) { setCameraError('No se pudo capturar. Intenta otra vez.'); return; }
    ctx.drawImage(video, 0, 0);
    canvas.toBlob((blob) => {
      if (!blob) { setCameraError('No se pudo capturar. Intenta otra vez.'); return; }
      const file = new File([blob], `factura-${Date.now()}.jpg`, { type: 'image/jpeg' });
      setCaptured({ url: URL.createObjectURL(file), file });
    }, 'image/jpeg', 0.92);
  };

  const retakePhoto = () => {
    if (captured) URL.revokeObjectURL(captured.url);
    setCaptured(null);
    setCameraError('');
  };

  const useCapturedPhoto = (mode: 'use' | 'another' | 'process') => {
    if (!captured) return;
    const added = addPhotos([captured.file]);
    URL.revokeObjectURL(captured.url);
    setCaptured(null);
    if (mode === 'another') return; // sigue la cámara para la siguiente página
    stopCamera();
    setCameraOpen(false);
    if (mode === 'process' && added.length) void processPhotos(added);
  };


  const groupRepeated = () => {
    const numeric = lines.map((line) => {
      const match = matches.get(line.id);
      const acceptedId = line.decision === 'accept' ? line.matchedProductId : match?.kind === 'exact' || match?.kind === 'alias' ? match.product?.id : '';
      return {
        ...line, quantity: num(line.quantity), unitCostUsd: num(line.unitCostUsd),
        packageQuantity: num(line.packageQuantity), unitsPerPackage: num(line.unitsPerPackage) || 1,
        packageCostUsd: num(line.packageCostUsd),
        manualTransportUsd: line.manualTransportUsd.trim() === '' ? null : num(line.manualTransportUsd),
        matchKey: acceptedId || 'new',
      };
    });
    const grouped = groupLotLines(numeric);
    setLines(grouped.map((line) => {
      const units = line.unitsPerPackage || 1;
      return {
        ...line, quantity: String(line.quantity), unitCostUsd: String(line.unitCostUsd),
        packageQuantity: String(Number((line.quantity / units).toFixed(3))),
        unitsPerPackage: String(units),
        packageCostUsd: String(round4(line.unitCostUsd * units)),
        manualTransportUsd: line.manualTransportUsd === null ? '' : String(line.manualTransportUsd),
      };
    }));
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
      const lotTotalUsd = round2(merchandiseUsd + num(transportTotal));
      const initialPaymentUsd = Math.max(0, num(initialPayment));
      if (isCredit && !supplierName.trim()) throw new Error('Escribe el proveedor para crear la cuenta por pagar.');
      if (initialPaymentUsd > lotTotalUsd) throw new Error('El abono inicial supera el total del lote.');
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

      await db.transaction('rw', [db.products, db.stockTransfers, db.accountsPayable, db.syncQueue], async () => {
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
            notes: `Lote ${lotNumber} · ${date} · ${item.line.packageQuantity} empaque(s) x${item.line.unitsPerPackage} = ${item.quantity} und · Ref. ${money(num(item.line.packageCostUsd))}/empaque · Subtotal ${money(item.quantity * item.unitCost)} · Transporte ${money(item.transportUsd)} · Costo real ${money(item.realUnitCost)}/und`,
            createdAt: now, updatedAt: now, syncStatus: 'pending',
          };
          await db.stockTransfers.put(movement);
          await db.syncQueue.put(buildSyncQueueItem({
            entityType: 'stockTransfer', entityId: movement.id, operation: 'load',
            summary: `Lote ${lotNumber}: +${item.quantity} ${product.sku}`, timestamp: now,
          }));
        }
        if (shouldCreateLotPayable(isCredit, lotTotalUsd, initialPaymentUsd)) {
          const payableId = lotPayableId(lotNumber);
          const existingPayable = await db.accountsPayable.get(payableId);
          if (!existingPayable) {
            const payable: AccountPayable = {
              id: payableId, supplierName: supplierName.trim(), reference: lotNumber, lotId: lotNumber,
              issueDate: date, dueDate: payableDueDate || undefined, totalUsd: lotTotalUsd,
              payments: initialPaymentUsd > 0 ? [{ id: `pay-${Date.now()}`, amountUsd: round2(initialPaymentUsd), createdAt: now, note: 'Abono inicial del lote' }] : [],
              source: 'lot', createdAt: now, updatedAt: now, syncStatus: 'pending',
            };
            await db.accountsPayable.put(payable);
            await db.syncQueue.put(buildSyncQueueItem({ entityType: 'accountPayable', entityId: payable.id, operation: 'create', summary: `Cuenta por pagar lote ${lotNumber}: ${payable.supplierName}`, timestamp: now }));
          }
        }
      });

      aliasesRef.current = aliases;
      try { localStorage.setItem(ALIAS_KEY, JSON.stringify(aliases)); } catch { /* alias local opcional */ }
      await onConfirmed();
      setFeedback({ type: 'ok', text: `Lote ${lotNumber} confirmado: compra, stock y costo real cargados.` });
      try {
        const previous = JSON.parse(localStorage.getItem(CONFIRMED_INVOICES_KEY) || '[]') as string[];
        const keys = invoices.map((i) => invoiceDuplicateKey(i.supplier, i.invoiceNumber)).filter(Boolean);
        localStorage.setItem(CONFIRMED_INVOICES_KEY, JSON.stringify([...new Set([...previous, ...keys])].slice(-500)));
      } catch { /* registro local opcional, sin foto */ }
      photos.forEach((p) => URL.revokeObjectURL(p.url));
      setPhotos([]); setInvoices([]); setLines([newLine()]); setTransportTotal('45.00'); setLotNumber(makeLotNumber()); setIsCredit(false); setInitialPayment(''); setPayableDueDate('');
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
          <label className="min-w-44"><span className={labelClass}>Número de lote</span><input value={lotNumber} onChange={(e) => setLotNumber(e.target.value)} className={inputClass} /></label>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <label><span className={labelClass}>Fecha</span><input type="date" value={date} onChange={(e) => setDate(e.target.value)} className={inputClass} /></label>
          <label><span className={labelClass}>Sucursal</span>
            <select value={branchId} disabled={isBranchLocked} onChange={(e) => setBranchId(e.target.value)} className={inputClass}>
              {branches.filter((b) => b.isActive).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
          </label>
          <label><span className={labelClass}>Transporte total $</span><input type="number" min="0" step="0.01" value={transportTotal} onChange={(e) => setTransportTotal(e.target.value)} placeholder="Ej. 45.00" className={inputClass} /></label>
          <div className="rounded-lg bg-slate-50 px-3 py-2 text-xs font-bold text-slate-700">
            Mercancía {money(merchandiseUsd)}
            {invoices.length > 0 && <><br />Total factura {money(invoicesTotalUsd)} · Diferencia <span className={Math.abs(merchandiseDifferenceUsd) > 0.05 ? 'text-amber-700' : 'text-[#3F6212]'}>{money(merchandiseDifferenceUsd)}</span></>}
            <br />Transporte asignado {money(transport.assignedUsd)} · Falta {money(transport.remainingUsd)}
          </div>
        </div>

        <div className="mt-4 grid gap-3 rounded-xl bg-slate-50 p-3 sm:grid-cols-2 lg:grid-cols-4">
          <label><span className={labelClass}>Proveedor</span><input list="lot-supplier-suggestions" value={supplierName} onChange={(e) => setSupplierName(e.target.value)} placeholder="Existente o nuevo" className={inputClass} />
            <datalist id="lot-supplier-suggestions">{supplierSuggestions(supplierNames, supplierName).map((name) => <option key={name} value={name} />)}</datalist></label>
          <label className="flex items-center gap-2 pt-5 text-sm font-extrabold text-slate-900"><input type="checkbox" checked={isCredit} onChange={(e) => setIsCredit(e.target.checked)} className="h-4 w-4 accent-[#76B900]" /> Crédito / Cuenta por pagar</label>
          <label><span className={labelClass}>Abono inicial $</span><input type="number" min="0" step="0.01" value={initialPayment} onChange={(e) => setInitialPayment(e.target.value)} className={inputClass} /></label>
          <label><span className={labelClass}>Vencimiento</span><input type="date" value={payableDueDate} onChange={(e) => setPayableDueDate(e.target.value)} className={inputClass} /></label>
          <p className="text-xs font-bold text-slate-500 tabular-nums sm:col-span-2 lg:col-span-4">Total lote {money(round2(merchandiseUsd + num(transportTotal)))} · Saldo por pagar {money(Math.max(0, round2(merchandiseUsd + num(transportTotal) - num(initialPayment))))}</p>
        </div>
        <div className="mt-4 rounded-xl border border-dashed border-slate-300 bg-slate-50 p-3">
          <p className="flex items-center gap-2 text-sm font-extrabold text-slate-800"><Camera className="h-5 w-5 text-[#76B900]" /> Fotos de facturas</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <button type="button" onClick={() => void openCamera()} className="inline-flex items-center gap-2 rounded-xl bg-[#76B900] px-4 py-2.5 text-sm font-extrabold text-slate-950">
              <Camera className="h-5 w-5" /> Tomar foto factura
            </button>
            <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-extrabold text-slate-800">
              <ImagePlus className="h-5 w-5 text-[#76B900]" /> Cargar archivo
              <input type="file" accept="image/*" multiple className="hidden" onChange={(e) => { addPhotos(e.target.files); e.target.value = ''; }} />
            </label>
            <input ref={fallbackCameraRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => { addPhotos(e.target.files); e.target.value = ''; }} />
          </div>
          <p className="mt-2 text-xs font-semibold text-slate-500">La foto se envía temporalmente a OpenRouter para extraer datos y se descarta: nunca se guarda en la base de datos ni en Supabase. Solo se leen números impresos; tachaduras y marcas manuscritas se ignoran. Revisa la tabla antes de confirmar.</p>
          {photos.length > 0 && (
            <button type="button" disabled={processingPhotos || !photos.some((p) => p.status === 'pending' || p.status === 'error')} onClick={() => void processPhotos()} className="mt-3 inline-flex items-center gap-2 rounded-xl bg-[#76B900] px-4 py-2.5 text-sm font-extrabold text-slate-950 disabled:opacity-50">
              <Sparkles className="h-5 w-5" /> {processingPhotos ? 'Procesando foto…' : 'Procesar foto(s) con IA'}
            </button>
          )}
          {invoices.map((invoice) => (
            <div key={invoice.photoId} className={`mt-3 rounded-lg border px-3 py-2 text-xs font-bold ${invoice.duplicate || invoice.warnings.length ? 'border-amber-300 bg-amber-50 text-amber-900' : 'border-[#76B900]/40 bg-[#F7FEE7] text-[#3F6212]'}`}>
              <b>{invoice.supplier || 'Factura leída'}</b>{invoice.invoiceNumber ? ` · Factura ${invoice.invoiceNumber}` : ''}{invoice.date ? ` · ${invoice.date}` : ''} · {invoice.totalIsCalculated ? 'Total calculado' : 'Total Ref.'} {invoice.currency} {invoice.total.toFixed(2)}
              {invoice.duplicate && <p className="mt-1">⚠ Esta factura ya estaba en este lote o confirmada antes en este dispositivo. Verifica que no dupliques stock.</p>}
              {invoice.warnings.map((warning) => <p key={warning} className="mt-1">⚠ {warning}</p>)}
            </div>
          ))}
          {photos.length > 0 && (
            <div className="mt-3 flex flex-wrap gap-2">
              {photos.map((photo) => (
                <div key={photo.id} className="relative">
                  <img src={photo.url} alt={photo.name} className="h-24 w-24 rounded-lg border border-slate-200 object-cover" />
                  <span className="absolute bottom-1 left-1 rounded bg-slate-950/80 px-1.5 py-0.5 text-[10px] font-extrabold text-white">{photo.status === 'done' ? 'Leída' : photo.status === 'processing' ? 'Leyendo…' : photo.status === 'error' ? 'Error' : 'Pendiente'}</span>
                  {photo.error && <span className="mt-1 block max-w-24 text-[10px] font-bold text-red-600">{photo.error}</span>}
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
                  <label><span className={labelClass}>Cant. empaques</span><input type="number" min="0" step="any" value={line.packageQuantity} onChange={(e) => updatePackageLine(line, { packageQuantity: e.target.value })} className={inputClass} /></label>
                  <label><span className={labelClass}>Und. por empaque</span><input type="number" min="0" step="any" value={line.unitsPerPackage} onChange={(e) => updatePackageLine(line, { unitsPerPackage: e.target.value })} className={inputClass} /></label>
                  <label><span className={labelClass}>Und. totales</span><input type="number" min="0" step="any" value={line.quantity} onChange={(e) => updatePackageLine(line, { quantity: e.target.value })} className={inputClass} /></label>
                  <label><span className={labelClass}>Ref. por empaque $</span><input type="number" min="0" step="any" value={line.packageCostUsd} onChange={(e) => updatePackageLine(line, { packageCostUsd: e.target.value })} className={inputClass} /></label>
                  <label><span className={labelClass}>Ref. por unidad $</span><input type="number" min="0" step="any" value={line.unitCostUsd} onChange={(e) => updatePackageLine(line, { unitCostUsd: e.target.value })} className={inputClass} /></label>
                  <label><span className={labelClass}>Precio venta $</span><input type="number" min="0" step="any" value={line.salePriceUsd} onChange={(e) => updateLine(line.id, { salePriceUsd: e.target.value })} placeholder={match?.product ? String(match.product.priceUsd) : 'Auto'} className={inputClass} /></label>
                  <label><span className={labelClass}>Transporte manual $</span><input type="number" min="0" step="any" value={line.manualTransportUsd} onChange={(e) => updateLine(line.id, { manualTransportUsd: e.target.value })} placeholder={money(transportUsd)} className={`${inputClass} ${line.manualTransportUsd ? 'border-amber-400' : ''}`} /></label>
                </div>

                <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs font-bold text-slate-600">
                  <span><Truck className="mr-1 inline h-4 w-4 text-[#76B900]" />Subtotal Ref. <b>{money(lineSubtotalUsd(line))}</b> · Transporte {money(transportUsd)} · Costo real unidad <b className="text-[#3F6212]">{money(realUnit)}</b></span>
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
                {line.confidence !== undefined && line.confidence < 0.75 && <p className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-xs font-extrabold text-amber-900">⚠ Lectura dudosa ({Math.round(line.confidence * 100)}%): verifica nombre, cantidad y costo.</p>}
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
      {cameraOpen && (
        <div className="fixed inset-0 z-50 flex flex-col bg-black" role="dialog" aria-label="Cámara para factura">
          <div className="relative flex-1 overflow-hidden">
            {captured ? (
              <img src={captured.url} alt="Factura capturada" className="h-full w-full object-contain" />
            ) : (
              <video ref={videoRef} playsInline muted autoPlay className="h-full w-full object-cover" />
            )}
            <div className="pointer-events-none absolute inset-x-4 inset-y-10 rounded-xl border-2 border-dashed border-[#76B900] sm:inset-x-10">
              <span className="absolute -top-3 left-3 bg-black/70 px-2 text-xs font-extrabold text-white">Encaja la factura dentro del recuadro</span>
            </div>
            <button type="button" aria-label="Cerrar cámara" onClick={closeCamera} className="absolute right-3 top-3 rounded-full bg-black/70 p-2 text-white"><X className="h-6 w-6" /></button>
            {cameraError && <p className="absolute inset-x-4 bottom-3 rounded-lg bg-red-600 px-3 py-2 text-center text-sm font-extrabold text-white">{cameraError}</p>}
          </div>
          <div className="space-y-2 bg-black p-4 pb-6">
            {captured ? (
              <>
                <div className="flex flex-wrap justify-center gap-2">
                  <button type="button" onClick={retakePhoto} className="inline-flex items-center gap-2 rounded-xl bg-white px-4 py-3 text-sm font-extrabold text-slate-900"><RefreshCcw className="h-5 w-5" /> Repetir</button>
                  <button type="button" onClick={() => useCapturedPhoto('another')} className="rounded-xl border border-white px-4 py-3 text-sm font-extrabold text-white">Usar y capturar otra página</button>
                  <button type="button" onClick={() => useCapturedPhoto('use')} className="rounded-xl bg-white px-4 py-3 text-sm font-extrabold text-slate-900">Usar foto</button>
                </div>
                <button type="button" onClick={() => useCapturedPhoto('process')} className="mx-auto flex items-center gap-2 rounded-xl bg-[#76B900] px-5 py-3 text-sm font-extrabold text-slate-950"><Sparkles className="h-5 w-5" /> Usar y procesar con IA</button>
              </>
            ) : (
              <button type="button" aria-label="Capturar foto" onClick={capturePhoto} className="mx-auto block h-16 w-16 rounded-full border-4 border-white bg-[#76B900] active:scale-95" />
            )}
            <p className="text-center text-xs font-bold text-white/80">Solo números impresos · marcas manuscritas se ignoran · foto no se guarda</p>
          </div>
        </div>
      )}

    </div>
  );
};

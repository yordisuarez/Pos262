import { normalizeInvoiceName, round2, round4 } from './purchaseLot';

export interface InvoiceAiLine {
  name: string;
  sku: string;
  category: string;
  quantity: number;
  unit: string;
  unitCost: number;
  lineTotal: number;
  confidence: number;
}

export interface InvoiceAiResult {
  supplier: string;
  date: string;
  invoiceNumber: string;
  currency: 'USD' | 'VES' | 'UNKNOWN';
  total: number;
  lines: InvoiceAiLine[];
  confidence: number;
  warnings: string[];
}

const text = (v: unknown, max = 160) => String(v ?? '').trim().slice(0, max);
const finite = (v: unknown) => {
  const n = typeof v === 'string' ? Number(v.replace(/\./g, '').replace(',', '.')) : Number(v);
  return Number.isFinite(n) ? n : 0;
};
const clamp01 = (v: unknown) => Math.max(0, Math.min(1, finite(v) > 1 ? finite(v) / 100 : finite(v)));

export function parseInvoiceAiPayload(raw: unknown): InvoiceAiResult {
  const data = (typeof raw === 'string' ? JSON.parse(raw) : raw) as Record<string, any>;
  if (!data || typeof data !== 'object') throw new Error('La IA devolvió un formato no válido.');
  const rawLines = Array.isArray(data.lines) ? data.lines : Array.isArray(data.items) ? data.items : [];
  const lines = rawLines.slice(0, 200).map((item: any) => {
    const quantity = Math.max(0, finite(item?.quantity ?? item?.cantidad));
    let unitCost = Math.max(0, finite(item?.unitCost ?? item?.unit_cost ?? item?.costoUnitario));
    let lineTotal = Math.max(0, finite(item?.lineTotal ?? item?.line_total ?? item?.total));
    if (!unitCost && quantity > 0 && lineTotal > 0) unitCost = lineTotal / quantity;
    if (!lineTotal && quantity > 0) lineTotal = quantity * unitCost;
    return {
      name: text(item?.name ?? item?.nombre, 140),
      sku: text(item?.sku ?? item?.code ?? item?.codigo, 60).toUpperCase(),
      category: text(item?.category ?? item?.categoria, 80) || 'General',
      quantity: Number(quantity.toFixed(3)),
      unit: text(item?.unit ?? item?.unidad, 30),
      unitCost: round4(unitCost),
      lineTotal: round2(lineTotal),
      confidence: clamp01(item?.confidence ?? item?.confianza ?? 0.7),
    };
  }).filter((line) => line.name && line.quantity > 0);

  if (!lines.length) throw new Error('No se pudieron leer productos en la foto. Revisa la imagen o carga manual.');

  const currencyRaw = text(data.currency ?? data.moneda, 12).toUpperCase();
  const currency = ['USD', '$', 'DOLARES', 'DÓLARES'].includes(currencyRaw)
    ? 'USD'
    : ['VES', 'BS', 'BOLIVARES', 'BOLÍVARES'].includes(currencyRaw) ? 'VES' : 'UNKNOWN';
  const total = round2(Math.max(0, finite(data.total ?? data.totalAmount)));
  const linesTotal = round2(lines.reduce((sum, line) => sum + line.lineTotal, 0));
  const warnings = Array.isArray(data.warnings) ? data.warnings.map((w: unknown) => text(w, 220)).filter(Boolean).slice(0, 10) : [];

  if (currency === 'UNKNOWN') warnings.push('No se detectó la moneda; se asumió USD. Verifica los costos.');
  if (total > 0 && Math.abs(total - linesTotal) > Math.max(0.05, total * 0.01)) {
    warnings.push(`La suma de productos (${linesTotal.toFixed(2)}) no coincide con el total de factura (${total.toFixed(2)}).`);
  }
  if (lines.some((line) => line.confidence < 0.75)) warnings.push('Hay productos leídos con poca seguridad; revísalos en amarillo.');

  return {
    supplier: text(data.supplier ?? data.proveedor),
    date: /^\d{4}-\d{2}-\d{2}$/.test(text(data.date ?? data.fecha, 10)) ? text(data.date ?? data.fecha, 10) : '',
    invoiceNumber: text(data.invoiceNumber ?? data.invoice_number ?? data.numeroFactura, 60),
    currency, total, lines,
    confidence: clamp01(data.confidence ?? data.confianza ?? 0.7),
    warnings: [...new Set(warnings)],
  };
}

export const invoiceDuplicateKey = (supplier: string, invoiceNumber: string): string => {
  const number = normalizeInvoiceName(invoiceNumber).replace(/ /g, '');
  return number ? `${normalizeInvoiceName(supplier)}|${number}` : '';
};

export const convertInvoiceLineToUsd = (line: InvoiceAiLine, currency: InvoiceAiResult['currency'], exchangeRate: number) => {
  const divisor = currency === 'VES' && exchangeRate > 0 ? exchangeRate : 1;
  return { unitCostUsd: round4(line.unitCost / divisor), lineTotalUsd: round2(line.lineTotal / divisor) };
};

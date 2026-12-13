import { normalizeInvoiceName, round2, round4 } from './purchaseLot';

export interface InvoiceAiLine {
  name: string;
  sku: string;
  category: string;
  /** Unidades individuales que entran a stock. */
  quantity: number;
  packageQuantity: number;
  unitsPerPackage: number;
  totalUnits: number;
  /** Ref. unitaria de la factura: costo por empaque/caja. */
  packageCost: number;
  /** Costo por unidad individual. */
  unitCost: number;
  /** Ref. total de la línea. */
  lineTotal: number;
  unit: string;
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
  if (typeof v === 'string') {
    const raw = v.trim().replace(/\s+/g, '');
    const normalized = raw.includes(',')
      ? raw.replace(/\./g, '').replace(',', '.')
      : raw;
    const n = Number(normalized);
    return Number.isFinite(n) ? n : 0;
  }
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};
const clamp01 = (v: unknown) => Math.max(0, Math.min(1, finite(v) > 1 ? finite(v) / 100 : finite(v)));
const firstFinite = (...values: unknown[]) => {
  for (const value of values) {
    if (value !== undefined && value !== null && value !== '') return Math.max(0, finite(value));
  }
  return 0;
};
const unitsFromName = (name: string) => {
  const match = name.match(/empaque\s*x\s*(\d+(?:[.,]\d+)?)/i)
    || name.match(/\bx\s*(\d+(?:[.,]\d+)?)\s*(?:unid|und|unidades|pcs)\b/i);
  return match ? Math.max(0, finite(match[1])) : 0;
};
const parseDate = (value: unknown) => {
  const raw = text(value, 20);
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  const match = raw.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (!match) return '';
  return `${match[3]}-${match[2].padStart(2, '0')}-${match[1].padStart(2, '0')}`;
};
const spanishWarning = (warning: string) => {
  if (/currency is ves|total is in usd|usd format/i.test(warning)) {
    return 'Se usaron solo los montos Ref. en dólares; verifica el total en la tabla.';
  }
  if (/^[a-z0-9 ,.:;()/-]+$/i.test(warning) && /\b(the|is|but|total|currency|format|missing|unclear)\b/i.test(warning)) {
    return 'La IA dejó un aviso de lectura dudosa; verifica esta factura en la tabla.';
  }
  return warning;
};

export function parseInvoiceAiPayload(raw: unknown): InvoiceAiResult {
  const data = (typeof raw === 'string' ? JSON.parse(raw) : raw) as Record<string, any>;
  if (!data || typeof data !== 'object') throw new Error('La IA devolvió un formato no válido.');
  const rawLines = Array.isArray(data.lines) ? data.lines : Array.isArray(data.items) ? data.items : [];
  let packageMismatch = false;

  const lines = rawLines.slice(0, 200).map((item: any) => {
    const name = text(item?.name ?? item?.nombre ?? item?.descripcion ?? item?.description, 180);
    const rawQuantity = firstFinite(item?.quantity, item?.cantidad, item?.cant);
    const unitsPerPackage = firstFinite(
      item?.unitsPerPackage, item?.units_per_package, item?.unidadesPorEmpaque,
      item?.unidadesPorPaquete, item?.unitsPerPack,
    ) || unitsFromName(name) || 1;
    let packageQuantity = firstFinite(
      item?.packageQuantity, item?.package_quantity, item?.cantidadEmpaques,
      item?.cantidadPaquetes, item?.packages, item?.empaques,
    );
    const explicitTotalUnits = firstFinite(item?.totalUnits, item?.total_units, item?.unidadesTotales);
    if (!packageQuantity) {
      // En estas facturas Cant. es cantidad de empaques. Sin empaque, equivale a unidades.
      packageQuantity = rawQuantity || (explicitTotalUnits > 0 ? explicitTotalUnits / unitsPerPackage : 0);
    }
    const totalUnits = Number((packageQuantity * unitsPerPackage).toFixed(3));
    if (explicitTotalUnits > 0 && Math.abs(explicitTotalUnits - totalUnits) > 0.001) packageMismatch = true;

    let lineTotal = firstFinite(
      item?.lineTotal, item?.line_total, item?.refTotal, item?.ref_total,
      item?.totalRef, item?.subtotal, item?.total,
    );
    let packageCost = firstFinite(
      item?.packageCost, item?.package_cost, item?.refUnit, item?.ref_unit,
      item?.refUnitaria, item?.costoEmpaque, item?.costoPorEmpaque,
    );
    let unitCost = firstFinite(
      item?.unitCostPerUnit, item?.costPerUnit, item?.costoPorUnidad,
    );
    const legacyUnitCost = firstFinite(item?.unitCost, item?.unit_cost, item?.costoUnitario);
    if (!packageCost && !unitCost && legacyUnitCost > 0) {
      // Ref. unitaria es por empaque cuando la descripción trae Empaque xN.
      if (unitsPerPackage > 1) packageCost = legacyUnitCost;
      else unitCost = legacyUnitCost;
    }
    if (!lineTotal && packageQuantity > 0 && packageCost > 0) lineTotal = packageQuantity * packageCost;
    if (!lineTotal && totalUnits > 0 && unitCost > 0) lineTotal = totalUnits * unitCost;
    if (!packageCost && packageQuantity > 0 && lineTotal > 0) packageCost = lineTotal / packageQuantity;
    if (!unitCost && totalUnits > 0 && lineTotal > 0) unitCost = lineTotal / totalUnits;
    if (!unitCost && unitsPerPackage > 0 && packageCost > 0) unitCost = packageCost / unitsPerPackage;
    if (!packageCost && unitCost > 0) packageCost = unitCost * unitsPerPackage;

    return {
      name,
      sku: text(item?.sku ?? item?.code ?? item?.codigo, 60).toUpperCase(),
      category: text(item?.category ?? item?.categoria, 80) || 'General',
      quantity: totalUnits,
      packageQuantity: Number(packageQuantity.toFixed(3)),
      unitsPerPackage: Number(unitsPerPackage.toFixed(3)),
      totalUnits,
      packageCost: round4(packageCost),
      unitCost: round4(unitCost),
      lineTotal: round2(lineTotal),
      unit: text(item?.unit ?? item?.unidad, 30) || 'und',
      confidence: clamp01(item?.confidence ?? item?.confianza ?? 0.7),
    };
  }).filter((line) => line.name && line.packageQuantity > 0 && line.totalUnits > 0);

  if (!lines.length) throw new Error('No se pudieron leer productos en la foto. Revisa la imagen o carga manual.');

  const currencyRaw = text(data.currency ?? data.moneda, 12).toUpperCase();
  const hasRefUsd = firstFinite(data.totalRef, data.total_ref, data.totalUsd, data.totalUSD) > 0
    || rawLines.some((item: any) => firstFinite(item?.refTotal, item?.ref_total, item?.refUnit, item?.ref_unit, item?.packageCost) > 0);
  const currency = hasRefUsd || ['USD', '$', 'DOLARES', 'DÓLARES', 'REF', 'REFERENCIA'].includes(currencyRaw)
    ? 'USD'
    : ['VES', 'BS', 'BOLIVARES', 'BOLÍVARES'].includes(currencyRaw) ? 'VES' : 'UNKNOWN';
  const total = round2(Math.max(0, firstFinite(
    data.totalRef, data.total_ref, data.totalUsd, data.totalUSD, data.total, data.totalAmount,
  )));
  const linesTotal = round2(lines.reduce((sum, line) => sum + line.lineTotal, 0));
  const warnings = Array.isArray(data.warnings)
    ? data.warnings.map((w: unknown) => spanishWarning(text(w, 220))).filter(Boolean).slice(0, 10)
    : [];

  if (currency === 'UNKNOWN') warnings.push('No se detectó la moneda; se asumió USD. Verifica los costos.');
  if (currency === 'VES') warnings.push('Solo se leyeron montos en bolívares; se convertirán con la tasa actual. Verifica la tabla.');
  if (packageMismatch) warnings.push('Las unidades totales no cuadran con empaques por unidades; se calcularon como Cant. × unidades por empaque.');
  if (total > 0 && Math.abs(total - linesTotal) > Math.max(0.05, total * 0.01)) {
    warnings.push(`La suma de productos (${linesTotal.toFixed(2)}) no coincide con el total de factura (${total.toFixed(2)}).`);
  }
  if (lines.some((line) => line.confidence < 0.75)) warnings.push('Hay productos leídos con poca seguridad; revísalos en amarillo.');

  let supplier = text(data.supplier ?? data.proveedor);
  if (['YORDI SUAREZ', 'YORI SUAREZ'].includes(normalizeInvoiceName(supplier))) {
    supplier = '';
    warnings.push('El nombre leído es el cliente, no el proveedor; proveedor quedó sin identificar.');
  }

  return {
    supplier,
    date: parseDate(data.date ?? data.fecha),
    invoiceNumber: text(data.invoiceNumber ?? data.invoice_number ?? data.numeroFactura ?? data.numeroNota, 60),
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
  return {
    packageCostUsd: round4(line.packageCost / divisor),
    unitCostUsd: round4(line.unitCost / divisor),
    lineTotalUsd: round2(line.lineTotal / divisor),
  };
};

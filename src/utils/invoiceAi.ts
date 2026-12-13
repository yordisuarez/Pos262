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
  /** True si el total no se leyó (0/ausente) y se calculó sumando líneas. */
  totalIsCalculated?: boolean;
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
  // Avisos que no ayudan a validar montos: no alarmar por proveedor/campos.
  if (/proveedor|supplier|no se encontr[oó].*proveedor|campo .*ref|ref\. (unitaria|total) en d[oó]lares.*no est[aá] presente|se us[oó] el valor de la columna/i.test(warning)) return '';
  if (/currency is ves|total is in usd|usd format/i.test(warning)) return 'Se usaron solo los Ref. USD; verifica el total.';
  if (/^[a-z0-9 ,.:;()/-]+$/i.test(warning) && /\b(the|is|but|total|currency|format|missing|unclear)\b/i.test(warning)) {
    return 'Lectura dudosa; verifica la tabla.';
  }
  return warning.length > 110 ? `${warning.slice(0, 107).trim()}…` : warning;
};
const nearTenTimes = (smaller: number, larger: number) =>
  smaller > 0 && larger > 0 && larger / smaller >= 8 && larger / smaller <= 12;

export function parseInvoiceAiPayload(raw: unknown): InvoiceAiResult {
  const data = (typeof raw === 'string' ? JSON.parse(raw) : raw) as Record<string, any>;
  if (!data || typeof data !== 'object') throw new Error('La IA devolvió un formato no válido.');
  const rawLines = Array.isArray(data.lines) ? data.lines : Array.isArray(data.items) ? data.items : [];
  let packageMismatch = false;
  let decimalLineCorrections = 0;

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
      item?.lineTotal, item?.line_total, item?.secondRef, item?.ref2, item?.refTotal, item?.ref_total,
      item?.totalRef, item?.subtotal, item?.total,
    );
    let packageCost = firstFinite(
      item?.packageCost, item?.package_cost, item?.firstRef, item?.ref1, item?.refUnit, item?.ref_unit,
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
    // Decimal corrido en una línea: Cant×primera Ref. debe dar segunda Ref.
    // Solo se corrige el valor 8-12x menor si al multiplicarlo por 10 cuadra mejor.
    if (packageQuantity > 0 && packageCost > 0 && lineTotal > 0) {
      const expected = packageQuantity * packageCost;
      if (nearTenTimes(expected, lineTotal) && Math.abs(expected * 10 - lineTotal) < Math.abs(expected - lineTotal)) {
        packageCost *= 10; unitCost = 0; decimalLineCorrections += 1;
      } else if (nearTenTimes(lineTotal, expected) && Math.abs(lineTotal * 10 - expected) < Math.abs(lineTotal - expected)) {
        lineTotal *= 10; decimalLineCorrections += 1;
      }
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
  let total = round2(Math.max(0, firstFinite(
    data.totaleRef, data.totalRef, data.total_ref, data.totalUsd, data.totalUSD, data.total, data.totalAmount,
  )));
  const linesTotal = round2(lines.reduce((sum, line) => sum + line.lineTotal, 0));
  let decimalTotalCorrection = false;
  let totalIsCalculated = false;
  if (total <= 0 && linesTotal > 0) {
    // Total no leído en la foto: nunca mostrar 0.00, usar suma de productos.
    total = linesTotal;
    totalIsCalculated = true;
  }
  if (nearTenTimes(total, linesTotal) && Math.abs(total * 10 - linesTotal) < Math.abs(total - linesTotal)) {
    total = round2(total * 10);
    decimalTotalCorrection = true;
  }
  const warnings = Array.isArray(data.warnings)
    ? data.warnings.map((w: unknown) => spanishWarning(text(w, 220))).filter(Boolean).slice(0, 10)
    : [];

  if (currency === 'UNKNOWN') warnings.push('Moneda no detectada; se asumió USD.');
  if (currency === 'VES') warnings.push('Solo Bs; se convierte con la tasa actual.');
  if (packageMismatch) warnings.push('Unidades recalculadas: Cant. × und./empaque.');
  if (totalIsCalculated) warnings.push(`Total no leído; se usa suma de productos ${total.toFixed(2)}.`);
  if (decimalTotalCorrection) warnings.push(`Total Ref. corregido a ${total.toFixed(2)} por decimal; verifica.`);
  if (decimalLineCorrections) warnings.push(`Decimal corregido en ${decimalLineCorrections} línea(s); verifica.`);
  if (total > 0 && Math.abs(total - linesTotal) > Math.max(0.05, total * 0.01)) {
    warnings.push(`Suma ${linesTotal.toFixed(2)} ≠ total ${total.toFixed(2)}; verifica.`);
  }
  if (lines.some((line) => line.confidence < 0.75)) warnings.push('Productos con lectura dudosa en amarillo.');

  let supplier = text(data.supplier ?? data.proveedor);
  if (['YORDI SUAREZ', 'YORI SUAREZ'].includes(normalizeInvoiceName(supplier))) {
    supplier = ''; // cliente, no proveedor: sin aviso alarmante
  }

  return {
    supplier,
    date: parseDate(data.date ?? data.fecha),
    invoiceNumber: text(data.invoiceNumber ?? data.invoice_number ?? data.numeroFactura ?? data.numeroNota, 60),
    currency, total, totalIsCalculated, lines,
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

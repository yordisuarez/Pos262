import { extractPresentation } from './skuGenerator';
import type { Product } from '../types/pos';

export const round2 = (v: number) => Math.round((v + Number.EPSILON) * 100) / 100;
export const round4 = (v: number) => Math.round((v + Number.EPSILON) * 10000) / 10000;

export const normalizeInvoiceName = (value: string): string =>
  value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim();

const STOP = new Set(['DE','DEL','LA','EL','LOS','LAS','CON','SIN','UNIDAD','UNIDADES','UND']);
export const nameTokens = (value: string): string[] =>
  normalizeInvoiceName(value).split(' ').filter((t) => t.length >= 2 && !STOP.has(t));

export const nameSimilarity = (a: string, b: string): number => {
  const aa = new Set(nameTokens(a));
  const bb = new Set(nameTokens(b));
  if (!aa.size || !bb.size) return 0;
  const common = [...aa].filter((t) => bb.has(t)).length;
  const jaccard = common / new Set([...aa, ...bb]).size;
  const containment = common / Math.min(aa.size, bb.size);
  let score = jaccard * 0.45 + containment * 0.55;
  const pa = extractPresentation(a);
  const pb = extractPresentation(b);
  if (pa && pb) score += pa === pb ? 0.12 : -0.18;
  return Math.max(0, Math.min(1, score));
};

export interface LotMatch {
  kind: 'exact' | 'alias' | 'candidate' | 'none';
  product?: Product;
  score: number;
}

export const findLotProductMatch = (
  name: string,
  sku: string,
  products: Product[],
  aliases: Record<string, string> = {},
): LotMatch => {
  const cleanSku = sku.trim().toUpperCase();
  if (cleanSku) {
    const exact = products.find((p) => p.sku.toUpperCase() === cleanSku || (p.barcode || '').toUpperCase() === cleanSku);
    if (exact) return { kind: 'exact', product: exact, score: 1 };
  }
  const aliasId = aliases[normalizeInvoiceName(name)];
  const aliasProduct = aliasId ? products.find((p) => p.id === aliasId) : undefined;
  if (aliasProduct) return { kind: 'alias', product: aliasProduct, score: 1 };

  let best: Product | undefined;
  let bestScore = 0;
  for (const product of products) {
    const score = nameSimilarity(name, product.name);
    if (score > bestScore) { best = product; bestScore = score; }
  }
  return best && bestScore >= 0.55
    ? { kind: 'candidate', product: best, score: bestScore }
    : { kind: 'none', score: bestScore };
};

export interface GroupableLotLine {
  name: string;
  quantity: number;
  unitCostUsd: number;
  manualTransportUsd: number | null;
  matchKey: string;
}

export const groupLotLines = <T extends GroupableLotLine>(lines: T[]): T[] => {
  const grouped = new Map<string, T>();
  for (const line of lines) {
    const key = `${line.matchKey}|${normalizeInvoiceName(line.name)}`;
    const current = grouped.get(key);
    if (!current) { grouped.set(key, { ...line }); continue; }
    const quantity = current.quantity + line.quantity;
    current.unitCostUsd = quantity > 0
      ? round4((current.quantity * current.unitCostUsd + line.quantity * line.unitCostUsd) / quantity)
      : 0;
    current.quantity = Number(quantity.toFixed(3));
    current.manualTransportUsd =
      current.manualTransportUsd === null && line.manualTransportUsd === null
        ? null
        : round2((current.manualTransportUsd || 0) + (line.manualTransportUsd || 0));
  }
  return [...grouped.values()];
};

export const transportWeight = (name: string, category: string, quantity: number): number => {
  const text = normalizeInvoiceName(`${category} ${name}`);
  const presentation = extractPresentation(name);
  let perUnit = 0.12;
  const amount = parseFloat(presentation) || 0;
  if (presentation.endsWith('KG')) perUnit = Math.max(0.35, amount);
  else if (presentation.endsWith('L')) perUnit = Math.max(0.25, amount * 0.8);
  else if (presentation.endsWith('ML')) perUnit = Math.max(0.08, amount / 1000);
  else if (presentation.endsWith('G')) perUnit = Math.max(0.05, amount / 1000);
  else if (presentation.endsWith('LB')) perUnit = Math.max(0.2, amount * 0.45);
  if (/\b(ARROZ|PACA|BULTO|HARINA|AZUCAR|ACEITE)\b/.test(text)) perUnit *= 1.6;
  if (/\b(GALLETA|CHICLE|CARAMELO|SOBRE|PEQUENO)\b/.test(text)) perUnit *= 0.45;
  return Math.max(0.01, quantity) * perUnit;
};

export interface TransportLine {
  name: string;
  category: string;
  quantity: number;
  manualTransportUsd: number | null;
}

export const allocateTransport = (lines: TransportLine[], totalUsd: number) => {
  const total = round2(Math.max(0, totalUsd || 0));
  const manualTotal = round2(lines.reduce((sum, l) => sum + (l.manualTransportUsd || 0), 0));
  if (manualTotal > total + 0.005) {
    return { allocations: lines.map((l) => l.manualTransportUsd || 0), assignedUsd: manualTotal, remainingUsd: round2(total - manualTotal), error: 'El transporte manual supera el total del viaje.' };
  }
  const rest = round2(total - manualTotal);
  // Solo líneas reales con cantidad reciben reparto automático: la línea
  // vacía inicial no se queda con el transporte antes de cargar la factura.
  const autoIndexes = lines
    .map((l, i) => l.manualTransportUsd === null && l.quantity > 0 && l.name.trim() ? i : -1)
    .filter((i) => i >= 0);
  const weights = autoIndexes.map((i) => transportWeight(lines[i].name, lines[i].category, lines[i].quantity));
  const weightTotal = weights.reduce((a, b) => a + b, 0);
  const allocations = lines.map((l) => l.manualTransportUsd || 0);
  let assignedAuto = 0;
  autoIndexes.forEach((lineIndex, position) => {
    const value = position === autoIndexes.length - 1
      ? round2(rest - assignedAuto)
      : round2(weightTotal > 0 ? rest * weights[position] / weightTotal : 0);
    allocations[lineIndex] = value;
    assignedAuto = round2(assignedAuto + value);
  });
  const assignedUsd = round2(allocations.reduce((a, b) => a + b, 0));
  return { allocations, assignedUsd, remainingUsd: round2(total - assignedUsd), error: '' };
};

export const weightedAverageCost = (oldStock: number, oldCost: number, quantity: number, newUnitCost: number): number => {
  if (quantity <= 0) return round4(oldCost);
  if (oldStock <= 0) return round4(newUnitCost);
  return round4((oldStock * oldCost + quantity * newUnitCost) / (oldStock + quantity));
};

export const makeLotNumber = (date = new Date()): string => {
  const stamp = date.toISOString().slice(0, 10).replace(/-/g, '');
  return `LOTE-${stamp}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`;
};

export const createConfirmGuard = () => {
  let locked = false;
  return {
    tryAcquire: () => { if (locked) return false; locked = true; return true; },
    release: () => { locked = false; },
    isLocked: () => locked,
  };
};

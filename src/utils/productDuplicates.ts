import type { Product } from '../types/pos';

export const normalizeProductText = (value: unknown): string =>
  String(value ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');

export const normalizeSku = (value: unknown): string =>
  String(value ?? '').trim().toUpperCase();

export interface DuplicateSkuGroup {
  sku: string;
  products: Product[];
}

export function findDuplicateSkuGroups(products: Product[]): DuplicateSkuGroup[] {
  const bySku = new Map<string, Product[]>();
  for (const product of products) {
    const sku = normalizeSku(product.sku);
    if (!sku) continue;
    const group = bySku.get(sku) ?? [];
    group.push(product);
    bySku.set(sku, group);
  }
  return [...bySku.entries()]
    .filter(([, group]) => group.length > 1)
    .map(([sku, group]) => ({ sku, products: group }))
    .sort((a, b) => a.sku.localeCompare(b.sku));
}

const KNOWN_DEMO_PRODUCTS = new Map<string, string>([
  ['VIV-103', 'aceite vegetal comestible 1 l'],
  ['VIV-104', 'cafe molido gourmet 500 g'],
  ['BEB-201', 'agua mineral sin gas 1.5 l'],
  ['BEB-202', 'refresco cola retornable 2 l'],
  ['BEB-203', 'malta enlatada pack x6'],
  ['SNK-301', 'galletas de chocolate 240 g'],
  ['SNK-302', 'platanitos salados artesanales 150 g'],
  ['LIM-401', 'detergente liquido concentrado 2 l'],
]);

export function totalProductStock(product: Pick<Product, 'stockByBranch'>): number {
  return Object.values(product.stockByBranch ?? {}).reduce(
    (sum, qty) => sum + (Number.isFinite(Number(qty)) ? Number(qty) : 0),
    0
  );
}

/**
 * Solo la semilla demo conocida, con SKU + nombre exactos y stock total 0.
 * Un producto real adoptado con stock, otro nombre u otro SKU no se toca.
 */
export function isKnownDemoProduct(
  product: Pick<Product, 'sku' | 'name' | 'stockByBranch'>
): boolean {
  const expectedName = KNOWN_DEMO_PRODUCTS.get(normalizeSku(product.sku));
  return Boolean(
    expectedName &&
      normalizeProductText(product.name) === expectedName &&
      totalProductStock(product) === 0
  );
}

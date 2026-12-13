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

const KNOWN_DEMO_IDS = new Set([
  'prod-01', 'prod-02', 'prod-03', 'prod-04',
  'prod-05', 'prod-06', 'prod-07', 'prod-08',
]);

/** Nombre canónico: tolera variantes de la semilla como Packx6, 240g o 1L. */
export function canonicalDemoName(value: unknown): string {
  return normalizeProductText(value)
    .replace(/packx(?=\d)/g, 'pack x')
    .replace(/([a-z])(\d)/g, '$1 $2')
    .replace(/(\d)([a-z])/g, '$1 $2')
    .replace(/[^a-z0-9.]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Solo la semilla demo confirmada por el dueño: ID prod-01..08, o
 * SKU + nombre exactos (variantes de espaciado de la semilla), con
 * cualquier stock. Mismo SKU con otro nombre no se toca.
 */
export function isKnownDemoProduct(
  product: Partial<Pick<Product, 'id' | 'sku' | 'name' | 'stockByBranch'>>
): boolean {
  const id = String(product.id ?? '').trim().toLowerCase();
  const sku = normalizeSku(product.sku);
  if (KNOWN_DEMO_IDS.has(id) || KNOWN_DEMO_IDS.has(sku.toLowerCase())) return true;
  const expectedName = KNOWN_DEMO_PRODUCTS.get(sku);
  return Boolean(expectedName && canonicalDemoName(product.name) === canonicalDemoName(expectedName));
}

export function findKnownDemoProducts(products: Product[]): Product[] {
  return products.filter(isKnownDemoProduct);
}

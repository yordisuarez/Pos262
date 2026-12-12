const normalize = (value: string): string =>
  value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase();

const lettersOnly = (value: string): string => normalize(value).replace(/[^A-Z]/g, '');

const code3 = (value: string, fallback: string): string => {
  const letters = lettersOnly(value);
  return (letters.slice(0, 3) || fallback).padEnd(3, 'X');
};

const SPECIAL_PRESENTATIONS: Array<[RegExp, string]> = [
  [/\bLITRO\s+Y\s+MEDIO\b/, '1.5L'],
  [/\bKILO\s+Y\s+MEDIO\b/, '1.5KG'],
  [/\bMEDIO\s+LITRO\b/, '500ML'],
  [/\b1\s*\/\s*2\s*(?:LITROS?|LT|L)\b/, '500ML'],
  [/½\s*(?:LITROS?|LT|L)\b/, '500ML'],
  [/\bCUARTO\s+DE\s+LITRO\b/, '250ML'],
  [/\b1\s*\/\s*4\s*(?:LITROS?|LT|L)\b/, '250ML'],
  [/\bMEDIO\s+KILO\b/, '500G'],
  [/\b1\s*\/\s*2\s*(?:KILOS?|KG)\b/, '500G'],
  [/\bCUARTO\s+DE\s+KILO\b/, '250G'],
  [/\b1\s*\/\s*4\s*(?:KILOS?|KG)\b/, '250G'],
];

const NUMERIC_PRESENTATION =
  /(\d+(?:[.,]\d+)?)\s*(ML|CC|LT|LITROS?|L|KG|KILOS?|GRAMOS?|GRS?|G|LIBRAS?|LBS?|ONZAS?|OZ|UND|UNIDADES?)\b/;

export const extractPresentation = (name: string): string => {
  const normalized = normalize(name);
  for (const [pattern, code] of SPECIAL_PRESENTATIONS) {
    if (pattern.test(normalized)) return code;
  }
  const match = normalized.match(NUMERIC_PRESENTATION);
  if (!match) return '';
  const amount = match[1]
    .replace(',', '.')
    .replace(/(\.\d*?)0+$/, '$1')
    .replace(/\.$/, '');
  const unitRaw = match[2];
  const unit =
    unitRaw === 'ML' || unitRaw === 'CC'
      ? 'ML'
      : unitRaw === 'LT' || unitRaw.startsWith('LITRO') || unitRaw === 'L'
        ? 'L'
        : unitRaw === 'KG' || unitRaw.startsWith('KILO')
          ? 'KG'
          : unitRaw.startsWith('GRAMO') || unitRaw.startsWith('GR') || unitRaw === 'G'
            ? 'G'
            : unitRaw.startsWith('LIBRA') || unitRaw.startsWith('LB')
              ? 'LB'
              : unitRaw.startsWith('ONZA') || unitRaw === 'OZ'
                ? 'OZ'
                : 'UND';
  return `${amount}${unit}`;
};

const stripPresentation = (name: string): string => {
  let cleaned = normalize(name);
  for (const [pattern] of SPECIAL_PRESENTATIONS) {
    cleaned = cleaned.replace(new RegExp(pattern.source, 'g'), ' ');
  }
  return cleaned.replace(new RegExp(NUMERIC_PRESENTATION.source, 'g'), ' ');
};

const GENERIC_WORDS = new Set([
  'REFRESCO', 'PRODUCTO', 'UNIDAD', 'PAQUETE', 'CAJA', 'BULTO', 'BOTELLA',
  'LATA', 'BOLSA', 'DE', 'DEL', 'LA', 'EL', 'LOS', 'LAS', 'CON', 'SIN',
  'MEDIO', 'MEDIA', 'CUARTO', 'KILO', 'KILOS', 'LITRO', 'LITROS', 'GRAMO',
  'GRAMOS', 'LIBRA', 'LIBRAS', 'ONZA', 'ONZAS',
]);

export interface GenerateSkuInput {
  category: string;
  name: string;
  brand?: string;
  subcategory?: string;
  presentation?: string;
  existingSkus: string[];
  excludeSku?: string;
}

export const generateSku = ({
  category,
  name,
  brand,
  subcategory,
  presentation,
  existingSkus,
  excludeSku,
}: GenerateSkuInput): string => {
  const categoryCode = code3(category, 'GEN');
  const presentationCode =
    extractPresentation(presentation || '') || extractPresentation(name);

  const nameWithoutPresentation = stripPresentation(name);
  const tokens = nameWithoutPresentation
    .split(/[^A-Z]+/)
    .filter((token) => token.length >= 2 && !GENERIC_WORDS.has(token));

  const brandSource =
    brand?.trim() ||
    subcategory?.trim() ||
    tokens[1] ||
    tokens[0] ||
    category;
  const brandCode = code3(brandSource, 'PRO');

  const parts = [categoryCode, brandCode];
  if (presentationCode) parts.push(presentationCode);
  const prefix = parts.join('-');

  const taken = new Set(
    existingSkus
      .map((sku) => sku.trim().toUpperCase())
      .filter((sku) => sku && sku !== excludeSku?.trim().toUpperCase())
  );

  let next = 1;
  const pattern = new RegExp(`^${prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}-(\\d+)$`);
  taken.forEach((sku) => {
    const match = sku.match(pattern);
    if (match) next = Math.max(next, parseInt(match[1], 10) + 1);
  });

  let candidate = `${prefix}-${String(next).padStart(3, '0')}`;
  while (taken.has(candidate)) {
    next += 1;
    candidate = `${prefix}-${String(next).padStart(3, '0')}`;
  }
  return candidate;
};

export const isDuplicateSku = (
  sku: string,
  products: Array<{ id: string; sku: string }>,
  currentProductId?: string | null
): boolean => {
  const clean = sku.trim().toUpperCase();
  if (!clean) return false;
  return products.some(
    (product) =>
      product.id !== currentProductId &&
      product.sku.trim().toUpperCase() === clean
  );
};

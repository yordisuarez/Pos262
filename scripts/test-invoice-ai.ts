import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { convertInvoiceLineToUsd, invoiceDuplicateKey, parseInvoiceAiPayload } from '../src/utils/invoiceAi';
import { buildOpenRouterInvoiceRequest, describeOpenRouterFailure, parseOpenRouterModels, requestOpenRouterInvoice } from '../src/utils/openRouterInvoice';

const parsed = parseInvoiceAiPayload(JSON.stringify({
  supplier: 'Distribuidora Prueba', date: '2026-12-12', invoiceNumber: 'F-001',
  currency: 'VES', total: 9500, confidence: 0.9, warnings: [],
  lines: [
    { name: 'ARROZ LOLA 800G', sku: '7593631008349', category: 'Víveres', quantity: 10, unit: 'und', unitCost: 617.5, lineTotal: 6175, confidence: 0.95 },
    { name: 'GALLETA', quantity: 5, unitCost: 100, lineTotal: 500, confidence: 0.6 },
  ],
}));
assert.equal(parsed.lines.length, 2);
assert.equal(parsed.lines[0].unit, 'und');
assert.equal(parsed.currency, 'VES');
assert.ok(parsed.warnings.some((w) => w.includes('≠ total')), 'avisa total vs suma');
assert.ok(parsed.warnings.some((w) => w.includes('lectura dudosa')), 'avisa lectura dudosa');
assert.equal(convertInvoiceLineToUsd(parsed.lines[0], 'VES', 950).unitCostUsd, 0.65);
assert.ok(parsed.warnings.some((w) => w.includes('Solo Bs')), 'fallback solo Bs avisa en español');
assert.equal(invoiceDuplicateKey('Distribuidora Prueba', 'F-001'), invoiceDuplicateKey('DISTRIBUIDORA PRUEBA', 'F001'));
assert.equal(invoiceDuplicateKey('X', ''), '');
assert.throws(() => parseInvoiceAiPayload({ lines: [] }));


// Fixture nota de entrega 25051: solo columnas Ref. USD, Bs ignorados.
const refInvoice = parseInvoiceAiPayload({
  supplier: 'YORDI SUAREZ', date: '28/09/2026', invoiceNumber: '25051',
  currency: 'VES', total: 232493.95, totalRef: 109.89, confidence: 0.92,
  warnings: ['currency is VES but total is in USD format'],
  lines: [
    { name: 'ACEITE LA PAMPA 500ML (Empaque x12 Unid.)', category: 'Víveres', packageQuantity: 1, unitsPerPackage: 12, totalUnits: 12, packageCost: 17.42, unitCost: 1.4517, lineTotal: 17.42, confidence: 0.95 },
    { name: 'LECHE COMPLETA KALY 120G (Empaque x24 Unid.)', packageQuantity: 0.5, unitsPerPackage: 24, totalUnits: 12, packageCost: 34.55, lineTotal: 17.28, confidence: 0.95 },
    { name: 'PAÑAL BABY FINGER ROJO G*18 (Empaque x12 Unid.)', quantity: 0.5, packageCost: 42.38, lineTotal: 21.19, confidence: 0.9 },
    { name: 'VENTILADOR B 18 PULGADA (Empaque x1 Unid.)', packageQuantity: 3, unitsPerPackage: 1, totalUnits: 3, packageCost: 18, lineTotal: 54, confidence: 0.9 },
  ],
});
assert.equal(refInvoice.currency, 'USD', 'Ref. manda sobre Bs');
assert.equal(refInvoice.total, 109.89, 'total final Ref. USD');
assert.equal(refInvoice.date, '2026-09-28');
assert.equal(refInvoice.invoiceNumber, '25051');
assert.equal(refInvoice.supplier, '', 'Yordi Suarez es cliente, no proveedor');
assert.equal(refInvoice.lines[1].packageQuantity, 0.5);
assert.equal(refInvoice.lines[1].unitsPerPackage, 24);
assert.equal(refInvoice.lines[1].totalUnits, 12, '0.5 empaque x24 = 12 unidades');
assert.equal(refInvoice.lines[1].quantity, 12);
assert.equal(refInvoice.lines[1].packageCost, 34.55);
assert.equal(refInvoice.lines[1].unitCost, 1.44);
assert.equal(refInvoice.lines[1].lineTotal, 17.28, 'subtotal Ref. línea');
assert.equal(refInvoice.lines[2].unitsPerPackage, 12, 'unidades desde Empaque x12');
assert.equal(refInvoice.lines[2].totalUnits, 6);
assert.equal(convertInvoiceLineToUsd(refInvoice.lines[1], refInvoice.currency, 950).unitCostUsd, 1.44, 'USD no se divide por tasa');
assert.ok(refInvoice.warnings.every((w) => !/currency is|USD format/i.test(w)), 'avisos en español');
console.log('invoice-ai: fixture 25051 Ref. USD, empaques y 0.5x24 OK');


// Decimal corrido: total 27.28 con suma 255.15 -> 272.80, diferencia sigue avisada.
const decimalTotal = parseInvoiceAiPayload({
  supplier: '', date: '29/09/2026', invoiceNumber: '25051', currency: 'USD', total: '27,28',
  warnings: [
    'No se encontró el proveedor.',
    "El campo 'Ref. unitaria en dólares' no está presente en todas las líneas, se usó el valor de la columna 'Ref.' como referencia unitaria en dólares.",
    "El campo 'Ref. total en dólares' no está presente en todas las líneas, se usó el valor de la columna 'Ref.' como referencia total en dólares.",
  ],
  lines: [
    { name: 'PRODUCTO A (Empaque x6 Unid.)', packageQuantity: 2, unitsPerPackage: 6, packageCost: '4,95', lineTotal: '9,90', confidence: 0.95 },
    { name: 'PRODUCTO B (Empaque x12 Unid.)', packageQuantity: 1, unitsPerPackage: 12, packageCost: 245.25, lineTotal: 245.25, confidence: 0.95 },
  ],
});
assert.equal(decimalTotal.total, 272.80, '27.28 corregido x10');
assert.equal(decimalTotal.date, '2026-09-29');
assert.ok(decimalTotal.warnings.some((w) => w.includes('corregido a 272.80')), 'aviso corto decimal total');
assert.ok(decimalTotal.warnings.some((w) => w.includes('Suma 255.15 ≠ total 272.80')), 'diferencia sigue avisada');
assert.ok(decimalTotal.warnings.every((w) => !/proveedor|campo|no está presente/i.test(w)), 'sin avisos largos proveedor/campos');

// Decimal corrido en línea, en ambos sentidos seguros.
const decimalLines = parseInvoiceAiPayload({
  invoiceNumber: 'X1', currency: 'USD', total: 19.80,
  lines: [
    { name: 'GLUP (Empaque x6 Unid.)', packageQuantity: 2, unitsPerPackage: 6, packageCost: 0.495, lineTotal: 9.90, confidence: 0.95 },
    { name: 'UVA (Empaque x6 Unid.)', packageQuantity: 2, unitsPerPackage: 6, packageCost: 4.95, lineTotal: 0.99, confidence: 0.95 },
  ],
});
assert.equal(decimalLines.lines[0].packageCost, 4.95, 'primera Ref. corregida x10');
assert.equal(decimalLines.lines[1].lineTotal, 9.90, 'segunda Ref. corregida x10');
assert.ok(decimalLines.warnings.some((w) => w.includes('Decimal corregido en 2')), 'aviso decimal líneas');

// Factura 30874, dos páginas en una foto: total exacto Ref. USD 269.26.
const invoice30874 = parseInvoiceAiPayload({
  supplier: 'YORDI SUAREZ', date: '12/12/2026', invoiceNumber: '30874', currency: 'USD', total: '269,26',
  lines: [
    { name: 'ARROZ KALY TRADICIONAL 900G (Empaque x24 Unid.)', packageQuantity: 1, unitsPerPackage: 24, packageCost: '17,30', lineTotal: '17,30', confidence: 0.95 },
    { name: 'AZUCAR MIMASA 900G (Empaque x20 Unid.)', packageQuantity: 1, unitsPerPackage: 20, packageCost: 21.70, lineTotal: 21.70, confidence: 0.95 },
    { name: 'DETERGENTE ALIVE MORADO 500G (Empaque x24 Unid.)', packageQuantity: 1, unitsPerPackage: 24, packageCost: 30.80, lineTotal: 30.80, confidence: 0.95 },
    { name: 'HARINA TRIGO LA PAMPA LEUDANTE 900G (Empaque x10 Unid.)', packageQuantity: 2, unitsPerPackage: 10, packageCost: 7.65, lineTotal: 15.30, confidence: 0.95 },
    { name: 'REFRESCO GLUP FRESH 2L (Empaque x6 Unid.)', packageQuantity: 2, unitsPerPackage: 6, packageCost: 4.95, lineTotal: 9.90, confidence: 0.95 },
    { name: 'JUGO JUSTY DURAZNO 1.5LT (Empaque x12 Unid.)', packageQuantity: 1, unitsPerPackage: 12, packageCost: 10.36, lineTotal: 10.36, confidence: 0.95 },
    { name: 'REFRESCO GLUP KOLITA 2L (Empaque x6 Unid.)', packageQuantity: 3, unitsPerPackage: 6, packageCost: 4.95, lineTotal: 14.85, confidence: 0.95 },
    { name: 'LECHE COMPLETA KALY 120G (Empaque x24 Unid.)', packageQuantity: 0.5, unitsPerPackage: 24, packageCost: 32.30, lineTotal: 16.15, confidence: 0.95 },
    { name: 'REFRESCO GLUP UVA 2L (Empaque x6 Unid.)', packageQuantity: 2, unitsPerPackage: 6, packageCost: 4.95, lineTotal: 9.90, confidence: 0.95 },
    { name: 'PASTA HORIZONTE CORTA DEDALITO 1KG (Empaque x12 Unid.)', packageQuantity: 1, unitsPerPackage: 12, packageCost: 18.84, lineTotal: 18.84, confidence: 0.95 },
    { name: 'GALLETA YUPI CHOCOLATE 110G (Empaque x30 Unid.)', packageQuantity: 1, unitsPerPackage: 30, packageCost: 14.40, lineTotal: 14.40, confidence: 0.95 },
    { name: 'REFRESCO COCA COLA 1L (Empaque x12 Unid.)', packageQuantity: 1, unitsPerPackage: 12, packageCost: 10.50, lineTotal: 10.50, confidence: 0.95 },
    { name: 'REFRESCO COCA COLA 1.5L (Empaque x6 Unid.)', packageQuantity: 4, unitsPerPackage: 6, packageCost: 6.80, lineTotal: 27.20, confidence: 0.95 },
    { name: 'REFRESCO COCA COLA 2L (Empaque x6 Unid.)', packageQuantity: 2, unitsPerPackage: 6, packageCost: 8.38, lineTotal: 16.76, confidence: 0.95 },
    { name: 'JABON AZUL LAS LLAVES 200G (Empaque x12 Unid.)', packageQuantity: 1, unitsPerPackage: 12, packageCost: 12.58, lineTotal: 12.58, confidence: 0.95 },
    { name: 'REFRESCO GLUP COLA 2LT (Empaque x6 Unid.)', packageQuantity: 2, unitsPerPackage: 6, packageCost: 6.18, lineTotal: 12.36, confidence: 0.95 },
    { name: 'JUGO JUSTY MANZANA 1.5L (Empaque x12 Unid.)', packageQuantity: 1, unitsPerPackage: 12, packageCost: 10.36, lineTotal: 10.36, confidence: 0.95 },
  ],
});
assert.equal(invoice30874.invoiceNumber, '30874');
assert.equal(invoice30874.date, '2026-12-12');
assert.equal(invoice30874.total, 269.26, 'total exacto 30874');
assert.equal(Math.round(invoice30874.lines.reduce((sum, line) => sum + line.lineTotal, 0) * 100) / 100, 269.26, 'líneas 30874 cuadran');
assert.equal(invoice30874.lines.length, 17, 'dos páginas, todas las líneas');
assert.ok(!invoice30874.warnings.some((w) => w.includes('≠ total')), 'sin aviso diferencia 30874');
console.log('invoice-ai: decimal total/líneas y factura 30874 (269.26) OK');

const client = readFileSync(new URL('../src/services/invoiceAiClient.ts', import.meta.url), 'utf8');
const api = readFileSync(new URL('../api/scan-invoice.ts', import.meta.url), 'utf8');
for (const source of [client, api]) {
  assert.ok(!/localStorage\.setItem|indexedDB|supabase\.storage|\.from\(['"]/.test(source), 'la foto no se persiste');
  assert.ok(!/console\.(log|error|warn)/.test(source), 'la foto no se loguea');
}
assert.ok(api.includes('process.env.OPENROUTER_API_KEY'), 'clave solo servidor');
assert.ok(api.includes('process.env.OPENROUTER_MODELS'), 'modelos por entorno');
assert.ok(api.includes('AI_NOT_CONFIGURED'), 'fallback sin clave');
assert.ok(api.includes('/auth/v1/user'), 'verifica sesión Supabase');
assert.ok(api.includes('Falta OPENROUTER_API_KEY en Vercel Production'), 'diagnóstico falta clave');
assert.ok(api.includes('SESSION_INVALID'), 'diagnóstico sesión');
const lotUi = readFileSync(new URL('../src/components/PurchaseLotManager.tsx', import.meta.url), 'utf8');
assert.ok(lotUi.includes('temporalmente a OpenRouter'), 'UI dice OpenRouter');
assert.ok(api.includes('PRIMERA columna Ref.') && api.includes('SEGUNDA columna Ref.'), 'prompt primera/segunda Ref.');
assert.ok(api.includes('dos páginas') && api.includes('Totale Ref.'), 'prompt dos páginas/total final');
assert.ok(api.includes('packageQuantity') && api.includes('unitsPerPackage'), 'prompt empaques separados');
assert.ok(lotUi.includes('Cant. empaques') && lotUi.includes('Und. por empaque') && lotUi.includes('Subtotal Ref.'), 'tabla empaques/subtotal');
assert.ok(lotUi.includes('FACT-${result.invoiceNumber'), 'número factura como lote');
assert.ok(!lotUi.includes('temporalmente a Gemini'), 'UI ya no dice Gemini');

assert.deepEqual(parseOpenRouterModels(' modelo/a:free, modelo/b ,modelo/a:free '), ['modelo/a:free', 'modelo/b']);
assert.ok(parseOpenRouterModels('').some((model) => model.endsWith(':free')), 'default gratis primero');
const requestBody = buildOpenRouterInvoiceRequest('modelo/a:free', 'image/jpeg', 'QUJD') as any;
assert.equal(requestBody.messages[0].content[1].image_url.url, 'data:image/jpeg;base64,QUJD');
assert.equal(requestBody.response_format.type, 'json_object');
let calls = 0;
const fallbackContent = await requestOpenRouterInvoice({
  apiKey: 'test', models: ['modelo/a:free', 'modelo/b'], mimeType: 'image/jpeg', data: 'QUJD',
  fetchImpl: async (url: string, init: any) => {
    calls += 1;
    assert.equal(url, 'https://openrouter.ai/api/v1/chat/completions');
    if (calls === 1) return { ok: false, status: 429 };
    assert.equal(JSON.parse(init.body).model, 'modelo/b');
    return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: '{"lines":[]}' } }] }) };
  },
});
assert.equal(calls, 2, '429 pasa al siguiente modelo');
assert.equal(fallbackContent, '{"lines":[]}');

console.log('invoice-ai: OpenRouter, fallback 429, parser, mismatch, duplicado, conversión Bs y no persistencia OK');


for (const [status, code, text] of [[401, 'OPENROUTER_AUTH', 'OPENROUTER_API_KEY'], [429, 'OPENROUTER_RATE_LIMIT', '429'], [404, 'OPENROUTER_MODEL_UNAVAILABLE', 'OPENROUTER_MODELS']] as const) {
  let failure: unknown;
  try {
    await requestOpenRouterInvoice({ apiKey: 'test', models: ['modelo/x'], mimeType: 'image/jpeg', data: 'QUJD', fetchImpl: async () => ({ ok: false, status }) });
  } catch (error) { failure = error; }
  const described = describeOpenRouterFailure(failure);
  assert.equal(described.code, code);
  assert.ok(described.error.includes(text), `error seguro ${status}`);
  assert.ok(!described.error.includes('test'), 'error no expone clave');
}
console.log('invoice-ai: errores seguros 401/404/429 OK');

// Total 0/ausente: se usa suma de productos, nunca 0.00 (evidencia 30874: suma 252.31).
const zeroTotal = parseInvoiceAiPayload({
  invoiceNumber: '30874', date: '12/12/2026', currency: 'USD', total: 0,
  lines: [
    { name: 'ARROZ (Empaque x24 Unid.)', packageQuantity: 1, unitsPerPackage: 24, packageCost: 252.31, lineTotal: 252.31, confidence: 0.9 },
  ],
});
assert.equal(zeroTotal.total, 252.31, 'total 0 -> suma de productos');
assert.equal(zeroTotal.totalIsCalculated, true);
assert.ok(zeroTotal.warnings.some((w) => w.includes('Total no leído; se usa suma de productos 252.31')), 'aviso total calculado');
const absentTotal = parseInvoiceAiPayload({ invoiceNumber: '1', currency: 'USD', lines: [{ name: 'X', packageQuantity: 2, unitsPerPackage: 1, packageCost: 5, lineTotal: 10 }] });
assert.equal(absentTotal.total, 10, 'total ausente -> suma');
assert.ok(api.includes('SOLO texto y números IMPRESOS') && api.includes('marcas manuscritas') || api.includes('marca manuscrita'), 'prompt ignora marcas manuscritas');
assert.ok(api.includes('nunca uses un número manuscrito'), 'prompt no usa números a mano');
assert.ok(lotUi.includes('Tomar foto factura') && lotUi.includes('Cargar archivo'), 'cámara y cargar archivo coexisten');
assert.ok(lotUi.includes('getUserMedia') && lotUi.includes("facingMode: { ideal: 'environment' }"), 'cámara trasera en app');
assert.ok(lotUi.includes('capture="environment"'), 'fallback cámara nativa');
assert.ok(lotUi.includes('Encaja la factura dentro del recuadro'), 'recuadro guía');
assert.ok(lotUi.includes('Repetir') && lotUi.includes('capturar otra página') && lotUi.includes('Usar y procesar con IA'), 'repetir/otra página/procesar');
assert.ok(lotUi.includes('marcas manuscritas se ignoran'), 'UI avisa solo impresos');
assert.ok(lotUi.includes('Total calculado') && lotUi.includes('Diferencia'), 'total calculado y diferencia visibles');
console.log('invoice-ai: total calculado, cámara/fallback y marcas manuscritas OK');

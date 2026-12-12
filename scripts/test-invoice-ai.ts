import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { convertInvoiceLineToUsd, invoiceDuplicateKey, parseInvoiceAiPayload } from '../src/utils/invoiceAi';

const parsed = parseInvoiceAiPayload(JSON.stringify({
  supplier: 'Distribuidora Prueba', date: '2026-12-12', invoiceNumber: 'F-001',
  currency: 'VES', total: 9500, confidence: 0.9, warnings: [],
  lines: [
    { name: 'ARROZ LOLA 800G', sku: '7593631008349', category: 'Víveres', quantity: 10, unitCost: 617.5, lineTotal: 6175, confidence: 0.95 },
    { name: 'GALLETA', quantity: 5, unitCost: 100, lineTotal: 500, confidence: 0.6 },
  ],
}));
assert.equal(parsed.lines.length, 2);
assert.equal(parsed.currency, 'VES');
assert.ok(parsed.warnings.some((w) => w.includes('no coincide')), 'avisa total vs suma');
assert.ok(parsed.warnings.some((w) => w.includes('poca seguridad')), 'avisa lectura dudosa');
assert.equal(convertInvoiceLineToUsd(parsed.lines[0], 'VES', 950).unitCostUsd, 0.65);
assert.equal(invoiceDuplicateKey('Distribuidora Prueba', 'F-001'), invoiceDuplicateKey('DISTRIBUIDORA PRUEBA', 'F001'));
assert.equal(invoiceDuplicateKey('X', ''), '');
assert.throws(() => parseInvoiceAiPayload({ lines: [] }));

const client = readFileSync(new URL('../src/services/invoiceAiClient.ts', import.meta.url), 'utf8');
const api = readFileSync(new URL('../api/scan-invoice.ts', import.meta.url), 'utf8');
for (const source of [client, api]) {
  assert.ok(!/localStorage\.setItem|indexedDB|supabase\.storage|\.from\(['"]/.test(source), 'la foto no se persiste');
  assert.ok(!/console\.(log|error|warn)/.test(source), 'la foto no se loguea');
}
assert.ok(api.includes('process.env.GEMINI_API_KEY'), 'clave solo servidor');
assert.ok(api.includes('AI_NOT_CONFIGURED'), 'fallback sin clave');
assert.ok(api.includes('/auth/v1/user'), 'verifica sesión Supabase');

console.log('invoice-ai: parser, mismatch, duplicado, conversión Bs y no persistencia OK');

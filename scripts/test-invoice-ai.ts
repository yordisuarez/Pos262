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
assert.ok(api.includes('process.env.OPENROUTER_API_KEY'), 'clave solo servidor');
assert.ok(api.includes('process.env.OPENROUTER_MODELS'), 'modelos por entorno');
assert.ok(api.includes('AI_NOT_CONFIGURED'), 'fallback sin clave');
assert.ok(api.includes('/auth/v1/user'), 'verifica sesión Supabase');
assert.ok(api.includes('Falta OPENROUTER_API_KEY en Vercel Production'), 'diagnóstico falta clave');
assert.ok(api.includes('SESSION_INVALID'), 'diagnóstico sesión');
const lotUi = readFileSync(new URL('../src/components/PurchaseLotManager.tsx', import.meta.url), 'utf8');
assert.ok(lotUi.includes('temporalmente a OpenRouter'), 'UI dice OpenRouter');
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

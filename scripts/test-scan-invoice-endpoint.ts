import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build } from 'esbuild';

// Simula Vercel: compila SOLO api/scan-invoice.ts como función serverless
// autocontenida. Si volviera a importar desde ../src, este bundle/import
// en un directorio temporal sin src/ fallaría igual que en producción.
const apiSource = readFileSync(new URL('../api/scan-invoice.ts', import.meta.url), 'utf8');
assert.ok(!/^\s*import\s/m.test(apiSource), 'endpoint sin imports (autocontenido)');
assert.ok(!/from\s+['"]\.\.\/src\//.test(apiSource), 'endpoint no importa desde src/');

const outDir = mkdtempSync(join(tmpdir(), 'pos262-scan-invoice-'));
const outfile = join(outDir, 'scan-invoice.mjs');
await build({
  entryPoints: [new URL('../api/scan-invoice.ts', import.meta.url).pathname],
  outfile,
  bundle: true,
  platform: 'node',
  format: 'esm',
});
const { default: handler } = await import(outfile);

function mockRes() {
  return {
    statusCode: 0,
    headers: {} as Record<string, string>,
    body: '',
    setHeader(name: string, value: string) { this.headers[name] = value; },
    end(chunk?: string) { this.body = chunk || ''; },
  };
}

async function call(req: any) {
  const res = mockRes();
  await handler(req, res);
  return { status: res.statusCode, payload: JSON.parse(res.body || '{}') };
}

const authHeaders = { authorization: 'Bearer token-prueba' };
const image = { mimeType: 'image/jpeg', data: 'QUJD' };

// Sin clave: 503 JSON con causa, nunca 500.
delete process.env.OPENROUTER_API_KEY;
let result = await call({ method: 'POST', headers: authHeaders, body: { image } });
assert.equal(result.status, 503);
assert.equal(result.payload.code, 'AI_NOT_CONFIGURED');

process.env.OPENROUTER_API_KEY = 'clave-prueba';
process.env.OPENROUTER_MODELS = 'modelo/a:free,modelo/b';
process.env.SUPABASE_URL = 'https://ejemplo.supabase.co';
process.env.SUPABASE_ANON_KEY = 'anon-prueba';

let openRouterCalls = 0;
let openRouterMode: 'fallback' | 'auth' = 'fallback';
let lastPrompt = '';
(globalThis as any).fetch = async (url: string, init: any) => {
  if (String(url).includes('/auth/v1/user')) return { ok: true, status: 200, json: async () => ({ id: 'u1' }) };
  assert.equal(url, 'https://openrouter.ai/api/v1/chat/completions');
  openRouterCalls += 1;
  const request = JSON.parse(init.body);
  const model = request.model;
  lastPrompt = request.messages[0].content[0].text;
  if (openRouterMode === 'auth') return { ok: false, status: 401, json: async () => ({}) };
  if (model === 'modelo/a:free') return { ok: false, status: 429, json: async () => ({}) };
  return {
    ok: true,
    status: 200,
    json: async () => ({ choices: [{ message: { content: '{"lines":[{"name":"ARROZ","quantity":1,"unitCost":1}]}' } }] }),
  };
};

// Body como string (Vercel puede entregarlo así) + fallback 429 -> 200.
result = await call({ method: 'POST', headers: authHeaders, body: JSON.stringify({ image }) });
assert.equal(result.status, 200);
assert.ok(String(result.payload.result).includes('ARROZ'));
assert.equal(openRouterCalls, 2, '429 pasa al siguiente modelo');
assert.ok(lastPrompt.includes('PRIMERA columna Ref.') && lastPrompt.includes('SEGUNDA columna Ref.'), 'prompt endpoint primera/segunda Ref.');
assert.ok(lastPrompt.includes('packageQuantity') && lastPrompt.includes('0.50 x24 = 12'), 'prompt endpoint empaques');

// Body como objeto + clave rechazada en todos -> 502 con causa, nunca 500.
openRouterMode = 'auth';
result = await call({ method: 'POST', headers: authHeaders, body: { image } });
assert.equal(result.status, 502);
assert.equal(result.payload.code, 'OPENROUTER_AUTH');
assert.ok(!String(result.payload.error).includes('clave-prueba'), 'error no expone la clave');

// Body inválido -> 400 JSON.
result = await call({ method: 'POST', headers: authHeaders, body: '{no-json' });
assert.equal(result.status, 400);
assert.equal(result.payload.code, 'BAD_BODY');

// Método no permitido -> 405 JSON.
result = await call({ method: 'GET', headers: authHeaders });
assert.equal(result.status, 405);

console.log('scan-invoice endpoint: autocontenido, body string/objeto, fallback 429, errores JSON sin 500 OK');

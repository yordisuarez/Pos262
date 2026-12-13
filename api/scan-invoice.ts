import { parseInvoiceAiPayload } from '../src/utils/invoiceAi.js';
import { describeOpenRouterFailure, parseOpenRouterModels, requestOpenRouterInvoice } from '../src/utils/openRouterInvoice.js';

// Endpoint serverless: la foto llega temporalmente en memoria, se envía a
// OpenRouter para extraer datos y se descarta. Nunca se guarda ni se loguea.
export const config = { maxDuration: 60 };

const json = (res: any, status: number, body: unknown) => {
  res.status(status).setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
};

async function verifySupabaseSession(req: any): Promise<'ok' | 'invalid' | 'not-configured' | 'unavailable'> {
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '';
  const anonKey = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || '';
  const token = String(req.headers?.authorization || '').replace(/^Bearer\s+/i, '');
  if (!token) return 'invalid';
  if (!url || !anonKey) return 'not-configured';
  try {
    const response = await fetch(`${url.replace(/\/$/, '')}/auth/v1/user`, {
      headers: { apikey: anonKey, Authorization: `Bearer ${token}` },
    });
    return response.ok ? 'ok' : 'invalid';
  } catch {
    return 'unavailable';
  }
}

export default async function handler(req: any, res: any) {
  if (req.method !== 'POST') return json(res, 405, { error: 'Método no permitido.' });

  const apiKey = process.env.OPENROUTER_API_KEY || '';
  if (!apiKey) return json(res, 503, { code: 'AI_NOT_CONFIGURED', error: 'Falta OPENROUTER_API_KEY en Vercel Production. Agrégala y redeploya, o carga manual.' });

  try {
    const session = await verifySupabaseSession(req);
    if (session === 'not-configured') return json(res, 503, { code: 'SUPABASE_NOT_CONFIGURED', error: 'Falta configurar Supabase en Vercel para validar la sesión. Revisa SUPABASE_URL/SUPABASE_ANON_KEY o VITE_SUPABASE_URL/VITE_SUPABASE_ANON_KEY.' });
    if (session === 'unavailable') return json(res, 502, { code: 'SUPABASE_UNAVAILABLE', error: 'No se pudo validar la sesión con Supabase. Intenta otra vez o carga manual.' });
    if (session !== 'ok') return json(res, 401, { code: 'SESSION_INVALID', error: 'Sesión no válida. Cierra sesión, inicia otra vez y reintenta la foto.' });

    const image = req.body?.image;
    const mimeType = String(image?.mimeType || '');
    const data = String(image?.data || '');
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(mimeType) || !data) {
      return json(res, 400, { error: 'Foto no válida.' });
    }
    // ~3.5 MB binarios en base64; el cliente ya comprime antes de enviar.
    if (data.length > 4_800_000 || !/^[A-Za-z0-9+/=]+$/.test(data)) {
      return json(res, 413, { error: 'Foto demasiado pesada.' });
    }

    const content = await requestOpenRouterInvoice({
      apiKey,
      models: parseOpenRouterModels(process.env.OPENROUTER_MODELS),
      mimeType,
      data,
    });
    return json(res, 200, { result: parseInvoiceAiPayload(content) });
  } catch (error) {
    // Causa segura para diagnosticar Vercel: nunca clave, foto ni respuesta cruda.
    const failure = describeOpenRouterFailure(error);
    const isParseFailure = failure.code === 'OPENROUTER_UNAVAILABLE' && error instanceof Error && /JSON|líneas|factura/i.test(error.message);
    return json(res, 502, isParseFailure
      ? { code: 'INVOICE_PARSE_FAILED', error: 'OpenRouter respondió, pero no se pudieron leer productos de la foto. Toma otra más clara o carga manual.' }
      : failure);
  }
}

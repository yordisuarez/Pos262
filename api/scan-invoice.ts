import { parseInvoiceAiPayload } from '../src/utils/invoiceAi.js';
import { parseOpenRouterModels, requestOpenRouterInvoice } from '../src/utils/openRouterInvoice.js';

// Endpoint serverless: la foto llega temporalmente en memoria, se envía a
// OpenRouter para extraer datos y se descarta. Nunca se guarda ni se loguea.
export const config = { maxDuration: 60 };

const json = (res: any, status: number, body: unknown) => {
  res.status(status).setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
};

async function verifySupabaseSession(req: any): Promise<boolean> {
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '';
  const anonKey = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || '';
  const token = String(req.headers?.authorization || '').replace(/^Bearer\s+/i, '');
  if (!url || !anonKey || !token) return false;
  const response = await fetch(`${url.replace(/\/$/, '')}/auth/v1/user`, {
    headers: { apikey: anonKey, Authorization: `Bearer ${token}` },
  });
  return response.ok;
}

export default async function handler(req: any, res: any) {
  if (req.method !== 'POST') return json(res, 405, { error: 'Método no permitido.' });

  const apiKey = process.env.OPENROUTER_API_KEY || '';
  if (!apiKey) return json(res, 503, { code: 'AI_NOT_CONFIGURED', error: 'IA no configurada.' });

  try {
    if (!(await verifySupabaseSession(req))) {
      return json(res, 401, { error: 'Sesión no válida. Inicia sesión otra vez.' });
    }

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
  } catch {
    // Sin detalles ni imagen en logs/respuesta; la tabla manual sigue disponible.
    return json(res, 502, { error: 'No se pudo leer la factura. Intenta otra foto o carga manual.' });
  }
}

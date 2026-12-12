import { GoogleGenAI, Type } from '@google/genai';
import { parseInvoiceAiPayload } from '../src/utils/invoiceAi.js';

// Endpoint serverless: la foto llega temporalmente en memoria, se envía a
// Gemini para extraer datos y se descarta. Nunca se guarda ni se loguea.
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

  const apiKey = process.env.GEMINI_API_KEY || '';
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

    const ai = new GoogleGenAI({ apiKey });
    const prompt = [
      'Lee esta factura de compra venezolana y extrae SOLO lo visible. No inventes productos, cantidades ni precios.',
      'Devuelve proveedor, fecha YYYY-MM-DD si se ve, número de factura, moneda USD o VES, total y líneas.',
      'Cada línea: nombre tal como aparece, código/SKU si se ve, categoría breve, cantidad, costo unitario, total de línea y confianza 0 a 1.',
      'Si un dato no se lee, déjalo vacío o 0 y agrega un aviso en warnings. Montos sin símbolos ni separadores de miles.',
    ].join(' ');

    const request = ai.models.generateContent({
      model: process.env.GEMINI_MODEL || 'gemini-2.5-flash',
      contents: [{ role: 'user', parts: [{ inlineData: { mimeType, data } }, { text: prompt }] }],
      config: {
        temperature: 0,
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            supplier: { type: Type.STRING }, date: { type: Type.STRING },
            invoiceNumber: { type: Type.STRING }, currency: { type: Type.STRING },
            total: { type: Type.NUMBER }, confidence: { type: Type.NUMBER },
            warnings: { type: Type.ARRAY, items: { type: Type.STRING } },
            lines: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  name: { type: Type.STRING }, sku: { type: Type.STRING },
                  category: { type: Type.STRING }, quantity: { type: Type.NUMBER },
                  unitCost: { type: Type.NUMBER }, lineTotal: { type: Type.NUMBER },
                  confidence: { type: Type.NUMBER },
                },
                required: ['name', 'quantity', 'unitCost', 'lineTotal', 'confidence'],
              },
            },
          },
          required: ['supplier', 'invoiceNumber', 'currency', 'total', 'lines', 'confidence', 'warnings'],
        },
      },
    } as any);

    const timeout = new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 50_000));
    const response: any = await Promise.race([request, timeout]);
    const result = parseInvoiceAiPayload(response?.text || '');
    return json(res, 200, { result });
  } catch {
    // Sin detalles ni imagen en logs/respuesta.
    return json(res, 502, { error: 'No se pudo leer la factura. Intenta otra foto o carga manual.' });
  }
}

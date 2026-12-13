// Endpoint serverless AUTOCONTENIDO: sin imports. En Vercel, importar desde
// ../src/utils/*.js fallaba en runtime (HTTP 500) porque esos archivos .js no
// existen: el código fuente es .ts y su cadena usa imports sin extensión.
// La foto llega temporalmente en memoria, se envía a OpenRouter para extraer
// datos y se descarta. Nunca se guarda ni se loguea. El cliente parsea el
// JSON devuelto con parseInvoiceAiPayload (src/utils/invoiceAi.ts).
export const config = { maxDuration: 60 };

const DEFAULT_OPENROUTER_MODELS = [
  'qwen/qwen2.5-vl-72b-instruct:free',
  'meta-llama/llama-4-maverick:free',
  'meta-llama/llama-3.2-11b-vision-instruct:free',
  'google/gemini-2.5-flash-lite',
];

const json = (res: any, status: number, body: unknown) => {
  try {
    res.statusCode = status;
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Cache-Control', 'no-store');
    res.end(JSON.stringify(body));
  } catch {
    // Si ni responder se puede, no hay nada seguro que hacer.
  }
};

function parseRequestBody(req: any): any {
  const body = req?.body;
  if (!body) return {};
  if (typeof body === 'object' && !Buffer.isBuffer(body)) return body;
  const raw = Buffer.isBuffer(body) ? body.toString('utf8') : String(body);
  if (!raw.trim()) return {};
  return JSON.parse(raw);
}

function parseOpenRouterModels(raw?: string): string[] {
  const models = String(raw || '')
    .split(',')
    .map((model) => model.trim())
    .filter(Boolean);
  return [...new Set(models.length ? models : DEFAULT_OPENROUTER_MODELS)].slice(0, 8);
}

class OpenRouterInvoiceError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'OpenRouterInvoiceError';
    this.code = code;
  }
}

function failureForStatus(status: number, model: string): OpenRouterInvoiceError {
  if (status === 401 || status === 403) return new OpenRouterInvoiceError('OPENROUTER_AUTH', `OpenRouter rechazó la clave (${status}). Revisa OPENROUTER_API_KEY en Vercel Production y redeploya.`);
  if (status === 402) return new OpenRouterInvoiceError('OPENROUTER_CREDITS', 'OpenRouter no tiene crédito disponible (402). Revisa tu cuenta o usa modelos :free.');
  if (status === 404) return new OpenRouterInvoiceError('OPENROUTER_MODEL_UNAVAILABLE', `Modelo OpenRouter no disponible (404): ${model}. Revisa OPENROUTER_MODELS en Vercel.`);
  if (status === 429) return new OpenRouterInvoiceError('OPENROUTER_RATE_LIMIT', 'OpenRouter dio límite de tasa (429) en los modelos probados. Espera un momento o cambia OPENROUTER_MODELS.');
  if (status >= 500) return new OpenRouterInvoiceError('OPENROUTER_UPSTREAM', `OpenRouter falló (${status}) en los modelos probados. Intenta otra vez o carga manual.`);
  return new OpenRouterInvoiceError('OPENROUTER_HTTP', `OpenRouter respondió ${status} con ${model}. Revisa OPENROUTER_MODELS o carga manual.`);
}

function buildOpenRouterInvoiceRequest(model: string, mimeType: string, data: string) {
  return {
    model,
    temperature: 0,
    response_format: { type: 'json_object' },
    messages: [{
      role: 'user',
      content: [
        {
          type: 'text',
          text: [
            'Lee esta nota de entrega/factura de compra venezolana y extrae SOLO lo visible. No inventes productos, cantidades ni precios. Avisos siempre en español.',
            'La factura puede venir rayada: extrae SOLO texto y números IMPRESOS. Ignora por completo tachaduras, cruces, círculos, subrayados, flechas, números escritos a mano y cualquier marca manuscrita; nunca uses un número manuscrito como cantidad, precio ni total, y no excluyas una línea por estar marcada a mano.',
            'Columnas exactas en orden: Descripcion, %Imp, Cant, Ref., Ref., Precio Unitario Bs, Precio Total Bs. La PRIMERA columna Ref. es costo USD por empaque y la SEGUNDA columna Ref. es subtotal USD de la línea; no las confundas ni uses los precios Bs.',
            'IMPORTANTE: extrae SOLO las dos columnas Ref. en dólares. Ignora Precio Unitario/Total y totales Bs. currency=USD y total=Totale Ref. final al pie de la última página; VAN es parcial, no total. Decimal con coma: 17,30=17.30 y 269,20=269.20, sin correr el decimal. Solo si NO hay Ref./dólares usa Bs con currency VES.',
            'Nombre/R.I.F./Teléfono es el cliente, NO proveedor: supplier vacío si el emisor no se ve claro, sin avisar por eso. invoiceNumber=número de nota/factura; date=fecha DD/MM/YYYY convertida a YYYY-MM-DD. Si una foto trae dos páginas, extrae TODAS las líneas de ambas y no dupliques encabezado ni productos.',
            'Responde únicamente JSON válido con esta forma:',
            '{"supplier":"","date":"YYYY-MM-DD","invoiceNumber":"","currency":"USD","total":0,"confidence":0,"warnings":[],"lines":[{"name":"","sku":"","category":"","packageQuantity":0,"unitsPerPackage":1,"totalUnits":0,"packageCost":0,"unitCost":0,"lineTotal":0,"unit":"und","confidence":0}]}',
            'Cada línea: name=descripción completa con presentación y (Empaque xN Unid.); packageQuantity=Cant. empaques; unitsPerPackage=N (1 si no dice); totalUnits=packageQuantity×unitsPerPackage (0.50 x24 = 12); packageCost=primera Ref.; lineTotal=segunda Ref.; verifica Cant×primera Ref.≈segunda Ref.; unitCost=packageCost/unitsPerPackage.',
            'Avisos cortos en español solo si afectan montos/productos; no avises proveedor vacío ni nombres de campos. Montos numéricos sin símbolos/miles, decimal con punto en JSON.',
          ].join(' '),
        },
        { type: 'image_url', image_url: { url: `data:${mimeType};base64,${data}` } },
      ],
    }],
  };
}

function extractOpenRouterContent(payload: any): string {
  const content = payload?.choices?.[0]?.message?.content;
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content.map((part: any) => (typeof part?.text === 'string' ? part.text : '')).join('');
  }
  return '';
}

async function requestOpenRouterInvoice(apiKey: string, models: string[], mimeType: string, data: string): Promise<string> {
  const deadline = Date.now() + 55_000;
  let lastError: unknown = null;

  for (const model of models) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) break;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), remaining);
    try {
      const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        signal: controller.signal,
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          'X-Title': 'Pos262',
        },
        body: JSON.stringify(buildOpenRouterInvoiceRequest(model, mimeType, data)),
      });
      if (!response.ok) throw failureForStatus(Number(response.status) || 0, model);
      const content = extractOpenRouterContent(await response.json());
      if (!content.trim()) throw new OpenRouterInvoiceError('OPENROUTER_EMPTY', `OpenRouter no devolvió datos con ${model}. Intenta otra foto o carga manual.`);
      return content;
    } catch (error: any) {
      // 429, 5xx, timeout o modelo no disponible: probar el siguiente.
      lastError = error?.name === 'AbortError'
        ? new OpenRouterInvoiceError('OPENROUTER_TIMEOUT', `OpenRouter tardó demasiado con ${model}. Intenta otra vez o carga manual.`)
        : error;
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastError instanceof Error ? lastError : new OpenRouterInvoiceError('OPENROUTER_UNAVAILABLE', 'OpenRouter no respondió. Intenta otra vez o carga manual.');
}

async function verifySupabaseSession(req: any): Promise<'ok' | 'invalid' | 'not-configured' | 'unavailable'> {
  const url = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '';
  const anonKey = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY || '';
  const token = String(req?.headers?.authorization || '').replace(/^Bearer\s+/i, '');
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
  try {
    if (req?.method !== 'POST') return json(res, 405, { code: 'METHOD_NOT_ALLOWED', error: 'Método no permitido.' });

    const apiKey = process.env.OPENROUTER_API_KEY || '';
    if (!apiKey) return json(res, 503, { code: 'AI_NOT_CONFIGURED', error: 'Falta OPENROUTER_API_KEY en Vercel Production. Agrégala y redeploya, o carga manual.' });

    const session = await verifySupabaseSession(req);
    if (session === 'not-configured') return json(res, 503, { code: 'SUPABASE_NOT_CONFIGURED', error: 'Falta configurar Supabase en Vercel para validar la sesión. Revisa SUPABASE_URL/SUPABASE_ANON_KEY o VITE_SUPABASE_URL/VITE_SUPABASE_ANON_KEY.' });
    if (session === 'unavailable') return json(res, 502, { code: 'SUPABASE_UNAVAILABLE', error: 'No se pudo validar la sesión con Supabase. Intenta otra vez o carga manual.' });
    if (session !== 'ok') return json(res, 401, { code: 'SESSION_INVALID', error: 'Sesión no válida. Cierra sesión, inicia otra vez y reintenta la foto.' });

    let body: any;
    try {
      body = parseRequestBody(req);
    } catch {
      return json(res, 400, { code: 'BAD_BODY', error: 'No se pudo leer la foto enviada. Intenta otra vez o carga manual.' });
    }
    const image = body?.image;
    const mimeType = String(image?.mimeType || '');
    const data = String(image?.data || '').replace(/\s+/g, '');
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(mimeType) || !data) {
      return json(res, 400, { code: 'BAD_IMAGE', error: 'Foto no válida.' });
    }
    // ~3.5 MB binarios en base64; el cliente ya comprime antes de enviar.
    if (data.length > 4_800_000 || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) {
      return json(res, 413, { code: 'IMAGE_TOO_LARGE', error: 'Foto demasiado pesada.' });
    }

    const content = await requestOpenRouterInvoice(
      apiKey,
      parseOpenRouterModels(process.env.OPENROUTER_MODELS),
      mimeType,
      data,
    );
    // result es el JSON crudo de OpenRouter; el cliente lo parsea y valida
    // antes de tocar la tabla editable. Nada se guarda en el servidor.
    return json(res, 200, { result: content });
  } catch (error) {
    // Causa segura para diagnosticar Vercel: nunca clave, foto ni respuesta cruda.
    if (error instanceof OpenRouterInvoiceError) {
      return json(res, 502, { code: error.code, error: error.message });
    }
    return json(res, 502, { code: 'ENDPOINT_ERROR', error: 'El lector de facturas falló en el servidor. Intenta otra vez o carga manual.' });
  }
}

export const DEFAULT_OPENROUTER_MODELS = [
  'qwen/qwen2.5-vl-72b-instruct:free',
  'meta-llama/llama-4-maverick:free',
  'meta-llama/llama-3.2-11b-vision-instruct:free',
  'google/gemini-2.5-flash-lite',
];

export const parseOpenRouterModels = (raw?: string): string[] => {
  const models = String(raw || '')
    .split(',')
    .map((model) => model.trim())
    .filter(Boolean);
  return [...new Set(models.length ? models : DEFAULT_OPENROUTER_MODELS)].slice(0, 8);
};

export const buildOpenRouterInvoiceRequest = (model: string, mimeType: string, data: string) => ({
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
});

export const extractOpenRouterContent = (payload: any): string => {
  const content = payload?.choices?.[0]?.message?.content;
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content.map((part) => typeof part?.text === 'string' ? part.text : '').join('');
  }
  return '';
};

type FetchLike = (url: string, init: any) => Promise<any>;

export class OpenRouterInvoiceError extends Error {
  code: string;
  status?: number;
  model?: string;
  constructor(code: string, message: string, status?: number, model?: string) {
    super(message);
    this.name = 'OpenRouterInvoiceError';
    this.code = code;
    this.status = status;
    this.model = model;
  }
}

export function describeOpenRouterFailure(error: unknown): { code: string; error: string } {
  if (error instanceof OpenRouterInvoiceError) return { code: error.code, error: error.message };
  return { code: 'OPENROUTER_UNAVAILABLE', error: 'OpenRouter no respondió. Intenta otra vez o carga manual.' };
}

function failureForStatus(status: number, model: string): OpenRouterInvoiceError {
  if (status === 401 || status === 403) return new OpenRouterInvoiceError('OPENROUTER_AUTH', `OpenRouter rechazó la clave (${status}). Revisa OPENROUTER_API_KEY en Vercel Production y redeploya.`, status, model);
  if (status === 402) return new OpenRouterInvoiceError('OPENROUTER_CREDITS', 'OpenRouter no tiene crédito disponible (402). Revisa tu cuenta o usa modelos :free.', status, model);
  if (status === 404) return new OpenRouterInvoiceError('OPENROUTER_MODEL_UNAVAILABLE', `Modelo OpenRouter no disponible (404): ${model}. Revisa OPENROUTER_MODELS en Vercel.`, status, model);
  if (status === 429) return new OpenRouterInvoiceError('OPENROUTER_RATE_LIMIT', 'OpenRouter dio límite de tasa (429) en los modelos probados. Espera un momento o cambia OPENROUTER_MODELS.', status, model);
  if (status >= 500) return new OpenRouterInvoiceError('OPENROUTER_UPSTREAM', `OpenRouter falló (${status}) en los modelos probados. Intenta otra vez o carga manual.`, status, model);
  return new OpenRouterInvoiceError('OPENROUTER_HTTP', `OpenRouter respondió ${status} con ${model}. Revisa OPENROUTER_MODELS o carga manual.`, status, model);
}

export async function requestOpenRouterInvoice(options: {
  apiKey: string;
  models: string[];
  mimeType: string;
  data: string;
  fetchImpl?: FetchLike;
  timeoutMs?: number;
}): Promise<string> {
  const fetchImpl = options.fetchImpl || fetch;
  const deadline = Date.now() + (options.timeoutMs ?? 55_000);
  let lastError: unknown = null;

  for (const model of options.models) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) break;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), remaining);
    try {
      const response = await fetchImpl('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        signal: controller.signal,
        headers: {
          Authorization: `Bearer ${options.apiKey}`,
          'Content-Type': 'application/json',
          'X-Title': 'Pos262',
        },
        body: JSON.stringify(buildOpenRouterInvoiceRequest(model, options.mimeType, options.data)),
      });
      if (!response.ok) throw failureForStatus(Number(response.status) || 0, model);
      const content = extractOpenRouterContent(await response.json());
      if (!content.trim()) throw new OpenRouterInvoiceError('OPENROUTER_EMPTY', `OpenRouter no devolvió datos con ${model}. Intenta otra foto o carga manual.`, undefined, model);
      return content;
    } catch (error: any) {
      // 429, 5xx, timeout o modelo no disponible: probar el siguiente.
      lastError = error?.name === 'AbortError'
        ? new OpenRouterInvoiceError('OPENROUTER_TIMEOUT', `OpenRouter tardó demasiado con ${model}. Intenta otra vez o carga manual.`, undefined, model)
        : error;
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastError instanceof Error ? lastError : new OpenRouterInvoiceError('OPENROUTER_UNAVAILABLE', 'OpenRouter no respondió. Intenta otra vez o carga manual.');
}

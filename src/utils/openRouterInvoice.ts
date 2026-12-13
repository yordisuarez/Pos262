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
          'Columnas típicas: Descripción con (Empaque xN Unid.), Cant. de empaques (puede ser 0.50), Ref. unitaria en dólares, Ref. total en dólares, Precio Unitario en bolívares y Precio Total en bolívares.',
          'IMPORTANTE: extrae SOLO las columnas Ref. en dólares. Ignora por completo Precio Unitario, Precio Total, subtotal y total en bolívares; nunca los copies ni conviertas. currency debe ser USD y total debe ser el total Ref. final en dólares si se ve (ej. Totale Ref.). Solo si NO hay ninguna columna Ref./dólares, usa bolívares con currency VES.',
          'El campo Nombre/R.I.F./Teléfono del encabezado es el cliente comprador (ej. Yordi Suarez), NO el proveedor: supplier déjalo vacío salvo que el proveedor/emisor se vea claramente en otra parte. invoiceNumber es el número de nota/factura y date su fecha de compra.',
          'Responde únicamente JSON válido con esta forma:',
          '{"supplier":"","date":"YYYY-MM-DD","invoiceNumber":"","currency":"USD","total":0,"confidence":0,"warnings":[],"lines":[{"name":"","sku":"","category":"","packageQuantity":0,"unitsPerPackage":1,"totalUnits":0,"packageCost":0,"unitCost":0,"lineTotal":0,"unit":"und","confidence":0}]}',
          'Cada línea: name = descripción completa sin perder presentación ni (Empaque xN Unid.); packageQuantity = Cant. de empaques; unitsPerPackage = N del empaque (1 si no dice); totalUnits = packageQuantity × unitsPerPackage (0.50 x24 = 12); packageCost = Ref. unitaria USD por empaque; lineTotal = Ref. total USD de la línea; unitCost = packageCost / unitsPerPackage. Categoría breve, SKU solo si se ve, confianza 0 a 1.',
          'Si un dato no se lee, déjalo vacío o 0 y agrega un aviso en español en warnings. Montos numéricos sin símbolos ni separadores de miles, decimal con punto.',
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

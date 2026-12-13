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
          'Lee esta factura de compra venezolana y extrae SOLO lo visible. No inventes productos, cantidades ni precios.',
          'Responde únicamente JSON válido con esta forma:',
          '{"supplier":"","date":"YYYY-MM-DD","invoiceNumber":"","currency":"USD|VES|UNKNOWN","total":0,"confidence":0,"warnings":[],"lines":[{"name":"","sku":"","category":"","quantity":0,"unit":"","unitCost":0,"lineTotal":0,"confidence":0}]}',
          'Cada línea: nombre tal como aparece, código/SKU si se ve, categoría breve, cantidad, unidad, costo unitario y/o total de línea, confianza 0 a 1.',
          'Si un dato no se lee, déjalo vacío o 0 y agrega un aviso en warnings. Montos sin símbolos ni separadores de miles.',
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
      if (!response.ok) throw new Error(`OpenRouter ${response.status}`);
      const content = extractOpenRouterContent(await response.json());
      if (!content.trim()) throw new Error('OpenRouter sin contenido');
      return content;
    } catch (error) {
      // 429, 5xx, timeout o modelo no disponible: probar el siguiente.
      lastError = error;
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastError instanceof Error ? lastError : new Error('OpenRouter no disponible');
}

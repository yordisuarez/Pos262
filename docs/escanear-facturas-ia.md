# Escanear facturas con IA — fase 2

En **Compras → Nuevo lote / Facturas**, sube hasta 8 fotos JPG/PNG/WEBP y toca
**Procesar foto(s) con IA**. Se procesan una por una y los datos caen en la
misma tabla editable: proveedor, fecha, número de factura, moneda, total,
productos, empaques, unidades por empaque, unidades totales y costos.
Nada entra al inventario hasta confirmar el lote. Si la suma no coincide
con el total, si una lectura es dudosa o si la factura ya estaba en el
lote/confirmada antes en ese dispositivo, sale aviso amarillo.

En notas/facturas con columnas **Ref. unitaria** y **Ref. total**, se extraen
solo esos montos en dólares y se ignoran Precio Unitario/Total en bolívares.
El número de factura se propone como lote `FACT-<número>` editable y la fecha
de la factura como fecha de compra. Solo si no hay montos Ref./USD se usa el
fallback en bolívares convertido con la tasa actual, con aviso.

## La foto nunca se guarda

La foto vive solo en memoria del navegador, se comprime y se envía
temporalmente al endpoint `/api/scan-invoice`, que la pasa a OpenRouter para
extraer datos y la descarta. No se guarda en base de datos, Supabase,
localStorage, IndexedDB ni logs. Al confirmar o salir, la vista previa se
descarta. Solo se recuerda localmente proveedor + número de factura confirmada
para avisar duplicados.

## Configurar OpenRouter en Vercel (sin compartir la clave)

En Vercel → proyecto Pos262 → **Settings → Environment Variables**, para
**Production** (y Preview si quieres probar en vista previa):

- `OPENROUTER_API_KEY`: clave de OpenRouter. Nunca en código ni chat.
- `OPENROUTER_MODELS`: opcional, lista separada por comas en orden de
  prioridad. Si falta, usa modelos de visión gratuitos y luego uno económico:
  `qwen/qwen2.5-vl-72b-instruct:free,meta-llama/llama-4-maverick:free,meta-llama/llama-3.2-11b-vision-instruct:free,google/gemini-2.5-flash-lite`.
  Si un modelo falla o responde `429`, prueba el siguiente.

Vuelve a desplegar después de guardar las variables.

El endpoint exige sesión Supabase válida, valida tipo/tamaño de foto y, si
falta la clave o la IA falla, la tabla manual sigue funcionando.

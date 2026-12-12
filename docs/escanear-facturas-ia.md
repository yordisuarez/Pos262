# Escanear facturas con IA — fase 2

En **Compras → Nuevo lote / Facturas**, sube hasta 8 fotos JPG/PNG/WEBP y toca
**Procesar foto(s) con IA**. Se procesan una por una y los datos caen en la
misma tabla editable: proveedor, fecha, número de factura, moneda, total,
productos, cantidades y costos. Nada entra al inventario hasta confirmar el
lote. Si la suma no coincide con el total, si una lectura es dudosa o si la
factura ya estaba en el lote/confirmada antes en ese dispositivo, sale aviso
amarillo. Los montos en bolívares se convierten a USD con la tasa actual.

## La foto nunca se guarda

La foto vive solo en memoria del navegador, se comprime y se envía
temporalmente al endpoint `/api/scan-invoice`, que la pasa a Gemini para
extraer datos y la descarta. No se guarda en base de datos, Supabase,
localStorage, IndexedDB ni logs. Al confirmar o salir, la vista previa se
descarta. Solo se recuerda localmente proveedor + número de factura confirmada
para avisar duplicados.

## Configurar la clave en Vercel (sin compartirla)

1. Crea una clave de Gemini en Google AI Studio.
2. En Vercel → proyecto Pos262 → **Settings → Environment Variables**.
3. Agrega `GEMINI_API_KEY` con esa clave, para **Production** (y Preview si
   quieres probar en vista previa). No la pegues en el código ni en el chat.
4. Vuelve a desplegar. Opcional: `GEMINI_MODEL` si quieres otro modelo;
   por defecto `gemini-2.5-flash`.

El endpoint exige sesión Supabase válida, valida tipo/tamaño de foto y, si
falta la clave o la IA falla, la tabla manual sigue funcionando.

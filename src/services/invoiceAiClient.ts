import { getSafeSession } from '../lib/supabase';
import { parseInvoiceAiPayload, type InvoiceAiResult } from '../utils/invoiceAi';

// La foto vive solo en memoria: se comprime, se envía temporalmente para
// extraer datos y nunca se guarda en DB, Supabase, localStorage ni IndexedDB.
async function compressImage(file: File): Promise<{ mimeType: string; data: string }> {
  const bitmap = await createImageBitmap(file);
  const maxSide = 1800;
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('No se pudo preparar la foto.');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.84));
  if (!blob) throw new Error('No se pudo comprimir la foto.');
  if (blob.size > 3_500_000) throw new Error('La foto sigue muy pesada. Toma otra más cerca y con buena luz.');
  const buffer = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  for (let i = 0; i < buffer.length; i += 0x8000) binary += String.fromCharCode(...buffer.subarray(i, i + 0x8000));
  return { mimeType: 'image/jpeg', data: btoa(binary) };
}

export async function processInvoicePhoto(file: File): Promise<InvoiceAiResult> {
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
    throw new Error('Usa una foto JPG, PNG o WEBP.');
  }
  if (file.size > 15_000_000) throw new Error('La foto supera 15 MB.');

  const { session } = await getSafeSession();
  if (!session?.access_token) throw new Error('Inicia sesión para procesar la factura, o carga los datos manual.');

  const image = await compressImage(file);
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 55_000);
  try {
    const response = await fetch('/api/scan-invoice', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
      body: JSON.stringify({ image }),
      signal: controller.signal,
    });
    const payload = await response.json().catch(() => null);
    if (!response.ok) {
      throw new Error(payload?.error || `No se pudo procesar la foto (HTTP ${response.status}). Carga manual o intenta otra vez.`);
    }
    try {
      return parseInvoiceAiPayload(payload?.result ?? payload);
    } catch {
      throw new Error('OpenRouter respondió, pero no se pudieron leer productos de la foto. Toma otra más clara o carga manual.');
    }
  } catch (error: any) {
    if (error?.name === 'AbortError') throw new Error('La IA tardó demasiado. Intenta otra vez o carga manual.');
    throw error;
  } finally {
    window.clearTimeout(timeout);
  }
}

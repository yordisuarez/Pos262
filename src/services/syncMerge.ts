/**
 * Decisiones puras de sincronización segura.
 *
 * Regla central: una copia vieja nunca pisa una más nueva, venga de donde
 * venga. Un registro nuevo creado sin conexión (que no existe en la nube)
 * siempre se conserva y se sube; una copia vieja de un registro que ya
 * existe en la nube con fecha más nueva se descarta y gana la nube.
 */

export interface CloudRecordMeta {
  updated_at: string;
  deleted?: boolean;
}

export type PushDecision =
  | 'push-new' // no existe en la nube: trabajo nuevo (ej. venta offline)
  | 'push-newer' // local es más nuevo que la nube
  | 'skip-cloud-newer' // la nube es más nueva: la copia local es vieja
  | 'skip-equal'; // misma fecha: gana la nube, no se pisa

export function decidePush(
  localUpdatedAt: string,
  cloud?: CloudRecordMeta | null,
  localSyncStatus?: string
): PushDecision {
  if (!cloud) return 'push-new';
  // Una copia ya sincronizada jamás resucita un tombstone, aunque su reloj
  // local haya quedado por delante. Solo una edición pendiente realmente
  // posterior al borrado puede ganar.
  if (cloud.deleted && localSyncStatus !== 'pending') return 'skip-cloud-newer';
  if (localUpdatedAt > cloud.updated_at) return 'push-newer';
  if (localUpdatedAt < cloud.updated_at) return 'skip-cloud-newer';
  return 'skip-equal';
}

export function shouldPush(
  localUpdatedAt: string,
  cloud?: CloudRecordMeta | null,
  localSyncStatus?: string
): boolean {
  const decision = decidePush(localUpdatedAt, cloud, localSyncStatus);
  return decision === 'push-new' || decision === 'push-newer';
}

/**
 * ¿Debe aplicarse localmente un registro que baja de la nube?
 * Solo si la nube es más nueva que lo local, o si no hay copia local.
 * Un tombstone (deleted) solo borra lo local si su fecha es mayor o igual
 * que la copia local; una edición local más nueva que el borrado se conserva.
 */
export function shouldApplyCloudRecord(params: {
  cloudUpdatedAt: string;
  cloudDeleted?: boolean;
  localUpdatedAt?: string | null;
  localSyncStatus?: string;
  contentDiffers?: boolean;
}): boolean {
  const { cloudUpdatedAt, cloudDeleted, localUpdatedAt, localSyncStatus, contentDiffers } = params;
  if (!localUpdatedAt) return true;
  if (cloudDeleted) {
    // Lo ya sincronizado no compite contra un borrado: se elimina aunque
    // el reloj de este dispositivo lo haya fechado después. Una edición
    // pendiente posterior al tombstone sí se conserva.
    return localSyncStatus !== 'pending' || cloudUpdatedAt >= localUpdatedAt;
  }
  if (cloudUpdatedAt > localUpdatedAt) return true;
  // Empate de fecha: gana la nube para converger, también si este
  // dispositivo ya figuraba sincronizado pero el contenido difiere
  // (ej. precio nuevo con la misma marca de tiempo).
  return cloudUpdatedAt === localUpdatedAt && (localSyncStatus === 'pending' || Boolean(contentDiffers));
}

/**
 * Normaliza una versión a [major, minor, patch].
 * Las compilaciones viejas generaban versiones largas tipo "v1.0.021065"
 * (sufijo de época en el patch). Esas equivalen a la v1.0.2 instalada,
 * para que la v1.0.3 sí se detecte como actualización en esos dispositivos.
 */
export function parseVersionParts(value: string): number[] {
  const parts = value
    .trim()
    .replace(/^v/i, '')
    .split(/[^0-9]+/)
    .filter((part) => part.length > 0)
    .map((part) => Number(part) || 0);
  if (parts.length >= 3 && parts[2] > 999) {
    parts[2] = 2;
  }
  return parts;
}

/** Compara versiones tipo "v1.0.2" / "1.0.2". Devuelve -1, 0 o 1. */
export function compareVersions(a: string, b: string): number {
  const parse = parseVersionParts;
  const left = parse(a);
  const right = parse(b);
  const length = Math.max(left.length, right.length);
  for (let i = 0; i < length; i += 1) {
    const diff = (left[i] ?? 0) - (right[i] ?? 0);
    if (diff !== 0) return diff > 0 ? 1 : -1;
  }
  return 0;
}

export function isRemoteVersionNewer(localVersion: string, remoteVersion: string): boolean {
  if (!localVersion || !remoteVersion) return false;
  return compareVersions(remoteVersion, localVersion) > 0;
}

/**
 * Etiqueta corta de versión para el encabezado.
 * "v1.0.2" -> "v1.02", "v1.0.9" -> "v1.09", "v1.0.10" -> "v1.10",
 * "v1.0.11" -> "v1.11", "v1.2.3" -> "v1.23", "v2.0.0" -> "v2.00".
 * La comparación interna sigue usando la versión completa.
 */
export function formatShortVersion(version: string): string {
  const parts = parseVersionParts(version);
  if (parts.length === 0) return 'v1.00';
  const [major = 0, minor = 0, patch = 0] = parts;
  const release = minor === 0 ? patch : minor * 10 + patch;
  const short = `v${major}.${String(release).padStart(2, '0')}`;
  return short.length <= 5 ? short : short.slice(0, 5);
}

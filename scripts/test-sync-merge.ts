import assert from 'node:assert/strict';
import {
  compareVersions,
  decidePush,
  formatShortVersion,
  isRemoteVersionNewer,
  shouldApplyCloudRecord,
  shouldPush,
} from '../src/services/syncMerge';

const old = '2026-12-11T10:00:00.000Z';
const newer = '2026-12-11T12:00:00.000Z';

// 1. Pago nuevo en la nube vs deuda vieja local pendiente: gana el pago.
assert.equal(decidePush(old, { updated_at: newer }), 'skip-cloud-newer');
assert.equal(shouldPush(old, { updated_at: newer }), false);
assert.equal(
  shouldApplyCloudRecord({ cloudUpdatedAt: newer, localUpdatedAt: old, localSyncStatus: 'pending' }),
  true
);

// 2. Venta nueva creada sin conexión, inexistente en la nube: se conserva y sube.
assert.equal(decidePush(newer, null), 'push-new');
assert.equal(shouldPush(newer, undefined), true);

// 3. Sucursal eliminada en la nube vs activa vieja local: no resucita.
assert.equal(decidePush(old, { updated_at: newer, deleted: true }), 'skip-cloud-newer');
assert.equal(
  shouldApplyCloudRecord({
    cloudUpdatedAt: newer,
    cloudDeleted: true,
    localUpdatedAt: old,
    localSyncStatus: 'pending',
  }),
  true
);
// Una edición local realmente más nueva que el borrado se conserva.
assert.equal(
  shouldApplyCloudRecord({
    cloudUpdatedAt: old,
    cloudDeleted: true,
    localUpdatedAt: newer,
    localSyncStatus: 'pending',
  }),
  false
);

// 4. Sucursal desactivada más nueva vs activa vieja: queda desactivada.
assert.equal(shouldPush(old, { updated_at: newer }), false);
assert.equal(
  shouldApplyCloudRecord({ cloudUpdatedAt: newer, localUpdatedAt: old, localSyncStatus: 'synced' }),
  true
);

// 5. Registro local más nuevo que la nube: sube.
assert.equal(decidePush(newer, { updated_at: old }), 'push-newer');
assert.equal(shouldPush(newer, { updated_at: old }), true);

// Empate: gana la nube, no se pisa.
assert.equal(decidePush(newer, { updated_at: newer }), 'skip-equal');

// 6. Versión vieja bloquea la subida; el trabajo offline local no se borra,
// solo espera a actualizar para sincronizar (decidePush de un registro
// nuevo sigue siendo push-new una vez abierta la compuerta de versión).
assert.equal(isRemoteVersionNewer('v1.0.1', 'v1.0.2'), true);
assert.equal(isRemoteVersionNewer('v1.0.2', 'v1.0.2'), false);
assert.equal(isRemoteVersionNewer('v1.0.2', 'v1.0.1'), false);
assert.equal(compareVersions('v1.0.2', 'v1.0.10'), -1);

// Etiqueta corta de versión: máximo 5 caracteres.
assert.equal(formatShortVersion('v1.0.2'), 'v1.02');
assert.equal(formatShortVersion('v1.0.1'), 'v1.01');
assert.equal(formatShortVersion('v1.0.3'), 'v1.03');
assert.equal(formatShortVersion('v1.0.9'), 'v1.09');
assert.equal(formatShortVersion('v1.0.10'), 'v1.10');
assert.equal(formatShortVersion('v1.0.11'), 'v1.11');
// Versión larga de compilaciones viejas equivale a v1.0.2 instalada:
// la v1.0.3 debe detectarse como actualización en esos dispositivos.
assert.equal(formatShortVersion('v1.0.021065'), 'v1.02');
assert.equal(isRemoteVersionNewer('v1.0.021065', 'v1.0.3'), true);
assert.equal(isRemoteVersionNewer('v1.0.021065', 'v1.0.2'), false);
assert.ok(formatShortVersion('v12.34.56').length <= 5);

// Tombstone vs copia ya sincronizada con reloj adelantado: no resucita.
assert.equal(decidePush(newer, { updated_at: old, deleted: true }, 'synced'), 'skip-cloud-newer');
assert.equal(shouldPush(newer, { updated_at: old, deleted: true }, 'synced'), false);
assert.equal(
  shouldApplyCloudRecord({ cloudUpdatedAt: old, cloudDeleted: true, localUpdatedAt: newer, localSyncStatus: 'synced' }),
  true
);
// Edición pendiente realmente posterior al borrado: sí gana.
assert.equal(decidePush(newer, { updated_at: old, deleted: true }, 'pending'), 'push-newer');
assert.equal(
  shouldApplyCloudRecord({ cloudUpdatedAt: old, cloudDeleted: true, localUpdatedAt: newer, localSyncStatus: 'pending' }),
  false
);
// Precio nuevo mismo ID y misma fecha, contenido distinto: baja y aplica.
assert.equal(
  shouldApplyCloudRecord({ cloudUpdatedAt: newer, localUpdatedAt: newer, localSyncStatus: 'synced', contentDiffers: true }),
  true
);
assert.equal(
  shouldApplyCloudRecord({ cloudUpdatedAt: newer, localUpdatedAt: newer, localSyncStatus: 'synced', contentDiffers: false }),
  false
);

console.log('sync-merge: todos los casos pasan');

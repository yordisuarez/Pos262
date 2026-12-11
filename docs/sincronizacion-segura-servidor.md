# Propuesta de defensa en servidor (NO aplicada)

Este documento es solo una propuesta revisable. No se ejecutó SQL ni se
tocó Supabase en este bloque.

La protección en el cliente (bajar/comparar antes de subir y bloquear
subidas desde una versión vieja) cubre las copias actualizadas a v1.0.2.
Una copia todavía más vieja, con código anterior a esta protección, aún
podría intentar subir datos viejos. La defensa definitiva es que el
servidor rechace cualquier escritura cuyo `updated_at` no sea mayor que
el ya guardado en `sync_records`.

Opciones a revisar con el dueño antes de aplicar cualquiera:

1. Trigger `BEFORE INSERT OR UPDATE` en `sync_records` que, si ya existe
   una fila con el mismo `(user_id, record_id)` y su `updated_at` es
   mayor o igual que el entrante, conserve la fila existente y descarte
   la escritura vieja.
2. Función RPC de upsert condicional con
   `ON CONFLICT (user_id, record_id) DO UPDATE ... WHERE
   EXCLUDED.updated_at > sync_records.updated_at`, y que el cliente la
   use en lugar del upsert directo.

Antes de aplicar: respaldo de `sync_records`, prueba en un proyecto o
cuenta de ensayo, y verificación de que los borrados (tombstones) y la
siembra inicial de una cuenta nueva siguen funcionando.

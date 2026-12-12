# Escanear facturas con IA — fase 2

La fase 1 ya deja el lote, las fotos locales, la tabla editable, el emparejamiento
con inventario, el transporte y la confirmación. La lectura automática de la
foto todavía no está conectada.

Para conectarla falta elegir el servicio de visión y guardar su clave del lado
del servidor, nunca en el navegador ni en el repositorio. El servidor recibirá
la imagen, pedirá datos estructurados (proveedor, fecha, número de factura y
líneas) y devolverá un borrador para la misma tabla de revisión. Nada se
guardará en inventario sin confirmación del usuario.

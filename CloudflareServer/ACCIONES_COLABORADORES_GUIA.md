# DARK RESET - Eliminar colaboradores y gestionar KEYs (versión 2.8.2)

## Funciones nuevas

### Administrador `/admin/colaboradores`
- **Eliminar colaborador** requiere confirmación y escribir el usuario exacto.
- Se borra su cuenta y todas sus sesiones dejan de funcionar de inmediato.
- **NO se eliminan las KEYs emitidas por él**: su campo `colaborador_id` pasa a NULL por la relación `ON DELETE SET NULL` incluida desde la migración 0008. El administrador conserva el control desde `/admin`.
- Eliminar un usuario no revoca ni desbloquea automáticamente sus licencias.

### Colaborador `/colaboradores`
Cada usuario autorizado puede realizar estas acciones **solo en las KEYs que creó**:
- **Renovar KEY:** sumar 1/7/30/90 días, hasta la duración máxima autorizada. No se renuevan claves vitalicias ni revocadas.
- **Liberar todos los teléfonos:** borra todas las vinculaciones y sesiones activas de esa KEY. El cliente debe activarla otra vez.
- **Revocar:** bloquea el uso de esa KEY sin eliminar su historial.
- **⧉ Copiar KEY:** descifra el respaldo de su propia KEY tras verificar sesión y token CSRF.
- **🗑 Eliminar KEY definitivamente:** doble confirmación. Elimina la KEY, invalida su uso y libera un lugar de su cupo. No puede restaurarse.

El administrador puede seguir gestionando todas las KEYs desde su panel principal.

## Protección
- Todos los endpoints de colaboradores requieren sesión autorizada, origen propio, CSRF para cambios y coincidencia exacta de `colaborador_id` en SQL.
- Usuarios suspendidos o eliminados no pueden hacer operaciones.
- Revocar, renovar, borrar y liberar teléfonos se registran en `audit_events`.
- Renovación limitada por `max_days` y permisos actuales, incluso durante escrituras concurrentes.

## Publicación sin migraciones
1. Haz **un respaldo voluntario** de D1 antes de desplegar código y conserva una copia del servidor actual.
2. En `01_SERVIDOR_CLOUDFLARE`, ejecuta **`11_PUBLICAR_ACCIONES_COLABORADORES.bat`**.
3. Cuando se solicite, escribe `PUBLICAR_ACCIONES`.
4. La herramienta usa el perfil aislado y verifica el Worker `darkrest-api-v2`, la D1 `darkrest` y el ID `da7e4c5b-2a1d-4110-8ca3-ad1376a7cada`.
5. Solo ejecuta `wrangler deploy`; **no aplica migraciones, no crea bases, no modifica secretos ni elimina cuentas automáticamente**.
6. Abre `/admin/colaboradores` y `/colaboradores` para probar.

La migración `0008_colaboradores.sql` debe estar aplicada antes de instalar estas mejoras.
En el servidor local, `npm test` pasó **28 pruebas**, incluida la prueba de permisos y gestión de KEYs. No se ha realizado despliegue en Cloudflare.

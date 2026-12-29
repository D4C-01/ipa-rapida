# DARK RESET — Corrección de «Colaborador server_error»

Esta actualización **no cambia** el Worker `darkrest-api-v2`, la D1 `darkrest`,
ni su UUID `da7e4c5b-2a1d-4110-8ca3-ad1376a7cada`.
No cambia contraseñas, secretos, ni invalida licencias existentes.

## Causa que se puede comprobar

El código original respondía `server_error` ante cualquier excepción, incluida
la ausencia de las tablas o columnas nuevas para los colaboradores. Las
pruebas originales se ejecutaban contra una base local con `0008` ya aplicada;
por eso no detectaban esta situación en D1 remota. **No se puede confirmar que
ésta sea la causa exacta de tu Worker sin inspeccionar la D1 o sus logs**.

## Reparar sin borrar licencias

1. En `01_SERVIDOR_CLOUDFLARE`, ejecuta **`07_REPARAR_COLABORADORES.bat`**.
2. El script usa exclusivamente la sesión aislada de DARK RESET y comprueba
   el UUID exacto. Hace consultas de solo lectura a D1 para detectar si faltan
   la tabla `colaboradores` o la columna `licenses.colaborador_id`.
3. Si falta la migración, escribe `REPARAR_COLABORADORES` cuando se solicite.
   El script crea un **respaldo SQL obligatorio** antes de ejecutar únicamente
   las migraciones pendientes mediante Wrangler.
4. Si el esquema ya existe, **no modifica la base**. Abre
   `08_VER_ERRORES_COLABORADORES.bat`, intenta crear el colaborador otra vez y
   consulta el error concreto en los logs del Worker. No compartas tokens o
   contraseñas que aparezcan en los logs.
5. Para publicar la mejora del diagnóstico web, ejecuta el instalador normal
   `03_ACTUALIZAR_SERVIDOR.bat` (también respalda, aplica migraciones y publica).
   Este despliegue afecta al código del Worker, **no** cambia el UUID ni crea
   nuevas cuentas.

## Mensajes nuevos

- `colaboradores_migracion_pendiente` (HTTP 503): falta la migración 0008.
- `/health` indica `migrations_pending` y `feature: colaboradores` en ese caso.
- `/admin/api/colaboradores/diagnostico`: comprueba el esquema; requiere
  una sesión de administrador válida.
- `server_error` con `reference`: hubo otro fallo. Busca ese identificador en
  los logs con `08_VER_ERRORES_COLABORADORES.bat`.

Los usuarios delegados siguen sin poder entrar al panel principal. Una
cuenta suspendida conserva sus claves previamente emitidas salvo revocación
expresa del administrador.

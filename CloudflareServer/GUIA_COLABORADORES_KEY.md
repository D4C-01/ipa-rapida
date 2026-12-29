# DARK RESET — colaboradores autorizados para crear KEYs

## Que se añadió
- Página del propietario: `https://darkrest-api-v2.darkreset.workers.dev/admin/colaboradores`
- Página del colaborador: `https://darkrest-api-v2.darkreset.workers.dev/colaboradores`
- En el menú del admin aparece **Colaboradores**.
- El propietario crea una cuenta con usuario y contraseña distintos de la cuenta administrativa.
- Cada colaborador puede generar solo sus propias KEYs y copiarlas después, sin acceso a los secretos del Worker ni a otras licencias.
- Se puede configurar cupo de KEYs (1–10.000), duración máxima (1/7/30/90 días), teléfonos máximos (1–3), vitalicias (desactivado por defecto).
- El administrador puede suspender/reactivar, actualizar cupos o restablecer contraseñas. Cada cambio invalida las sesiones del colaborador.
- Las KEYs emitidas siguen siendo válidas si se suspende su cuenta de origen. El administrador puede revocarlas desde su panel de licencias.

## Actualizar en Cloudflare
**No publiques sin respaldar la D1.**

1. En `01_SERVIDOR_CLOUDFLARE`, usa el mismo inicio de sesión aislado que corresponde a `darkrest`.
2. Ejecuta `03_ACTUALIZAR_SERVIDOR.bat`, que comprueba la base existente, guarda un respaldo, aplica las migraciones pendientes y publica el Worker.
3. Se agrega la migración `0008_colaboradores.sql`, que crea la tabla `colaboradores` y una referencia nullable en `licenses`. No borra KEYs ni requiere cambiar `LICENSE_PEPPER`.
4. Accede a `/admin`, inicia sesión y abre la nueva opción **Colaboradores**.
5. Crea un usuario con contraseña de al menos 12 caracteres, cupo y permisos. Comparte solamente la URL `/colaboradores`, el usuario y su contraseña por un canal privado.
6. Prueba creando una KEY de 1 día; comprueba que funciona en la app y que el colaborador no puede entrar a `/admin`.

### Seguridad
- No compartas `ADMIN_PASSWORD`, `SESSION_SECRET`, `LICENSE_PEPPER` ni tokens Cloudflare.
- Las contraseñas de colaboradores se guardan con PBKDF2 SHA-256 y sal aleatoria.
- Las cookies son HttpOnly, Secure y SameSite=Strict; expiración 8 h, token CSRF por sesión y revocación inmediata al suspender o cambiar permisos.
- El cupo se verifica dentro de la misma operación SQL que inserta una licencia. El cupo cuenta las KEYs que siguen registradas en D1; si el propietario borra definitivamente una KEY, se libera ese cupo.
- Solo se habilitan los planes predefinidos 1/7/30/90 días (y vitalicio si lo autoriza el propietario). Los distribuidores no tienen acceso a duraciones personalizadas ni dispositivos ilimitados.
- La implementación local pasó pruebas automatizadas. Es necesario probar el despliegue real con Cloudflare antes de distribuir las credenciales.

## Si aparece «Error: server_error» al crear un colaborador

Ejecuta `07_REPARAR_COLABORADORES.bat`: primero diagnostica si se aplicó
`0008_colaboradores.sql` a la D1 remota y, si falta, exige un respaldo antes de
aplicar migraciones pendientes. No borra KEYs existentes ni cambia secretos.
Si el esquema está correcto, abre `08_VER_ERRORES_COLABORADORES.bat` y revisa
los logs durante un intento de creación para identificar el error real.
Consulta `CORRECCION_SERVER_ERROR_COLABORADORES.md` para instrucciones completas.

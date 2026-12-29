# Corrección creación de colaboradores: PBKDF2 en Cloudflare Workers

Los registros del Worker mostraron `Pbkdf2 failed: iteration counts above 100000 are not supported (requested 170000)`.

**Solución:** `src/index.js` utiliza ahora una sola constante `COLLABORATOR_PBKDF2_ITERATIONS = 100000` en la función `hashDelegatePassword`. Se aplica de forma uniforme a creación, inicio de sesión y restablecimiento de contraseñas de colaboradores.

- No cambia las tablas D1 ni las claves/licencias de usuarios.
- No cambia `wrangler.toml`, el UUID de D1 ni los secretos `LICENSE_PEPPER`, `SESSION_SECRET` o `ADMIN_PASSWORD`.
- El error observado ocurrió al calcular el hash, antes de INSERT: los intentos que fallaron no crearon colaboradores.
- Si existiera algún colaborador con hash PBKDF2 generado previamente usando 170000 iteraciones en otro entorno, su contraseña ya no sería verificable por esta versión en Cloudflare; usa la función administrativa **Restablecer contraseña** para ese colaborador.

## Publicar solo el arreglo, sin tocar D1

Desde esta carpeta y con la sesión de Wrangler correcta:

```powershell
npx wrangler deploy
```

Este comando publica el Worker sin ejecutar migraciones ni cambiar secretos. Para confirmar:

1. Abre `/admin/colaboradores` y crea un colaborador con una contraseña nueva de 12 o más caracteres.
2. Abre `/colaboradores` e inicia sesión como esa cuenta.
3. Prueba restablecer su contraseña desde el panel de administrador y volver a iniciar sesión.

Si el nuevo Worker no incluye ya la migración 0008, debe aplicarse por separado con respaldo D1 y confirmación; este arreglo en concreto no necesita migración adicional.

### Instalación recomendada en Windows

Ejecuta `09_PUBLICAR_FIX_PBKDF2.bat`. Comprueba el Worker/D1 de la cuenta aislada y pide una confirmación explícita antes de ejecutar `wrangler deploy`. No ejecuta `03_ACTUALIZAR_SERVIDOR.bat` ni migraciones.

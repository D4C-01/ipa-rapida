# DARK RESET — contraseñas de colaboradores personalizadas

- El administrador puede crear y restablecer contraseñas de colaboradores con **1 a 128 caracteres**, sin mínimo de 12.
- No se aceptan contraseñas vacías.
- Se mantiene PBKDF2-SHA256 con 100000 iteraciones (compatible con Cloudflare Workers).
- Se conservan el control de accesos, cupos, protección CSRF y sesiones.
- No se modifica D1 ni se necesitan migraciones ni cambios de secretos.
- Para publicar únicamente el código modificado, ejecuta `09_PUBLICAR_FIX_PBKDF2.bat` en `01_SERVIDOR_CLOUDFLARE`. El script incluye confirmación previa.

**Recomendación:** aunque puedes elegir contraseñas cortas, conviene usar contraseñas largas y difíciles de adivinar. No compartas la contraseña del administrador.

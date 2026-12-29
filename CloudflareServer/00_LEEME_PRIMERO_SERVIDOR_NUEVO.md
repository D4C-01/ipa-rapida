# DARK RESET: solo la cuenta NUEVA de Cloudflare

Este proyecto **NO** utiliza la sesion global de Wrangler (la que estaba en `AppData\Roaming\xdg.config`).
En cada herramienta de DARK RESET se fuerza un perfil privado por usuario:

`%LOCALAPPDATA%\DARK_RESET_Cloudflare\xdg_config`

No contiene tokens de otra cuenta, y no elimina ni modifica los tokens globales de otros proyectos.

## Pasos en Windows
1. Ejecuta `02_INICIAR_SESION_CLOUDFLARE_NUEVA.bat`, abre el navegador y elige expresamente la cuenta que tiene la base darkrest. Verifica con `whoami` que NO sea la cuenta que usabas antes.
2. Ejecuta `01_DIAGNOSTICAR_CUENTA_D1.bat`. Tiene que aparecer `darkrest` con el UUID exacto `da7e4c5b-2a1d-4110-8ca3-ad1376a7cada`.
3. Solo cuando la base aparezca en esa cuenta, ejecuta `03_ACTUALIZAR_SERVIDOR.bat`. Se realiza un respaldo antes de las migraciones; no se crea D1.
4. Para un respaldo manual usa `04_COPIA_SEGURIDAD_D1.bat`, que comparte el mismo perfil privado.

Worker configurado: `darkrest-api-v2`; binding: `DB`.

**ATENCION:** un UUID D1 pertenece a una cuenta especifica de Cloudflare; cambiar el perfil de Wrangler no transfiere esa base. Si la nueva cuenta tampoco presenta el UUID requerido, el deploy se detendra con seguridad. Para usar el UUID exacto debes poder acceder a la cuenta donde existe; Cloudflare no permite asignar UUIDs manualmente.

Si el navegador inicia sesion automaticamente en la cuenta antigua, cierra la sesion de Cloudflare en el navegador o abre una ventana privada y vuelve a ejecutar el archivo 02. Este proyecto no borra ninguna sesion ajena.

Si quieres borrar tambien la sesion GLOBAL de Wrangler de tu computadora, debes ejecutar `npx wrangler logout` fuera de este proyecto y confirmar que no afecte a otros proyectos. No es necesario para la independencia de DARK RESET.

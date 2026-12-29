# DARK RESET — Solucion de kv_not_configured

El endpoint de parches usa el binding `PATCH_KV`. En la configuracion anterior
`wrangler.toml` solo contenia `DB` (D1), sin `PATCH_KV`. D1 almacena licencias,
pero **no sustituye** Workers KV para archivos de parches.

## Reparar sin tocar D1

1. Usa el proyecto actualizado, carpeta `01_SERVIDOR_CLOUDFLARE`.
2. Si tu sesion aislada no esta iniciada, ejecuta `02_INICIAR_SESION_CLOUDFLARE_NUEVA.bat`.
3. Ejecuta `13_REPARAR_PATCH_KV.bat`.
4. El script verifica la cuenta y el UUID de D1 `darkrest`, busca un namespace KV
   llamado `darkrest-api-v2-PATCH_KV` y lo reutiliza si existe.
5. Si no existe, pide confirmar `CREAR_PATCH_KV` para crear solo ese KV vacio.
6. Agrega `[[kv_namespaces]]` con `binding = "PATCH_KV"` y el ID real a `wrangler.toml`.
   Crea una copia de seguridad del TOML.
7. Pide confirmar `PUBLICAR_KV` para desplegar el Worker, sin migrar D1 ni tocar secretos.
8. Abre `https://darkrest-api-v2.darkreset.workers.dev/admin`, actualiza la pagina y
   comprueba la pestaña `Actualizar parches`.

**Importante:** no uses un ID KV inventado. Nunca cambies el `database_id` de D1;
`PATCH_KV` y `DB` son recursos independientes. Si el namespace es nuevo, esta vacio
hasta que se suban archivos desde el panel. Si habia archivos en un KV anterior, no
se copian solos a este namespace. Esta herramienta no elimina ni modifica ningun
namespace existente.

El codigo del servidor no necesita cambios: `src/cloud-patches.js` ya espera
`env.PATCH_KV`. Solo faltaba su binding en el despliegue.
